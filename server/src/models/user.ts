import { Schema, model } from 'mongoose';
import { ACCOUNT_KINDS } from '@ledgerline/shared';

// The accounts the user says are theirs (Profile). Embedded: a handful per user, always read with the user.
const accountSchema = new Schema({
  kind: { type: String, enum: ACCOUNT_KINDS, required: true },
  bank: { type: String, required: true },
  last4: { type: String, required: true, match: /^\d{4}$/ },
  balancePaise: { type: Number, default: null, validate: (v: number | null) => v === null || Number.isInteger(v) },
  balanceAt: { type: Date, default: null }, // when the balance was saved: tracking starts here
});

const userSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 80 },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true },
    accounts: { type: [accountSchema], default: [] },
    demoExpiresAt: { type: Date, default: null, index: true }, // a one-click demo user (services/demo.ts); null = real
  },
  { timestamps: true },
);

export const User = model('User', userSchema);
