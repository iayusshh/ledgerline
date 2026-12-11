import { Types } from 'mongoose';
import { OUTSIDE_TOTALS, type BudgetProgress, type Category, type MonthSummary, type Mode, type RecurringItem, type Trends } from '@ledgerline/shared';
import { Budget } from '../models/budget.ts';
import { Transaction } from '../models/transaction.ts';

const IST = '+05:30';
const DAY_MS = 86_400_000;
// Spending counts only your share of a split payment. Shares exist on debits only, so credits sum the full amount.
export const SPENT = { $ifNull: ['$sharePaise', '$amountPaise'] };

/** "2026-12" -> [start, end) as instants, using Indian calendar months. */
export function monthRange(month: string): [Date, Date] {
  const [y, m] = month.split('-').map(Number);
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
  return [new Date(`${month}-01T00:00:00${IST}`), new Date(`${next}-01T00:00:00${IST}`)];
}

const shiftMonth = (month: string, offset: number) => {
  const d = new Date(`${month}-15T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + offset);
  return d.toISOString().slice(0, 7);
};

export async function monthSummary(userId: string, month: string): Promise<MonthSummary> {
  const uid = new Types.ObjectId(userId);
  const [start, end] = monthRange(month);
  const [prevStart] = monthRange(shiftMonth(month, -1));

  // One round trip: every breakdown is a branch of the same $facet over this month's rows.
  const [facets] = await Transaction.aggregate([
    { $match: { userId: uid, occurredAt: { $gte: start, $lt: end } } },
    {
      $facet: {
        repaid: [
          { $match: { direction: 'debit', category: 'Card repayment' } },
          { $group: { _id: null, paise: { $sum: '$amountPaise' } } },
        ],
        // Everything below counts spending and income only, not money moved between own accounts.
        totals: [
          { $match: { category: { $nin: OUTSIDE_TOTALS } } },
          { $group: { _id: '$direction', paise: { $sum: SPENT } } },
        ],
        byCategory: [
          { $match: { direction: 'debit', category: { $nin: OUTSIDE_TOTALS } } },
          { $group: { _id: '$category', paise: { $sum: SPENT } } },
          { $sort: { paise: -1 } },
        ],
        byMode: [
          { $match: { direction: 'debit', category: { $nin: OUTSIDE_TOTALS } } },
          { $group: { _id: '$mode', paise: { $sum: SPENT } } },
          { $sort: { paise: -1 } },
        ],
        daily: [
          { $match: { direction: 'debit', category: { $nin: OUTSIDE_TOTALS } } },
          {
            $group: {
              _id: { $dateToString: { format: '%Y-%m-%d', date: '$occurredAt', timezone: IST } },
              paise: { $sum: SPENT },
            },
          },
          { $sort: { _id: 1 } },
        ],
      },
    },
  ]);
  const [prev] = await Transaction.aggregate([
    { $match: { userId: uid, direction: 'debit', category: { $nin: OUTSIDE_TOTALS }, occurredAt: { $gte: prevStart, $lt: start } } },
    { $group: { _id: null, paise: { $sum: SPENT } } },
  ]);

  const total = (dir: string) => facets.totals.find((t: { _id: string }) => t._id === dir)?.paise ?? 0;
  const byCategory: MonthSummary['byCategory'] = facets.byCategory.map((r: { _id: Category; paise: number }) => ({ category: r._id, paise: r.paise }));

  const budgets = await Budget.find({ userId: uid }).sort({ category: 1 }).lean();
  const progress: BudgetProgress[] = budgets.map((b) => {
    const spentPaise = byCategory.find((c) => c.category === b.category)?.paise ?? 0;
    const ratio = spentPaise / b.limitPaise;
    return { category: b.category, limitPaise: b.limitPaise, spentPaise, status: ratio >= 1 ? 'over' : ratio >= 0.8 ? 'warn' : 'ok' };
  });

  return {
    month,
    spentPaise: total('debit'),
    receivedPaise: total('credit'),
    repaidPaise: facets.repaid[0]?.paise ?? 0,
    previousSpentPaise: prev?.paise ?? 0,
    byCategory,
    byMode: facets.byMode.map((r: { _id: Mode; paise: number }) => ({ mode: r._id, paise: r.paise })),
    daily: facets.daily.map((r: { _id: string; paise: number }) => ({ day: r._id, paise: r.paise })),
    budgets: progress,
  };
}

/** Spending per IST month for the last `count` months (this one included), optionally one category. */
export async function trends(userId: string, count: number, category?: Category, now = new Date()): Promise<Trends> {
  const current = new Date(now.getTime() + 5.5 * 3_600_000).toISOString().slice(0, 7);
  const months = Array.from({ length: count }, (_, i) => shiftMonth(current, i - count + 1));
  const [start] = monthRange(months[0]);
  const [, end] = monthRange(current);

  const [facets] = await Transaction.aggregate([
    {
      $match: {
        userId: new Types.ObjectId(userId),
        direction: 'debit',
        category: { $nin: OUTSIDE_TOTALS },
        occurredAt: { $gte: start, $lt: end },
      },
    },
    {
      $facet: {
        months: [
          ...(category ? [{ $match: { category } }] : []),
          {
            $group: {
              _id: { $dateToString: { format: '%Y-%m', date: '$occurredAt', timezone: IST } },
              paise: { $sum: SPENT },
            },
          },
        ],
        categories: [{ $group: { _id: '$category', paise: { $sum: SPENT } } }, { $sort: { paise: -1, _id: 1 } }],
      },
    },
  ]);
  const spent = new Map<string, number>(facets.months.map((r: { _id: string; paise: number }) => [r._id, r.paise]));
  return {
    months: months.map((month) => ({ month, spentPaise: spent.get(month) ?? 0 })),
    categories: facets.categories.map((r: { _id: Category }) => r._id),
  };
}

interface Payment {
  merchant: string;
  merchantKey: string;
  amountPaise: number;
  occurredAt: Date;
  category: Category;
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};

/**
 * A merchant is "recurring" when it has 3+ payments whose gaps are consistently ~7 or ~30 days
 * and whose amounts stay within 20% of the typical amount. Pure, so it is unit-tested directly.
 */
export function detectRecurring(payments: Payment[], now = new Date()): RecurringItem[] {
  const groups = Map.groupBy(payments, (p) => p.merchantKey);
  const found: RecurringItem[] = [];

  for (const list of groups.values()) {
    if (list.length < 3) continue;
    const sorted = list.toSorted((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime());
    const gaps = sorted.slice(1).map((p, i) => (p.occurredAt.getTime() - sorted[i].occurredAt.getTime()) / DAY_MS);
    const gap = median(gaps);
    const cadence = gap >= 5 && gap <= 9 ? 'weekly' : gap >= 25 && gap <= 35 ? 'monthly' : null;
    if (!cadence) continue;
    if (gaps.some((g) => Math.abs(g - gap) > (cadence === 'weekly' ? 3 : 7))) continue;

    const typical = median(sorted.map((p) => p.amountPaise));
    if (sorted.some((p) => Math.abs(p.amountPaise - typical) > typical * 0.2)) continue;

    const last = sorted.at(-1)!;
    const period = cadence === 'weekly' ? 7 : 30;
    if ((now.getTime() - last.occurredAt.getTime()) / DAY_MS > period * 2) continue; // stopped paying

    found.push({
      merchant: last.merchant,
      cadence,
      typicalPaise: Math.round(typical),
      count: sorted.length,
      lastPaidAt: last.occurredAt.toISOString(),
      nextExpectedAt: new Date(last.occurredAt.getTime() + period * DAY_MS).toISOString(),
      category: last.category,
    });
  }
  return found.sort((a, b) => b.typicalPaise - a.typicalPaise);
}

export async function recurringFor(userId: string): Promise<RecurringItem[]> {
  const since = new Date(Date.now() - 180 * DAY_MS);
  const payments = await Transaction.find(
    { userId, direction: 'debit', category: { $ne: 'Self transfer' }, occurredAt: { $gte: since } },
    { merchant: 1, merchantKey: 1, amountPaise: 1, occurredAt: 1, category: 1 },
  ).lean();
  return detectRecurring(payments);
}
