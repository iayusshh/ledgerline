import { Schema, model } from 'mongoose';
import { CATEGORIES } from '@ledgerline/shared';

const budgetSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    category: { type: String, enum: CATEGORIES, required: true },
    limitPaise: { type: Number, required: true, min: 100, validate: Number.isInteger },
  },
  { timestamps: true },
);
budgetSchema.index({ userId: 1, category: 1 }, { unique: true });

export const Budget = model('Budget', budgetSchema);
