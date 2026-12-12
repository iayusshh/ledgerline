import { MODE_LABELS, MODES, type Direction, type Mode } from '@ledgerline/shared';
import { ISSUERS, senderDomain } from './banks.ts';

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
  counterpartyLast4: string | null; // the other side's masked account, when the alert names one
  utr: string | null;
  balancePaise: number | null; // the account's balance printed after the transaction ("Avl Bal")
  // A spend in another currency: amountPaise is 0 here and ingest converts it at that day's rate.
  foreignCurrency: string | null; // ISO 4217
  foreignAmountMinor: number | null; // in the currency's minor unit (cents for USD)
}

const IST_OFFSET_MS = 330 * 60 * 1000;
const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
  january: 1, february: 2, march: 3, april: 4, june: 6, july: 7, august: 8, september: 9, october: 10, november: 11, december: 12,
};

export function normalize(text: string): string {
  return text
    .normalize('NFKC') // SBI Card SMS use "math sans" letters; NFKC turns them into plain ASCII
    .replace(/\u00a0/g, ' ') // non-breaking spaces from HTML emails
    .replace(/[ \t]+/g, ' ')
    .replace(/\r/g, '')
    .replace(/\n\s*\n+/g, '\n')
    .trim();
}

/** "1,23,456.5" -> 12345650. String arithmetic, so no float rounding on money. */
export function toPaise(amount: string): number | null {
  return toMinor(amount, 2);
}

/** An amount in a currency's minor unit: digits = 2 for cents, 0 for yen. */
function toMinor(amount: string, digits: number): number | null {
  const clean = amount.replace(/,/g, '');
  if (!new RegExp(digits ? `^\\d+(\\.\\d{1,${digits}})?$` : '^\\d+$').test(clean)) return null;
  const [whole, frac = ''] = clean.split('.');
  const minor = Number(whole) * 10 ** digits + Number(frac.padEnd(digits, '0') || 0);
  return minor > 0 ? minor : null;
}

// OCR often reads "₹" as "%", "?", "Z" or "=". We accept those only when they sit right before digits.
const MONEY = /(?:₹|\brs\.?|\binr|[%?=])\s?([0-9][0-9,]*(?:\.[0-9]{1,2})?)/gi;
// A balance/limit keyword earlier in the same sentence: "Avl Bal Rs 12,000", "balance in A/c XX1234 is INR 12,000"
const BALANCE_CONTEXT = /\b(bal(ance)?|limit|lmt|avl|avb|available|outstanding|due)\b[^.;]{0,30}$/i;

/** The transaction amount and where it ends in the text (a balance is only read after it). */
function findAmount(text: string): { paise: number; end: number } | null {
  const digits = findDigitAmount(text);
  const spelled = amountInWords(text);
  if (!spelled) return digits;
  if (!digits) return spelled;
  // The words only correct the ₹-read-as-2 slip (21,00,000 next to "One Lakh"); anything else is boilerplate
  // like "limited to Rupees One Lakh Only per day", and the digits stand.
  const misread = String(digits.paise).startsWith('2') && Number(String(digits.paise).slice(1)) === spelled.paise;
  return misread ? { paise: spelled.paise, end: digits.end } : digits;
}

function findDigitAmount(text: string): { paise: number; end: number } | null {
  for (const m of text.matchAll(MONEY)) {
    const before = text.slice(Math.max(0, m.index - 40), m.index);
    if (BALANCE_CONTEXT.test(before)) continue; // "Avl Bal Rs 12,000" is not the transaction
    const paise = toPaise(m[1]);
    if (paise) return { paise, end: m.index + m[0].length };
  }
  // SBI UPI alerts omit the currency: "A/C X1234 debited by 412.0 on date 10Dec26"
  // OCR can drop a large "₹" glyph entirely, leaving the receipt's "Amount" label over a bare number (Paytm)
  const m =
    text.match(/(?:debited|credited|spent|sent|paid|received)\s+(?:by|for|of|with)?\s*([0-9][0-9,]*\.[0-9]{1,2})\b/i) ??
    text.match(/\bamount\s*:?\s*\n?\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)(?![\d,])/i);
  const paise = m && toPaise(m[1]);
  return paise ? { paise, end: m.index! + m[0].length } : null;
}

const NUMBER_WORDS: Record<string, number> = Object.fromEntries([
  ...'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'
    .split(' ').map((w, i) => [w, i]),
  ...'twenty thirty forty fifty sixty seventy eighty ninety'.split(' ').map((w, i) => [w, (i + 2) * 10]),
]);
const SCALE_WORDS: Record<string, number> = { thousand: 1e3, lakh: 1e5, lakhs: 1e5, lac: 1e5, lacs: 1e5, crore: 1e7, crores: 1e7 };

/** "One Lakh Twenty Three Thousand Four Hundred Fifty" -> 123450; null if any word isn't a number word. */
function wordsToNumber(words: string): number | null {
  let total = 0;
  let current = 0;
  for (const w of words.toLowerCase().split(/[\s-]+/).filter((x) => x && x !== 'and')) {
    if (w in NUMBER_WORDS) current += NUMBER_WORDS[w];
    else if (w === 'hundred') current *= 100;
    else if (w in SCALE_WORDS) { total += current * SCALE_WORDS[w]; current = 0; }
    else return null;
  }
  return total + current || null;
}

// Paytm and bank advices spell the amount out ("Rupees One Lakh Only"). Letters survive OCR where a big "₹"
// glyph doesn't (it comes out as "2", so ₹1,00,000 reads 21,00,000): findAmount uses them to undo that slip.
const AMOUNT_IN_WORDS = /\b(?:rupees|rs\.?|inr)\s+([a-z][a-z\s-]*?)(?:\s+and\s+([a-z][a-z\s-]*?)\s+paise)?\s+only\b/i;

function amountInWords(text: string): { paise: number; end: number } | null {
  const m = text.match(AMOUNT_IN_WORDS);
  if (!m || BALANCE_CONTEXT.test(text.slice(Math.max(0, m.index! - 40), m.index))) return null;
  const rupees = wordsToNumber(m[1]);
  const paise = m[2] ? wordsToNumber(m[2]) : 0;
  if (rupees === null || paise === null || paise >= 100) return null;
  return { paise: rupees * 100 + paise, end: m.index! + m[0].length };
}

export function extractAmount(text: string): number | null {
  return findAmount(text)?.paise ?? null;
}

// Currencies a card spend abroad or on a foreign site is likely to show, limited to those services/fx.ts can
// convert (ECB rates, plus the USD-pegged Gulf ones). Rupees always win when present.
const CURRENCIES = new Set(
  'USD EUR GBP AED SGD AUD CAD CHF JPY CNY HKD NZD SEK NOK DKK THB MYR IDR PHP KRW ZAR SAR QAR OMR BHD TRY BRL MXN PLN CZK HUF ILS ISK RON'.split(' '),
);
const FOREIGN_MONEY = /(?<![A-Za-z0-9])([A-Z]{3})\s?([0-9][0-9,]*(?:\.[0-9]{1,3})?)(?![\d])/g;

/** Decimal places of a currency's minor unit: 2 for USD (cents), 0 for JPY, 3 for KWD. */
export function minorDigits(currency: string): number {
  return new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2;
}

/** "USD 12.99 spent …" -> { currency: 'USD', minor: 1299 }. Only used when no rupee amount is found. */
export function extractForeignAmount(text: string): { currency: string; minor: number; end: number } | null {
  for (const m of text.matchAll(FOREIGN_MONEY)) {
    if (!CURRENCIES.has(m[1]) || BALANCE_CONTEXT.test(text.slice(Math.max(0, m.index - 40), m.index))) continue;
    const minor = toMinor(m[2], minorDigits(m[1]));
    if (minor) return { currency: m[1], minor, end: m.index + m[0].length };
  }
  return null;
}

// "Avl Bal", "Available balance is", "New balance is" in the same sentence, right before the figure.
// A card's limit or outstanding is not an account balance.
const BALANCE_LABEL = /\b(bal|balance)\b[^.;]{0,30}$/i;
const NOT_BALANCE = /\b(limit|lmt|outstanding|due)\b/i;

/** The account balance printed after the transaction amount ("… debited. Avl Bal Rs 1,550"). */
export function extractBalance(text: string, after: number): number | null {
  for (const m of text.matchAll(MONEY)) {
    if (m.index < after) continue;
    const sentence = text.slice(Math.max(0, m.index - 40), m.index).split(/[.;]\s/).pop()!;
    if (BALANCE_LABEL.test(sentence) && !NOT_BALANCE.test(sentence)) return toPaise(m[1]);
  }
  return null;
}

const DEBIT_WORDS = /\b(debited|debit|spent|sent|paid|withdrawn|used|using your|using card|done at|has been done on|completed|purchase|charged|transferred to|payment of|outward remittance transaction)\b/i;
const CREDIT_WORDS = /\b(credited|credit|received|deposited|refund(ed)?|reversed|reversal|cashback|inward remittance)\b/i;

export function extractDirection(text: string): Direction | null {
  // A card bill payment seen from the card side: "payment of Rs X has been received on your card". The card
  // must follow in the same sentence: "NEFT payment … credited to the beneficiary" is money going out.
  if (/\bpayment\s+(?:of\s+(?:rs\.?|inr|₹)\s*[\d,.]+\s+)?(?:has\s+been\s+)?(?:received|credited|posted)\b[^.\n]{0,60}\bcard\b/i.test(text)) return 'credit';
  // "credit card" / "debit card" describe the instrument, not the money flow; nor does Kotak's "available Credit Limit".
  const t = text.replace(/\b(credit|debit)\s+card\b/gi, 'card').replace(/\bcredit\s+limit\b/gi, 'limit');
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
  if (/\batm\b|cash withdrawal|cash wdl|withdrawn/i.test(text)) return 'atm';
  if (/net\s?banking|internet banking/i.test(text)) return 'netbanking';
  // "spent on HDFC Bank Card x9876", "Avl Limit": banks word credit card alerts this way; debit cards say so.
  if (/\bcard\b/i.test(text)) return /\bspent\b|\b(?:avl|available)\s+(?:credit\s+)?(?:limit|lmt)\b/i.test(text) ? 'credit_card' : 'debit_card';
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
  // Masks: XX1234, **1234, X1234, XXXXX713851 (take the last 4), "Debited from\nXXXXXX1234" (PhonePe)
  const masked = text.match(/(?:a\/?c|acc|acct|account|card|from)[\s\S]{0,30}?[x*]+\s?\d*?(\d{3,4})\b/i);
  if (masked) return masked[1];
  const plainCard = text.match(/\bcard\s+(?:no\.?\s*)?(\d{4})\b/i); // "SBI Debit Card 1234"
  if (plainCard) return plainCard[1];
  const ending = text.match(/ending\s*(?:with|in)?\s*[x*]*(\d{4})\b/i);
  if (ending) return ending[1];
  const bankAndDigits = text.match(/bank\s*[-•·]?\s*(\d{4})\b/i); // GPay/Paytm: "HDFC Bank 1234"
  return bankAndDigits ? bankAndDigits[1] : null;
}

// "to A/c XX5678" on a debit, "from A/c XX5678" on a credit: the other account, not the user's own.
export function extractCounterpartyLast4(text: string, direction: Direction): string | null {
  const word = direction === 'debit' ? '(?:to|towards|credited to|transferred to)' : '(?:from|by|debited from)';
  const m = text.match(new RegExp(`\\b${word}\\s+(?:your\\s+)?(?:a\\/?c|acc|acct|account)\\s*(?:no\\.?)?\\s*[x*]+\\d*?(\\d{4})\\b`, 'i'));
  return m ? m[1] : null;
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
  const named = [...text.matchAll(/\b(\d{1,2})[ \-/]?([a-z]{3,9})[ \-/,]*'?(\d{4}|\d{2})\b/gi)].find((m) => isMonth(m, 2)); // 10-Dec-26, 10Dec26, 09 Dec, 2026
  const usStyle = [...text.matchAll(/\b([a-z]{3,9})\.? (\d{1,2}),? (\d{4})\b/gi)].find((m) => isMonth(m, 1)); // Dec 09, 2026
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

const VPA = /\b([a-z0-9][a-z0-9.\-_]{1,60}@[a-z]{2,20})\b(?!\.[a-z])/i; // "x@y." ends a sentence, "x@bank.net" is an email

// Ordered from most to least specific. Each captures the counterparty in group 1.
const MERCHANT_PATTERNS: RegExp[] = [
  /\b(?:Sender|Recipient|Beneficiary|Payee)\s*:\s*([A-Za-z][A-Za-z0-9 &.'\-]{1,60}?)\s*\(VPA\b/i, // HDFC: Sender: NAME (VPA: **x@y)
  /\bVPA\s+\**[\w.\-]+@\w+\s+\(?([A-Za-z][A-Za-z0-9 &.'\-]{1,60}?)\)?\s+on\b/i, // HDFC: to/towards/by VPA [**]x@y (NAME) on
  /UPI\/P2[AM]\/\d{12}\/([^\n/.]+)/i, // Axis: UPI/P2M/434512345678/SWIGGY
  /;\s*([A-Za-z][^;.\n]{1,60}?)\s+credited\b/i, // ICICI / IDFC UPI debit: "...; NAME credited"
  /NEFT[ -](?:Cr-)?[A-Z0-9]{6,}-([A-Za-z][A-Za-z0-9 .&]{1,50}?)(?:-|\.\s|\.$|\n|$)/, // NEFT narration: NEFT-REF-PAYER
  /\bMerchant Name\s*:?\s*([^\n]+?)\s*(?:Axis Bank|\n|$)/i, // Axis card email
  /\bInfo[:\-]?\s*(?:UPI[-/](?:\d{12}[-/])?)?([A-Za-z][^\n.]{1,60}?)(?:\.|\s+The\b|\s+Avl\b|\n|$)/i, // ICICI: Info: AMAZON
  /\btrf to\s+([^\n]+?)\s+(?:Ref|refno|on)\b/i, // SBI: trf to SWIGGY Refno
  /\b(?:at|towards|on account of)\s+\.*([A-Za-z0-9][\w &.'*\-/]{1,60}?)\s+on\b/i, // cards: at AMAZON on
  /\bon \d[\w\-/]+ on ([A-Za-z][\w &.'\-]{1,40}?)(?:\.(?:\s|$)|\s+Avl|$)/i, // ICICI card SMS: on 06-Sep-25 on Swiggy.
  /\bPaid to\s*\n?\s*([^\n]+)/i, // GPay / PhonePe receipts
  // Paytm "To: Swiggy". After the name, OCR reads the verified badge as " I", "{2 -" or "&": skipped.
  /\b(?:Sent to|To|Received from|From)\s*:?\s*\n?\s*([A-Z][A-Za-z0-9 &.'\-]{1,50}?)(?:\s+(?:[Il|]|[^\sA-Za-z0-9]\S{0,2}))*\s*\n/,
  /\bto\s+([A-Za-z][A-Za-z0-9 &.'\-]{1,50}?)\s+on\b/i, // "From A/C *1234 To NAME On 01/01/26"
  /\bfrom\s+([A-Za-z][A-Za-z0-9 &.'\-]{2,60}?)(?:\s*\.(?:\s|$)|\s+on\b|\n|$)/i, // credits: received from NAME
  /\bby\s+(?:a\/c linked to VPA\s+)?([A-Za-z][\w &.'\-]{2,50}?)(?:\s+on\b|\.|\n|$)/i, // credits: by ACME CORP
];

// Captures that are clearly not a counterparty: our own account, a mask, a currency, a payment rail.
const NOT_A_NAME =
  /^(your|the|a\/c|ac|acc|account|acct|rs|inr|upi|x+\d|kotak|hdfc|icici|sbi|axis|idfc|neft|imps|nach|transfer|date)\b|\b(rs|inr)\b|^[\d\s,.]+$/i;
// Sentence fragments a loose pattern can grab from boilerplate ("we inform you that", "the information
// set out herein"). A payee name never contains these words, so the row gets the UPI ID or account instead.
const PROSE =
  /\b(you|your|we|our|us|that|this|these|them|they|herein|hereby|information|inform|e-?mail|please|using|continue|availing|benefits?|kindly|dear|customer|fraud\w*|beware|share|details|link|click|call|is|are|was|will|has|have)\b/i;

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

// A receipt's avatar shows the payee's initials beside the name, and OCR reads them onto the name's line:
// "Sneha Raj SR" -> "Sneha Raj".
function dropAvatarInitials(name: string): string {
  const m = name.match(/^(.+?)\s+([A-Z]{2,3})$/);
  if (!m) return name;
  const initials = m[1].split(/\s+/).map((w) => w[0]?.toUpperCase()).join('');
  return initials.endsWith(m[2]) || initials.startsWith(m[2]) ? m[1] : name;
}

export function extractMerchant(text: string): string | null {
  for (const re of MERCHANT_PATTERNS) {
    const m = text.match(re);
    if (!m) continue;
    const raw = dropAvatarInitials(m[1].trim());
    if (VPA.test(raw)) return vpaDisplay(raw.match(VPA)![1]);
    if (NOT_A_NAME.test(raw) || PROSE.test(raw)) continue;
    return prettify(raw.replace(/^(refund|reversal)\s+(from|of|for)\s+/i, ''));
  }
  const vpa = text.match(VPA);
  return vpa ? vpaDisplay(vpa[1]) : null;
}

export function extractBank(text: string, sender = ''): string | null {
  const domain = senderDomain(sender);
  for (const { name, match, domains } of ISSUERS) {
    if (match.test(sender) || (domain && domains.some((d) => domain === d || domain.endsWith(`.${d}`)))) return name;
  }
  // Ignore UPI IDs: in "to VPA swiggy@icici" ICICI is the merchant's bank, not the user's.
  const withoutVpas = text.replace(new RegExp(VPA.source, 'gi'), ' ');
  for (const { name, match } of ISSUERS) if (match.test(withoutVpas)) return name;
  return null;
}

/** Key used to group a merchant across transactions and to learn category rules. */
export function merchantKey(merchant: string): string {
  return merchant.toLowerCase().replace(/@.*/, '').replace(/[^a-z]/g, '').slice(0, 40) || 'unknown';
}

// No trustworthy payee name: name the other account if the alert shows it, never guess from prose.
export function fallbackMerchant(a: Pick<ParsedAlert, 'counterpartyLast4' | 'mode' | 'direction'>): string {
  if (a.counterpartyLast4) return `A/c ••${a.counterpartyLast4}`;
  const label = a.mode === 'other' ? 'Bank' : MODE_LABELS[a.mode];
  return `${label} ${a.direction === 'credit' ? 'credit' : 'payment'}`;
}

// Includes the raw mode ids: rows imported before the labels were used read "NETBANKING payment".
const PLACEHOLDER_LABELS = [...Object.values(MODE_LABELS), ...MODES.map((m) => m.replace('_', ' ')), 'Bank', 'Card bill']
  .map((l) => l.toLowerCase());

/**
 * Names the importer makes up when an alert names no payee ("UPI payment", "A/c ••1234", "Card bill
 * payment"). Many unrelated payments share them, so a category is never learned from one.
 */
export function isPlaceholderMerchant(name: string): boolean {
  const n = name.trim().toLowerCase();
  if (/^a\/c ••\d{4}$/.test(n)) return true;
  const m = n.match(/^(.+) (payment|credit)$/);
  return m !== null && PLACEHOLDER_LABELS.includes(m[1]);
}

// Messages that mention an amount but are not a completed payment.
const NOT_A_PAYMENT =
  /(?<!without )\b(otp|one[- ]time password)\b[^.]{0,60}?\b(is|for)\b|will be (debited|charged)|upcoming|e-?mandate|\bdeclined\b|unsuccessful|minimum amount due/i;
// Promotions and safety notes. Real alerts carry these as footers ("convert your transaction into EMI",
// HDFC's SmartEMI tip), so they only count up to the end of the sentence holding the amount.
const PROMOTION = /smart ?emi|limited[- ]time offer|offer details|\bfraudsters\b|\bbeware\b|\bconvert\b[^.]{0,40}\b(emis?|spent)\b/i;
const NOT_A_PAYMENT_REASON = 'Looks like an OTP, reminder or declined payment, not a completed transaction';

export type ParseResult = { ok: true; alert: ParsedAlert } | { ok: false; reason: string };

export function parseAlert(rawText: string, sender = ''): ParseResult {
  const text = normalize(rawText);
  if (NOT_A_PAYMENT.test(text)) return { ok: false, reason: NOT_A_PAYMENT_REASON };
  const amount = findAmount(text);
  const foreign = amount ? null : extractForeignAmount(text);
  if (!amount && !foreign) {
    return { ok: false, reason: PROMOTION.test(text) ? NOT_A_PAYMENT_REASON : "Couldn't find an amount. Is this a transaction alert?" };
  }
  const amountEnd = (amount ?? foreign)!.end;
  // Alerts state, promotions ask and exclaim: "Rs.5,000 spent? Convert it into SmartEMI!" is one sentence here.
  const sentenceEnd = text.slice(amountEnd).search(/\.(?=\s|$)|\n/);
  if (PROMOTION.test(text.slice(0, sentenceEnd < 0 ? undefined : amountEnd + sentenceEnd + 1))) {
    return { ok: false, reason: NOT_A_PAYMENT_REASON };
  }
  // Further down, a promotion word still rejects a mail with nothing that ties it to a real transaction:
  // every alert names a card or account, a reference or a date; offers and loan adverts name none.
  if (PROMOTION.test(text) && !extractLast4(text) && !extractUtr(text) && !extractDate(text)) {
    return { ok: false, reason: NOT_A_PAYMENT_REASON };
  }
  const direction = extractDirection(text);
  if (!direction) return { ok: false, reason: "Couldn't tell if money went out or came in" };
  const utr = extractUtr(text);
  let mode = extractMode(text);
  if (mode === 'other' && utr) mode = 'upi'; // PhonePe receipts show a UTR but never the word "UPI"
  return {
    ok: true,
    alert: {
      amountPaise: amount?.paise ?? 0,
      direction,
      mode,
      merchant: mode === 'atm' ? 'ATM withdrawal' : direction === 'debit' && /\boutward remittance\b/i.test(text) ? 'Outward remittance' : extractMerchant(text),
      occurredAt: extractDate(text),
      bank: extractBank(text, sender),
      accountLast4: extractLast4(text),
      counterpartyLast4: extractCounterpartyLast4(text, direction),
      utr,
      balancePaise: extractBalance(text, (amount ?? foreign)!.end),
      foreignCurrency: foreign?.currency ?? null,
      foreignAmountMinor: foreign?.minor ?? null,
    },
  };
}
