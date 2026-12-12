// Records the walkthrough's real UI on a fresh demo account (local dev). Run from video/walkthrough: node capture/record.mjs
import { chromium } from 'playwright'; // npm i -D playwright (not a dependency of the app)
import { writeFileSync, renameSync, mkdirSync } from 'node:fs';
const DIR = new URL('.', import.meta.url).pathname; const B = 'http://localhost:5173';
const SAMPLES = new URL('../../../docs/samples/', import.meta.url).pathname;
const SMS = 'Sent Rs.412.00 From HDFC Bank A/C *4821 To SWIGGY On 08/12/26 Ref 434512345678';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await chromium.launch();
const log = {}; let state = null;
async function clip(name, fn) {
  mkdirSync(DIR + 'raw', { recursive: true });
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 2, colorScheme: 'dark', ...(state && { storageState: state }), recordVideo: { dir: DIR + 'raw', size: { width: 1920, height: 1080 } } });
  const p = await ctx.newPage(); const t0 = Date.now(); const events = [];
  const mark = (label) => events.push({ t: (Date.now() - t0) / 1000, label });
  const click = async (loc, label) => { await loc.scrollIntoViewIfNeeded(); await wait(250); const b = await loc.boundingBox(); events.push({ t: (Date.now() - t0) / 1000, label, x: b.x + b.width / 2, y: b.y + b.height / 2 }); await loc.click(); };
  const scrollTo = (text) => p.evaluate((t) => { const h = [...document.querySelectorAll('h1,h2,h3')].find((e) => e.textContent.trim().startsWith(t)); window.scrollTo({ top: h.getBoundingClientRect().top + scrollY - 140, behavior: 'smooth' }); }, text);
  await fn(p, { mark, click, scrollTo, ctx });
  mark('end'); await ctx.close();
  renameSync(await p.video().path(), DIR + name + '.webm'); log[name] = events; console.log(name, events.length);
}
await clip('w2-signin', async (p, { mark, click, ctx }) => {
  await p.goto(B + '/sign-in'); await wait(2500); mark('ready');
  await click(p.getByRole('button', { name: /Try the demo/ }), 'demo'); await p.waitForURL(B + '/'); mark('overview'); await wait(3500);
  state = await ctx.storageState();
});
await clip('w3-overview', async (p, { mark, click, scrollTo }) => {
  await p.goto(B + '/'); await wait(4000); mark('counted');
  await scrollTo('Last 6 months'); await wait(1600); mark('trends');
  await click(p.locator('label.trend-chip', { hasText: 'Food' }), 'food'); await wait(2000);
  await click(p.locator('label.trend-chip', { hasText: /^All$/ }), 'all'); await wait(1500);
  await p.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' })); await wait(1200);
  await click(p.getByRole('button', { name: 'Previous month' }), 'prev'); await wait(2000);
  await click(p.getByRole('button', { name: 'Next month' }), 'next'); await wait(1200);
  const n = p.getByRole('button', { name: 'Next month' }); const b = await n.boundingBox();
  await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2); mark('disabled'); await wait(2200);
});
await clip('w4-ledger', async (p, { mark, click }) => {
  await p.goto(B + '/transactions'); await wait(2500); mark('ready');
  const s = p.getByPlaceholder('Search merchants'); await click(s, 'search'); await s.pressSequentially('swi', { delay: 260 }); await wait(1500);
  await click(p.getByText('All time', { exact: true }), 'alltime'); await wait(2000);
  await click(p.locator('button.transaction-row').first(), 'row'); await wait(1800); mark('sheet');
  await click(p.locator('label.split-mode', { hasText: 'Equally' }), 'equally'); await wait(1800);
  await click(p.getByText('Apply to all payments to this merchant'), 'apply'); await wait(1400);
  await click(p.getByRole('button', { name: 'Save changes' }), 'save'); await wait(2500);
});
await clip('w5-budgets', async (p, { mark }) => {
  await p.goto(B + '/budgets'); await wait(5000); mark('shown');
  await p.mouse.wheel(0, 300); await wait(2500);
});
await clip('w6-import', async (p, { mark, click }) => {
  await p.goto(B + '/import'); await wait(2000); mark('ready');
  await click(p.getByText('Try sample alerts'), 'samples'); await wait(1000);
  await click(p.getByRole('button', { name: 'Import alerts' }), 'import1'); await wait(3500); mark('created');
  await click(p.getByRole('button', { name: 'Import alerts' }), 'import2'); await wait(3000); mark('duplicates');
  const box = p.getByPlaceholder(/Paste the full text/); await click(box, 'box'); await box.fill(SMS); await wait(900);
  await click(p.getByRole('button', { name: 'Import alerts' }), 'import3'); await wait(2800); mark('merged');
  await click(p.getByText('Screenshots', { exact: true }).first(), 'shots'); await wait(1000);
  await p.locator('input[type=file]').first().setInputFiles(SAMPLES + 'upi-receipt.png'); await wait(900);
  await click(p.getByRole('button', { name: /^Import screenshots/ }), 'import4');
  await p.getByText('Chai Point').first().waitFor({ timeout: 30000 }); mark('ocr'); await wait(2500);
  await click(p.getByText('Email files', { exact: true }).first(), 'emails'); await wait(1000);
  await p.locator('input[type=file]').first().setInputFiles(SAMPLES + 'hdfc-alert.eml'); await wait(900);
  await click(p.getByRole('button', { name: /^Import emails/ }), 'import5'); await wait(2800); mark('eml');
  await click(p.getByText('Gmail', { exact: true }).first(), 'gmail'); await wait(3500);
});
await clip('w8-accounts', async (p, { mark, click }) => {
  await p.goto(B + '/accounts'); await wait(3000); mark('ready');
  await p.mouse.wheel(0, 500); await wait(3000); mark('cards');
  await p.mouse.wheel(0, -500); await wait(1000);
  await click(p.locator('button.avatar'), 'avatar'); await wait(3500);
});
{ const ctx = await browser.newContext({ storageState: state }); const p = await ctx.newPage(); await p.goto(B + '/'); await wait(1200);
  await p.getByRole('button', { name: 'Sign out' }).click(); await wait(1000); await ctx.close(); }
writeFileSync(DIR + 'events.json', JSON.stringify(log, null, 1)); await browser.close();
