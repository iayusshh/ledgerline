// Records the real app (local dev, demo account) for the launch film. Run: node capture/record.mjs
import { chromium } from 'playwright'; // npm i -D playwright (not a dependency of the app)
import { writeFileSync, renameSync, mkdirSync } from 'node:fs';
const DIR = new URL('.', import.meta.url).pathname; const B = 'http://localhost:5173';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await chromium.launch();
const log = {};
let state;
{ // sign into a fresh demo, keep its session
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, colorScheme: 'dark' });
  const p = await ctx.newPage(); await p.goto(B + '/sign-in'); await wait(1200);
  await p.getByRole('button', { name: /Try the demo/ }).click(); await p.waitForURL(B + '/'); await wait(800);
  state = await ctx.storageState(); await ctx.close();
}
async function clip(name, fn) {
  mkdirSync(DIR + 'raw', { recursive: true });
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 2, colorScheme: 'dark', storageState: state, recordVideo: { dir: DIR + 'raw', size: { width: 1920, height: 1080 } } });
  const p = await ctx.newPage(); const t0 = Date.now(); const events = [];
  const mark = (label) => events.push({ t: (Date.now() - t0) / 1000, label });
  const click = async (loc, label) => { const b = await loc.boundingBox(); events.push({ t: (Date.now() - t0) / 1000, label, x: b.x + b.width / 2, y: b.y + b.height / 2 }); await loc.click(); };
  await fn(p, { mark, click });
  mark('end'); await p.screenshot({ path: DIR + name + '-end.png' }); await ctx.close();
  renameSync(await p.video().path(), DIR + name + '.webm'); log[name] = events; console.log(name, events.length);
}
await clip('c1-sms', async (p, { mark, click }) => {
  await p.goto(B + '/import'); await wait(1500); mark('ready');
  const box = p.getByRole('textbox').first(); await click(box, 'textbox'); await wait(300);
  mark('typing'); await box.pressSequentially(`${(await import('node:fs')).readFileSync(DIR + 'sms.txt', 'utf8').trim()}`, { delay: 14 }); mark('typed');
  await wait(600); await click(p.getByRole('button', { name: 'Import alerts' }), 'import'); await wait(3000);
});
await clip('c2-eml', async (p, { mark, click }) => {
  await p.goto(B + '/import'); await wait(1500); mark('ready');
  await click(p.getByText('Email files', { exact: true }).first(), 'tab'); await wait(900);
  await p.locator('input[type=file]').first().setInputFiles(DIR + 'hdfc-swiggy.eml'); mark('file'); await wait(900);
  await click(p.getByRole('button', { name: /^Import emails/ }), 'import'); await wait(3000);
});
await clip('c3-shot', async (p, { mark, click }) => {
  await p.goto(B + '/import'); await wait(1500); mark('ready');
  await click(p.getByText('Screenshots', { exact: true }).first(), 'tab'); await wait(900);
  await p.locator('input[type=file]').first().setInputFiles(DIR + 'swiggy-receipt.png'); mark('file'); await wait(900);
  await click(p.getByRole('button', { name: /^Import screenshots/ }), 'import');
  await p.getByText(/Merged|Matched/).first().waitFor({ timeout: 30000 }); mark('result'); await wait(2500);
});
await clip('c4-ledger', async (p, { mark, click }) => {
  await p.goto(B + '/transactions'); await wait(2000); mark('ready');
  const s = p.getByPlaceholder(/Search/i); await click(s, 'search'); await s.pressSequentially('swiggy', { delay: 220 }); if ((await s.inputValue()) !== 'swiggy') { console.log('retyped', await s.inputValue()); await s.fill('swiggy'); } mark('typed'); await wait(3000);
});
await clip('c5-overview', async (p, { mark }) => {
  await p.goto(B + '/'); mark('load'); await wait(3500); mark('counted');
  const to = (text) => p.evaluate((t) => { const h = [...document.querySelectorAll('h2,h3')].find((e) => e.textContent.trim().startsWith(t)); window.scrollTo({ top: h.getBoundingClientRect().top + scrollY - 140, behavior: 'smooth' }); }, text);
  await to('Spending by category'); await wait(1400); mark('scrolled'); await wait(2600);
});
{ // end the demo
  const ctx = await browser.newContext({ storageState: state }); const p = await ctx.newPage(); await p.goto(B + '/'); await wait(1200);
  await p.getByRole('button', { name: 'Sign out' }).click(); await wait(1000); await ctx.close();
}
writeFileSync(DIR + 'events.json', JSON.stringify(log, null, 1)); await browser.close();
