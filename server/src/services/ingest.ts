import type { Category, ImportResult, SourceKind } from '@ledgerline/shared';
import { CardStatement } from '../models/cardStatement.ts';
import { Transaction, toDTO } from '../models/transaction.ts';
import { User } from '../models/user.ts';
import { fallbackMerchant, merchantKey, minorDigits, parseAlert, type ParsedAlert } from '../parsers/extract.ts';
import type { SourceText } from '../parsers/sources.ts';
import { parseStatement, type ParsedStatement } from '../parsers/statements.ts';
import { categorize, isCardRepayment, isOwnName } from './categorize.ts';
import { inrRate } from './fx.ts';

const DAY_MS = 86_400_000;
export const RATE_UNAVAILABLE = "Couldn't get the exchange rate, try again";
const IST_OFFSET_MS = 330 * 60_000;

// Import pipeline for one source (an email or a screenshot):
//   1. same content hash already imported          -> "duplicate", nothing written
//   2. parse; same UPI reference (UTR) already exists -> "merged": attach the source, fill gaps
//   3. otherwise                                   -> "created"
// The unique { userId, utr } index backs step 2 even when two imports race each other.

export async function ingest(userId: string, name: string, kind: SourceKind, src: SourceText): Promise<ImportResult> {
  const seen = await Transaction.findOne({ userId, 'sources.hash': src.hash });
  if (seen) return { name, outcome: 'duplicate', message: 'Already imported', transaction: toDTO(seen) };

  // A card statement mentions credits and amounts too; it goes under its card, not the ledger.
  const statement = parseStatement(src.text, src.sender, src.subject ?? '', src.attachmentNames ?? []);
  if (statement) return saveStatement(userId, name, src, statement);

  const parsed = parseAlert(src.text, src.sender);
  if (!parsed.ok) return { name, outcome: 'failed', message: parsed.reason };
  const a = parsed.alert;
  const source = { kind, hash: src.hash };
  // An alert can't report a payment dated after it was sent: that date is an offer expiry or a due date.
  if (a.occurredAt && a.occurredAt.getTime() > (src.sentAt ?? new Date()).getTime() + DAY_MS) {
    return { name, outcome: 'failed', message: 'Dated after the email was sent, so it looks like an offer or reminder' };
  }

  // A spend in another currency is converted at that day's reference rate. No rate, nothing stored: the
  // source hash isn't saved, so trying again later isn't counted as a duplicate.
  let fxRate: number | null = null;
  if (a.foreignCurrency && a.foreignAmountMinor) {
    const day = new Date((a.occurredAt ?? src.sentAt ?? new Date()).getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
    fxRate = await inrRate(a.foreignCurrency, day);
    if (!fxRate) return { name, outcome: 'failed', message: RATE_UNAVAILABLE };
    a.amountPaise = Math.max(1, Math.round((a.foreignAmountMinor / 10 ** minorDigits(a.foreignCurrency)) * fxRate * 100));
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
  // A date-only alert ("on 05-12-26") reads as IST midnight. The email was sent the same IST day, after the payment,
  // so its time is the closer one: balances typed in Profile are compared against it (routes/accounts.ts).
  const istDay = (d: Date) => Math.floor((d.getTime() + IST_OFFSET_MS) / DAY_MS);
  const dateOnly = a.occurredAt !== null && (a.occurredAt.getTime() + IST_OFFSET_MS) % DAY_MS === 0;
  const occurredAt = dateOnly && src.sentAt && istDay(src.sentAt) === istDay(a.occurredAt!) ? src.sentAt : a.occurredAt ?? src.sentAt;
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
      needsReview: !named || !occurredAt || (kind === 'screenshot' && !a.utr) || fxRate !== null,
      balancePaise: a.balancePaise,
      foreignCurrency: a.foreignCurrency,
      foreignAmountMinor: a.foreignAmountMinor,
      fxRate,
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
  existing.balancePaise ??= a.balancePaise;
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
  const user = await User.findById(userId, { name: 1, accounts: 1 }).lean();
  if (!user) return null;
  if (a.merchant && isOwnName(a.merchant, user.name)) return user.name;
  if (!a.counterpartyLast4) return null;
  // ponytail: last-4 only; a payee account sharing the last 4 digits of one of the user's own would be misread
  // A registered card's digits are a bill payment, not a transfer: only bank accounts count here.
  if (user.accounts?.some((own) => own.kind === 'bank' && own.last4 === a.counterpartyLast4)) return user.name;
  if (await Transaction.exists({ userId, accountLast4: a.counterpartyLast4, mode: { $ne: 'credit_card' } })) return user.name;
  return null;
}

const istDay = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });

async function saveStatement(userId: string, name: string, src: SourceText, s: ParsedStatement): Promise<ImportResult> {
  if (await CardStatement.exists({ userId, hash: src.hash })) return { name, outcome: 'duplicate', message: 'Already imported' };
  // Axis, Kotak and SBI send the email the day the statement is generated; its date stands in.
  const sent = (s.statementDate ?? src.sentAt ?? new Date()).getTime();
  const statementDate = new Date(Math.floor((sent + IST_OFFSET_MS) / DAY_MS) * DAY_MS - IST_OFFSET_MS); // IST midnight
  try {
    await CardStatement.create({ ...s, userId, statementDate, hash: src.hash });
  } catch (err) {
    if ((err as { code?: number }).code === 11000) return { name, outcome: 'duplicate', message: 'Already imported' };
    throw err;
  }
  const due = s.dueDate ? `, due ${istDay.format(s.dueDate)}` : '';
  return { name, outcome: 'statement', message: `${s.bank} card ••${s.cardHint}${due}` };
}
