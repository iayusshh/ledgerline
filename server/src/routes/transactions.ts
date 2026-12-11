import { Router } from 'express';
import { z } from 'zod';
import { Types } from 'mongoose';
import { CATEGORIES, MODES, MODE_LABELS, OUTSIDE_TOTALS, type TransactionList } from '@ledgerline/shared';
import { HttpError } from '../lib/errors.ts';
import { rupees } from '../lib/money.ts';
import { MerchantRule } from '../models/merchantRule.ts';
import { Transaction, toDTO } from '../models/transaction.ts';
import { isPlaceholderMerchant, merchantKey } from '../parsers/extract.ts';
import { categorize } from '../services/categorize.ts';
import { monthRange, SPENT } from '../services/insights.ts';

export const MONTH = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use YYYY-MM');

const listQuery = z.object({
  month: MONTH.optional(),
  category: z.enum(CATEGORIES).optional(),
  mode: z.enum(MODES).optional(),
  direction: z.enum(['debit', 'credit']).optional(),
  q: z.string().trim().max(60).optional(),
  review: z.enum(['true']).optional(),
});

const manualEntry = z.object({
  amount: rupees,
  direction: z.enum(['debit', 'credit']),
  mode: z.enum(MODES).default('cash'),
  merchant: z.string().trim().min(1).max(120),
  category: z.enum(CATEGORIES).optional(),
  occurredAt: z.coerce.date().refine((d) => d.getTime() <= Date.now() + 86_400_000, 'Date is in the future'),
  note: z.string().trim().max(500).default(''),
  share: rupees.optional(), // your part when the payment was split
});

const edit = z
  .object({
    amount: rupees,
    merchant: z.string().trim().min(1).max(120),
    category: z.enum(CATEGORIES),
    occurredAt: z.coerce.date(),
    note: z.string().trim().max(500),
    share: rupees.nullable(), // null = no longer split
    applyToMerchant: z.boolean(), // also recategorise past + future payments to this merchant
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Nothing to update');

const LIST_LIMIT = 500;

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function buildFilter(userId: string, q: z.infer<typeof listQuery>) {
  const filter: Record<string, unknown> = { userId };
  if (q.month) {
    const [start, end] = monthRange(q.month);
    filter.occurredAt = { $gte: start, $lt: end };
  }
  if (q.category) filter.category = q.category;
  if (q.mode) filter.mode = q.mode;
  if (q.direction) filter.direction = q.direction;
  if (q.review) filter.needsReview = true;
  if (q.q) filter.merchant = { $regex: escapeRegex(q.q), $options: 'i' };
  return filter;
}

/** A split share belongs to a debit and can't exceed what was paid. */
function checkShare(direction: string, amountPaise: number, sharePaise: number | null | undefined) {
  if (sharePaise == null) return;
  if (direction !== 'debit') throw new HttpError(400, 'Only payments you made can be split');
  if (sharePaise < 1) throw new HttpError(400, 'Your share must be at least ₹0.01');
  if (sharePaise > amountPaise) throw new HttpError(400, "Your share can't be more than the amount");
}

const csvCell = (v: string | number) => {
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function transactionsRouter(): Router {
  const router = Router();

  router.get('/', async (req, res) => {
    const q = listQuery.parse(req.query);
    const filter = buildFilter(req.userId, q);
    // The list stops at LIST_LIMIT rows; count and spent cover every match, so All time totals stay right.
    const [rows, count, [spent]] = await Promise.all([
      Transaction.find(filter).sort({ occurredAt: -1 }).limit(LIST_LIMIT),
      Transaction.countDocuments(filter),
      Transaction.aggregate<{ paise: number }>([
        { $match: { $and: [{ ...filter, userId: new Types.ObjectId(req.userId) }, { direction: 'debit', category: { $nin: OUTSIDE_TOTALS } }] } },
        { $group: { _id: null, paise: { $sum: SPENT } } },
      ]),
    ]);
    const body: TransactionList = { transactions: rows.map(toDTO), count, spentPaise: spent?.paise ?? 0 };
    res.json(body);
  });

  router.get('/export.csv', async (req, res) => {
    const q = listQuery.parse(req.query);
    const rows = await Transaction.find(buildFilter(req.userId, q)).sort({ occurredAt: 1 }).lean();
    const header = ['Date', 'Merchant', 'Category', 'Mode', 'Direction', 'Amount (INR)', 'Your share (INR)', 'Bank', 'Account', 'UPI Ref', 'Note'];
    const lines = rows.map((t) =>
      [
        t.occurredAt.toISOString(),
        t.merchant,
        t.category,
        MODE_LABELS[t.mode],
        t.direction,
        (t.amountPaise / 100).toFixed(2),
        t.sharePaise == null ? '' : (t.sharePaise / 100).toFixed(2),
        t.bank ?? '',
        t.accountLast4 ?? '',
        t.utr ?? '',
        t.note,
      ]
        .map(csvCell)
        .join(','),
    );
    res.attachment(`ledgerline-${q.month ?? 'all'}.csv`).type('text/csv').send([header.join(','), ...lines].join('\n'));
  });

  router.post('/', async (req, res) => {
    const body = manualEntry.parse(req.body);
    checkShare(body.direction, body.amount, body.share);
    const key = merchantKey(body.merchant);
    const created = await Transaction.create({
      userId: req.userId,
      amountPaise: body.amount,
      direction: body.direction,
      mode: body.mode,
      merchant: body.merchant,
      merchantKey: key,
      category: body.category ?? (await categorize(req.userId, key, body.merchant, body.direction, body.mode)),
      occurredAt: body.occurredAt,
      note: body.note,
      sharePaise: body.share ?? null,
      sources: [{ kind: 'manual' }],
    });
    res.status(201).json({ transaction: toDTO(created) });
  });

  router.patch('/:id', async (req, res) => {
    const body = edit.parse(req.body);
    const t = await Transaction.findOne({ _id: req.params.id, userId: req.userId });
    if (!t) throw new HttpError(404, 'Transaction not found');

    if (body.amount !== undefined) t.amountPaise = body.amount;
    if (body.share !== undefined) {
      checkShare(t.direction, t.amountPaise, body.share);
      t.sharePaise = body.share;
    } else if (t.sharePaise != null && t.sharePaise > t.amountPaise) {
      throw new HttpError(400, 'The amount is now less than your share. Change or clear the share too');
    }
    if (body.merchant !== undefined) {
      t.merchant = body.merchant;
      t.merchantKey = merchantKey(body.merchant);
    }
    if (body.occurredAt !== undefined) t.occurredAt = body.occurredAt;
    if (body.note !== undefined) t.note = body.note;
    // Learn from the correction so the next import from this merchant is categorised right. Not from a
    // placeholder like "UPI payment": it would refile every unnamed payment of that kind.
    if (body.category !== undefined) t.category = body.category;
    if (body.category !== undefined && !isPlaceholderMerchant(t.merchant)) {
      await MerchantRule.updateOne(
        { userId: req.userId, merchantKey: t.merchantKey },
        { category: body.category },
        { upsert: true },
      );
      if (body.applyToMerchant) {
        await Transaction.updateMany({ userId: req.userId, merchantKey: t.merchantKey }, { category: body.category });
      }
    }
    t.needsReview = false; // the user has looked at it
    await t.save();
    res.json({ transaction: toDTO(t) });
  });

  router.delete('/:id', async (req, res) => {
    const result = await Transaction.deleteOne({ _id: req.params.id, userId: req.userId });
    if (result.deletedCount === 0) throw new HttpError(404, 'Transaction not found');
    res.status(204).end();
  });

  return router;
}
