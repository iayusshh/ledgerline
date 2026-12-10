import { Schema, model } from 'mongoose';
import { CATEGORIES } from '@ledgerline/shared';

// Created when a user re-categorises a transaction: "swiggy" -> Food. Future imports from the
// same merchant land in that category, so the app learns from corrections.
const merchantRuleSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    merchantKey: { type: String, required: true },
    category: { type: String, enum: CATEGORIES, required: true },
  },
  { timestamps: true },
);
merchantRuleSchema.index({ userId: 1, merchantKey: 1 }, { unique: true });

export const MerchantRule = model('MerchantRule', merchantRuleSchema);
