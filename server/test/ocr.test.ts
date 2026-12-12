import sharp from 'sharp';
import { afterAll, describe, expect, it } from 'vitest';
import { parseAlert } from '../src/parsers/extract.ts';
import { fromScreenshot, restoreRupeeSign, stopOcr } from '../src/parsers/sources.ts';

// Renders a receipt like a UPI app's "payment successful" screen, then runs the real OCR pipeline on it.
async function renderReceipt(lines: string[]): Promise<Buffer> {
  const rows = lines
    .map((l, i) => `<text x="40" y="${80 + i * 56}" font-family="Helvetica, Arial, sans-serif" font-size="30">${l}</text>`)
    .join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="720" height="${120 + lines.length * 56}">
    <rect width="100%" height="100%" fill="#ffffff"/>${rows}</svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

afterAll(stopOcr);

describe('screenshot OCR', () => {
  it('reads amount, payee and UPI reference from a GPay-style receipt', { timeout: 60_000 }, async () => {
    const image = await renderReceipt([
      'Paid to',
      'Swiggy',
      'swiggy@icici',
      'Rs 412.00',
      'Completed',
      '10 Dec 2026, 8:32 pm',
      'UPI transaction ID',
      '434512345678',
      'From: HDFC Bank 1234',
    ]);
    const src = await fromScreenshot(image);
    const parsed = parseAlert(src.text);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.alert).toMatchObject({
      amountPaise: 41200,
      direction: 'debit',
      mode: 'upi',
      merchant: 'Swiggy',
      utr: '434512345678',
      accountLast4: '1234',
      bank: 'HDFC Bank',
    });
    expect(parsed.alert.occurredAt?.toISOString()).toBe('2026-12-10T15:02:00.000Z');
  });
});

// Symbol boxes and confidences as Tesseract reported them for a real Paytm receipt at 1179 px (₹1,00,000).
function page(word: string, first: { confidence: number; height: number }) {
  const symbols = [...word].map((ch, i) => ({
    text: ch,
    confidence: i === 0 ? first.confidence : 98,
    bbox: { x0: 0, y0: 0, x1: 60, y1: i === 0 ? first.height : ch === ',' ? 32 : 84 },
  }));
  return { text: `Amount\n${word}\nRupees\n`, blocks: [{ paragraphs: [{ lines: [{ words: [{ text: word, symbols }] }] }] }] } as never;
}

describe('rupee sign read as "2"', () => {
  it('turns an unsure, short leading 2 back into ₹', () => {
    expect(restoreRupeeSign(page('21,00,000', { confidence: 85, height: 78 }))).toBe('Amount\n₹1,00,000\nRupees\n');
  });
  it('changes the amount, not the same digits inside a reference number', () => {
    const p = page('2500', { confidence: 85, height: 78 }) as unknown as { text: string };
    p.text = 'UPI Ref No 425001234\n2500\n';
    expect(restoreRupeeSign(p as never)).toBe('UPI Ref No 425001234\n₹500\n');
  });
  it('keeps a real 2: as tall as the digits, or read with confidence', () => {
    expect(restoreRupeeSign(page('2,500', { confidence: 85, height: 84 }))).toContain('\n2,500\n');
    expect(restoreRupeeSign(page('2,500', { confidence: 97, height: 78 }))).toContain('\n2,500\n');
  });
});
