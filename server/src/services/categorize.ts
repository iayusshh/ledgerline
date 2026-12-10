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
