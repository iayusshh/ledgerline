import { isBankSender, isMarketingSender } from './banks.ts';
import { extractBank, extractDate, normalize, toPaise } from './extract.ts';

// Monthly credit card statement emails. Five issuers, five layouts (docs/research-v2.md "Card statement
// emails"): Axis puts a labelled table row in the body, Kotak and SBI a label then its value on the next
// line, ICICI only a due date and the card, HDFC nothing but the PDF's file name. PDFs are never opened.

export interface ParsedStatement {
  bank: string;
  cardHint: string; // the card digits the email shows: 2 or 4
  statementDate: Date | null; // null: the email's own date stands in (ingest fills it)
  periodStart: Date | null;
  totalDuePaise: number | null;
  minDuePaise: number | null;
  dueDate: Date | null;
}

// HDFC's attachment: card mask, statement date, a counter (none before 2026). "4000XXXXXXXXXX12_01-12-2026_584.pdf"
const PDF_NAME = /^\d{4,6}X+(\d{2,4})_(\d{2}-\d{2}-\d{4})(?:_|\.pdf$)/i;
// "ending XX17", "ending with XXXX XXXX XXXX XX38", "Credit Card X5260", "Credit Card | XX4410"
const CARD_HINT = /(?:\bending(?:\s+with|\s+in)?|\bcard(?:\s+no\.?)?\s*\|?)\s*(?:[X*]+\s?)+(\d{2,4})\b/i;
const PERIOD = /\bperiod\s+(?:from\s+)?(.+?)\s+to\s+(.+)$/i;

const LABELS = [
  { field: 'totalDuePaise', wants: 'amount', re: /total\s+amount\s+due/i },
  { field: 'minDuePaise', wants: 'amount', re: /minimum\s+amount\s+due/i },
  { field: 'dueDate', wants: 'date', re: /payment\s+due\s+(?:date|by)/i },
] as const;
type Field = (typeof LABELS)[number]['field'];

const DATE = /\b\d{1,2}[-/]\d{1,2}[-/]\d{4}\b|\b\d{1,2}[- ]?[a-z]{3,9}[- ,]*\d{4}\b|\b[a-z]{3,9}\.? \d{1,2},? \d{4}\b/gi;
// Not part of a word, a mask or a date. "3100.5 Dr", "17,240.00", "Rs. 1,640.20"; "Cr" = nothing owed.
const AMOUNT = /(?<![\w.,/-])(?:(₹|rs\.?|inr)\s?)?(\d{1,3}(?:,\d{2,3})+(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)(?:\s?(dr|cr)\b)?(?![\w/-]|[.,]\d)/gi;
const LABEL_REACH = 300; // a value further than this from its label belongs to something else

type Value = { at: number; wants: 'amount' | 'date'; value: number | Date };

/** A bare integer only counts as money when it fills its table cell or line ("100" under a label). */
function aloneInCell(text: string, start: number, end: number): boolean {
  return text.slice(0, start).split(/[\n|]/).pop()!.trim() === '' && text.slice(end).split(/[\n|]/)[0].trim() === '';
}

function values(text: string): Value[] {
  const found: Value[] = [];
  for (const m of text.matchAll(DATE)) {
    const date = extractDate(m[0]);
    if (date) found.push({ at: m.index, wants: 'date', value: date });
  }
  for (const m of text.matchAll(AMOUNT)) {
    const [, currency, digits, side] = m;
    if (!currency && !side && !/[.,]/.test(digits) && !aloneInCell(text, m.index, m.index + m[0].length)) continue;
    const paise = side?.toLowerCase() === 'cr' ? 0 : toPaise(digits);
    if (paise !== null) found.push({ at: m.index, wants: 'amount', value: paise });
  }
  return found;
}

/**
 * Labels and values in reading order; each value goes to the oldest open label that wants its kind. That
 * reads both "label, value, label, value" (Kotak, SBI) and "label, label, label, then a row of values" (Axis).
 */
function labelledFields(text: string): Partial<Record<Field, number | Date>> {
  const labels = LABELS.flatMap(({ field, wants, re }) => {
    const m = text.match(re);
    return m ? [{ at: m.index! + m[0].length, field, wants }] : [];
  });
  const events = [...labels.map((l) => ({ ...l, label: true as const })), ...values(text)].sort((a, b) => a.at - b.at);
  const open: typeof labels = [];
  const out: Partial<Record<Field, number | Date>> = {};
  for (const e of events) {
    if ('label' in e) { open.push(e); continue; }
    const i = open.findIndex((l) => l.wants === e.wants && e.at - l.at <= LABEL_REACH);
    if (i >= 0) out[open.splice(i, 1)[0].field] = e.value;
  }
  return out;
}

export function parseStatement(rawText: string, sender: string, subject: string, attachmentNames: string[]): ParsedStatement | null {
  if (!isBankSender(sender) || isMarketingSender(sender)) return null; // CRED's "smart statement" is not a bank
  if (!/\bstatement\b/i.test(subject) || !/\bcard\b/i.test(subject)) return null; // alerts never say both
  const text = normalize(rawText);
  const bank = extractBank(text, sender);
  if (!bank) return null;

  const pdf = attachmentNames.map((n) => n.match(PDF_NAME)).find(Boolean);
  const cardHint = pdf?.[1] ?? text.match(CARD_HINT)?.[1];
  if (!cardHint) return null;

  const period = subject.match(PERIOD);
  const fields = labelledFields(text);
  const statement: ParsedStatement = {
    bank,
    cardHint,
    statementDate: (period && extractDate(period[2])) ?? (pdf && extractDate(pdf[2])) ?? null,
    periodStart: (period && extractDate(period[1])) ?? null,
    totalDuePaise: (fields.totalDuePaise as number | undefined) ?? null,
    minDuePaise: (fields.minDuePaise as number | undefined) ?? null,
    dueDate: (fields.dueDate as Date | undefined) ?? null,
  };
  // A card mail that only mentions a statement ("payment received towards your statement") has none of these.
  const isStatement = statement.dueDate || statement.totalDuePaise !== null || statement.statementDate;
  return isStatement ? statement : null;
}
