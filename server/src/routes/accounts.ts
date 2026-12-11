import { Router } from 'express';
import type { AccountsOverview, BankAccount, Card } from '@ledgerline/shared';
import { CardStatement } from '../models/cardStatement.ts';
import { Transaction } from '../models/transaction.ts';

const DAY_MS = 86_400_000;
const IST_OFFSET_MS = 330 * 60_000;
const istMidnight = (t: number) => Math.floor((t + IST_OFFSET_MS) / DAY_MS) * DAY_MS - IST_OFFSET_MS;
function istMonthStart(now: Date): number {
  const local = new Date(now.getTime() + IST_OFFSET_MS);
  return Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), 1) - IST_OFFSET_MS;
}

/**
 * Bank accounts and credit cards, worked out from the alerts and statements already imported: no Account
 * collection to drift. A balance is the newest alert that printed one; a card's cycle runs from the day
 * after its latest statement (docs/research-v2.md "Data model").
 */
export async function accountsFor(userId: string, now = new Date()): Promise<AccountsOverview> {
  // ponytail: every alert that names an account is read into memory; aggregate in Mongo if ledgers reach 100k rows.
  const [txs, statements] = await Promise.all([
    Transaction.find(
      { userId, accountLast4: { $type: 'string' } },
      { bank: 1, accountLast4: 1, mode: 1, direction: 1, category: 1, amountPaise: 1, balancePaise: 1, occurredAt: 1 },
    ).sort({ occurredAt: -1 }).lean(),
    CardStatement.find({ userId }).sort({ statementDate: -1 }).lean(),
  ]);

  const accounts = new Map<string, BankAccount>();
  const cards = new Map<string, { bank: string | null; digits: string; txs: typeof txs; statements: typeof statements }>();
  for (const t of txs) { // newest first
    const bank = t.bank ?? null;
    const last4 = t.accountLast4!;
    const key = `${bank}|${last4}`;
    // A bill paid from a bank account reads "credit card" but names the account: it belongs to the account.
    if (t.mode === 'credit_card' && !(t.direction === 'debit' && t.category === 'Card repayment')) {
      if (!cards.has(key)) cards.set(key, { bank, digits: last4, txs: [], statements: [] });
      cards.get(key)!.txs.push(t);
      continue;
    }
    let account = accounts.get(key);
    // A debit card's digits aren't the account's: list them only when the alert printed a balance.
    if (!account && t.mode === 'debit_card' && t.balancePaise == null) continue;
    if (!account) accounts.set(key, account = { bank, last4, balancePaise: null, balanceAt: null, lastActivityAt: t.occurredAt.toISOString() });
    if (account.balancePaise === null && t.balancePaise != null) {
      account.balancePaise = t.balancePaise;
      account.balanceAt = t.occurredAt.toISOString();
    }
  }
  // Statements show 2 or 4 digits. One with no matching card alerts is still a card.
  for (const s of statements) { // newest first
    let card = [...cards.values()].find((c) => c.bank === s.bank && c.digits.endsWith(s.cardHint));
    if (!card) cards.set(`${s.bank}|${s.cardHint}`, card = { bank: s.bank, digits: s.cardHint, txs: [], statements: [] });
    card.statements.push(s);
  }

  return {
    accounts: [...accounts.values()],
    cards: [...cards.values()].map(({ bank, digits, txs: cardTxs, statements: [latest] }): Card => {
      const since = latest ? istMidnight(latest.statementDate.getTime()) + DAY_MS : istMonthStart(now);
      let spentPaise = 0;
      let creditsPaise = 0;
      for (const t of cardTxs) {
        if (t.occurredAt.getTime() < since) break; // newest first
        if (t.direction === 'debit') spentPaise += t.amountPaise; // full amount: splits don't change the bill
        else creditsPaise += t.amountPaise;
      }
      return {
        bank,
        digits,
        latestStatement: latest
          ? {
              statementDate: latest.statementDate.toISOString(),
              periodStart: latest.periodStart?.toISOString() ?? null,
              totalDuePaise: latest.totalDuePaise ?? null,
              minDuePaise: latest.minDuePaise ?? null,
              dueDate: latest.dueDate?.toISOString() ?? null,
            }
          : null,
        cycle: { since: new Date(since).toISOString(), spentPaise, creditsPaise },
      };
    }),
  };
}

export function accountsRouter(): Router {
  const router = Router();
  router.get('/', async (req, res) => {
    res.json(await accountsFor(req.userId));
  });
  return router;
}
