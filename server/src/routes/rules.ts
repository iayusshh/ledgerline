import { Router } from 'express';
import { z } from 'zod';
import type { Category } from '@ledgerline/shared';
import { HttpError } from '../lib/errors.ts';
import { MerchantRule } from '../models/merchantRule.ts';
import { merchantKey } from '../parsers/extract.ts';

// What the user has taught the app by re-categorising transactions. Listing them makes the
// learning visible; deleting one forgets it for future imports and leaves past rows alone.
export function rulesRouter(): Router {
  const router = Router();

  router.get('/', async (req, res) => {
    // InferSchemaType does not carry the timestamps:true fields, so updatedAt is typed here.
    const rules = await MerchantRule.find({ userId: req.userId })
      .sort({ updatedAt: -1, _id: -1 }) // _id breaks ties: updatedAt is only millisecond-resolution
      .limit(500)
      .lean<{ merchantKey: string; category: Category; updatedAt: Date }[]>();
    res.json({
      rules: rules.map((r) => ({
        merchantKey: r.merchantKey,
        category: r.category,
        updatedAt: r.updatedAt.toISOString(),
      })),
    });
  });

  router.delete('/:merchantKey', async (req, res) => {
    const raw = z.string().trim().min(1).max(60).parse(req.params.merchantKey);
    const key = merchantKey(raw); // stored keys are normalised on write, so normalise the lookup too
    const result = await MerchantRule.deleteOne({ userId: req.userId, merchantKey: key });
    if (result.deletedCount === 0) throw new HttpError(404, 'Rule not found');
    res.status(204).end();
  });

  return router;
}
