import { createHash } from 'node:crypto';
import { simpleParser } from 'mailparser';
import sharp from 'sharp';
import { createWorker, type Worker } from 'tesseract.js';
import { normalize } from './extract.ts';

// Turn raw inputs (pasted text, .eml files, screenshots) into plain text + a content hash.
// The hash is what we store for duplicate detection; the content itself is discarded.

export interface SourceText {
  text: string;
  sender: string;
  sentAt: Date | null;
  hash: string;
  subject?: string;
}

const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');

export function fromPastedText(text: string): SourceText {
  const clean = normalize(text);
  return { text: clean, sender: '', sentAt: null, hash: sha256(clean.toLowerCase()) };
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
  const { data } = await (await worker).recognize(prepared);
  const text = normalize(data.text).replace(/(\w) ?@ ?(\w)/g, '$1@$2'); // OCR splits UPI IDs: "swiggy @icici"
  return { text, sender: '', sentAt: null, hash: sha256(image) };
}

export async function stopOcr(): Promise<void> {
  if (worker) await (await worker).terminate();
  worker = null;
}
