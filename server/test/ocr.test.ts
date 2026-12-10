import sharp from 'sharp';
import { afterAll, describe, expect, it } from 'vitest';
import { parseAlert } from '../src/parsers/extract.ts';
import { fromScreenshot, stopOcr } from '../src/parsers/sources.ts';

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
