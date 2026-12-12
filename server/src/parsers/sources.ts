import { createHash } from 'node:crypto';
import { simpleParser } from 'mailparser';
import sharp from 'sharp';
import { createWorker, type Page, type Worker } from 'tesseract.js';
import { extractAmount, extractDirection, extractForeignAmount, normalize } from './extract.ts';

// Turn raw inputs (pasted text, .eml files, screenshots) into plain text + a content hash.
// The hash is what we store for duplicate detection; the content itself is discarded.

export interface SourceText {
  text: string;
  sender: string;
  sentAt: Date | null;
  hash: string;
  subject?: string;
  attachmentNames?: string[]; // file names only: card statements name the card and date in the PDF's name
}

const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');

export function fromPastedText(text: string): SourceText {
  const clean = normalize(text);
  return { text: clean, sender: '', sentAt: null, hash: sha256(clean.toLowerCase()) };
}

/**
 * Several alerts pasted at once: split on a line of dashes or a gap of two blank lines. SMS copied one per
 * line are split per line too, but only when every line is a whole alert (an amount and a debit/credit
 * word), so an email whose lines are parts of one alert stays together.
 */
export function splitPaste(text: string): string[] {
  return text
    .split(/\n\s*-{3,}\s*\n|\n{3,}/)
    .flatMap((chunk) => {
      const lines = chunk.split('\n').map((l) => normalize(l)).filter(Boolean);
      const perLine = lines.length > 1 && lines.every((l) => (extractAmount(l) || extractForeignAmount(l)) && extractDirection(l));
      return perLine ? lines : [chunk];
    })
    .filter((c) => c.trim().length >= 10);
}

export async function fromEml(file: Buffer): Promise<SourceText> {
  const mail = await simpleParser(file);
  const body = mail.text || (typeof mail.html === 'string' ? htmlToText(mail.html) : '');
  const text = normalize(`${mail.subject ?? ''}\n${body}`);
  return {
    text,
    sender: mail.from?.text ?? '',
    sentAt: mail.date ?? null,
    hash: sha256(normalize(body).toLowerCase()), // body only: re-forwarded copies get new subjects
    subject: mail.subject,
    attachmentNames: mail.attachments.flatMap((a) => (a.filename ? [a.filename] : [])),
  };
}

function htmlToText(html: string): string {
  return html
    .replace(/<(style|script)[\s\S]*?<\/\1>/gi, '')
    .replace(/<(br|\/p|\/div|\/tr|\/li|\/h\d)[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&#8377;|&#x20b9;/gi, '₹');
}

let worker: Promise<Worker> | null = null;

export async function fromScreenshot(image: Buffer): Promise<SourceText> {
  // Upscale + grayscale + contrast stretch noticeably improves Tesseract on phone screenshots.
  const prepared = await sharp(image)
    .rotate()
    .resize({ width: 1400, withoutEnlargement: false })
    .grayscale()
    .normalize()
    .png()
    .toBuffer();
  // ponytail: one shared OCR worker processes images one at a time; use a worker pool if imports get busy.
  worker ??= createWorker('eng');
  const { data } = await (await worker).recognize(prepared, {}, { text: true, blocks: true });
  const text = normalize(restoreRupeeSign(data)).replace(/(\w) ?@ ?(\w)/g, '$1@$2'); // OCR splits UPI IDs: "swiggy @icici"
  return { text, sender: '', sentAt: null, hash: sha256(image) };
}

/**
 * Tesseract has no "₹", and on a big receipt amount it sometimes reads the sign as "2" (₹1,00,000 -> 21,00,000).
 * Seen on Paytm at 828, 1179 and 2000 px wide: that "2" is the one unsure symbol (84-88 vs 96-99 for the digits)
 * and shorter than them (the sign is ~93% of digit height, a real "2" matches its neighbours). Both together
 * mark it as the sign. Receipts that spell the amount out are also checked against the words (extract.ts).
 */
export function restoreRupeeSign(page: Pick<Page, 'text' | 'blocks'>): string {
  let text = page.text;
  for (const block of page.blocks ?? []) for (const para of block.paragraphs) for (const line of para.lines) {
    for (const word of line.words) {
      if (!/^2\d{1,3}(,\d{2,3})*(\.\d{1,2})?$/.test(word.text)) continue;
      const [first, ...rest] = word.symbols;
      const digits = rest.filter((s) => /\d/.test(s.text));
      if (!first || digits.length < 2) continue;
      const height = (s: (typeof digits)[number]) => s.bbox.y1 - s.bbox.y0;
      const tallest = Math.max(...digits.map(height));
      const sure = Math.min(...digits.map((s) => s.confidence));
      if (first.confidence < 92 && sure >= 95 && height(first) < 0.96 * tallest) {
        // Only the standalone amount: the same digits inside a UPI reference stay as they are.
        const standalone = new RegExp(`(?<![\\d,.])${word.text.replace(/\./g, '\\.')}(?![\\d,.])`);
        text = text.replace(standalone, `₹${word.text.slice(1)}`);
      }
    }
  }
  return text;
}

export async function stopOcr(): Promise<void> {
  if (worker) await (await worker).terminate();
  worker = null;
}
