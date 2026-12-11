import { Schema, model, type HydratedDocument, type InferSchemaType } from 'mongoose';
import { CATEGORIES, MODES, type TransactionDTO } from '@ledgerline/shared';

const sourceSchema = new Schema(
  {
    kind: { type: String, enum: ['email', 'screenshot', 'manual'], required: true },
    // sha256 of the normalized email text / image bytes. We keep the hash, never the raw content.
    hash: { type: String },
    importedAt: { type: Date, default: Date.now },
  },
  { _id: false },
);

const transactionSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    amountPaise: { type: Number, required: true, min: 1, validate: Number.isInteger },
    direction: { type: String, enum: ['debit', 'credit'], required: true },
    mode: { type: String, enum: MODES, default: 'other' },
    merchant: { type: String, required: true, trim: true, maxlength: 120 },
    merchantKey: { type: String, required: true, index: true },
    category: { type: String, enum: CATEGORIES, default: 'Other' },
    occurredAt: { type: Date, required: true },
    bank: { type: String, default: null },
    accountLast4: { type: String, default: null },
    utr: { type: String, default: null },
    note: { type: String, default: '', maxlength: 500 },
    // Your part of a split payment; null = the whole amount is yours. Spending totals use this instead of amountPaise.
    sharePaise: { type: Number, default: null, min: 1, validate: (v: number | null) => v === null || Number.isInteger(v) },
    needsReview: { type: Boolean, default: false },
    balancePaise: { type: Number, default: null }, // the account's "Avl Bal" printed in the alert, after this transaction
    // A spend in another currency: the original, and the rate (rupees per unit) amountPaise was converted at.
    foreignCurrency: { type: String, default: null },
    foreignAmountMinor: { type: Number, default: null },
    fxRate: { type: Number, default: null },
    sources: { type: [sourceSchema], default: [] },
  },
  { timestamps: true },
);

// The UPI reference number is the bank-wide ID of a UPI payment, so the same payment arriving as an
// email and as a screenshot collides here. Partial index: manual/card entries without a UTR are exempt.
transactionSchema.index(
  { userId: 1, utr: 1 },
  { unique: true, partialFilterExpression: { utr: { $type: 'string' } } },
);
transactionSchema.index({ userId: 1, 'sources.hash': 1 });
transactionSchema.index({ userId: 1, occurredAt: -1 });

export type TransactionFields = InferSchemaType<typeof transactionSchema>;
export type TransactionDoc = HydratedDocument<TransactionFields>;
export const Transaction = model('Transaction', transactionSchema);

export function toDTO(t: TransactionDoc): TransactionDTO {
  return {
    id: t._id.toString(),
    amountPaise: t.amountPaise,
    direction: t.direction,
    mode: t.mode,
    merchant: t.merchant,
    category: t.category,
    occurredAt: t.occurredAt.toISOString(),
    bank: t.bank ?? null,
    accountLast4: t.accountLast4 ?? null,
    utr: t.utr ?? null,
    note: t.note,
    sharePaise: t.sharePaise ?? null,
    needsReview: t.needsReview,
    balancePaise: t.balancePaise ?? null,
    foreignCurrency: t.foreignCurrency ?? null,
    foreignAmountMinor: t.foreignAmountMinor ?? null,
    fxRate: t.fxRate ?? null,
    sources: [...new Set(t.sources.map((s) => s.kind))],
  };
}
