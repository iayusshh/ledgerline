import { MODE_LABELS, type Category, type ImportResult, type SourceKind } from '@ledgerline/shared';
import { Transaction, toDTO } from '../models/transaction.ts';
import { User } from '../models/user.ts';
import { merchantKey, parseAlert, type ParsedAlert } from '../parsers/extract.ts';
import type { SourceText } from '../parsers/sources.ts';
import { categorize, isCardRepayment, isOwnName } from './categorize.ts';

const DAY_MS = 86_400_000;

// Import pipeline for one source (an email or a screenshot):
//   1. same content hash already imported          -> "duplicate", nothing written
//   2. parse; same UPI reference (UTR) already exists -> "merged": attach the source, fill gaps
//   3. otherwise                                   -> "created"
// The unique { userId, utr } index backs step 2 even when two imports race each other.

export async function ingest(userId: string, name: string, kind: SourceKind, src: SourceText): Promise<ImportResult> {
  const seen = await Transaction.findOne({ userId, 'sources.hash': src.hash });
  if (seen) return { name, outcome: 'duplicate', message: 'Already imported', transaction: toDTO(seen) };

  const parsed = parseAlert(src.text, src.sender);
  if (!parsed.ok) return { name, outcome: 'failed', message: parsed.reason };
  const a = parsed.alert;
  const source = { kind, hash: src.hash };
  // An alert can't report a payment dated after it was sent: that date is an offer expiry or a due date.
  if (a.occurredAt && a.occurredAt.getTime() > (src.sentAt ?? new Date()).getTime() + DAY_MS) {
    return { name, outcome: 'failed', message: 'Dated after the email was sent, so it looks like an offer or reminder' };
  }

  if (a.utr) {
    const merged = await mergeIntoExisting(userId, a.utr, source, a);
    if (merged) return { name, outcome: 'merged', message: 'Matched an existing payment by UPI reference', transaction: toDTO(merged) };
  }

  // Own-account transfers carry the user's real name, not the bank's truncation of it.
  const ownName = await ownAccountName(userId, a);
  const repayment = !ownName && isCardRepayment(src.text, a.merchant, a.direction, a.mode);
  // The card side of a bill payment names no payee; it is the bill payment itself.
  const named = ownName ?? a.merchant ?? (repayment && a.direction === 'credit' ? 'Card bill payment' : null);
  const merchant = named ?? fallbackMerchant(a);
  const key = merchantKey(merchant);
  const occurredAt = a.occurredAt ?? src.sentAt;
  const category: Category = ownName
    ? 'Self transfer'
    : repayment
      ? 'Card repayment'
      : await categorize(userId, key, merchant, a.direction, a.mode, src.text);
  try {
    const created = await Transaction.create({
      userId,
      amountPaise: a.amountPaise,
      direction: a.direction,
      mode: a.mode,
      merchant,
      merchantKey: key,
      category,
      occurredAt: occurredAt ?? new Date(),
      bank: a.bank,
      accountLast4: a.accountLast4,
      utr: a.utr,
      // OCR and unusual formats can misread fields; flag what the user should eyeball.
      needsReview: !named || !occurredAt || (kind === 'screenshot' && !a.utr),
      sources: [source],
    });
    return { name, outcome: 'created', transaction: toDTO(created) };
  } catch (err) {
    // Lost a race with a concurrent import of the same UTR: merge instead.
    if ((err as { code?: number }).code === 11000 && a.utr) {
      const merged = await mergeIntoExisting(userId, a.utr, source, a);
      if (merged) return { name, outcome: 'merged', message: 'Matched an existing payment by UPI reference', transaction: toDTO(merged) };
    }
    throw err;
  }
}

async function mergeIntoExisting(
  userId: string,
  utr: string,
  source: { kind: SourceKind; hash: string },
  a: ParsedAlert,
) {
  const existing = await Transaction.findOne({ userId, utr });
  if (!existing) return null;
  existing.sources.push(source);
  // Emails carry the bank and account; screenshots carry the friendly payee name. Keep the best of both.
  existing.bank ??= a.bank;
  existing.accountLast4 ??= a.accountLast4;
  if (a.merchant && existing.needsReview) {
    existing.merchant = a.merchant;
    existing.merchantKey = merchantKey(a.merchant);
  }
  if (a.amountPaise !== existing.amountPaise) {
    existing.needsReview = true; // same UTR, different amount: likely an OCR misread somewhere
  } else if (existing.sources.some((s) => s.kind === 'email')) {
    existing.needsReview = false; // a bank email confirms the payment
  }
  await existing.save();
  return existing;
}

/** The user's name when the other side is the user: their own name as payee, or one of their accounts. */
async function ownAccountName(userId: string, a: ParsedAlert): Promise<string | null> {
  const user = await User.findById(userId, { name: 1 }).lean();
  if (!user) return null;
  if (a.merchant && isOwnName(a.merchant, user.name)) return user.name;
  // ponytail: last-4 only; a payee account sharing the last 4 digits of one of the user's own would be misread
  if (a.counterpartyLast4 && (await Transaction.exists({ userId, accountLast4: a.counterpartyLast4 }))) return user.name;
  return null;
}

// No trustworthy payee name: name the other account if the alert shows it, never guess from prose.
function fallbackMerchant(a: ParsedAlert): string {
  if (a.counterpartyLast4) return `A/c ••${a.counterpartyLast4}`;
  const label = a.mode === 'other' ? 'Bank' : MODE_LABELS[a.mode];
  return `${label} ${a.direction === 'credit' ? 'credit' : 'payment'}`;
}
