import { Router } from 'express';
import type { AccountsOverview, BankAccount, Card } from '@ledgerline/shared';
import { CardStatement } from '../models/cardStatement.ts';
import { Transaction } from '../models/transaction.ts';
import { User } from '../models/user.ts';
import { ISSUERS } from '../parsers/banks.ts';

const DAY_MS = 86_400_000;
const IST_OFFSET_MS = 330 * 60_000;
const istMidnight = (t: number) => Math.floor((t + IST_OFFSET_MS) / DAY_MS) * DAY_MS - IST_OFFSET_MS;
function istMonthStart(now: Date): number {
  const local = new Date(now.getTime() + IST_OFFSET_MS);
  return Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), 1) - IST_OFFSET_MS;
}

type Tx = {
  bank?: string | null; accountLast4?: string | null; mode: string; direction: string; category: string; merchant: string;
  amountPaise: number; balancePaise?: number | null; occurredAt: Date;
};
type Statement = Awaited<ReturnType<typeof loadStatements>>[number];
type Registered = { _id: { toString(): string }; kind: string; bank: string; last4: string; balancePaise?: number | null; balanceAt?: Date | null };

const loadStatements = (userId: string) => CardStatement.find({ userId }).sort({ statementDate: -1 }).lean();
// An alert with no bank named can still be this account's: digits decide.
const sameBank = (a: string | null | undefined, b: string | null | undefined) => !a || !b || a === b;
const signed = (t: Tx) => (t.direction === 'credit' ? t.amountPaise : -t.amountPaise);

/**
 * The balance: the newer of the Profile balance and the newest alert's "Avl Bal", plus what moved through the
 * account after it. `txs` are this account's, newest first.
 */
function trackedBalance(txs: Tx[], typed: { paise: number; at: Date } | null): Pick<BankAccount, 'balancePaise' | 'balanceAt'> {
  const printed = txs.find((t) => t.balancePaise != null);
  const anchor = printed && (!typed || printed.occurredAt > typed.at) ? { paise: printed.balancePaise!, at: printed.occurredAt } : typed;
  if (!anchor) return { balancePaise: null, balanceAt: null };
  const after = txs.filter((t) => t.occurredAt > anchor.at);
  return {
    balancePaise: anchor.paise + after.reduce((sum, t) => sum + signed(t), 0),
    balanceAt: (after[0]?.occurredAt ?? anchor.at).toISOString(),
  };
}

function bankAccount(bank: string | null, last4: string, txs: Tx[], profile?: Registered): BankAccount {
  const typed = profile?.balancePaise != null && profile.balanceAt ? { paise: profile.balancePaise, at: profile.balanceAt } : null;
  return {
    profileId: profile?._id.toString() ?? null,
    bank,
    last4,
    ...trackedBalance(txs, typed),
    lastActivityAt: txs[0]?.occurredAt.toISOString() ?? null,
  };
}

/**
 * Payments to a card, newest first: its own "payment received" credits, or, when its bank never sends those,
 * bill payments from a bank account that name its digits or issuer, or equal its amount due. Never both, so
 * one payment isn't counted twice.
 */
function cardPayments(bank: string | null, digits: string, txs: Tx[], repayments: Tx[], totalDue: number | null): Tx[] {
  const credits = txs.filter((t) => t.direction === 'credit' && t.category === 'Card repayment');
  if (credits.length) return credits;
  const issuer = ISSUERS.find((i) => i.name === bank);
  return repayments.filter((t) =>
    (digits.length === 4 && t.merchant.includes(digits)) || issuer?.match.test(t.merchant) || t.amountPaise === totalDue);
}

function card(bank: string | null, digits: string, txs: Tx[], statements: Statement[], repayments: Tx[], now: Date, profileId: string | null): Card {
  const [latest] = statements;
  const since = latest ? istMidnight(latest.statementDate.getTime()) + DAY_MS : istMonthStart(now);
  let spentPaise = 0;
  let creditsPaise = 0;
  for (const t of txs) {
    if (t.occurredAt.getTime() < since) break; // newest first
    if (t.direction === 'debit') spentPaise += t.amountPaise; // full amount: splits don't change the bill
    else creditsPaise += t.amountPaise;
  }
  const payments = cardPayments(bank, digits, txs, repayments, latest?.totalDuePaise ?? null);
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
    profileId,
    paidSinceStatementPaise: latest
      ? payments.filter((t) => t.occurredAt >= latest.statementDate).reduce((sum, t) => sum + t.amountPaise, 0)
      : 0,
    lastPayment: payments[0] ? { amountPaise: payments[0].amountPaise, paidAt: payments[0].occurredAt.toISOString() } : null,
  };
}

/**
 * Bank accounts and credit cards. Registered (Profile) ones only once the user has any of that kind, so an
 * alert's stray digits (a beneficiary, a debit card, an OCR slip) don't become accounts. Otherwise they are
 * worked out from the alerts and statements already imported (docs/research-profile.md).
 */
export async function accountsFor(userId: string, now = new Date()): Promise<AccountsOverview> {
  // ponytail: every alert that names an account is read into memory; aggregate in Mongo if ledgers reach 100k rows.
  const [txs, statements, user] = await Promise.all([
    Transaction.find(
      { userId, accountLast4: { $type: 'string' } },
      { bank: 1, accountLast4: 1, mode: 1, direction: 1, category: 1, merchant: 1, amountPaise: 1, balancePaise: 1, occurredAt: 1 },
    ).sort({ occurredAt: -1 }).lean(),
    loadStatements(userId),
    User.findById(userId, { accounts: 1 }).lean(),
  ]);
  const registered: Registered[] = user?.accounts ?? [];

  // A bill paid from a bank account reads "credit card" but names the account: it belongs to the account.
  const repayments = txs.filter((t) => t.direction === 'debit' && t.category === 'Card repayment');
  const onCard = (t: Tx) => t.mode === 'credit_card' && !(t.direction === 'debit' && t.category === 'Card repayment');
  const accountTxs = txs.filter((t) => !onCard(t));
  const cardTxs = txs.filter(onCard);

  let accounts: BankAccount[];
  const myAccounts = registered.filter((r) => r.kind === 'bank');
  if (myAccounts.length) {
    accounts = myAccounts.map((r) =>
      bankAccount(r.bank, r.last4, accountTxs.filter((t) => t.accountLast4 === r.last4 && sameBank(t.bank, r.bank)), r));
  } else {
    const groups = new Map<string, { bank: string | null; last4: string; txs: Tx[] }>();
    for (const t of accountTxs) { // newest first
      const key = `${t.bank ?? null}|${t.accountLast4}`;
      let group = groups.get(key);
      // A debit card's digits aren't the account's: list them only when the alert printed a balance.
      if (!group && t.mode === 'debit_card' && t.balancePaise == null) continue;
      if (!group) groups.set(key, group = { bank: t.bank ?? null, last4: t.accountLast4!, txs: [] });
      group.txs.push(t);
    }
    accounts = [...groups.values()].map((g) => bankAccount(g.bank, g.last4, g.txs));
  }

  let cards: Card[];
  const myCards = registered.filter((r) => r.kind === 'card');
  if (myCards.length) {
    cards = myCards.map((r) => card(
      r.bank,
      r.last4,
      cardTxs.filter((t) => t.accountLast4 === r.last4 && sameBank(t.bank, r.bank)),
      statements.filter((s) => sameBank(s.bank, r.bank) && r.last4.endsWith(s.cardHint)),
      repayments,
      now,
      r._id.toString(),
    ));
  } else {
    const groups = new Map<string, { bank: string | null; digits: string; txs: Tx[]; statements: Statement[] }>();
    for (const t of cardTxs) {
      const key = `${t.bank ?? null}|${t.accountLast4}`;
      if (!groups.has(key)) groups.set(key, { bank: t.bank ?? null, digits: t.accountLast4!, txs: [], statements: [] });
      groups.get(key)!.txs.push(t);
    }
    // Statements show 2 or 4 digits. One with no matching card alerts is still a card.
    for (const s of statements) { // newest first
      let group = [...groups.values()].find((g) => g.bank === s.bank && g.digits.endsWith(s.cardHint));
      if (!group) groups.set(`${s.bank}|${s.cardHint}`, group = { bank: s.bank, digits: s.cardHint, txs: [], statements: [] });
      group.statements.push(s);
    }
    cards = [...groups.values()].map((g) => card(g.bank, g.digits, g.txs, g.statements, repayments, now, null));
  }

  return { accounts, cards };
}

export function accountsRouter(): Router {
  const router = Router();
  router.get('/', async (req, res) => {
    res.json(await accountsFor(req.userId));
  });
  return router;
}
