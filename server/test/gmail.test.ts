import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AUTO_SYNC_MS } from '@ledgerline/shared';
import { createApp, gmailConfig } from '../src/app.ts';
import { CardStatement } from '../src/models/cardStatement.ts';
import { GmailLink } from '../src/models/gmailLink.ts';
import { Transaction } from '../src/models/transaction.ts';
import { syncDueLinks, syncProgress } from '../src/services/gmail.ts';

// Google is faked at the fetch boundary: token endpoint, Gmail profile/list/get and revoke.
const base = { JWT_SECRET: 'x'.repeat(32), CLIENT_ORIGIN: 'http://localhost:5173', NODE_ENV: 'test' as const };
const configured = {
  ...base,
  GOOGLE_CLIENT_ID: 'client-id',
  GOOGLE_CLIENT_SECRET: 'client-secret',
  GMAIL_TOKEN_KEY: Buffer.alloc(32, 7).toString('base64'),
};
const app = createApp(configured);
const cfg = gmailConfig(configured)!;
const unconfigured = createApp(base);

const eml = (subject: string, date: string, body: string, from = 'HDFC Bank InstaAlerts <alerts@hdfcbank.net>') =>
  `From: ${from}\r\nTo: asha@gmail.com\r\nSubject: ${subject}\r\n` +
  `Date: ${date}\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n${body}\r\n`;
const UPI_ALERT = eml(
  'You have done a UPI txn. Check details!',
  'Thu, 10 Dec 2026 20:33:00 +0530',
  'Dear Customer, Rs.412.00 has been debited from account **1234 to VPA swiggy@icici SWIGGY on 10-12-26. ' +
    'Your UPI transaction reference number is 434512345678. HDFC Bank',
);
const OTP_MAIL = eml('OTP for your transaction', 'Fri, 11 Dec 2026 09:00:00 +0530', 'Your OTP is 123456. Do not share it.');
// Looks like an alert and Gmail's from: matches the display name, but it isn't a bank's address.
const LOOKALIKE = eml(
  'Rs.999 debited: claim your reward',
  'Thu, 10 Dec 2026 10:00:00 +0530',
  'Rs.999.00 has been debited from account **1234 to VPA reward@ybl on 10-12-26.',
  'HDFC Bank Rewards <offers@hdfc-rewards.example>',
);
// A card statement mail: amounts, credit, card, but no transaction. Counted apart from alerts.
const STATEMENT = eml(
  'Your Axis Bank Neo Credit Card Statement ending XX42 - November 2026',
  'Tue, 01 Dec 2026 10:00:00 +0530',
  'Total Amount Due INR | Minimum Amount Due (INR) | Payment Due Date (DD-MM-YYYY)\n4810.75 Dr | 250 Dr | 19/12/2026',
  'Axis Bank <cc.statements@axis.bank.in>',
);
// A card spend in dollars: the fake fetch has no exchange-rate API, so its rate is never available.
const USD_ALERT = eml(
  'Alert: transaction on your credit card',
  'Wed, 09 Dec 2026 12:00:00 +0530',
  'USD 12.99 spent on your HDFC Bank Credit Card XX1234 at NETFLIX.COM on 09-12-26.',
);
// The bank's support answering a complaint: it quotes a fee, but it isn't an alert.
const SUPPORT_REPLY = eml(
  "Re: '1234567890' Formal Complaint: Wrongful ₹500 Annual Fee Charged",
  'Mon, 07 Dec 2026 10:00:00 +0530',
  'Dear Customer, the annual fee of Rs.500.00 debited from your card on 01-12-26 is under review.',
  'HDFC Bank <support@hdfc.bank.in>',
);
const SUPPORT_ACK = eml(
  "<Auto> '1234567890' Request for Reversal of Service Charges (INR 590)",
  'Mon, 07 Dec 2026 10:05:00 +0530',
  'Dear Customer, we have received your request. Rs.590.00 credited back once approved.',
  'HDFC Bank <support@hdfc.bank.in>',
);
const MESSAGES: Record<string, { raw: string; internalDate: string }> = {
  m5: { raw: Buffer.from(SUPPORT_REPLY).toString('base64url'), internalDate: String(Date.parse('2026-12-07T04:30:00Z')) },
  m6: { raw: Buffer.from(SUPPORT_ACK).toString('base64url'), internalDate: String(Date.parse('2026-12-07T04:35:00Z')) },
  m4: { raw: Buffer.from(USD_ALERT).toString('base64url'), internalDate: String(Date.parse('2026-12-09T06:30:00Z')) },
  m0: { raw: Buffer.from(LOOKALIKE).toString('base64url'), internalDate: String(Date.parse('2026-12-10T04:30:00Z')) },
  m1: { raw: Buffer.from(UPI_ALERT).toString('base64url'), internalDate: String(Date.parse('2026-12-10T15:03:00Z')) },
  m2: { raw: Buffer.from(OTP_MAIL).toString('base64url'), internalDate: String(Date.parse('2026-12-11T03:30:00Z')) },
  m3: { raw: Buffer.from(STATEMENT).toString('base64url'), internalDate: String(Date.parse('2026-12-01T04:30:00Z')) },
};

let google: { refreshFails: boolean; refreshes: number; queries: string[]; revoked: string[]; rateLimited: number; listed: string[] };
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const fakeFetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
  const url = new URL(String(input));
  const form = new URLSearchParams(typeof init?.body === 'string' ? init.body : String(init?.body ?? ''));
  if (url.href === 'https://oauth2.googleapis.com/token') {
    if (form.get('grant_type') === 'authorization_code') {
      return form.get('code') === 'good-code' ? json(200, { access_token: 'at', refresh_token: 'rt-secret' }) : json(400, { error: 'invalid_grant' });
    }
    google.refreshes += 1;
    return google.refreshFails ? json(400, { error: 'invalid_grant' }) : json(200, { access_token: 'at' });
  }
  if (url.href.startsWith('https://oauth2.googleapis.com/revoke')) {
    google.revoked.push(form.get('token') ?? '');
    return json(200, {});
  }
  const path = url.pathname.replace('/gmail/v1/users/me', '');
  if (path === '/profile') return json(200, { emailAddress: 'asha@gmail.com' });
  if (path === '/messages') {
    google.queries.push(url.searchParams.get('q') ?? '');
    return json(200, { messages: google.listed.map((id) => ({ id })) }); // Gmail lists newest first
  }
  if (google.rateLimited > 0) {
    google.rateLimited -= 1;
    return json(429, { error: { code: 429, errors: [{ reason: 'rateLimitExceeded' }] } });
  }
  const message = MESSAGES[path.replace('/messages/', '')];
  return message ? json(200, message) : json(404, { error: { code: 404 } });
});

let mem: MongoMemoryServer;
beforeAll(async () => {
  mem = await MongoMemoryServer.create();
  await mongoose.connect(mem.getUri('gmail'));
  await mongoose.connection.syncIndexes();
  vi.stubGlobal('fetch', fakeFetch);
});
afterAll(async () => {
  vi.unstubAllGlobals();
  await mongoose.disconnect();
  await mem.stop();
});
beforeEach(async () => {
  google = { refreshFails: false, refreshes: 0, queries: [], revoked: [], rateLimited: 0, listed: ['m2', 'm1', 'm0'] };
  await Promise.all(Object.values(mongoose.connection.collections).map((c) => c.deleteMany({})));
});

async function signUp(email = 'asha@example.com') {
  const res = await request(app).post('/api/auth/register').send({ name: 'Asha', email, password: 'correct-horse' });
  return { Authorization: `Bearer ${res.body.token}` };
}

// Starts a sync and polls the status until it finishes, like the web app does.
async function syncAndWait(h: Record<string, string>, body: object = {}) {
  const start = await request(app).post('/api/gmail/sync').set(h).send(body);
  if (start.status !== 202) return start.body;
  for (let i = 0; i < 100; i++) {
    const status = await request(app).get('/api/gmail').set(h);
    if (!status.body.sync?.running) return status.body.sync;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error('sync did not finish');
}

async function connectGmail(h: Record<string, string>) {
  const start = await request(app).post('/api/gmail/connect').set(h);
  const consent = new URL(start.body.url);
  const res = await request(app)
    .post('/api/gmail/callback')
    .set(h)
    .send({ code: 'good-code', state: consent.searchParams.get('state') });
  return { consent, res };
}

describe('gmail linking', () => {
  it('reports when the server has no Google credentials', async () => {
    const res = await request(unconfigured).post('/api/auth/register').send({ name: 'A', email: 'a@example.com', password: 'correct-horse' });
    const h = { Authorization: `Bearer ${res.body.token}` };
    expect((await request(unconfigured).get('/api/gmail').set(h)).body).toEqual({
      configured: false, connected: false, email: null, lastSyncedAt: null, sync: null,
    });
    expect((await request(unconfigured).post('/api/gmail/connect').set(h)).status).toBe(503);
  });

  it('connects with an offline read-only grant and stores the refresh token encrypted', async () => {
    const h = await signUp();
    const { consent, res } = await connectGmail(h);
    expect(consent.origin + consent.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(consent.searchParams.get('scope')).toBe('https://www.googleapis.com/auth/gmail.readonly');
    expect(consent.searchParams.get('access_type')).toBe('offline');
    expect(consent.searchParams.get('redirect_uri')).toBe('http://localhost:5173/import');
    expect(res.body).toMatchObject({ configured: true, connected: true, email: 'asha@gmail.com' });

    const link = await GmailLink.findOne().lean();
    expect(link?.refreshToken).not.toContain('rt-secret');
  });

  it("refuses a sign-in started by another account, and an expired or reused code", async () => {
    const asha = await signUp();
    const ravi = await signUp('ravi@example.com');
    const state = new URL((await request(app).post('/api/gmail/connect').set(ravi)).body.url).searchParams.get('state');
    expect((await request(app).post('/api/gmail/callback').set(asha).send({ code: 'good-code', state })).status).toBe(403);
    expect((await request(app).post('/api/gmail/callback').set(asha).send({ code: 'good-code', state: 'forged' })).status).toBe(400);

    const own = new URL((await request(app).post('/api/gmail/connect').set(asha)).body.url).searchParams.get('state');
    expect((await request(app).post('/api/gmail/callback').set(asha).send({ code: 'used-code', state: own })).status).toBe(400);
    expect(await GmailLink.countDocuments()).toBe(0);
  });

  it('syncs bank alerts oldest first, then resumes from the newest one it saw', async () => {
    const h = await signUp();
    await connectGmail(h);

    const first = await syncAndWait(h);
    expect(first).toMatchObject({
      running: false, total: 3, done: 3, error: null,
      counts: { created: 1, merged: 0, duplicate: 0, failed: 2 },
      failed: [
        { name: 'Rs.999 debited: claim your reward', message: 'Not sent from a bank’s email address' },
        { name: 'OTP for your transaction' },
      ],
    });
    const [tx] = (await Transaction.find().lean());
    expect(tx).toMatchObject({ amountPaise: 41200, merchant: 'Swiggy', bank: 'HDFC Bank', utr: '434512345678' });
    expect(google.queries[0]).toMatch(/^from:\(bank\.in OR .*\) \(\(\(debited OR .*\) smaller:1M\) OR subject:\(card statement\)\) after:\d+$/);
    for (const domain of [' hdfcbank.net ', ' sbicard.com ', ' aexp.com ']) expect(google.queries[0]).toContain(domain);
    const firstAfter = Number(google.queries[0].match(/after:(\d+)/)![1]);
    expect(Date.now() / 1000 - firstAfter).toBeGreaterThan(364 * 86_400);

    const second = await syncAndWait(h);
    expect(google.queries[1]).toContain(`after:${Math.floor(Number(MESSAGES.m2.internalDate) / 1000)}`);
    expect(second.counts.duplicate).toBe(1);
    expect((await request(app).get('/api/gmail').set(h)).body.lastSyncedAt).not.toBeNull();

    // rescan goes back to the 12-month window
    await syncAndWait(h, { rescan: true });
    expect(Number(google.queries[2].match(/after:(\d+)/)![1])).toBeLessThan(firstAfter + 60);
  });

  it('treats an uploaded .eml and the same email from Gmail as one import', async () => {
    const h = await signUp();
    await request(app).post('/api/imports/emails').set(h).attach('files', Buffer.from(UPI_ALERT), 'alert.eml');
    await connectGmail(h);
    const sync = await syncAndWait(h);
    expect(sync.counts).toMatchObject({ created: 0, duplicate: 1 });
    expect(await Transaction.countDocuments()).toBe(1);
  });

  it('counts card statements on their own and files them under the card', async () => {
    const h = await signUp();
    await connectGmail(h);
    google.listed = ['m1', 'm3'];
    const sync = await syncAndWait(h);
    expect(sync.counts).toEqual({ created: 1, merged: 0, duplicate: 0, statement: 1, failed: 0 });
    expect(await CardStatement.find().lean()).toMatchObject([{ bank: 'Axis Bank', cardHint: '42', totalDuePaise: 481075, minDuePaise: 25000 }]);
  });

  it('keeps the cursor before a spend whose exchange rate was unavailable, so the next sync retries it', async () => {
    const h = await signUp();
    await connectGmail(h);
    google.listed = ['m1', 'm4']; // newest first: the dollar spend is older than the UPI alert
    const sync = await syncAndWait(h);
    expect(sync.counts).toMatchObject({ created: 1, failed: 1 });
    expect(sync.failed).toEqual([{ name: 'Alert: transaction on your credit card', message: "Couldn't get the exchange rate, try again" }]);
    expect((await GmailLink.findOne().lean())!.syncedThrough).toBeNull();
  });

  it("skips replies from the bank's support, which quote amounts but aren't alerts", async () => {
    const h = await signUp();
    await connectGmail(h);
    google.listed = ['m6', 'm5'];
    const sync = await syncAndWait(h);
    expect(sync).toMatchObject({ done: 2, counts: { created: 0, failed: 2 } });
    expect(sync.failed.map((f: { message: string }) => f.message)).toEqual(['A reply from the bank’s support, not an alert', 'A reply from the bank’s support, not an alert']);
  });

  it("waits out Gmail's rate limit instead of stopping the sync", async () => {
    const h = await signUp();
    await connectGmail(h);
    google.rateLimited = 2;
    const sync = await syncAndWait(h);
    expect(sync).toMatchObject({ error: null, done: 3, counts: { created: 1 } });
  });

  it('returns the running sync instead of starting a second one', async () => {
    const h = await signUp();
    await connectGmail(h);
    const [a, b] = await Promise.all([
      request(app).post('/api/gmail/sync').set(h),
      request(app).post('/api/gmail/sync').set(h),
    ]);
    expect([a.status, b.status]).toEqual([202, 202]);
    await syncAndWait(h);
    expect(await Transaction.countDocuments()).toBe(1);
    expect(google.queries).toHaveLength(1);
  });

  it('lets the user sync again after a database error before the sync started', async () => {
    const h = await signUp();
    await connectGmail(h);
    const exists = vi.spyOn(GmailLink, 'exists').mockRejectedValueOnce(new Error('db down'));
    expect((await request(app).post('/api/gmail/sync').set(h)).status).toBe(500);
    exists.mockRestore();
    expect((await request(app).get('/api/gmail').set(h)).body.sync).toBeNull();
    const sync = await syncAndWait(h);
    expect(sync.error).toBeNull();
  });

  it('drops the link and asks to reconnect when Google rejects the refresh token', async () => {
    const h = await signUp();
    await connectGmail(h);
    google.refreshFails = true;
    const sync = await syncAndWait(h);
    expect(sync.error).toBe('Gmail access has expired. Connect Gmail again.');
    expect((await request(app).get('/api/gmail').set(h)).body.connected).toBe(false);
    google.refreshFails = false;
    await connectGmail(h);
    expect((await request(app).get('/api/gmail').set(h)).body.sync).toBeNull(); // the old error is gone
  });

  it('disconnects by revoking the token and keeps imported transactions', async () => {
    const h = await signUp();
    await connectGmail(h);
    await syncAndWait(h);
    expect((await request(app).delete('/api/gmail').set(h)).status).toBe(204);
    expect(google.revoked).toEqual(['rt-secret']);
    expect(await GmailLink.countDocuments()).toBe(0);
    expect(await Transaction.countDocuments()).toBe(1);
    expect((await request(app).post('/api/gmail/sync').set(h)).status).toBe(409);
  });
});

describe('scheduled gmail sync', () => {
  const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000);

  it('syncs a link whose last sync is older than the interval, and skips a fresh one', async () => {
    expect(AUTO_SYNC_MS).toBe(3 * 3_600_000);
    const h = await signUp();
    await connectGmail(h);
    await GmailLink.updateMany({}, { lastSyncedAt: hoursAgo(1) });
    await syncDueLinks(cfg);
    expect(google.refreshes).toBe(0);

    await GmailLink.updateMany({}, { lastSyncedAt: hoursAgo(4) });
    await syncDueLinks(cfg); // resolves once the sync has finished
    expect(google.queries).toHaveLength(1);
    expect(await Transaction.countDocuments()).toBe(1);
    const link = await GmailLink.findOne().lean();
    expect(Date.now() - link!.lastSyncedAt!.getTime()).toBeLessThan(60_000);
  });

  it("leaves a sync the user already started alone", async () => {
    const h = await signUp();
    await connectGmail(h);
    google.rateLimited = 1; // keeps the user's sync busy for half a second
    expect((await request(app).post('/api/gmail/sync').set(h)).status).toBe(202);
    const userId = String((await GmailLink.findOne().lean())!.userId);
    await syncDueLinks(cfg);
    expect(syncProgress(userId)?.running).toBe(true); // returned without waiting on it
    await syncAndWait(h);
    expect(google.queries).toHaveLength(1);
  });

  it("keeps going after one user's sync fails", async () => {
    const asha = await signUp();
    const ravi = await signUp('ravi@example.com');
    await connectGmail(asha);
    await connectGmail(ravi);
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const exists = vi.spyOn(GmailLink, 'exists').mockRejectedValueOnce(new Error('db down'));
    await syncDueLinks(cfg);
    expect(error).toHaveBeenCalledWith('Scheduled Gmail sync failed', expect.any(String), expect.any(Error));
    exists.mockRestore();
    error.mockRestore();
    const links = await GmailLink.find().sort({ _id: 1 }).lean();
    expect(links.map((l) => l.lastSyncedAt !== null)).toEqual([false, true]);
  });

  it('does not retry a link whose access expired', async () => {
    const h = await signUp();
    await connectGmail(h);
    google.refreshFails = true;
    await syncDueLinks(cfg);
    expect(google.refreshes).toBe(1);
    expect((await request(app).get('/api/gmail').set(h)).body).toMatchObject({
      connected: false, sync: { error: 'Gmail access has expired. Connect Gmail again.' },
    });
    await syncDueLinks(cfg);
    expect(google.refreshes).toBe(1);
  });
});
