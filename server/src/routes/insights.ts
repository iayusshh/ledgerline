import { Router } from 'express';
import { z } from 'zod';
import { CATEGORIES } from '@ledgerline/shared';
import { HttpError } from '../lib/errors.ts';
import { Budget } from '../models/budget.ts';
import { monthSummary, recurringFor } from '../services/insights.ts';
import { MONTH } from './transactions.ts';

const budgetBody = z.object({
  category: z.enum(CATEGORIES),
  limit: z.number().positive().max(10_000_000), // ₹
});

export function insightsRouter(): Router {
  const router = Router();

  router.get('/summary', async (req, res) => {
    const { month } = z.object({ month: MONTH }).parse(req.query);
    res.json(await monthSummary(req.userId, month));
  });

  router.get('/recurring', async (req, res) => {
    res.json({ recurring: await recurringFor(req.userId) });
  });

  router.get('/budgets', async (req, res) => {
    const budgets = await Budget.find({ userId: req.userId }).sort({ category: 1 }).lean();
    res.json({ budgets: budgets.map((b) => ({ category: b.category, limitPaise: b.limitPaise })) });
  });

  // PUT = upsert: one budget per category.
  router.put('/budgets', async (req, res) => {
    const { category, limit } = budgetBody.parse(req.body);
    const limitPaise = Math.round(limit * 100);
    await Budget.updateOne({ userId: req.userId, category }, { limitPaise }, { upsert: true, runValidators: true });
    res.json({ budget: { category, limitPaise } });
  });

  router.delete('/budgets/:category', async (req, res) => {
    const category = z.enum(CATEGORIES).parse(req.params.category);
    const result = await Budget.deleteOne({ userId: req.userId, category });
    if (result.deletedCount === 0) throw new HttpError(404, 'No budget for this category');
    res.status(204).end();
  });

  return router;
}
