import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app.ts';

const app = createApp({ JWT_SECRET: 'x'.repeat(32), CLIENT_ORIGIN: 'http://localhost:5173', NODE_ENV: 'test' });
let mem: MongoMemoryServer;

beforeAll(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri('test'));
  await mongoose.connection.syncIndexes(); // the UTR unique index must exist before the race tests
});
afterAll(async () => {
  await mongoose.disconnect();
  await mem.stop();
});
beforeEach(async () => {
  await Promise.all(Object.values(mongoose.connection.collections).map((c) => c.deleteMany({})));
});

async function signUp(email = 'asha@example.com', name = 'Asha') {
  const res = await request(app).post('/api/auth/register').send({ name, email, password: 'correct-horse' });
  expect(res.status).toBe(201);
  return { Authorization: `Bearer ${res.body.token}` };
}

const HDFC_UPI =
  'Dear Customer, Rs.412.00 has been debited from account **1234 to VPA swiggy@icici SWIGGY on 10-12-26. ' +
  'Your UPI transaction reference number is 434512345678. If you did not authorize this transaction, please report it. HDFC Bank';
const GPAY_RECEIPT = 'Paid to\nSwiggy\nswiggy@icici\n₹412\nCompleted\n10 Dec 2026, 8:32 pm\nUPI transaction ID\n434512345678\nFrom: HDFC Bank 1234';

describe('auth', () => {
  it('registers, logs in and returns the profile', async () => {
    await signUp();
    const login = await request(app).post('/api/auth/login').send({ email: 'ASHA@example.com', password: 'correct-horse' });
    expect(login.status).toBe(200);
    const me = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${login.body.token}`);
    expect(me.body.user).toMatchObject({ name: 'Asha', email: 'asha@example.com' });
    expect(me.body.user.passwordHash).toBeUndefined();
  });

  it('rejects bad input, duplicates and wrong passwords', async () => {
    const weak = await request(app).post('/api/auth/register').send({ name: 'A', email: 'not-an-email', password: '123' });
    expect(weak.status).toBe(400);
    expect(weak.body.details.map((d: { path: string }) => d.path)).toEqual(['email', 'password']);

    await signUp();
    expect((await request(app).post('/api/auth/register').send({ name: 'A', email: 'asha@example.com', password: 'whatever1' })).status).toBe(409);
    const wrong = await request(app).post('/api/auth/login').send({ email: 'asha@example.com', password: 'wrong-pass' });
    expect(wrong.status).toBe(401);
    expect(wrong.body.error).toBe('Incorrect email or password');
  });

  it('blocks protected routes without a valid token', async () => {
    expect((await request(app).get('/api/transactions')).status).toBe(401);
    expect((await request(app).get('/api/transactions').set('Authorization', 'Bearer nope')).status).toBe(401);
  });
});

describe('imports and de-duplication', () => {
  it('creates a transaction from a pasted bank alert', async () => {
    const h = await signUp();
    const res = await request(app).post('/api/imports/text').set(h).send({ text: HDFC_UPI });
    expect(res.body.results[0]).toMatchObject({
      outcome: 'created',
      transaction: { amountPaise: 41200, direction: 'debit', mode: 'upi', merchant: 'Swiggy', category: 'Food', bank: 'HDFC Bank', utr: '434512345678' },
    });
  });

  it('skips the exact same alert imported twice', async () => {
    const h = await signUp();
    await request(app).post('/api/imports/text').set(h).send({ text: HDFC_UPI });
    const again = await request(app).post('/api/imports/text').set(h).send({ text: HDFC_UPI });
    expect(again.body.results[0].outcome).toBe('duplicate');
    expect((await request(app).get('/api/transactions').set(h)).body.transactions).toHaveLength(1);
  });

  it('merges an email and a UPI receipt for the same payment via the UTR', async () => {
    const h = await signUp();
    await request(app).post('/api/imports/text').set(h).send({ text: HDFC_UPI });
    const res = await request(app).post('/api/imports/text').set(h).send({ text: GPAY_RECEIPT });
    expect(res.body.results[0].outcome).toBe('merged');
    const list = (await request(app).get('/api/transactions').set(h)).body.transactions;
    expect(list).toHaveLength(1);
  });

  it('stores the balance after the payment, and a merge keeps it when the newer source has none', async () => {
    const h = await signUp();
    const first = await request(app).post('/api/imports/text').set(h).send({ text: GPAY_RECEIPT });
    expect(first.body.results[0].transaction.balancePaise).toBeNull();
    const email = await request(app).post('/api/imports/text').set(h).send({ text: `${HDFC_UPI} Avl bal: INR 5,588.00` });
    expect(email.body.results[0]).toMatchObject({ outcome: 'merged', transaction: { amountPaise: 41200, balancePaise: 558800 } });
  });

  it('keeps one row when the same UTR is imported concurrently', async () => {
    const h = await signUp();
    await Promise.all([
      request(app).post('/api/imports/text').set(h).send({ text: HDFC_UPI }),
      request(app).post('/api/imports/text').set(h).send({ text: GPAY_RECEIPT }),
    ]);
    expect((await request(app).get('/api/transactions').set(h)).body.transactions).toHaveLength(1);
  });

  it('does not merge across users', async () => {
    const a = await signUp('a@example.com');
    const b = await signUp('b@example.com');
    await request(app).post('/api/imports/text').set(a).send({ text: HDFC_UPI });
    const res = await request(app).post('/api/imports/text').set(b).send({ text: HDFC_UPI });
    expect(res.body.results[0].outcome).toBe('created');
  });

  it('reports non-transaction text as failed instead of saving it', async () => {
    const h = await signUp();
    const res = await request(app).post('/api/imports/text').set(h).send({ text: 'Your OTP for login is 482913. Do not share it with anyone.' });
    expect(res.body.results[0].outcome).toBe('failed');
  });

  it('splits several pasted alerts separated by dashes', async () => {
    const h = await signUp();
    const card = 'Thank you for using your HDFC Bank Credit Card ending 9876 for Rs 2,199.00 at AMAZON on 09-12-2026 14:32:11.';
    const res = await request(app).post('/api/imports/text').set(h).send({ text: `${HDFC_UPI}\n---\n${card}` });
    expect(res.body.results.map((r: { outcome: string }) => r.outcome)).toEqual(['created', 'created']);
  });

  it('imports SMS pasted one per line as separate alerts', async () => {
    const h = await signUp();
    const sms = [
      'Sent Rs.412.00 From HDFC Bank A/C *1234 To SWIGGY On 08/12/26 Ref 434512345678',
      'ICICI Bank Acct XX567 debited for Rs 1,240.00 on 04-Dec-26; BIGBASKET credited. UPI:433212345678',
      'Rs.2199.00 spent on HDFC Bank Card x9876 at AMAZON on 2026-12-07',
    ];
    const res = await request(app).post('/api/imports/text').set(h).send({ text: sms.join('\n') });
    expect(res.body.results.map((r: { transaction: { amountPaise: number } }) => r.transaction.amountPaise)).toEqual([41200, 124000, 219900]);
  });

  it('rejects uploads with the wrong file type', async () => {
    const h = await signUp();
    const res = await request(app).post('/api/imports/screenshots').set(h).attach('files', Buffer.from('hello'), 'notes.txt');
    expect(res.body.results[0]).toMatchObject({ outcome: 'failed', message: 'Use a PNG, JPEG or WebP image' });
  });

  it('rejects HEIC photos with advice instead of a vague OCR failure', async () => {
    const h = await signUp();
    const res = await request(app).post('/api/imports/screenshots').set(h).attach('files', Buffer.from('ftypheic'), 'photo.heic');
    expect(res.body.results[0]).toMatchObject({
      outcome: 'failed',
      message: 'HEIC is not supported. Send a PNG or JPEG screenshot instead',
    });
  });
});

describe('foreign-currency spends', () => {
  const USD_SPEND = 'USD 12.99 spent on your HDFC Bank Credit Card XX1234 at NETFLIX.COM on 05-12-26.';
  // Frankfurter is faked at fetch, like Google in gmail.test.ts.
  const frankfurter = (rate: number | null) =>
    vi.fn(async (_url: string | URL | Request) =>
      rate === null
        ? new Response('{"message":"not found"}', { status: 404 })
        : Response.json({ amount: 1, base: 'USD', date: '2026-12-04', rates: { INR: rate } }));
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("converts at that day's rate, keeps the original and flags it for review", async () => {
    const h = await signUp();
    const fetch = frankfurter(85);
    vi.stubGlobal('fetch', fetch);
    const res = await request(app).post('/api/imports/text').set(h).send({ text: USD_SPEND });
    expect(String(fetch.mock.calls[0][0])).toBe('https://api.frankfurter.dev/v1/2026-12-05?base=USD&symbols=INR');
    expect(res.body.results[0]).toMatchObject({
      outcome: 'created',
      transaction: { amountPaise: 110415, foreignCurrency: 'USD', foreignAmountMinor: 1299, fxRate: 85, needsReview: true, mode: 'credit_card' },
    });
  });

  it('converts dollar-pegged currencies the ECB lacks (AED) through the USD rate', async () => {
    const h = await signUp();
    const fetch = frankfurter(85);
    vi.stubGlobal('fetch', fetch);
    const text = 'AED 100.00 spent on your HDFC Bank Credit Card XX1234 at DUBAI MALL on 05-12-26.';
    const res = await request(app).post('/api/imports/text').set(h).send({ text });
    expect(String(fetch.mock.calls[0][0])).toBe('https://api.frankfurter.dev/v1/2026-12-05?base=USD&symbols=INR');
    // 85 / 3.6725 = 23.1450 rupees per dirham
    expect(res.body.results[0].transaction).toMatchObject({ amountPaise: 231450, foreignCurrency: 'AED', foreignAmountMinor: 10000 });
  });

  it('stores nothing when the rate is unavailable, so trying again works', async () => {
    const h = await signUp();
    vi.stubGlobal('fetch', frankfurter(null));
    const failed = await request(app).post('/api/imports/text').set(h).send({ text: USD_SPEND });
    expect(failed.body.results[0]).toEqual({ name: 'Pasted alert', outcome: 'failed', message: "Couldn't get the exchange rate, try again" });
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('fetch failed'); }));
    expect((await request(app).post('/api/imports/text').set(h).send({ text: USD_SPEND })).body.results[0].outcome).toBe('failed');
    expect((await request(app).get('/api/transactions').set(h)).body.transactions).toHaveLength(0);
    vi.stubGlobal('fetch', frankfurter(85));
    expect((await request(app).post('/api/imports/text').set(h).send({ text: USD_SPEND })).body.results[0].outcome).toBe('created');
  });
});

describe('transactions', () => {
  it('validates manual entries', async () => {
    const h = await signUp();
    const bad = await request(app).post('/api/transactions').set(h).send({ amount: -5, direction: 'sideways', merchant: '' });
    expect(bad.status).toBe(400);
    const ok = await request(app).post('/api/transactions').set(h).send({ amount: 250.5, direction: 'debit', merchant: 'Chai stall', occurredAt: '2026-12-05' });
    expect(ok.status).toBe(201);
    expect(ok.body.transaction).toMatchObject({ amountPaise: 25050, mode: 'cash', sources: ['manual'] });
  });

  it('learns a category correction for the next import from that merchant', async () => {
    const h = await signUp();
    const created = await request(app).post('/api/transactions').set(h).send({ amount: 300, direction: 'debit', merchant: 'Ramesh Tiffin', occurredAt: '2026-12-01' });
    expect(created.body.transaction.category).toBe('Other');
    await request(app).patch(`/api/transactions/${created.body.transaction.id}`).set(h).send({ category: 'Food' });
    const next = await request(app).post('/api/transactions').set(h).send({ amount: 280, direction: 'debit', merchant: 'RAMESH TIFFIN', occurredAt: '2026-12-02' });
    expect(next.body.transaction.category).toBe('Food');
  });

  it("returns 404 for another user's transaction and 400 for a malformed id", async () => {
    const a = await signUp('a@example.com');
    const b = await signUp('b@example.com');
    const t = await request(app).post('/api/transactions').set(a).send({ amount: 10, direction: 'debit', merchant: 'X', occurredAt: '2026-12-01' });
    expect((await request(app).delete(`/api/transactions/${t.body.transaction.id}`).set(b)).status).toBe(404);
    expect((await request(app).delete('/api/transactions/not-an-id').set(a)).status).toBe(400);
  });

  it('exports a month as CSV with escaped fields', async () => {
    const h = await signUp();
    await request(app).post('/api/transactions').set(h).send({ amount: 99, direction: 'debit', merchant: 'Tea, "special"', occurredAt: '2026-12-03' });
    const res = await request(app).get('/api/transactions/export.csv?month=2026-12').set(h);
    expect(res.headers['content-type']).toContain('text/csv');
    expect(res.text.split('\n')[1]).toContain('"Tea, ""special"""');
  });
});

describe('merchant rules', () => {
  // Rules are only ever created by correcting a transaction, so the tests go through that path.
  async function teach(h: Record<string, string>, merchant: string, category: string) {
    const created = await request(app).post('/api/transactions').set(h).send({ amount: 100, direction: 'debit', merchant, occurredAt: '2026-12-01' });
    const res = await request(app).patch(`/api/transactions/${created.body.transaction.id}`).set(h).send({ category });
    expect(res.status).toBe(200);
    return created.body.transaction.id as string;
  }

  it('never learns a category from a placeholder name like "UPI payment"', async () => {
    const h = await signUp();
    const alert = (utr: string) =>
      `Rs 2,000.00 debited from your A/c XX1234 on 05-12-26 via UPI. UPI Ref No ${utr}.`;
    const first = (await request(app).post('/api/imports/text').set(h).send({ text: alert('634512345678') })).body.results[0].transaction;
    expect(first.merchant).toBe('UPI payment');

    const patched = await request(app).patch(`/api/transactions/${first.id}`).set(h)
      .send({ category: 'Self transfer', applyToMerchant: true });
    expect(patched.body.transaction).toMatchObject({ category: 'Self transfer', needsReview: false });
    expect((await request(app).get('/api/rules').set(h)).body.rules).toEqual([]);

    // the next unnamed UPI payment is not filed as a self transfer
    const next = (await request(app).post('/api/imports/text').set(h).send({ text: alert('634599999999') })).body.results[0].transaction;
    expect(next).toMatchObject({ merchant: 'UPI payment', category: 'Other' });

    // renaming to a real payee in the same edit still teaches the rule
    await request(app).patch(`/api/transactions/${next.id}`).set(h).send({ merchant: 'Ramesh Tiffin', category: 'Food' });
    expect((await request(app).get('/api/rules').set(h)).body.rules).toEqual([
      { merchantKey: 'rameshtiffin', category: 'Food', updatedAt: expect.any(String) },
    ]);
  });

  it('lists the rules the app has learned, newest first', async () => {
    const h = await signUp();
    await teach(h, 'Ramesh Tiffin', 'Food');
    await teach(h, 'Kirana Store', 'Groceries');

    const res = await request(app).get('/api/rules').set(h);
    expect(res.status).toBe(200);
    expect(res.body.rules).toEqual([
      { merchantKey: 'kiranastore', category: 'Groceries', updatedAt: expect.any(String) },
      { merchantKey: 'rameshtiffin', category: 'Food', updatedAt: expect.any(String) },
    ]);
    expect(Date.parse(res.body.rules[0].updatedAt)).not.toBeNaN();
  });

  it('forgets one rule and leaves the transaction it already categorised alone', async () => {
    const h = await signUp();
    const id = await teach(h, 'Ramesh Tiffin', 'Food');

    expect((await request(app).delete('/api/rules/rameshtiffin').set(h)).status).toBe(204);
    expect((await request(app).get('/api/rules').set(h)).body.rules).toEqual([]);
    // The rule is gone, but history is not rewritten: the corrected transaction keeps its category.
    const list = (await request(app).get('/api/transactions').set(h)).body.transactions;
    expect(list.find((t: { id: string }) => t.id === id).category).toBe('Food');
  });

  it('returns 404 when there is no rule for that merchant', async () => {
    const h = await signUp();
    const res = await request(app).delete('/api/rules/nosuchmerchant').set(h);
    expect(res.status).toBe(404);
    expect(res.body.error).toBe('Rule not found');
  });

  it('normalises the key in the path, so a mixed-case merchant name works', async () => {
    const h = await signUp();
    await teach(h, 'Swiggy', 'Shopping');
    expect((await request(app).delete('/api/rules/Swiggy').set(h)).status).toBe(204);
    expect((await request(app).get('/api/rules').set(h)).body.rules).toEqual([]);
  });

  it("hides one user's rules from another, who cannot delete them either", async () => {
    const a = await signUp('asha@example.com');
    const b = await signUp('bhanu@example.com');
    await teach(a, 'Ramesh Tiffin', 'Food');

    expect((await request(app).get('/api/rules').set(b)).body.rules).toEqual([]);
    expect((await request(app).delete('/api/rules/rameshtiffin').set(b)).status).toBe(404);
    expect((await request(app).get('/api/rules').set(a)).body.rules).toHaveLength(1);
  });
});

describe('splits: only your share counts', () => {
  const add = (h: Record<string, string>, body: Record<string, unknown>) =>
    request(app).post('/api/transactions').set(h).send({ direction: 'debit', category: 'Food', ...body });

  it('counts only your share in spent, categories, modes, daily, previous month and budgets', async () => {
    const h = await signUp();
    await request(app).put('/api/budgets').set(h).send({ category: 'Food', limit: 500 });
    const dinner = await add(h, { amount: 900, share: 300, merchant: 'Dinner', occurredAt: '2026-12-05' });
    expect(dinner.status).toBe(201);
    expect(dinner.body.transaction).toMatchObject({ amountPaise: 90000, sharePaise: 30000 });
    await add(h, { amount: 200, merchant: 'Chai', occurredAt: '2026-12-05' });
    await add(h, { amount: 1000, share: 250, merchant: 'Pizza', occurredAt: '2026-11-20' });

    const s = (await request(app).get('/api/summary?month=2026-12').set(h)).body;
    expect(s).toMatchObject({ spentPaise: 50000, previousSpentPaise: 25000 });
    expect(s.byCategory).toEqual([{ category: 'Food', paise: 50000 }]);
    expect(s.byMode).toEqual([{ mode: 'cash', paise: 50000 }]);
    expect(s.daily).toEqual([{ day: '2026-12-05', paise: 50000 }]);
    expect(s.budgets).toEqual([{ category: 'Food', limitPaise: 50000, spentPaise: 50000, status: 'over' }]);
  });

  it('exports your share in its own column, empty when not split', async () => {
    const h = await signUp();
    await add(h, { amount: 900, share: 300, merchant: 'Dinner', occurredAt: '2026-12-05' });
    await add(h, { amount: 200, merchant: 'Chai', occurredAt: '2026-12-06' });
    const [header, split, whole] = (await request(app).get('/api/transactions/export.csv?month=2026-12').set(h)).text.split('\n');
    const col = header.split(',').indexOf('Your share (INR)');
    expect(col).toBeGreaterThan(header.split(',').indexOf('Amount (INR)'));
    expect(split.split(',')[col]).toBe('300.00');
    expect(whole.split(',')[col]).toBe('');
  });

  it('validates the share: debits only, above zero, at most the amount', async () => {
    const h = await signUp();
    const t = (await add(h, { amount: 900, merchant: 'Dinner', occurredAt: '2026-12-05' })).body.transaction;
    const patch = (body: Record<string, unknown>) => request(app).patch(`/api/transactions/${t.id}`).set(h).send(body);

    for (const share of [0, -5, 0.001, 900.01, 'half']) expect((await patch({ share })).status).toBe(400);
    expect((await add(h, { amount: 100, share: 50, direction: 'credit', merchant: 'Refund', occurredAt: '2026-12-05' })).status).toBe(400);

    expect((await patch({ share: 450.5 })).body.transaction.sharePaise).toBe(45050);
    const tooLow = await patch({ amount: 400 });
    expect(tooLow.status).toBe(400);
    expect(tooLow.body.error).toMatch(/less than your share/);
    expect((await patch({ amount: 400, share: 200 })).body.transaction).toMatchObject({ amountPaise: 40000, sharePaise: 20000 });
    expect((await patch({ share: null })).body.transaction.sharePaise).toBeNull();
  });

  it('refuses a share on a credit', async () => {
    const h = await signUp();
    const t = (await add(h, { amount: 500, direction: 'credit', merchant: 'Refund', occurredAt: '2026-12-05' })).body.transaction;
    expect(t.sharePaise).toBeNull();
    const res = await request(app).patch(`/api/transactions/${t.id}`).set(h).send({ share: 100 });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/only.*payments you made/i);
  });
});

describe('budgets and summary', () => {
  it('totals the month by IST calendar and flags budgets at 80% and 100%', async () => {
    const h = await signUp();
    await request(app).put('/api/budgets').set(h).send({ category: 'Food', limit: 500 });
    await request(app).put('/api/budgets').set(h).send({ category: 'Shopping', limit: 1000 });
    const add = (amount: number, merchant: string, occurredAt: string, direction = 'debit') =>
      request(app).post('/api/transactions').set(h).send({ amount, direction, merchant, occurredAt });
    await add(450, 'Swiggy', '2026-12-01T00:10:00+05:30'); // just inside December in IST (still Nov 30 in UTC)
    await add(1200, 'Amazon', '2026-12-04');
    await add(50000, 'Salary', '2026-12-01', 'credit');
    await add(999, 'Swiggy', '2026-11-30T23:50:00+05:30'); // November

    const s = (await request(app).get('/api/summary?month=2026-12').set(h)).body;
    expect(s).toMatchObject({ spentPaise: 165000, receivedPaise: 5000000, previousSpentPaise: 99900 });
    expect(s.budgets).toEqual([
      { category: 'Food', limitPaise: 50000, spentPaise: 45000, status: 'warn' },
      { category: 'Shopping', limitPaise: 100000, spentPaise: 120000, status: 'over' },
    ]);
    expect(s.daily[0]).toEqual({ day: '2026-12-01', paise: 45000 });
  });

  it('keeps card repayments and own-account transfers out of spent, received and budgets', async () => {
    const h = await signUp('asha.rao@example.com', 'Asha Rao');
    const alerts = [
      // card bill paid through CRED from the bank account
      'Rs 9,155.18 has been debited from your A/c no. XX8541 on 23-09-26 towards UPI/P2M/626612345678/CRED Club. Axis Bank',
      // the card side of the same repayment
      'Dear Customer, payment of Rs 9,155.18 has been received on your ICICI Bank Credit Card XX0011 on 23-09-26. Thank you.',
      // own transfer: the bank truncates the user's name
      'Rs.8000.00 has been debited from account **8541 to VPA asha.rao@okaxis ASHA RA on 27-09-26. Your UPI transaction reference number is 627012345678.',
      // Axis: a card bill paid from the bank account names the card in the payee
      'INR 20,000.00 debited from A/c no. XX8541 on 25-09-26 Info- CreditCard Payment XX 8886. Axis Bank',
      // a card purchase whose footer talks about card bills is still spending
      'Your ICICI Bank Credit Card XX0011 has been used for a transaction of INR 1,500.00 on 24-09-26. Info: AMAZON PAY IN GROCERY. To pay your credit card bill, use iMobile.',
      // a real purchase
      'Rs.412.00 has been debited from account **8541 to VPA swiggy@icici SWIGGY on 27-09-26. Your UPI transaction reference number is 627099999999.',
    ];
    const res = await request(app).post('/api/imports/text').set(h).send({ text: alerts.join('\n---\n') });
    expect(res.body.results.map((r: { transaction?: { category: string; merchant: string } }) => [r.transaction?.category, r.transaction?.merchant])).toEqual([
      ['Card repayment', 'CRED Club'],
      ['Card repayment', 'Card bill payment'],
      ['Self transfer', 'Asha Rao'],
      ['Card repayment', expect.stringMatching(/CreditCard Payment XX 8886/i)],
      [expect.not.stringMatching(/^Card repayment$/), expect.any(String)],
      ['Food', 'Swiggy'],
    ]);

    const s = (await request(app).get('/api/summary?month=2026-09').set(h)).body;
    expect(s).toMatchObject({ spentPaise: 41200 + 150000, receivedPaise: 0, repaidPaise: 915518 + 2000000 });
    expect((await request(app).put('/api/budgets').set(h).send({ category: 'Self transfer', limit: 100 })).status).toBe(400);
  });

  it('rejects an alert dated after the email was sent', async () => {
    const h = await signUp();
    const res = await request(app).post('/api/imports/text').set(h)
      .send({ text: 'Rs 30,000 credited to your account XX1234 on 25-12-2099.' });
    expect(res.body.results[0]).toMatchObject({ outcome: 'failed', message: 'Dated after the email was sent, so it looks like an offer or reminder' });
  });

  it('refuses a budget limit of zero or less', async () => {
    const h = await signUp();
    for (const limit of [0, -100]) {
      expect((await request(app).put('/api/budgets').set(h).send({ category: 'Food', limit })).status).toBe(400);
    }
    expect((await request(app).get('/api/budgets').set(h)).body.budgets).toEqual([]);
  });
});

describe('all time and trends', () => {
  // Dates relative to today, so the "last N months" window always contains them.
  const thisMonth = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 7);
  const monthsAgo = (n: number) => {
    const d = new Date(`${thisMonth}-15T00:00:00Z`);
    d.setUTCMonth(d.getUTCMonth() - n);
    return d.toISOString().slice(0, 7);
  };
  const lastDay = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).getUTCDate();
  const add = (h: Record<string, string>, body: Record<string, unknown>) =>
    request(app).post('/api/transactions').set(h).send({ direction: 'debit', category: 'Food', ...body });
  const trends = async (h: Record<string, string>, query = '') => (await request(app).get(`/api/trends${query}`).set(h)).body;

  it('lists every month when no month is given and exports them all', async () => {
    const h = await signUp();
    await add(h, { amount: 100, merchant: 'Chai', occurredAt: `${monthsAgo(14)}-03` });
    await add(h, { amount: 200, merchant: 'Lunch', occurredAt: `${thisMonth}-01T09:00:00+05:30` });
    const list = (await request(app).get('/api/transactions').set(h)).body.transactions;
    expect(list.map((t: { merchant: string }) => t.merchant)).toEqual(['Lunch', 'Chai']);
    const csv = await request(app).get('/api/transactions/export.csv').set(h);
    expect(csv.headers['content-disposition']).toContain('ledgerline-all.csv');
    expect(csv.text.split('\n')).toHaveLength(3);
  });

  it('counts and totals every match, not just the rows it returns', async () => {
    const h = await signUp();
    await add(h, { amount: 1200, merchant: 'Dinner', occurredAt: `${monthsAgo(3)}-03`, share: 400 });
    await add(h, { amount: 300, merchant: 'Lunch', occurredAt: `${thisMonth}-01T09:00:00+05:30` });
    await add(h, { amount: 9000, merchant: 'CRED', category: 'Card repayment', occurredAt: `${thisMonth}-01T10:00:00+05:30` });
    await add(h, { amount: 500, merchant: 'Refund', direction: 'credit', category: 'Refunds', occurredAt: `${thisMonth}-01T11:00:00+05:30` });
    const all = (await request(app).get('/api/transactions').set(h)).body;
    expect(all).toMatchObject({ count: 4, spentPaise: 70000 }); // ₹400 share + ₹300; repayment and credit left out
    const credits = (await request(app).get('/api/transactions?direction=credit').set(h)).body;
    expect(credits).toMatchObject({ count: 1, spentPaise: 0 });
    const lunch = (await request(app).get('/api/transactions?q=lun').set(h)).body;
    expect(lunch).toMatchObject({ count: 1, spentPaise: 30000 });
  });

  it('returns exactly N IST months ending this month, oldest first, zero-filled', async () => {
    const h = await signUp();
    const body = await trends(h);
    expect(body.months).toEqual([5, 4, 3, 2, 1, 0].map((n) => ({ month: monthsAgo(n), spentPaise: 0 })));
    expect(body.categories).toEqual([]);
    expect((await trends(h, '?months=1')).months).toEqual([{ month: thisMonth, spentPaise: 0 }]);
    expect((await trends(h, '?months=12')).months).toHaveLength(12);
  });

  it('counts your share, debits only, by IST month, without card repayments or older months', async () => {
    const h = await signUp();
    const prev = monthsAgo(1);
    await add(h, { amount: 450, merchant: 'Late dinner', occurredAt: `${prev}-${lastDay(prev)}T23:30:00+05:30` }); // 18:00 UTC, same day
    await add(h, { amount: 999, merchant: 'Midnight snack', occurredAt: `${thisMonth}-01T00:10:00+05:30` }); // still last month in UTC
    await add(h, { amount: 900, share: 300, merchant: 'Split dinner', occurredAt: `${prev}-10` });
    await add(h, { amount: 5000, category: 'Card repayment', merchant: 'CRED', occurredAt: `${prev}-12` });
    await add(h, { amount: 2000, category: 'Self transfer', merchant: 'Own account', occurredAt: `${prev}-12` });
    await add(h, { amount: 700, category: 'Shopping', merchant: 'Amazon', occurredAt: `${prev}-14` });
    await add(h, { amount: 50000, direction: 'credit', category: 'Income', merchant: 'Salary', occurredAt: `${prev}-01` });
    await add(h, { amount: 123, merchant: 'Too old', occurredAt: `${monthsAgo(6)}-15` });

    const { months, categories } = await trends(h);
    expect(months.at(-1)).toEqual({ month: thisMonth, spentPaise: 99900 });
    expect(months.at(-2)).toEqual({ month: prev, spentPaise: 45000 + 30000 + 70000 });
    expect(months.slice(0, 4).every((m: { spentPaise: number }) => m.spentPaise === 0)).toBe(true);
    expect(categories).toEqual(['Food', 'Shopping']); // most spent first, whatever the filter

    const shopping = await trends(h, '?category=Shopping');
    expect(shopping.months.at(-2)).toEqual({ month: prev, spentPaise: 70000 });
    expect(shopping.months.at(-1).spentPaise).toBe(0);
    expect(shopping.categories).toEqual(['Food', 'Shopping']);
  });

  it('validates months and category', async () => {
    const h = await signUp();
    for (const query of ['?months=0', '?months=13', '?months=two', '?months=2.5', '?category=Pets', '?category=Card%20repayment']) {
      expect((await request(app).get(`/api/trends${query}`).set(h)).status, query).toBe(400);
    }
    expect((await request(app).get('/api/trends')).status).toBe(401);
  });
});
