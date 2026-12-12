import { randomBytes, randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import type { Types } from 'mongoose';
import type { Category, Mode } from '@ledgerline/shared';
import { Budget } from '../models/budget.ts';
import { CardStatement } from '../models/cardStatement.ts';
import { GmailLink } from '../models/gmailLink.ts';
import { MerchantRule } from '../models/merchantRule.ts';
import { Transaction } from '../models/transaction.ts';
import { User } from '../models/user.ts';
import { merchantKey } from '../parsers/extract.ts';

// The one-click demo (docs/research-demo.md): a throwaway user with six months of the same seeded ledger,
// dated back from today in IST. Amounts are rupees here and stored as paise.

export const DEMO_TTL_MS = 24 * 3_600_000;
const DAY_MS = 86_400_000;
const IST_MS = 330 * 60_000;
const istMidnight = (t: number) => Math.floor((t + IST_MS) / DAY_MS) * DAY_MS - IST_MS;

const HDFC = { bank: 'HDFC Bank', last4: '4821' }; // salary account
const SBI = { bank: 'SBI', last4: '0937' };
const AXIS_CARD = { bank: 'Axis Bank', last4: '4417', statementDay: 20 };
const HDFC_CARD = { bank: 'HDFC Bank', last4: '9942', statementDay: 12 };

type Account = { bank: string; last4: string };
type Source = 'email' | 'screenshot' | 'merged' | 'manual';
// day of month, time, payee, category, mode, ₹, account or card, where it came from
type Row = [number, string, string, Category, Mode, number, Account, Source, ('credit' | 'debit')?];

const EVERY_MONTH: Row[] = [
  [1, '10:05', 'Acme Technologies Pvt Ltd', 'Income', 'neft', 142000, HDFC, 'email', 'credit'],
  [2, '09:30', 'Prestige Estates', 'Rent', 'imps', 32000, HDFC, 'email'],
  [5, '08:00', 'Groww', 'Investments', 'upi', 10000, HDFC, 'email'],
  [7, '06:10', 'Netflix', 'Subscriptions', 'credit_card', 649, AXIS_CARD, 'email'],
  [12, '19:20', 'Spotify', 'Subscriptions', 'upi', 119, SBI, 'email'],
  [15, '11:00', 'Airtel', 'Bills', 'upi', 599, HDFC, 'email'],
  [18, '12:30', 'BESCOM', 'Bills', 'upi', 1650, HDFC, 'email'],
];

// Day-to-day spending; the amount moves a little month to month (see `vary`).
const EVERYDAY: Row[] = [
  [1, '13:10', 'Swiggy', 'Food', 'upi', 412, HDFC, 'merged'],
  [1, '20:40', 'Amazon', 'Shopping', 'credit_card', 1899, AXIS_CARD, 'email'],
  [2, '21:15', 'BookMyShow', 'Entertainment', 'upi', 640, SBI, 'email'],
  [3, '09:05', 'Uber', 'Transport', 'upi', 286, HDFC, 'merged'],
  [4, '18:30', 'Blinkit', 'Groceries', 'upi', 734, HDFC, 'email'],
  [6, '13:20', 'Zomato', 'Food', 'credit_card', 538, HDFC_CARD, 'email'],
  [8, '08:45', 'Chai Point', 'Food', 'upi', 180, SBI, 'screenshot'],
  [9, '19:00', 'BigBasket', 'Groceries', 'credit_card', 2240, AXIS_CARD, 'email'],
  [11, '17:30', 'Myntra', 'Shopping', 'credit_card', 2499, HDFC_CARD, 'email'],
  [13, '09:15', 'Ola', 'Transport', 'upi', 342, HDFC, 'email'],
  [14, '20:10', 'PVR Cinemas', 'Entertainment', 'credit_card', 980, AXIS_CARD, 'email'],
  [16, '21:00', 'Swiggy', 'Food', 'upi', 523, HDFC, 'merged'],
  [17, '10:30', 'Apollo Pharmacy', 'Health', 'upi', 465, SBI, 'email'],
  [19, '18:20', 'Indian Oil', 'Transport', 'credit_card', 2000, AXIS_CARD, 'email'],
  [21, '13:00', 'DMart', 'Groceries', 'upi', 1860, HDFC, 'email'],
  [22, '20:45', 'Zomato', 'Food', 'upi', 610, HDFC, 'screenshot'],
  [24, '12:00', 'Amazon', 'Shopping', 'credit_card', 1299, HDFC_CARD, 'email'],
  [25, '19:30', 'Starbucks', 'Food', 'credit_card', 455, AXIS_CARD, 'email'],
  [26, '09:40', 'Uber', 'Transport', 'upi', 312, HDFC, 'email'],
  [27, '16:00', 'Decathlon', 'Shopping', 'credit_card', 3499, AXIS_CARD, 'email'],
  [28, '20:30', 'Swiggy', 'Food', 'upi', 389, SBI, 'email'],
];

// Everyday spends swing more than 20% month to month and move a few days, so only the real bills and
// subscriptions read as recurring. Any 6 consecutive steps of the cycle include 0.6 or 1.45.
const SWING = [0.6, 1, 1.45, 0.8, 1.3, 0.7, 1.15];
const vary = (rupees: number, month: number, i: number) => Math.round(rupees * SWING[(month * 3 + i) % 7]);
// Days 1-2 stay put: this month's budgets need those spends from the first days on.
const shift = (day: number, month: number, i: number) => (day <= 2 ? day : Math.min(28, day + ((month * 5 + i) % 5) - 2));

type Seed = {
  amountPaise: number; direction: 'debit' | 'credit'; mode: Mode; merchant: string; category: Category; occurredAt: Date;
  bank: string; accountLast4: string; utr: string | null; needsReview: boolean; sources: Source;
  foreignCurrency?: string; foreignAmountMinor?: number; fxRate?: number;
};

/** The demo ledger as of `now`: everything dated before it, nothing after. Pure, so tests can check the shape. */
export function demoLedger(now: Date) {
  const local = new Date(now.getTime() + IST_MS);
  const [year, month] = [local.getUTCFullYear(), local.getUTCMonth()];
  const at = (y: number, m: number, d: number, time = '00:00') => {
    const [hh, mm] = time.split(':').map(Number);
    return new Date(Date.UTC(y, m, d, hh, mm) - IST_MS);
  };
  const rows: Seed[] = [];
  const add = (row: Seed) => { if (row.occurredAt < now) rows.push(row); };
  const upiRef = (k: number, i: number, d: number) => `5340${k}${String(i).padStart(2, '0')}${String(d).padStart(2, '0')}417`;

  for (let k = 5; k >= 0; k--) { // months back from this one
    const [y, m] = [year, month - k];
    const fromRow = ([d, time, merchant, category, mode, rupees, account, sources, direction = 'debit']: Row, i: number, amount: number) => add({
      amountPaise: amount * 100, direction, mode, merchant, category, occurredAt: at(y, m, d, time),
      bank: account.bank, accountLast4: account.last4, utr: mode === 'upi' ? upiRef(k, i, d) : null, needsReview: false, sources,
    });
    EVERY_MONTH.forEach((row, i) => fromRow(row, 50 + i, row[2] === 'BESCOM' ? row[5] + k * 45 : row[5]));
    EVERYDAY.forEach((row, i) => fromRow([shift(row[0], k, i), ...row.slice(1)] as Row, i, vary(row[5], k, i)));
    // Moving money to the SBI account: both sides, both a transfer to yourself.
    add({ amountPaise: 1500000, direction: 'debit', mode: 'imps', merchant: 'Asha Rao', category: 'Self transfer', occurredAt: at(y, m, 16, '13:00'), bank: HDFC.bank, accountLast4: HDFC.last4, utr: null, needsReview: false, sources: 'email' });
    add({ amountPaise: 1500000, direction: 'credit', mode: 'imps', merchant: 'Asha Rao', category: 'Self transfer', occurredAt: at(y, m, 16, '13:01'), bank: SBI.bank, accountLast4: SBI.last4, utr: null, needsReview: false, sources: 'email' });
    // A USD subscription on the HDFC card, converted at that day's rate. Only the newest is still flagged.
    const fxRate = 83.9 + (5 - k) * 0.12;
    add({
      amountPaise: Math.round(20 * fxRate * 100), direction: 'debit', mode: 'credit_card', merchant: 'OpenAI', category: 'Subscriptions',
      occurredAt: at(y, m, 10, '07:00'), bank: HDFC_CARD.bank, accountLast4: HDFC_CARD.last4, utr: null, needsReview: k === 0,
      sources: 'email', foreignCurrency: 'USD', foreignAmountMinor: 2000, fxRate: Number(fxRate.toFixed(4)),
    });
  }
  // Two screenshot reads waiting in the review queue.
  const today = istMidnight(now.getTime());
  add({ amountPaise: 34000, direction: 'debit', mode: 'upi', merchant: 'Ramesh Kirana', category: 'Groceries', occurredAt: new Date(today - DAY_MS + 18 * 3_600_000), bank: HDFC.bank, accountLast4: HDFC.last4, utr: null, needsReview: true, sources: 'screenshot' });
  add({ amountPaise: 6000, direction: 'debit', mode: 'upi', merchant: 'UPI payment', category: 'Other', occurredAt: new Date(today - 2 * DAY_MS + 9 * 3_600_000), bank: SBI.bank, accountLast4: SBI.last4, utr: null, needsReview: true, sources: 'screenshot' });

  // Card statements on a fixed day, each the sum of that cycle's spends, paid 10 days later.
  const statements: { bank: string; cardHint: string; statementDate: Date; periodStart: Date; totalDuePaise: number; minDuePaise: number; dueDate: Date }[] = [];
  for (const card of [AXIS_CARD, HDFC_CARD]) {
    const dates: Date[] = [];
    for (let k = 6; k >= 0; k--) {
      const s = at(year, month - k, card.statementDay);
      if (s.getTime() < today) dates.push(s);
    }
    for (let j = 1; j < dates.length; j++) {
      const from = dates[j - 1].getTime() + DAY_MS;
      const to = dates[j].getTime() + DAY_MS;
      const total = rows
        .filter((r) => r.accountLast4 === card.last4 && r.direction === 'debit' && r.occurredAt.getTime() >= from && r.occurredAt.getTime() < to)
        .reduce((sum, r) => sum + r.amountPaise, 0);
      if (!total) continue;
      statements.push({
        bank: card.bank, cardHint: card.last4, statementDate: dates[j], periodStart: new Date(from), totalDuePaise: total,
        minDuePaise: Math.round(total * 0.05), dueDate: new Date(dates[j].getTime() + 18 * DAY_MS),
      });
      const paidAt = new Date(dates[j].getTime() + 10 * DAY_MS + 10 * 3_600_000);
      if (card === AXIS_CARD) {
        add({ amountPaise: total, direction: 'debit', mode: 'netbanking', merchant: 'Axis Bank Credit Card', category: 'Card repayment', occurredAt: paidAt, bank: HDFC.bank, accountLast4: HDFC.last4, utr: null, needsReview: false, sources: 'email' });
      } else {
        add({ amountPaise: total, direction: 'debit', mode: 'netbanking', merchant: 'HDFC Bank Credit Card', category: 'Card repayment', occurredAt: paidAt, bank: SBI.bank, accountLast4: SBI.last4, utr: null, needsReview: false, sources: 'email' });
        add({ amountPaise: total, direction: 'credit', mode: 'credit_card', merchant: 'Card bill payment', category: 'Card repayment', occurredAt: new Date(paidAt.getTime() + 3_600_000), bank: card.bank, accountLast4: card.last4, utr: null, needsReview: false, sources: 'email' });
      }
    }
  }

  // Budgets from this month's spend so far, so Food is on track, Shopping near and Entertainment over on any day.
  const monthStart = at(year, month, 1).getTime();
  const spent = (category: Category) => rows
    .filter((r) => r.category === category && r.direction === 'debit' && r.occurredAt.getTime() >= monthStart)
    .reduce((sum, r) => sum + r.amountPaise, 0);
  const limit = (category: Category, ratio: number, fallback: number) => {
    const s = spent(category);
    return { category, limitPaise: s ? Math.max(10000, Math.round(s / ratio / 10000) * 10000) : fallback * 100 };
  };
  const budgets = [limit('Food', 0.55, 8000), limit('Shopping', 0.88, 6000), limit('Entertainment', 1.25, 1500)];

  return { rows, statements, budgets };
}

/** Creates a demo user with its seeded ledger. */
export async function createDemoUser(now = new Date()) {
  const user = await User.create({
    name: 'Asha Rao',
    email: `demo-${randomUUID()}@demo.ledgerline.invalid`,
    passwordHash: await bcrypt.hash(randomBytes(24).toString('hex'), 4), // nobody can sign in with it
    demoExpiresAt: new Date(now.getTime() + DEMO_TTL_MS),
    accounts: [
      // Balances typed three days ago: Accounts tracks them forward through the seeded payments since.
      { kind: 'bank', ...HDFC, balancePaise: 11845000, balanceAt: new Date(now.getTime() - 3 * DAY_MS) },
      { kind: 'bank', ...SBI, balancePaise: 4230000, balanceAt: new Date(now.getTime() - 3 * DAY_MS) },
      { kind: 'card', bank: AXIS_CARD.bank, last4: AXIS_CARD.last4 },
      { kind: 'card', bank: HDFC_CARD.bank, last4: HDFC_CARD.last4 },
    ],
  });
  const userId = user._id;
  const { rows, statements, budgets } = demoLedger(now);
  await Promise.all([
    Transaction.insertMany(rows.map(({ sources, ...r }, i) => ({
      ...r,
      userId,
      merchantKey: merchantKey(r.merchant),
      sources: (sources === 'merged' ? ['email', 'screenshot'] : [sources]).map((kind) => ({ kind, hash: `demo-${i}-${kind}` })),
    }))),
    CardStatement.insertMany(statements.map((s) => ({ ...s, userId, hash: `demo-${s.cardHint}-${s.statementDate.toISOString()}` }))),
    Budget.insertMany(budgets.map((b) => ({ ...b, userId }))),
  ]);
  return user;
}

/** The user first, so requireAuth turns away writes racing this delete; then everything it owned. */
export async function deleteUserData(userId: Types.ObjectId | string): Promise<void> {
  await User.deleteOne({ _id: userId });
  await Promise.all([
    Transaction.deleteMany({ userId }),
    Budget.deleteMany({ userId }),
    MerchantRule.deleteMany({ userId }),
    CardStatement.deleteMany({ userId }),
    GmailLink.deleteMany({ userId }),
  ]);
}

/** The cleanup timer: demo users past their 24 hours, and their data. */
export async function sweepDemos(now = new Date()): Promise<number> {
  const expired = await User.find({ demoExpiresAt: { $lt: now } }, { _id: 1 }).lean();
  for (const { _id } of expired) await deleteUserData(_id);
  return expired.length;
}
