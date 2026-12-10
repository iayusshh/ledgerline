import type { ImportResult, SourceKind } from '@ledgerline/shared';
import { Transaction, toDTO } from '../models/transaction.ts';
import { merchantKey, parseAlert, type ParsedAlert } from '../parsers/extract.ts';
import type { SourceText } from '../parsers/sources.ts';
import { categorize } from './categorize.ts';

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

  if (a.utr) {
    const merged = await mergeIntoExisting(userId, a.utr, source, a);
    if (merged) return { name, outcome: 'merged', message: 'Matched an existing payment by UPI reference', transaction: toDTO(merged) };
  }

  const merchant = a.merchant ?? fallbackMerchant(a.mode, a.direction);
  const key = merchantKey(merchant);
  const occurredAt = a.occurredAt ?? src.sentAt;
  try {
    const created = await Transaction.create({
      userId,
      amountPaise: a.amountPaise,
      direction: a.direction,
      mode: a.mode,
      merchant,
      merchantKey: key,
      category: await categorize(userId, key, merchant, a.direction, a.mode, src.text),
      occurredAt: occurredAt ?? new Date(),
      bank: a.bank,
      accountLast4: a.accountLast4,
      utr: a.utr,
      // OCR and unusual formats can misread fields; flag what the user should eyeball.
      needsReview: !a.merchant || !occurredAt || (kind === 'screenshot' && !a.utr),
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

function fallbackMerchant(mode: string, direction: string): string {
  const label = mode === 'other' ? 'Bank' : mode.replace('_', ' ').toUpperCase();
  return `${label} ${direction === 'credit' ? 'credit' : 'payment'}`;
}
