import { Schema, model } from 'mongoose';

// A monthly credit card statement email, parsed (parsers/statements.ts). Like transactions, only the
// fields and a sha256 of the body are kept. A card is a (bank, digits) pair: a card transaction belongs
// to a statement's card when the banks match and its accountLast4 ends with cardHint.
const cardStatementSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    bank: { type: String, required: true },
    cardHint: { type: String, required: true }, // the digits the email shows: 2 or 4
    statementDate: { type: Date, required: true }, // IST midnight
    periodStart: { type: Date, default: null },
    totalDuePaise: { type: Number, default: null },
    minDuePaise: { type: Number, default: null },
    dueDate: { type: Date, default: null },
    hash: { type: String, required: true },
  },
  { timestamps: true },
);
cardStatementSchema.index({ userId: 1, hash: 1 }, { unique: true });

export const CardStatement = model('CardStatement', cardStatementSchema);
