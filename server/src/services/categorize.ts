import type { Category, Direction, Mode } from '@ledgerline/shared';
import { MerchantRule } from '../models/merchantRule.ts';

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
const CARD_REPAYMENT_DEBIT =
  /\bcred(?:\s?club)?\b|credit\s?card\s+(?:bill|dues|repayment)|\bcard\s?bill\b|\bcc\s?(?:bill|payment)\b|sbicardp|bbps[^.]{0,40}\bcard\b|towards\s+(?:your\s+)?credit\s?card/i;
const CARD_REPAYMENT_CREDIT =
  /payment\s+(?:of\s+(?:rs\.?|inr|₹)\s*[\d,.]+\s+)?(?:has\s+been\s+)?(?:received|credited|posted)[^\n]{0,60}\bcard\b|thank\s+you\s+for\s+(?:your\s+|the\s+)?payment/i;

export function isCardRepayment(text: string, merchant: string, direction: Direction): boolean {
  const haystack = `${merchant}\n${text}`;
  return direction === 'debit' ? CARD_REPAYMENT_DEBIT.test(haystack) : CARD_REPAYMENT_CREDIT.test(text);
}

const nameTokens = (name: string) => name.toLowerCase().replace(/[^a-z ]/g, ' ').split(/\s+/).filter(Boolean);

/**
 * True when a payee name is the user's own name, allowing the truncation banks apply ("AYUSH ANA" for
 * Ayush Anand): at least two words, the first equal, each later one a prefix of the matching full word.
 */
export function isOwnName(payee: string, fullName: string): boolean {
  const p = nameTokens(payee);
  const f = nameTokens(fullName);
  if (p.length < 2 || f.length < 2 || p.length > f.length || p[0] !== f[0]) return false;
  return p.every((token, i) => f[i].startsWith(token));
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
  const rule = await MerchantRule.findOne({ userId, merchantKey: key }).lean();
  return rule ? rule.category : defaultCategory(merchant, direction, mode, text);
}
