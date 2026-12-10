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
  'Other',
] as const;
export type Category = (typeof CATEGORIES)[number];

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
  needsReview: boolean;
  sources: SourceKind[];
}

export type ImportOutcome = 'created' | 'merged' | 'duplicate' | 'failed';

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
  previousSpentPaise: number;
  byCategory: { category: Category; paise: number }[];
  byMode: { mode: Mode; paise: number }[];
  daily: { day: string; paise: number }[]; // spend per day, YYYY-MM-DD
  budgets: BudgetProgress[];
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

export interface UserDTO {
  id: string;
  name: string;
  email: string;
}

export interface GmailStatus {
  configured: boolean; // the server has Google credentials
  connected: boolean;
  email: string | null;
  lastSyncedAt: string | null; // ISO
}

export interface GmailSyncResult {
  results: ImportResult[];
  remaining: number; // matching emails left for the next sync (each sync is capped)
}
