import type { Category, Direction, Mode } from '@ledgerline/shared';
import { MerchantRule } from '../models/merchantRule.ts';
import { isPlaceholderMerchant } from '../parsers/extract.ts';

// Starter keyword table. A user's own corrections (MerchantRule) always win over it.
const KEYWORDS: [RegExp, Category][] = [
  [/swiggy|zomato|eatsure|dominos|pizza|kfc|mcdonald|starbucks|cafe|restaurant|chaayos|burger/, 'Food'],
  [/blinkit|zepto|instamart|bigbasket|dmart|jiomart|grocer|kirana|supermarket|freshtohome|licious/, 'Groceries'],
  [/amazon|flipkart|myntra|ajio|meesho|nykaa|tatacliq|croma|reliance ?digital|ikea|decathlon/, 'Shopping'],
  [/uber|ola|rapido|metro|irctc|fastag|petrol|fuel|hpcl|bpcl|indianoil|iocl|shell|parking/, 'Transport'],
  [/makemytrip|goibibo|cleartrip|indigo|airindia|vistara|akasa|spicejet|oyo|airbnb|booking|redbus|ixigo/, 'Travel'],
  [/airtel|jio|vodafone|\bvi\b|bsnl|electricity|bescom|tatapower|adani ?electricity|water|gas|broadband|act ?fibernet|bill ?desk|billdesk/, 'Bills'],
  [/rent|nobroker|housing|landlord/, 'Rent'],
  [/netflix|spotify|hotstar|prime ?video|youtube|apple|google ?play|icloud|jiocinema|sonyliv|zee5|chatgpt|openai|notion/, 'Subscriptions'],
  [/bookmyshow|pvr|inox|district|steam|playstation/, 'Entertainment'],
  [/apollo|pharmeasy|1mg|netmeds|practo|hospital|clinic|pharmacy|medplus|cult ?fit|cultfit/, 'Health'],
  [/udemy|coursera|unacademy|byju|school|college|university|tuition/, 'Education'],
  [/zerodha|groww|upstox|kuvera|coin|mutual ?fund|\bsip\b|nps|ppf|indmoney/, 'Investments'],
];

// Paying a credit card bill moves money between the user's own products: the bank side is a debit
// to CRED / the card issuer, the card side is a "payment received" credit. Neither is spending or income.
// Bank-side debits are judged by the payee only: card alert footers ("pay your credit card bill…") made
// whole-body matching file ordinary card purchases as repayments.
const CARD_PAYEE = /\bcred\b|^club$|credit\s?card\s?(?:bill|payment|dues|repayment)|\bcard\s?bill\b|\bcc\s?(?:bill|payment)\b|sbicard/i;
const CARD_PAYMENT_RECEIVED =
  /payment\s+(?:of\s+(?:rs\.?|inr|₹)\s*[\d,.]+\s+)?(?:has\s+been\s+)?(?:received|credited|posted)[^\n]{0,60}\bcard\b|thank\s+you\s+for\s+(?:your\s+|the\s+)?payment/i;
const CARD_REFUND = /refund|revers|cashback|chargeback/i;

export function isCardRepayment(text: string, merchant: string | null, direction: Direction, mode: Mode): boolean {
  // Judged by the payee alone. The mode can't decide it: Axis words a card bill payment from a bank account
  // "CreditCard Payment XX 8886", which reads as a card spend.
  // ponytail: rent paid with a card through CRED would count as a repayment; needs a "paid via card" signal
  if (direction === 'debit') return merchant !== null && CARD_PAYEE.test(merchant);
  if (mode !== 'credit_card') return false;
  // Money into a credit card is a bill payment unless it is a refund.
  return CARD_PAYMENT_RECEIVED.test(text) || (!merchant && !CARD_REFUND.test(text));
}

const nameTokens = (name: string) => name.toLowerCase().replace(/[^a-z ]/g, ' ').split(/\s+/).filter(Boolean);

/**
 * True when a payee name is the user's own name, allowing the truncation banks apply ("AYUSH ANA" for
 * Ayush Anand): at least two words, the first equal, each later one the full word or a prefix of 2+
 * letters. A bare initial ("AYUSH A") fits anyone with that first name and initial, so it doesn't count.
 */
export function isOwnName(payee: string, fullName: string): boolean {
  const p = nameTokens(payee);
  const f = nameTokens(fullName);
  if (p.length < 2 || f.length < 2 || p.length > f.length || p[0] !== f[0]) return false;
  return p.every((token, i) => token === f[i] || (token.length >= 2 && f[i].startsWith(token)));
}

export function defaultCategory(merchant: string, direction: Direction, mode: Mode, text = ''): Category {
  const haystack = `${merchant} ${text}`.toLowerCase();
  if (direction === 'credit') {
    return /refund|reversal|reversed|cashback/.test(haystack) ? 'Refunds' : 'Income';
  }
  if (mode === 'atm') return 'Cash';
  for (const [re, category] of KEYWORDS) if (re.test(haystack)) return category;
  return 'Other';
}

export async function categorize(
  userId: string,
  key: string,
  merchant: string,
  direction: Direction,
  mode: Mode,
  text = '',
): Promise<Category> {
  // A placeholder name says nothing about the payee; a rule saved under one before this check is ignored.
  const rule = isPlaceholderMerchant(merchant) ? null : await MerchantRule.findOne({ userId, merchantKey: key }).lean();
  return rule ? rule.category : defaultCategory(merchant, direction, mode, text);
}
