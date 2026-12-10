import type { Direction, Mode } from '@ledgerline/shared';

// Field extractors for Indian bank alerts and UPI app receipts.
// Banks phrase the same facts differently ("debited by", "spent on", "Sent Rs."), so instead of one
// rigid template per bank we pull each field out independently with a small set of patterns.
// Every function is pure: text in, value (or null) out. The tests in test/parsers.test.ts pin them.

export interface ParsedAlert {
  amountPaise: number;
  direction: Direction;
  mode: Mode;
  merchant: string | null;
  occurredAt: Date | null;
  bank: string | null;
  accountLast4: string | null;
  utr: string | null;
}

const IST_OFFSET_MS = 330 * 60 * 1000;
const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
};

export function normalize(text: string): string {
  return text
    .replace(/ /g, ' ') // non-breaking spaces from HTML emails
    .replace(/[ \t]+/g, ' ')
    .replace(/\r/g, '')
    .replace(/\n\s*\n+/g, '\n')
    .trim();
}

/** "1,23,456.5" -> 12345650. String arithmetic, so no float rounding on money. */
export function toPaise(amount: string): number | null {
  const clean = amount.replace(/,/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(clean)) return null;
  const [rupees, frac = ''] = clean.split('.');
  const paise = Number(rupees) * 100 + Number(frac.padEnd(2, '0'));
  return paise > 0 ? paise : null;
}

// OCR often reads "₹" as "%", "?", "Z" or "=". We accept those only when they sit right before digits.
const MONEY = /(?:₹|rs\.?|inr|[%?=])\s?([0-9][0-9,]*(?:\.[0-9]{1,2})?)/gi;
const BALANCE_CONTEXT = /(bal(ance)?|limit|avl|available|outstanding|due)[^0-9]{0,15}$/i;

export function extractAmount(text: string): number | null {
  for (const m of text.matchAll(MONEY)) {
    const before = text.slice(Math.max(0, m.index - 30), m.index);
    if (BALANCE_CONTEXT.test(before)) continue; // "Avl Bal Rs 12,000" is not the transaction
    const paise = toPaise(m[1]);
    if (paise) return paise;
  }
  // SBI UPI alerts omit the currency: "A/C X1234 debited by 412.0 on date 10Dec26"
  const bare = text.match(/(?:debited|credited|spent|sent|paid|received)\s+(?:by|for|of|with)?\s*([0-9][0-9,]*\.[0-9]{1,2})\b/i);
  return bare ? toPaise(bare[1]) : null;
}

const DEBIT_WORDS = /\b(debited|debit|spent|sent|paid|withdrawn|used|using your|purchase|charged|transferred to|payment of)\b/i;
const CREDIT_WORDS = /\b(credited|credit|received|deposited|refund(ed)?|reversed|reversal|cashback)\b/i;

export function extractDirection(text: string): Direction | null {
  // "credit card" / "debit card" describe the instrument, not the money flow.
  const t = text.replace(/\b(credit|debit)\s+card\b/gi, 'card');
  const d = t.search(DEBIT_WORDS);
  const c = t.search(CREDIT_WORDS);
  if (d === -1 && c === -1) return null;
  if (d === -1) return 'credit';
  if (c === -1) return 'debit';
  return d < c ? 'debit' : 'credit';
}

export function extractMode(text: string): Mode {
  if (/\bupi\b|\bvpa\b/i.test(text)) return 'upi';
  if (/credit\s+card/i.test(text)) return 'credit_card';
  if (/debit\s+card/i.test(text)) return 'debit_card';
  if (/\bneft\b/i.test(text)) return 'neft';
  if (/\bimps\b/i.test(text)) return 'imps';
  if (/\brtgs\b/i.test(text)) return 'rtgs';
  if (/\batm\b|cash withdrawal|withdrawn/i.test(text)) return 'atm';
  if (/net\s?banking|internet banking/i.test(text)) return 'netbanking';
  if (/\bcard\b/i.test(text)) return 'debit_card';
  return 'other';
}

// The 12-digit UPI reference (UTR/RRN) shared by the bank alert and every UPI app receipt.
const UTR_LABELLED =
  /(?:utr|rrn|ref(?:erence)?\.?|upi\s*(?:txn|transaction)?\s*(?:ref(?:erence)?\.?)?|transaction\s*(?:reference)?)\s*(?:no\.?|number|id)?\s*(?:is)?\s*[:.\-#]?\s*(\d(?:\s?\d){11})(?!\d)/i;
const UTR_SLASHED = /UPI\/(?:[A-Z0-9]{2,4}\/)?(\d{12})(?!\d)/i;

export function extractUtr(text: string): string | null {
  const m = text.match(UTR_SLASHED) ?? text.match(UTR_LABELLED);
  if (m) return m[1].replace(/\s/g, '');
  if (/\bupi\b/i.test(text)) {
    const bare = text.match(/(?<![\d.,])\d{12}(?![\d.,])/);
    if (bare) return bare[0];
  }
  return null;
}

export function extractLast4(text: string): string | null {
  const masked = text.match(/(?:a\/?c|acct|account|card|from)[^\n]{0,30}?[x*]{1,}\s?(\d{3,4})\b/i);
  if (masked) return masked[1];
  const ending = text.match(/ending\s*(?:with|in)?\s*[x*]*(\d{4})\b/i);
  if (ending) return ending[1];
  const bankAndDigits = text.match(/bank\s*[-•·]?\s*(\d{4})\b/i); // GPay/Paytm: "HDFC Bank 1234"
  return bankAndDigits ? bankAndDigits[1] : null;
}

function istDate(y: number, mo: number, d: number, hh = 0, mm = 0, ss = 0): Date | null {
  if (y < 100) y += 2000;
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || hh > 23 || mm > 59) return null;
  return new Date(Date.UTC(y, mo - 1, d, hh, mm, ss) - IST_OFFSET_MS);
}

export function extractDate(text: string): Date | null {
  let y: number | undefined, mo: number | undefined, d: number | undefined;

  // Separators are [ -/,] only (never a newline), and we take the first candidate whose month is real:
  // OCR text like "412.00\nCompleted\n10" must not be read as day 00, month "Comp".
  const isMonth = (m: RegExpMatchArray, i: number) => m[i].toLowerCase() in MONTHS;
  const named = [...text.matchAll(/\b(\d{1,2})[ \-/]?([a-z]{3,4})[a-z]*[ \-/,]*'?(\d{4}|\d{2})\b/gi)].find((m) => isMonth(m, 2)); // 10-Dec-26, 10Dec26, 09 Dec, 2026
  const usStyle = [...text.matchAll(/\b([a-z]{3,4})[a-z]*\.? (\d{1,2}),? (\d{4})\b/gi)].find((m) => isMonth(m, 1)); // Dec 09, 2026
  const numeric = text.match(/\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})\b/); // 10-12-26, 09/12/2026
  const iso = text.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);

  if (named) {
    [d, mo, y] = [Number(named[1]), MONTHS[named[2].toLowerCase()], Number(named[3])];
  } else if (usStyle) {
    [mo, d, y] = [MONTHS[usStyle[1].toLowerCase()], Number(usStyle[2]), Number(usStyle[3])];
  } else if (iso) {
    [y, mo, d] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
  } else if (numeric) {
    [d, mo, y] = [Number(numeric[1]), Number(numeric[2]), Number(numeric[3])]; // Indian banks are day-first
  } else {
    return null;
  }

  const time = text.match(/\b(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([ap]\.?m\.?)?/i);
  let hh = 0, mm = 0, ss = 0;
  if (time) {
    [hh, mm, ss] = [Number(time[1]), Number(time[2]), Number(time[3] ?? 0)];
    const meridiem = time[4]?.toLowerCase().replace(/\./g, '');
    if (meridiem === 'pm' && hh < 12) hh += 12;
    if (meridiem === 'am' && hh === 12) hh = 0;
  }
  return istDate(y, mo, d, hh, mm, ss);
}

const VPA = /\b([a-z0-9][a-z0-9.\-_]{1,60}@[a-z]{2,20})\b(?!\.)/i;

// Ordered from most to least specific. Each captures the counterparty in group 1.
const MERCHANT_PATTERNS: RegExp[] = [
  /\bto VPA\s+[\w.\-]+@\w+\s+([A-Za-z][A-Za-z0-9 &.'\-]{1,60}?)\s+on\b/i, // HDFC: to VPA x@y NAME on
  /UPI\/P2[AM]\/\d{12}\/([^\n/]+)/i, // Axis: UPI/P2M/434512345678/SWIGGY
  /\bInfo:?\s*(?:UPI[-/](?:\d{12}[-/])?)?([A-Za-z][^\n.]{1,60}?)(?:\.|\s+The\b|\s+Avl\b|\n|$)/i, // ICICI: Info: AMAZON
  /\btrf to\s+([^\n]+?)\s+(?:Ref|refno|on)\b/i, // SBI: trf to SWIGGY Refno
  /\b(?:at|towards|on account of)\s+([A-Za-z0-9][\w &.'*\-/]{1,60}?)\s+on\b/i, // cards: at AMAZON on
  /\bPaid to\s*\n?\s*([^\n]+)/i, // GPay / PhonePe receipts
  /\b(?:Sent to|To|Received from|From)\s*:?\s*\n?\s*([A-Z][A-Za-z0-9 &.'\-]{1,50})\s*\n/, // Paytm "To Swiggy"
  /\bby\s+(?:a\/c linked to VPA\s+)?([A-Za-z][\w &.'\-]{2,50}?)(?:\s+on\b|\.|\n|$)/i, // credits: by ACME CORP
];

function prettify(name: string): string {
  const cleaned = name.replace(/\s+/g, ' ').replace(/[\s.,:;\-]+$/, '').trim();
  if (cleaned !== cleaned.toUpperCase()) return cleaned;
  return cleaned.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase()); // "AMAZON PAY" -> "Amazon Pay"
}

function vpaDisplay(vpa: string): string {
  const handle = vpa.split('@')[0];
  if (/\d{5,}/.test(handle)) return vpa.toLowerCase(); // "paytmqr2810050501@paytm" has no readable name
  return prettify(handle.replace(/[._\-]+/g, ' ').replace(/\d+/g, '').trim().toUpperCase()) || vpa;
}

export function extractMerchant(text: string): string | null {
  for (const re of MERCHANT_PATTERNS) {
    const m = text.match(re);
    if (!m) continue;
    const raw = m[1].trim();
    if (VPA.test(raw)) return vpaDisplay(raw.match(VPA)![1]);
    if (/^(your|the|a\/c|account|rs|inr|upi)\b/i.test(raw) || /^[\d\s,.]+$/.test(raw)) continue;
    return prettify(raw);
  }
  const vpa = text.match(VPA);
  return vpa ? vpaDisplay(vpa[1]) : null;
}

const BANKS: [RegExp, string][] = [
  [/hdfc/i, 'HDFC Bank'],
  [/icici/i, 'ICICI Bank'],
  [/\bsbi\b|state bank|sbicard|alerts\.sbi/i, 'SBI'],
  [/axis/i, 'Axis Bank'],
  [/kotak/i, 'Kotak Bank'],
  [/idfc/i, 'IDFC FIRST Bank'],
];

export function extractBank(text: string, sender = ''): string | null {
  for (const [re, name] of BANKS) if (re.test(sender)) return name;
  // Ignore UPI IDs: in "to VPA swiggy@icici" ICICI is the merchant's bank, not the user's.
  const withoutVpas = text.replace(new RegExp(VPA.source, 'gi'), ' ');
  for (const [re, name] of BANKS) if (re.test(withoutVpas)) return name;
  return null;
}

/** Key used to group a merchant across transactions and to learn category rules. */
export function merchantKey(merchant: string): string {
  return merchant.toLowerCase().replace(/@.*/, '').replace(/[^a-z]/g, '').slice(0, 40) || 'unknown';
}

export type ParseResult = { ok: true; alert: ParsedAlert } | { ok: false; reason: string };

export function parseAlert(rawText: string, sender = ''): ParseResult {
  const text = normalize(rawText);
  const amountPaise = extractAmount(text);
  if (!amountPaise) return { ok: false, reason: "Couldn't find an amount. Is this a transaction alert?" };
  const direction = extractDirection(text);
  if (!direction) return { ok: false, reason: "Couldn't tell if money went out or came in" };
  return {
    ok: true,
    alert: {
      amountPaise,
      direction,
      mode: extractMode(text),
      merchant: extractMerchant(text),
      occurredAt: extractDate(text),
      bank: extractBank(text, sender),
      accountLast4: extractLast4(text),
      utr: extractUtr(text),
    },
  };
}
