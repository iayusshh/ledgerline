import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.ts';
import { CardStatement } from '../src/models/cardStatement.ts';
import { Transaction } from '../src/models/transaction.ts';

const app = createApp({ JWT_SECRET: 'x'.repeat(32), CLIENT_ORIGIN: 'http://localhost:5173', NODE_ENV: 'test' });
let mem: MongoMemoryServer;

beforeAll(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri('accounts'));
  await mongoose.connection.syncIndexes();
});
afterAll(async () => {
  await mongoose.disconnect();
  await mem.stop();
});
beforeEach(async () => {
  await Promise.all(Object.values(mongoose.connection.collections).map((c) => c.deleteMany({})));
});

async function signUp(email = 'asha@example.com') {
  const res = await request(app).post('/api/auth/register').send({ name: 'Asha', email, password: 'correct-horse' });
  return { h: { Authorization: `Bearer ${res.body.token}` }, userId: res.body.user.id as string };
}

const ist = (local: string) => new Date(`${local}+05:30`);
const tx = (userId: string, fields: Record<string, unknown>) =>
  Transaction.create({ userId, direction: 'debit', mode: 'upi', merchant: 'Shop', merchantKey: 'shop', amountPaise: 10000, ...fields });
const statement = (userId: string, fields: Record<string, unknown>) =>
  CardStatement.create({ userId, hash: String(Math.random()), totalDuePaise: null, minDuePaise: null, dueDate: null, ...fields });
const accounts = async (h: Record<string, string>) => {
  const res = await request(app).get('/api/accounts').set(h);
  expect(res.status).toBe(200);
  return res.body;
};

const KOTAK_STATEMENT = [
  'From: Kotak Mahindra Bank <cardstatement@kotak.bank.in>',
  'To: asha@gmail.com',
  'Subject: Oct-2026 Statement for League Credit Card X2718',
  'Date: Sun, 18 Oct 2026 10:00:00 +0530',
  'Content-Type: text/plain; charset=utf-8',
  '',
  'Dear Customer,',
  'Total Amount Due (Rs.)',
  '2,904.40',
  'Minimum Amount Due (Rs.)',
  '150.00',
  'Payment Due Date',
  '06-Nov-2026',
  '',
].join('\r\n');

describe('card statement imports', () => {
  it('files a statement email under its card, once', async () => {
    const { h } = await signUp();
    const upload = () => request(app).post('/api/imports/emails').set(h)
      .attach('files', Buffer.from(KOTAK_STATEMENT), { filename: 'statement.eml', contentType: 'message/rfc822' });
    const first = await upload();
    expect(first.body.results[0]).toEqual({ name: 'statement.eml', outcome: 'statement', message: 'Kotak Bank card ••2718, due 6 Nov 2026' });
    expect((await upload()).body.results[0]).toMatchObject({ outcome: 'duplicate' });
    expect((await request(app).get('/api/transactions').set(h)).body.transactions).toEqual([]);

    const [card] = (await accounts(h)).cards;
    expect(card).toEqual({
      bank: 'Kotak Bank',
      digits: '2718',
      latestStatement: {
        statementDate: ist('2026-10-18T00:00:00').toISOString(), // the email's date, at IST midnight
        periodStart: null,
        totalDuePaise: 290440,
        minDuePaise: 15000,
        dueDate: ist('2026-11-06T00:00:00').toISOString(),
      },
      cycle: { since: ist('2026-10-19T00:00:00').toISOString(), spentPaise: 0, creditsPaise: 0 },
    });
  });

  it('does not read a pasted statement as a spend', async () => {
    const { h } = await signUp();
    const text = KOTAK_STATEMENT.split('\r\n\r\n')[1];
    const res = await request(app).post('/api/imports/text').set(h).send({ text });
    expect(res.body.results[0].outcome).toBe('failed');
  });
});

describe('GET /api/accounts', () => {
  it("gives each bank account the newest alert's balance", async () => {
    const { h, userId } = await signUp();
    await tx(userId, { bank: 'HDFC Bank', accountLast4: '1234', occurredAt: ist('2026-12-01T10:00:00'), balancePaise: 500000 });
    await tx(userId, { bank: 'HDFC Bank', accountLast4: '1234', occurredAt: ist('2026-12-05T10:00:00'), balancePaise: 300000 });
    await tx(userId, { bank: 'HDFC Bank', accountLast4: '1234', occurredAt: ist('2026-12-08T10:00:00'), balancePaise: null });
    await tx(userId, { bank: 'SBI', accountLast4: '5678', occurredAt: ist('2026-11-02T10:00:00') });
    await tx(userId, { bank: 'SBI', accountLast4: null, occurredAt: ist('2026-12-09T10:00:00') }); // no account named
    await tx(userId, { bank: 'Axis Bank', accountLast4: '9942', mode: 'credit_card', occurredAt: ist('2026-12-09T10:00:00') });

    expect((await accounts(h)).accounts).toEqual([
      {
        bank: 'HDFC Bank', last4: '1234', balancePaise: 300000,
        balanceAt: ist('2026-12-05T10:00:00').toISOString(), lastActivityAt: ist('2026-12-08T10:00:00').toISOString(),
      },
      { bank: 'SBI', last4: '5678', balancePaise: null, balanceAt: null, lastActivityAt: ist('2026-11-02T10:00:00').toISOString() },
    ]);
  });

  it('keeps a card bill paid from a bank account with that account, not as a card', async () => {
    // "debited from A/c XX9999 towards HDFC Bank Credit Card" reads as credit_card mode with the account's digits
    const { h, userId } = await signUp();
    await tx(userId, {
      bank: 'HDFC Bank', accountLast4: '9999', mode: 'credit_card', category: 'Card repayment', merchant: 'Credit card payment',
      amountPaise: 500000, balancePaise: 1200000, occurredAt: ist('2026-12-10T10:00:00'),
    });
    const body = await accounts(h);
    expect(body.cards).toEqual([]);
    expect(body.accounts).toMatchObject([{ last4: '9999', balancePaise: 1200000 }]);
  });

  it('lists a debit card only when its alert printed a balance', async () => {
    const { h, userId } = await signUp();
    await tx(userId, { bank: 'HDFC Bank', accountLast4: '1234', balancePaise: 50000, occurredAt: ist('2026-12-01T10:00:00') });
    await tx(userId, { bank: 'HDFC Bank', accountLast4: '5678', mode: 'debit_card', occurredAt: ist('2026-12-02T10:00:00') });
    expect((await accounts(h)).accounts.map((a: { last4: string }) => a.last4)).toEqual(['1234']);
    await tx(userId, { bank: 'HDFC Bank', accountLast4: '5678', mode: 'debit_card', balancePaise: 7000, occurredAt: ist('2026-12-03T10:00:00') });
    expect((await accounts(h)).accounts.map((a: { last4: string }) => a.last4)).toEqual(['5678', '1234']);
  });

  it('runs a card cycle from the day after its latest statement, at full amounts', async () => {
    const { h, userId } = await signUp();
    const card = { bank: 'Axis Bank', accountLast4: '9942', mode: 'credit_card' };
    await statement(userId, { bank: 'Axis Bank', cardHint: '42', statementDate: ist('2026-10-20T00:00:00') });
    await statement(userId, { bank: 'Axis Bank', cardHint: '42', statementDate: ist('2026-11-20T00:00:00'), totalDuePaise: 481075, minDuePaise: 25000, dueDate: ist('2026-12-08T00:00:00') });
    await tx(userId, { ...card, amountPaise: 99900, occurredAt: ist('2026-11-20T23:50:00') }); // last cycle
    await tx(userId, { ...card, amountPaise: 20000, occurredAt: ist('2026-11-21T00:10:00') });
    await tx(userId, { ...card, amountPaise: 90000, sharePaise: 30000, occurredAt: ist('2026-12-02T12:00:00') }); // split
    await tx(userId, { ...card, amountPaise: 481075, direction: 'credit', occurredAt: ist('2026-12-03T09:00:00') }); // bill paid

    const { cards } = await accounts(h);
    expect(cards).toEqual([{
      bank: 'Axis Bank',
      digits: '9942',
      latestStatement: expect.objectContaining({ statementDate: ist('2026-11-20T00:00:00').toISOString(), totalDuePaise: 481075, dueDate: ist('2026-12-08T00:00:00').toISOString() }),
      cycle: { since: ist('2026-11-21T00:00:00').toISOString(), spentPaise: 110000, creditsPaise: 481075 },
    }]);
  });

  it('starts the cycle on the 1st of this month when the card has no statement', async () => {
    const { h, userId } = await signUp();
    const now = new Date(Date.now() + 330 * 60_000);
    const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1) - 330 * 60_000);
    const card = { bank: 'ICICI Bank', accountLast4: '7310', mode: 'credit_card' };
    await tx(userId, { ...card, amountPaise: 50000, occurredAt: new Date(monthStart.getTime() - 60_000) });
    await tx(userId, { ...card, amountPaise: 12500, occurredAt: new Date(monthStart.getTime() + 60_000) });

    expect((await accounts(h)).cards).toEqual([
      { bank: 'ICICI Bank', digits: '7310', latestStatement: null, cycle: { since: monthStart.toISOString(), spentPaise: 12500, creditsPaise: 0 } },
    ]);
  });

  it('matches a 2-digit statement hint to the same bank only, and keeps a statement with no alerts as its own card', async () => {
    const { h, userId } = await signUp();
    await tx(userId, { bank: 'HDFC Bank', accountLast4: '5557', mode: 'credit_card', occurredAt: ist('2026-11-10T10:00:00') });
    await tx(userId, { bank: 'ICICI Bank', accountLast4: '1157', mode: 'credit_card', occurredAt: ist('2026-11-09T10:00:00') });
    await statement(userId, { bank: 'HDFC Bank', cardHint: '57', statementDate: ist('2026-11-03T00:00:00') });
    await statement(userId, { bank: 'SBI', cardHint: '63', statementDate: ist('2026-11-01T00:00:00'), totalDuePaise: 1837700 });

    const { cards } = await accounts(h);
    expect(cards.map((c: { bank: string; digits: string; latestStatement: unknown }) => [c.bank, c.digits, c.latestStatement !== null])).toEqual([
      ['HDFC Bank', '5557', true],
      ['ICICI Bank', '1157', false],
      ['SBI', '63', true],
    ]);
    expect(cards[2].cycle).toEqual({ since: ist('2026-11-02T00:00:00').toISOString(), spentPaise: 0, creditsPaise: 0 });
  });

  it("never shows another user's accounts, cards or statements", async () => {
    const asha = await signUp();
    const ravi = await signUp('ravi@example.com');
    await tx(asha.userId, { bank: 'HDFC Bank', accountLast4: '1234', occurredAt: ist('2026-12-01T10:00:00'), balancePaise: 500000 });
    await tx(asha.userId, { bank: 'Axis Bank', accountLast4: '9942', mode: 'credit_card', occurredAt: ist('2026-12-01T10:00:00') });
    await statement(asha.userId, { bank: 'Axis Bank', cardHint: '42', statementDate: ist('2026-11-20T00:00:00') });

    expect(await accounts(ravi.h)).toEqual({ accounts: [], cards: [] });
    expect((await request(app).get('/api/accounts')).status).toBe(401);
  });
});
