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
      profileId: null,
      paidSinceStatementPaise: 0,
      lastPayment: null,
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
  it("tracks each bank account's balance from the newest alert that printed one", async () => {
    const { h, userId } = await signUp();
    await tx(userId, { bank: 'HDFC Bank', accountLast4: '1234', occurredAt: ist('2026-12-01T10:00:00'), balancePaise: 500000 });
    await tx(userId, { bank: 'HDFC Bank', accountLast4: '1234', occurredAt: ist('2026-12-05T10:00:00'), balancePaise: 300000 });
    await tx(userId, { bank: 'HDFC Bank', accountLast4: '1234', occurredAt: ist('2026-12-08T10:00:00'), balancePaise: null });
    await tx(userId, { bank: 'SBI', accountLast4: '5678', occurredAt: ist('2026-11-02T10:00:00') });
    await tx(userId, { bank: 'SBI', accountLast4: null, occurredAt: ist('2026-12-09T10:00:00') }); // no account named
    await tx(userId, { bank: 'Axis Bank', accountLast4: '9942', mode: 'credit_card', occurredAt: ist('2026-12-09T10:00:00') });

    expect((await accounts(h)).accounts).toEqual([
      {
        profileId: null, bank: 'HDFC Bank', last4: '1234', balancePaise: 290000, // ₹100 spent after the ₹3,000 alert
        balanceAt: ist('2026-12-08T10:00:00').toISOString(), lastActivityAt: ist('2026-12-08T10:00:00').toISOString(),
      },
      { profileId: null, bank: 'SBI', last4: '5678', balancePaise: null, balanceAt: null, lastActivityAt: ist('2026-11-02T10:00:00').toISOString() },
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
    await tx(userId, { ...card, amountPaise: 481075, direction: 'credit', category: 'Card repayment', occurredAt: ist('2026-12-03T09:00:00') }); // bill paid

    const { cards } = await accounts(h);
    expect(cards).toEqual([{
      bank: 'Axis Bank',
      digits: '9942',
      latestStatement: expect.objectContaining({ statementDate: ist('2026-11-20T00:00:00').toISOString(), totalDuePaise: 481075, dueDate: ist('2026-12-08T00:00:00').toISOString() }),
      cycle: { since: ist('2026-11-21T00:00:00').toISOString(), spentPaise: 110000, creditsPaise: 481075 },
      profileId: null,
      paidSinceStatementPaise: 481075,
      lastPayment: { amountPaise: 481075, paidAt: ist('2026-12-03T09:00:00').toISOString() },
    }]);
  });

  it('starts the cycle on the 1st of this month when the card has no statement', async () => {
    const { h, userId } = await signUp();
    const now = new Date(Date.now() + 330 * 60_000);
    const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1) - 330 * 60_000);
    const card = { bank: 'ICICI Bank', accountLast4: '7302', mode: 'credit_card' };
    await tx(userId, { ...card, amountPaise: 50000, occurredAt: new Date(monthStart.getTime() - 60_000) });
    await tx(userId, { ...card, amountPaise: 12500, occurredAt: new Date(monthStart.getTime() + 60_000) });

    expect((await accounts(h)).cards).toEqual([
      {
        bank: 'ICICI Bank', digits: '7302', latestStatement: null, cycle: { since: monthStart.toISOString(), spentPaise: 12500, creditsPaise: 0 },
        profileId: null, paidSinceStatementPaise: 0, lastPayment: null,
      },
    ]);
  });

  it('matches a 2-digit statement hint to the same bank only, and keeps a statement with no alerts as its own card', async () => {
    const { h, userId } = await signUp();
    await tx(userId, { bank: 'HDFC Bank', accountLast4: '5557', mode: 'credit_card', occurredAt: ist('2026-11-10T10:00:00') });
    await tx(userId, { bank: 'ICICI Bank', accountLast4: '1157', mode: 'credit_card', occurredAt: ist('2026-11-09T10:00:00') });
    await statement(userId, { bank: 'HDFC Bank', cardHint: '57', statementDate: ist('2026-11-03T00:00:00') });
    await statement(userId, { bank: 'SBI', cardHint: '27', statementDate: ist('2026-11-01T00:00:00'), totalDuePaise: 1724000 });

    const { cards } = await accounts(h);
    expect(cards.map((c: { bank: string; digits: string; latestStatement: unknown }) => [c.bank, c.digits, c.latestStatement !== null])).toEqual([
      ['HDFC Bank', '5557', true],
      ['ICICI Bank', '1157', false],
      ['SBI', '27', true],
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

const saveProfile = (h: Record<string, string>, accounts: unknown[]) => request(app).put('/api/profile/accounts').set(h).send({ accounts });

describe('profile accounts', () => {
  it('works for a user saved before Profile existed (no accounts field)', async () => {
    const { h, userId } = await signUp();
    await mongoose.connection.collection('users').updateOne({ _id: new mongoose.Types.ObjectId(userId) }, { $unset: { accounts: '' } });
    const profile = await request(app).get('/api/profile').set(h);
    expect(profile.status).toBe(200);
    expect(profile.body.accounts).toEqual([]);
    // ingest looks the user's accounts up when an alert names the other side's last 4
    const text = 'Rs.500.00 debited from A/c XX1234 to A/c XX5678 on 10-12-26. UPI Ref 434512345678. HDFC Bank';
    const [result] = (await request(app).post('/api/imports/text').set(h).send({ text })).body.results;
    expect(result.outcome).toBe('created');
  });

  it('lists the banks alerts report and validates what is saved', async () => {
    const { h } = await signUp();
    const profile = (await request(app).get('/api/profile').set(h)).body;
    expect(profile.accounts).toEqual([]);
    expect(profile.banks).toEqual(expect.arrayContaining(['HDFC Bank', 'Indian Bank', 'SBI']));

    const bad = await saveProfile(h, [
      { kind: 'bank', bank: 'HDFC', last4: '1234' },
      { kind: 'card', bank: 'Axis Bank', last4: '99', balance: null },
      { kind: 'card', bank: 'Axis Bank', last4: '9942', balance: 100 },
    ]);
    expect(bad.status).toBe(400);
    expect(bad.body.details.map((d: { path: string }) => d.path).sort()).toEqual(['accounts.0.bank', 'accounts.1.last4', 'accounts.2.balance']);
    const dup = await saveProfile(h, [{ kind: 'bank', bank: 'SBI', last4: '1234' }, { kind: 'bank', bank: 'SBI', last4: '1234' }]);
    expect(dup.body.details).toEqual([{ path: 'accounts.1.last4', message: 'Already in the list' }]);
    expect((await request(app).put('/api/profile/accounts').send({ accounts: [] })).status).toBe(401);
  });

  it("keeps a balance's anchor time until the balance changes", async () => {
    const { h } = await signUp();
    const [saved] = (await saveProfile(h, [{ kind: 'bank', bank: 'HDFC Bank', last4: '1234', balance: 25000.5 }])).body.accounts;
    expect(saved).toMatchObject({ kind: 'bank', bank: 'HDFC Bank', last4: '1234', balancePaise: 2500050 });

    const [kept] = (await saveProfile(h, [{ id: saved.id, kind: 'bank', bank: 'HDFC Bank', last4: '1234', balance: 25000.5 }])).body.accounts;
    expect(kept).toEqual(saved);
    await new Promise((r) => setTimeout(r, 5));
    const [moved] = (await saveProfile(h, [{ id: saved.id, kind: 'bank', bank: 'HDFC Bank', last4: '1234', balance: 100 }])).body.accounts;
    expect(moved.id).toBe(saved.id);
    expect(moved.balanceAt > saved.balanceAt).toBe(true);
  });

  it('lists only registered accounts and tracks the typed balance until a newer alert prints one', async () => {
    const { h, userId } = await signUp();
    await tx(userId, { bank: 'Indian Bank', accountLast4: '9517', occurredAt: ist('2026-12-01T10:00:00'), balancePaise: 999999 }); // before the typed balance
    await tx(userId, { bank: 'HDFC Bank', accountLast4: '4321', occurredAt: ist('2026-12-01T10:00:00') }); // a beneficiary's digits
    const [mine] = (await saveProfile(h, [{ kind: 'bank', bank: 'Indian Bank', last4: '9517', balance: 150000 }])).body.accounts;
    const later = new Date(Date.parse(mine.balanceAt) + 60_000);
    await tx(userId, { bank: null, accountLast4: '9517', amountPaise: 2500000, occurredAt: later }); // no bank named: digits decide
    await tx(userId, { bank: 'Indian Bank', accountLast4: '9517', direction: 'credit', amountPaise: 500000, occurredAt: new Date(later.getTime() + 1000) });

    expect((await accounts(h)).accounts).toEqual([{
      profileId: mine.id, bank: 'Indian Bank', last4: '9517',
      balancePaise: 15000000 - 2500000 + 500000, balanceAt: new Date(later.getTime() + 1000).toISOString(),
      lastActivityAt: new Date(later.getTime() + 1000).toISOString(),
    }]);

    await tx(userId, { bank: 'Indian Bank', accountLast4: '9517', amountPaise: 100, balancePaise: 7777700, occurredAt: new Date(later.getTime() + 2000) });
    expect((await accounts(h)).accounts[0].balancePaise).toBe(7777700);
  });

  it("shows a registered card's last bill and when it was paid from a bank account", async () => {
    const { h, userId } = await signUp();
    await saveProfile(h, [{ kind: 'card', bank: 'Axis Bank', last4: '9942' }, { kind: 'card', bank: 'Kotak Bank', last4: '2718' }]);
    await tx(userId, { bank: 'Axis Bank', accountLast4: '7777', mode: 'credit_card', occurredAt: ist('2026-12-01T10:00:00') }); // not registered
    await statement(userId, { bank: 'Axis Bank', cardHint: '42', statementDate: ist('2026-11-20T00:00:00'), totalDuePaise: 481075, dueDate: ist('2026-12-08T00:00:00') });
    const repay = { bank: 'HDFC Bank', accountLast4: '1234', category: 'Card repayment', mode: 'netbanking' };
    await tx(userId, { ...repay, merchant: 'A/c ••9942', amountPaise: 300000, occurredAt: ist('2026-12-02T10:00:00') }); // names the digits
    await tx(userId, { ...repay, merchant: 'CRED', amountPaise: 181075, occurredAt: ist('2026-12-05T10:00:00') }); // doesn't
    await tx(userId, { ...repay, merchant: 'CRED', amountPaise: 481075, occurredAt: ist('2026-11-01T10:00:00') }); // the bill before

    const { cards } = await accounts(h);
    expect(cards.map((c: { digits: string }) => c.digits)).toEqual(['9942', '2718']);
    expect(cards[0]).toMatchObject({
      paidSinceStatementPaise: 300000,
      lastPayment: { amountPaise: 300000, paidAt: ist('2026-12-02T10:00:00').toISOString() },
    });
    expect(cards[1]).toMatchObject({ latestStatement: null, paidSinceStatementPaise: 0, lastPayment: null });
  });

  it('marks a transfer to a registered account as a self transfer', async () => {
    const { h } = await signUp();
    await saveProfile(h, [{ kind: 'bank', bank: 'SBI', last4: '4466' }]);
    const text = 'Rs.5000.00 debited from A/c XX1234 on 05-12-26 and credited to A/c XX4466 via IMPS. Ref 534912345678.';
    const [result] = (await request(app).post('/api/imports/text').set(h).send({ text })).body.results;
    expect(result.transaction).toMatchObject({ category: 'Self transfer' });
  });
});

describe('profile accounts: audit cases', () => {
  it('counts a date-only alert imported after the typed balance, on the same day', async () => {
    const { h, userId } = await signUp();
    const [mine] = (await saveProfile(h, [{ kind: 'bank', bank: 'SBI', last4: '1111', balance: 1000 }])).body.accounts;
    const ist = new Date(Date.parse(mine.balanceAt) + 330 * 60_000);
    const istMidnightToday = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate()) - 330 * 60_000);
    await tx(userId, { bank: 'SBI', accountLast4: '1111', amountPaise: 20000, occurredAt: istMidnightToday }); // "on 12-12-26", no time
    expect((await accounts(h)).accounts[0].balancePaise).toBe(80000);
  });

  it('files a bill paid to a registered card as a card repayment, not a self transfer', async () => {
    const { h } = await signUp();
    await saveProfile(h, [{ kind: 'card', bank: 'HDFC Bank', last4: '4321' }]);
    const text = 'Rs.5000.00 debited from A/c XX1234 on 05-12-26 and credited to A/c XX4321 via NEFT towards credit card bill. Ref 534912345678.';
    const [result] = (await request(app).post('/api/imports/text').set(h).send({ text })).body.results;
    expect(result.transaction.category).not.toBe('Self transfer');
  });

  it('counts a bank-side payment named only by issuer for a card only when that issuer has one card', async () => {
    const { h, userId } = await signUp();
    await saveProfile(h, [{ kind: 'card', bank: 'HDFC Bank', last4: '1111' }, { kind: 'card', bank: 'HDFC Bank', last4: '2222' }]);
    const repay = { bank: 'SBI', accountLast4: '9999', category: 'Card repayment', mode: 'netbanking' };
    await tx(userId, { ...repay, merchant: 'HDFC Bank Credit Card', amountPaise: 50000, occurredAt: ist('2026-12-02T10:00:00') });
    await tx(userId, { ...repay, merchant: 'Card ••2222', amountPaise: 70000, occurredAt: ist('2026-12-03T10:00:00') });
    const { cards } = await accounts(h);
    expect(cards.map((c: { lastPayment: unknown }) => c.lastPayment)).toEqual([
      null,
      { amountPaise: 70000, paidAt: ist('2026-12-03T10:00:00').toISOString() },
    ]);
  });

  it('counts a payment on the statement date towards the previous bill', async () => {
    const { h, userId } = await signUp();
    await saveProfile(h, [{ kind: 'card', bank: 'Axis Bank', last4: '9942' }]);
    await statement(userId, { bank: 'Axis Bank', cardHint: '42', statementDate: ist('2026-11-20T00:00:00'), totalDuePaise: 100000 });
    const card = { bank: 'Axis Bank', accountLast4: '9942', mode: 'credit_card', direction: 'credit', category: 'Card repayment' };
    await tx(userId, { ...card, amountPaise: 90000, occurredAt: ist('2026-11-20T15:00:00') });
    expect((await accounts(h)).cards[0].paidSinceStatementPaise).toBe(0);
  });

  it('rejects the same id twice', async () => {
    const { h } = await signUp();
    const [a] = (await saveProfile(h, [{ kind: 'bank', bank: 'SBI', last4: '1111' }])).body.accounts;
    const res = await saveProfile(h, [{ id: a.id, kind: 'bank', bank: 'SBI', last4: '1111' }, { id: a.id, kind: 'bank', bank: 'SBI', last4: '2222' }]);
    expect(res.status).toBe(400);
    expect(res.body.details).toEqual([{ path: 'accounts.1.id', message: 'Listed twice' }]);
  });
});

describe('profile accounts: re-audit cases', () => {
  it("dates a date-only email alert at the email's send time that day", async () => {
    const { h } = await signUp();
    const eml = [
      'From: HDFC Bank InstaAlerts <alerts@hdfcbank.net>', 'Subject: UPI txn', 'Date: Sat, 05 Dec 2026 14:07:00 +0530',
      'Content-Type: text/plain; charset=utf-8', '',
      'Rs.250.00 has been debited from account 4321 to VPA chai.point@okaxis CHAI POINT on 05-12-26. Your UPI transaction reference number is 534812349876.', '',
    ].join('\r\n');
    const res = await request(app).post('/api/imports/emails').set(h).attach('files', Buffer.from(eml), 'a.eml');
    expect(res.body.results[0].transaction.occurredAt).toBe(ist('2026-12-05T14:07:00').toISOString());
  });

  it("doesn't take a card's own alert digits as one of your accounts", async () => {
    const { h, userId } = await signUp();
    await tx(userId, { bank: 'HDFC Bank', accountLast4: '4321', mode: 'credit_card', occurredAt: ist('2026-12-01T10:00:00') });
    const text = 'Rs.5000.00 debited from A/c XX1234 on 05-12-26 and credited to A/c XX4321 via NEFT. Ref 534912345678.';
    const [result] = (await request(app).post('/api/imports/text').set(h).send({ text })).body.results;
    expect(result.transaction.category).not.toBe('Self transfer');
  });
});
