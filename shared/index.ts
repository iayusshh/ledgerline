// Shared between server and client: the vocabulary of the ledger and the shapes the API returns.
// Amounts are always integer paise (₹1 = 100) so we never do float arithmetic on money.

export const CATEGORIES = [
  'Food',
  'Groceries',
  'Shopping',
  'Transport',
  'Travel',
  'Bills',
  'Rent',
  'Subscriptions',
  'Entertainment',
  'Health',
  'Education',
  'Investments',
  'Transfers',
  'Cash',
  'Income',
  'Refunds',
  'Card repayment',
  'Self transfer',
  'Other',
] as const;
export type Category = (typeof CATEGORIES)[number];

// Money moving between the user's own accounts and cards. It is not spending or income, so the
// month totals, breakdowns and budgets leave it out; card repayments get their own total instead.
export const OUTSIDE_TOTALS: readonly Category[] = ['Card repayment', 'Self transfer'];
export const BUDGET_CATEGORIES = CATEGORIES.filter((c) => !OUTSIDE_TOTALS.includes(c));

export const MODES = ['upi', 'credit_card', 'debit_card', 'neft', 'imps', 'rtgs', 'netbanking', 'atm', 'cash', 'other'] as const;
export type Mode = (typeof MODES)[number];

export const MODE_LABELS: Record<Mode, string> = {
  upi: 'UPI',
  credit_card: 'Credit card',
  debit_card: 'Debit card',
  neft: 'NEFT',
  imps: 'IMPS',
  rtgs: 'RTGS',
  netbanking: 'Net banking',
  atm: 'ATM',
  cash: 'Cash',
  other: 'Other',
};

export type Direction = 'debit' | 'credit';
export type SourceKind = 'email' | 'screenshot' | 'manual';

export interface TransactionDTO {
  id: string;
  amountPaise: number;
  direction: Direction;
  mode: Mode;
  merchant: string;
  category: Category;
  occurredAt: string; // ISO
  bank: string | null;
  accountLast4: string | null;
  utr: string | null;
  note: string;
  sharePaise: number | null; // your part of a split debit; null = the whole amount is yours
  needsReview: boolean;
  balancePaise: number | null; // account balance printed in the alert, after this transaction
  foreignCurrency: string | null; // ISO 4217, when the spend was in another currency
  foreignAmountMinor: number | null; // original amount in that currency's minor unit (cents for USD)
  fxRate: number | null; // rupees per unit used to fill amountPaise
  sources: SourceKind[];
}

// GET /transactions: at most 500 rows, newest first; count and spentPaise cover every match.
export interface TransactionList {
  transactions: TransactionDTO[];
  count: number;
  spentPaise: number; // debits at your share, card repayments and self transfers left out
}

// statement: a credit card statement email, filed under its card on the Accounts page (no transaction)
export type ImportOutcome = 'created' | 'merged' | 'duplicate' | 'statement' | 'failed';

export interface ImportResult {
  name: string; // file name or "Pasted text"
  outcome: ImportOutcome;
  message?: string;
  transaction?: TransactionDTO;
}

export interface BudgetProgress {
  category: Category;
  limitPaise: number;
  spentPaise: number;
  status: 'ok' | 'warn' | 'over'; // warn at 80%
}

export interface MonthSummary {
  month: string; // YYYY-MM
  spentPaise: number;
  receivedPaise: number;
  repaidPaise: number; // paid towards credit card bills (outside spent)
  previousSpentPaise: number;
  byCategory: { category: Category; paise: number }[];
  byMode: { mode: Mode; paise: number }[];
  daily: { day: string; paise: number }[]; // spend per day, YYYY-MM-DD
  budgets: BudgetProgress[];
}

// GET /trends: spending per IST month, oldest first, zero-filled, ending with the current month.
export interface Trends {
  months: { month: string; spentPaise: number }[]; // month is YYYY-MM; only the asked category when filtered
  categories: Category[]; // categories with spending in the window, most first (ignores the filter)
}

export interface RecurringItem {
  merchant: string;
  cadence: 'weekly' | 'monthly';
  typicalPaise: number;
  count: number;
  lastPaidAt: string;
  nextExpectedAt: string;
  category: Category;
}

// GET /accounts. Registered (Profile) accounts only, once the user has any of that kind; otherwise the ones
// alerts name. A balance is the newer of the Profile balance and the newest alert's "Avl Bal", plus credits
// minus debits on the account since (docs/research-profile.md).
export interface BankAccount {
  profileId: string | null; // null: detected from alerts, not registered in Profile
  bank: string | null;
  last4: string;
  balancePaise: number | null; // null: no balance typed in Profile and none printed in an alert
  balanceAt: string | null; // ISO, the latest transaction (or anchor) the balance accounts for
  lastActivityAt: string | null; // ISO; null for a registered account no alert has named yet
}

export interface CardStatementSummary {
  statementDate: string; // ISO, IST midnight
  periodStart: string | null;
  totalDuePaise: number | null; // null: only in the statement PDF (HDFC, ICICI)
  minDuePaise: number | null;
  dueDate: string | null;
}

export interface Card {
  bank: string | null;
  digits: string; // last 4 from alerts, or the 2 or 4 digits a statement shows when no alert matched it
  latestStatement: CardStatementSummary | null;
  // The day after the latest statement, or the 1st of this IST month without one. Full amounts: the card
  // was charged in full even when you split the payment.
  cycle: { since: string; spentPaise: number; creditsPaise: number };
  profileId: string | null;
  paidSinceStatementPaise: number; // bill payments on or after the latest statement's date (0 without one)
  lastPayment: { amountPaise: number; paidAt: string } | null; // the newest bill payment to this card
}

export interface AccountsOverview {
  accounts: BankAccount[];
  cards: Card[];
}

// GET /profile, PUT /profile/accounts: the accounts the user says are theirs.
export const ACCOUNT_KINDS = ['bank', 'card'] as const;
export type AccountKind = (typeof ACCOUNT_KINDS)[number];

export interface ProfileAccount {
  id: string;
  kind: AccountKind;
  bank: string; // one of Profile.banks
  last4: string;
  balancePaise: number | null; // bank accounts only
  balanceAt: string | null; // ISO, when that balance was saved
}

export interface Profile {
  accounts: ProfileAccount[];
  banks: string[]; // names alerts report (server/src/parsers/banks.ts), for the bank picker
}

export interface UserDTO {
  id: string;
  name: string;
  email: string;
  demo: boolean; // a one-click demo account: deleted on sign-out or after 24 hours
}

export interface GmailStatus {
  configured: boolean; // the server has Google credentials
  connected: boolean;
  email: string | null;
  lastSyncedAt: string | null; // ISO
  sync: GmailSync | null; // the running or most recent sync since the server started
}

// Connected mailboxes sync when the last sync is older than this: a server timer, and the web app on open.
export const AUTO_SYNC_MS = 3 * 60 * 60 * 1000;

// A sync runs in the background; the client polls GET /api/gmail for this.
export interface GmailSync {
  running: boolean;
  total: number | null; // null while Gmail is still being searched
  done: number;
  counts: Record<ImportOutcome, number>;
  failed: { name: string; message: string }[]; // capped list of emails that couldn't be read
  error: string | null; // why the sync stopped early
  finishedAt: string | null; // ISO
}
