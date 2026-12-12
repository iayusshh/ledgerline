// Banks and credit card issuers regulated by RBI. Source and caveats: docs/research-banks.md.
//
// RBI made every Indian bank move to a `<name>.bank.in` domain (circular of 22 Apr 2025), and only banks
// can register one, so any sender under `.bank.in` is a bank. `domains` lists the older domains a bank
// or its card arm may still send alerts from (SBI Card, BOBCARD, Amex and other foreign banks).
// Order matters for name detection: more specific names come first ("State Bank of India" before
// "Bank of India", "City Union Bank" before "Union Bank").

export interface Issuer {
  name: string;
  match: RegExp; // tested against the sender address and the alert text
  domains: string[]; // legacy sender domains outside .bank.in
}

export const ISSUERS: Issuer[] = [
  // Public sector
  { name: 'SBI', match: /\bsbi\b|state\s?bank\s?of\s?india|sbicard|sbi\s?card|alerts\.sbi/i, domains: ['sbi.co.in', 'alerts.sbi', 'sbicard.com'] },
  { name: 'Bank of Baroda', match: /bank\s?of\s?baroda|\bbobcard\b|bob\s?financial/i, domains: ['bankofbaroda.com', 'bankofbaroda.co.in', 'bobcard.co.in', 'bobfinancial.com'] },
  { name: 'Central Bank of India', match: /central\s?bank\s?of\s?india/i, domains: ['centralbankofindia.co.in'] },
  { name: 'Bank of India', match: /(?<!state\s?|central\s?|union\s?)bank\s?of\s?india/i, domains: ['bankofindia.co.in'] },
  { name: 'Bank of Maharashtra', match: /bank\s?of\s?maharashtra/i, domains: ['bankofmaharashtra.in'] },
  { name: 'Canara Bank', match: /canara/i, domains: ['canarabank.com', 'canarabank.in'] },
  { name: 'Indian Overseas Bank', match: /indian\s?overseas\s?bank|\biob\b/i, domains: ['iob.in'] },
  { name: 'Punjab National Bank', match: /punjab\s?national\s?bank|\bpnb\b/i, domains: ['pnb.co.in', 'pnbindia.in'] },
  { name: 'Punjab & Sind Bank', match: /punjab\s?(?:&|and)\s?sind/i, domains: ['psbindia.com'] },
  { name: 'UCO Bank', match: /\buco\s?bank\b/i, domains: ['ucobank.com'] },
  { name: 'City Union Bank', match: /city\s?union\s?bank/i, domains: ['cityunionbank.com'] },
  { name: 'Union Bank of India', match: /union\s?bank/i, domains: ['unionbankofindia.co.in'] },
  { name: 'Indian Bank', match: /\bindian\s?bank\b|indianbank/i, domains: ['indianbank.in', 'indianbank.co.in'] },
  // Private sector
  { name: 'HDFC Bank', match: /hdfc/i, domains: ['hdfcbank.net', 'hdfcbank.com'] },
  { name: 'ICICI Bank', match: /icici/i, domains: ['icicibank.com'] },
  { name: 'Axis Bank', match: /axis/i, domains: ['axisbank.com'] },
  { name: 'Kotak Bank', match: /kotak/i, domains: ['kotak.com'] },
  { name: 'IDFC FIRST Bank', match: /idfc/i, domains: ['idfcfirstbank.com'] },
  { name: 'IndusInd Bank', match: /indusind/i, domains: ['indusind.com'] },
  { name: 'YES Bank', match: /\byes\s?bank\b/i, domains: ['yesbank.in'] },
  { name: 'RBL Bank', match: /\brbl\s?bank\b|rblbank/i, domains: ['rblbank.com'] },
  { name: 'Federal Bank', match: /federal\s?bank/i, domains: ['federalbank.co.in'] },
  { name: 'IDBI Bank', match: /\bidbi\b/i, domains: ['idbibank.in', 'idbi.co.in'] },
  { name: 'Bandhan Bank', match: /bandhan/i, domains: ['bandhanbank.com'] },
  { name: 'CSB Bank', match: /\bcsb\s?bank\b|catholic\s?syrian/i, domains: ['csb.co.in'] },
  { name: 'DCB Bank', match: /\bdcb\s?bank\b/i, domains: ['dcbbank.com'] },
  { name: 'Dhanlaxmi Bank', match: /dhanla?xmi|dhanbank/i, domains: ['dhanbank.com'] },
  { name: 'J&K Bank', match: /\bj\s?&\s?k\s?bank\b|jammu\s?(?:&|and)\s?kashmir\s?bank|jkbank/i, domains: ['jkbank.com'] },
  { name: 'Karnataka Bank', match: /karnataka\s?bank/i, domains: ['karnatakabank.com'] },
  { name: 'Karur Vysya Bank', match: /karur\s?vysya|\bkvb\b/i, domains: ['kvb.co.in'] },
  { name: 'Nainital Bank', match: /nainital\s?bank/i, domains: ['nainitalbank.co.in'] },
  { name: 'South Indian Bank', match: /south\s?indian\s?bank/i, domains: ['southindianbank.com', 'sib.co.in'] },
  { name: 'Tamilnad Mercantile Bank', match: /tamilnad\s?mercantile|\btmb\b/i, domains: ['tmb.in'] },
  // Small finance banks
  { name: 'AU Small Finance Bank', match: /\bau\s?(?:small\s?finance\s?)?bank\b|aubank/i, domains: ['aubank.in'] },
  { name: 'Equitas Small Finance Bank', match: /equitas/i, domains: ['equitasbank.com'] },
  { name: 'ESAF Small Finance Bank', match: /\besaf\b/i, domains: ['esafbank.com'] },
  { name: 'slice Small Finance Bank', match: /\bslice\s?(?:small\s?finance\s?)?bank\b/i, domains: [] },
  { name: 'Suryoday Small Finance Bank', match: /suryoday/i, domains: ['suryodaybank.com'] },
  { name: 'Unity Small Finance Bank', match: /\bunity\s?(?:small\s?finance\s?)?bank\b/i, domains: ['theunitybank.com'] },
  { name: 'Utkarsh Small Finance Bank', match: /utkarsh/i, domains: ['utkarsh.bank'] },
  { name: 'Ujjivan Small Finance Bank', match: /ujjivan/i, domains: ['ujjivansfb.in'] },
  { name: 'Jana Small Finance Bank', match: /\bjana\s?(?:small\s?finance\s?)?bank\b/i, domains: ['janabank.com'] },
  // Payments banks: the full name, since "Paytm" or "Airtel" alone is usually the merchant
  { name: 'Airtel Payments Bank', match: /airtel\s?payments\s?bank/i, domains: [] },
  { name: 'India Post Payments Bank', match: /india\s?post\s?payments\s?bank|\bippb\b/i, domains: [] },
  { name: 'Fino Payments Bank', match: /fino\s?payments\s?bank/i, domains: [] },
  { name: 'Jio Payments Bank', match: /jio\s?payments\s?bank/i, domains: [] },
  { name: 'Paytm Payments Bank', match: /paytm\s?payments\s?bank/i, domains: [] },
  // Foreign banks that issue credit cards in India (RBI card statistics, Oct 2026)
  { name: 'American Express', match: /american\s?express|\bamex\b|aexp/i, domains: ['americanexpress.com', 'aexp.com'] },
  { name: 'HSBC', match: /\bhsbc\b/i, domains: ['hsbc.co.in'] },
  { name: 'Standard Chartered', match: /standard\s?chartered|\bscb\b/i, domains: ['sc.com'] },
  { name: 'Citibank', match: /\bciti(?:bank)?\b/i, domains: ['citi.com', 'citibank.co.in'] },
  { name: 'DBS Bank', match: /\bdbs\b/i, domains: ['dbs.com'] },
  { name: 'SBM Bank', match: /\bsbm\s?bank\b|sbmbank/i, domains: ['sbmbank.co.in'] },
];

export const LEGACY_DOMAINS = ISSUERS.flatMap((issuer) => issuer.domains);

// Seen in a real inbox (Dec 2026): offers, scam-awareness quizzes and advisories whose example amounts
// ("Maximum Transfer Amount: ₹3,00,000") parsed as spends. These addresses never sent a transaction alert.
// Offers, loans and safety notices, never alerts (the owner's 12-month scan, docs/research-ingestion.md).
export const MARKETING_DOMAINS = [
  'customer.icici.bank.in', 'custcomm.icici.bank.in', 'custcomm.icicibank.com', 'customercomm.icicibank.com',
  'communications.bankofindia.bank.in', 'mailers.hdfcbank.bank.in', 'mailers.hdfcbank.net', 'updates.hdfcbank.bank.in',
  'digital.axisbankmail.bank.in',
];

export function isMarketingSender(from: string): boolean {
  const m = from.match(/([a-z0-9._%+\-]+)@([a-z0-9.\-]+)/i);
  if (!m) return false;
  return /^(promotional|marketing|offers?|newsletter)$/i.test(m[1]) || MARKETING_DOMAINS.includes(m[2].toLowerCase());
}

/** The domain of a From header ("HDFC Bank <alerts@hdfcbank.bank.in>" → "hdfcbank.bank.in"). */
export function senderDomain(from: string): string | null {
  const m = from.match(/@([a-z0-9.-]+)/i);
  return m ? m[1].toLowerCase() : null;
}

/** True when the email comes from a bank: any .bank.in domain, or a known card issuer's older domain. */
export function isBankSender(from: string): boolean {
  const domain = senderDomain(from);
  if (!domain) return false;
  return domain.endsWith('.bank.in') || LEGACY_DOMAINS.some((d) => domain === d || domain.endsWith(`.${d}`));
}
