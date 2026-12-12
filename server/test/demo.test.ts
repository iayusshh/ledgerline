import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import express from 'express';
import { createApp } from '../src/app.ts';
import { errorHandler } from '../src/lib/errors.ts';
import { authRouter } from '../src/routes/auth.ts';
import { signToken } from '../src/middleware/auth.ts';
import { Transaction } from '../src/models/transaction.ts';
import { User } from '../src/models/user.ts';
import { createDemoUser, demoLedger, sweepDemos } from '../src/services/demo.ts';

const app = createApp({ JWT_SECRET: 'x'.repeat(32), CLIENT_ORIGIN: 'http://localhost:5173', NODE_ENV: 'test' });
let mem: MongoMemoryServer;

beforeAll(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri('demo'));
  await mongoose.connection.syncIndexes();
});
afterAll(async () => {
  await mongoose.disconnect();
  await mem.stop();
});
beforeEach(async () => {
  await Promise.all(Object.values(mongoose.connection.collections).map((c) => c.deleteMany({})));
});

const startDemo = async () => {
  const res = await request(app).post('/api/auth/demo');
  expect(res.status).toBe(201);
  return { h: { Authorization: `Bearer ${res.body.token}` }, user: res.body.user };
};

describe('demo ledger (pure)', () => {
  // The first minutes of a month, mid-month, and the last day of a 31-day month.
  for (const iso of ['2026-12-01T00:20:00+05:30', '2026-12-15T12:00:00+05:30', '2027-01-31T22:00:00+05:30', '2026-03-03T08:00:00+05:30']) {
    it(`is consistent as of ${iso}`, () => {
      const now = new Date(iso);
      const { rows, statements, budgets } = demoLedger(now);
      expect(rows.length).toBeGreaterThan(120);
      expect(rows.every((r) => r.occurredAt < now && Number.isInteger(r.amountPaise) && r.amountPaise > 0)).toBe(true);
      const utrs = rows.flatMap((r) => (r.utr ? [r.utr] : []));
      expect(new Set(utrs).size).toBe(utrs.length);
      expect(utrs.every((u) => /^\d{12}$/.test(u))).toBe(true);
      expect(statements.every((s) => s.statementDate < now && s.totalDuePaise > 0)).toBe(true);
      expect(demoLedger(now)).toEqual({ rows, statements, budgets }); // same every time
      const local = new Date(now.getTime() + 330 * 60_000);
      if (local.getUTCDate() >= 3) {
        const monthStart = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), 1) - 330 * 60_000;
        const ratio = (category: string) => rows
          .filter((r) => r.category === category && r.direction === 'debit' && r.occurredAt.getTime() >= monthStart)
          .reduce((sum, r) => sum + r.amountPaise, 0) / budgets.find((b) => b.category === category)!.limitPaise;
        expect(ratio('Food')).toBeLessThan(0.8);
        expect(ratio('Shopping')).toBeGreaterThanOrEqual(0.8);
        expect(ratio('Shopping')).toBeLessThan(1);
        expect(ratio('Entertainment')).toBeGreaterThanOrEqual(1);
      }
    });
  }
});

describe('POST /api/auth/demo', () => {
  it('signs into a fresh, seeded demo that fills every screen', async () => {
    const { h, user } = await startDemo();
    expect(user).toMatchObject({ name: 'Asha Rao', demo: true });

    const all = (await request(app).get('/api/transactions').set(h)).body;
    expect(all.transactions.length).toBeGreaterThan(120);
    expect(all.transactions.filter((t: { needsReview: boolean }) => t.needsReview).length).toBeGreaterThanOrEqual(2);
    expect(all.transactions.some((t: { sources: string[] }) => t.sources.length === 2)).toBe(true); // email + screenshot merged
    expect(all.transactions.some((t: { foreignCurrency: string | null }) => t.foreignCurrency === 'USD')).toBe(true);

    const trends = (await request(app).get('/api/trends').set(h)).body;
    expect(trends.months.slice(0, 5).every((m: { spentPaise: number }) => m.spentPaise > 0)).toBe(true);

    const { recurring } = (await request(app).get('/api/recurring').set(h)).body;
    expect(recurring.map((r: { merchant: string }) => r.merchant)).toEqual(expect.arrayContaining(['Netflix', 'Spotify']));
    expect(recurring.map((r: { merchant: string }) => r.merchant)).not.toEqual(expect.arrayContaining(['Swiggy'])); // everyday spends aren't bills

    const { accounts, cards } = (await request(app).get('/api/accounts').set(h)).body;
    expect(accounts.map((a: { last4: string; profileId: string | null; balancePaise: number | null }) => [a.last4, a.profileId !== null, a.balancePaise !== null]))
      .toEqual([['4821', true, true], ['0937', true, true]]);
    expect(cards.map((c: { digits: string }) => c.digits)).toEqual(['4417', '9942']);
    for (const card of cards) {
      expect(card.latestStatement.totalDuePaise).toBeGreaterThan(0);
      expect(card.lastPayment).not.toBeNull();
    }

    const local = new Date(Date.now() + 330 * 60_000);
    const month = local.toISOString().slice(0, 7);
    const { budgets, repaidPaise } = (await request(app).get(`/api/summary?month=${month}`).set(h)).body;
    expect(budgets.map((b: { category: string }) => b.category).sort()).toEqual(['Entertainment', 'Food', 'Shopping']);
    if (local.getUTCDate() >= 3) { // by then every budgeted category has a spend this month
      expect(Object.fromEntries(budgets.map((b: { category: string; status: string }) => [b.category, b.status])))
        .toEqual({ Food: 'ok', Shopping: 'warn', Entertainment: 'over' });
    }
    expect(repaidPaise).toBeGreaterThanOrEqual(0);
  });

  it('gives every visitor their own copy', async () => {
    const a = await startDemo();
    const b = await startDemo();
    const [first] = (await request(app).get('/api/transactions').set(a.h)).body.transactions;
    await request(app).delete(`/api/transactions/${first.id}`).set(a.h).expect(204);
    expect((await request(app).get(`/api/transactions`).set(b.h)).body.transactions.length)
      .toBe((await request(app).get(`/api/transactions`).set(a.h)).body.transactions.length + 1);
  });

  it('keeps Gmail out of the demo', async () => {
    const { h } = await startDemo();
    const res = await request(app).post('/api/gmail/connect').set(h);
    expect(res.status).toBe(403);
    expect(res.body.error).toMatch(/demo/);
  });
});

describe('ending a demo', () => {
  it('deletes the demo and its data on sign-out, and refuses for a real account', async () => {
    const { h } = await startDemo();
    await request(app).delete('/api/auth/demo').set(h).expect(204);
    expect(await User.countDocuments()).toBe(0);
    expect(await Transaction.countDocuments()).toBe(0);
    expect((await request(app).get('/api/auth/me').set(h)).status).toBe(401);

    const real = await request(app).post('/api/auth/register').send({ name: 'Ravi', email: 'ravi@example.com', password: 'correct-horse' });
    expect(real.body.user.demo).toBe(false);
    expect((await request(app).delete('/api/auth/demo').set({ Authorization: `Bearer ${real.body.token}` })).status).toBe(403);
  });

  it('turns away a deleted or expired demo\'s token, so it can\'t write rows nothing would clean up', async () => {
    const { h } = await startDemo();
    await request(app).delete('/api/auth/demo').set(h).expect(204);
    expect((await request(app).post('/api/transactions').set(h).send({ amount: 100, direction: 'debit', merchant: 'X', occurredAt: new Date().toISOString() })).status).toBe(401);
    expect((await request(app).put('/api/budgets').set(h).send({ budgets: [] })).status).toBe(401);

    const old = await createDemoUser(new Date(Date.now() - 25 * 3_600_000)); // expired, not yet swept
    expect((await request(app).get('/api/transactions').set({ Authorization: `Bearer ${signToken(old._id.toString(), 'x'.repeat(32))}` })).status).toBe(401);
    expect(await Transaction.countDocuments({ userId: { $nin: [old._id] } })).toBe(0);
  });

  it('answers the 11th demo in an hour with a JSON error the app can show', async () => {
    const limited = express().use('/api/auth', authRouter('x'.repeat(32))).use(errorHandler);
    for (let i = 0; i < 10; i++) await request(limited).post('/api/auth/demo').expect(201);
    const res = await request(limited).post('/api/auth/demo');
    expect(res.status).toBe(429);
    expect(res.body.error).toMatch(/Too many demos/);
  });

  it('sweeps only demos past their 24 hours', async () => {
    const old = await createDemoUser(new Date(Date.now() - 25 * 3_600_000));
    const fresh = await createDemoUser();
    await request(app).post('/api/auth/register').send({ name: 'Ravi', email: 'ravi@example.com', password: 'correct-horse' });
    expect(await sweepDemos()).toBe(1);
    expect(await User.exists({ _id: old._id })).toBeNull();
    expect(await User.exists({ _id: fresh._id })).not.toBeNull();
    expect(await Transaction.countDocuments({ userId: old._id })).toBe(0);
    expect(await User.countDocuments()).toBe(2);
  });
});
