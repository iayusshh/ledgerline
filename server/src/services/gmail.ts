import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { AUTO_SYNC_MS, type GmailStatus, type GmailSync, type ImportResult } from '@ledgerline/shared';
import { HttpError } from '../lib/errors.ts';
import { GmailLink } from '../models/gmailLink.ts';
import { isBankSender, isMarketingSender, LEGACY_DOMAINS, MARKETING_DOMAINS } from '../parsers/banks.ts';
import { fromEml } from '../parsers/sources.ts';
import { ingest, RATE_UNAVAILABLE } from './ingest.ts';

// Gmail import: OAuth (server-side refresh token) + a search for bank alerts, each message fed through
// the same .eml path as an upload. Plain fetch against Google's REST endpoints; see docs/research-gmail.md.

export interface GmailConfig {
  clientId: string;
  clientSecret: string;
  tokenKey: Buffer; // 32 bytes, seals stored refresh tokens
  redirectUri: string;
}

const SCOPE = 'https://www.googleapis.com/auth/gmail.readonly';
const GMAIL = 'https://gmail.googleapis.com/gmail/v1/users/me';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const FIRST_SYNC_DAYS = 365; // an always-on VM: a year-long background sync is no longer cut short by a spun-down free instance
const MAX_LISTED = 5000; // ponytail: ids beyond the newest 5000 matches are never seen; page by date if anyone gets close
const BATCH = 10; // a raw message with a PDF costs far more than the documented 5 units; google() waits out the limit

// Old and new (.bank.in) sender domains. Missing one only means a missed email, never a wrong one.
// `bank.in` covers every Indian bank (RBI's .bank.in mandate); the named .bank.in senders are ones seen in
// real inboxes, kept in case Gmail's from: doesn't match a parent domain. Card arms and foreign banks still
// send from older domains. The sender is checked again per message (isBankSender).
const KNOWN_BANK_IN = ['hdfcbank.bank.in', 'hdfc.bank.in', 'icici.bank.in', 'sbi.bank.in', 'axis.bank.in', 'kotak.bank.in', 'idfcfirst.bank.in'];
const SENDER_DOMAINS = ['bank.in', ...KNOWN_BANK_IN, ...LEGACY_DOMAINS];
const ALERT_WORDS = ['debited', 'credited', 'debit', 'credit', 'spent', 'transaction', 'UPI'];

export function alertQuery(since: Date): string {
  const after = Math.floor(since.getTime() / 1000);
  // Alerts are small; card statements carry their PDF (ICICI's run past 2 MB), so they skip the size cap.
  // Account and loan statements don't: parseStatement only reads subjects naming both card and statement.
  const alerts = `((${ALERT_WORDS.join(' OR ')}) smaller:1M)`;
  return `from:(${SENDER_DOMAINS.join(' OR ')}) -from:(${MARKETING_DOMAINS.join(' OR ')}) (${alerts} OR subject:(card statement)) after:${after}`;
}

export function seal(plain: string, key: Buffer): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), data].map((b) => b.toString('base64')).join('.');
}

export function unseal(sealed: string, key: Buffer): string {
  const [iv, tag, data] = sealed.split('.').map((part) => Buffer.from(part, 'base64'));
  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}

export function consentUrl(cfg: GmailConfig, state: string): string {
  const params = new URLSearchParams({
    client_id: cfg.clientId,
    redirect_uri: cfg.redirectUri,
    response_type: 'code',
    scope: SCOPE,
    access_type: 'offline',
    prompt: 'consent', // always returns a refresh token, also on reconnect
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params}`;
}

// The user revoked access, or a Testing-mode token hit its 7-day expiry.
class AccessLost extends Error {}

// The tail spans Gmail's per-user minute window (6,000 units/min): a 12-month sync hits it after ~100 messages.
const RETRY_DELAYS_MS = [500, 1_000, 2_000, 4_000, 8_000, 15_000, 30_000, 60_000];
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
// Gmail's per-user quota answers 429, or 403 with a rate-limit reason; 5xx and timeouts are transient too.
const isRetryable = (status: number, body: { error?: { errors?: { reason?: string }[] } }) =>
  status === 429 || status >= 500 || (status === 403 && /ratelimit/i.test(body?.error?.errors?.[0]?.reason ?? ''));

async function google<T>(url: string, init: RequestInit = {}): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const retry = attempt < RETRY_DELAYS_MS.length;
    let res: Response;
    try {
      res = await fetch(url, { ...init, signal: AbortSignal.timeout(15_000) });
    } catch {
      if (retry) { await sleep(RETRY_DELAYS_MS[attempt]); continue; }
      throw new HttpError(502, "Gmail didn't respond. Try again in a minute.");
    }
    const body = await res.json().catch(() => ({}));
    if (res.ok) return body as T;
    if (body?.error === 'invalid_grant' || res.status === 401) throw new AccessLost();
    if (retry && isRetryable(res.status, body)) {
      const after = Number(res.headers.get('retry-after')) * 1000;
      await sleep(Math.min(after || RETRY_DELAYS_MS[attempt], 60_000));
      continue;
    }
    console.error('Google API error', res.status, url.split('?')[0], body?.error);
    throw new HttpError(502, "Gmail didn't respond. Try again in a minute.");
  }
}

const tokenRequest = (cfg: GmailConfig, params: Record<string, string>) =>
  google<{ access_token: string; refresh_token?: string }>(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: cfg.clientId, client_secret: cfg.clientSecret, ...params }),
  });

const gmailGet = <T>(accessToken: string, path: string) =>
  google<T>(`${GMAIL}${path}`, { headers: { Authorization: `Bearer ${accessToken}` } });

export function statusOf(
  cfg: GmailConfig | null,
  userId: string,
  link: { email: string; lastSyncedAt?: Date | null } | null,
): GmailStatus {
  return {
    configured: cfg !== null,
    connected: link !== null,
    email: link?.email ?? null,
    lastSyncedAt: link?.lastSyncedAt?.toISOString() ?? null,
    sync: syncProgress(userId),
  };
}

export async function connect(cfg: GmailConfig, userId: string, code: string): Promise<GmailStatus> {
  let tokens;
  try {
    tokens = await tokenRequest(cfg, { grant_type: 'authorization_code', code, redirect_uri: cfg.redirectUri });
  } catch (err) {
    if (err instanceof AccessLost) throw new HttpError(400, 'That Google sign-in expired. Connect Gmail again.');
    throw err;
  }
  if (!tokens.refresh_token) throw new HttpError(502, 'Google did not grant offline access. Connect Gmail again.');
  const { emailAddress } = await gmailGet<{ emailAddress: string }>(tokens.access_token, '/profile');

  const previous = await GmailLink.findOne({ userId });
  const link = await GmailLink.findOneAndUpdate(
    { userId },
    {
      email: emailAddress,
      refreshToken: seal(tokens.refresh_token, cfg.tokenKey),
      // A different mailbox starts its own 12-month window.
      ...(previous && previous.email !== emailAddress ? { syncedThrough: null, lastSyncedAt: null } : {}),
    },
    { upsert: true, returnDocument: 'after' },
  );
  // A fresh link: drop the last sync's "access expired" so it isn't shown on the connected screen.
  if (!progress.get(userId)?.running) progress.delete(userId);
  return statusOf(cfg, userId, link);
}

export async function disconnect(cfg: GmailConfig | null, userId: string): Promise<void> {
  const link = await GmailLink.findOneAndDelete({ userId });
  if (!link || !cfg) return;
  // Best effort: the stored token is gone either way, and the user can also revoke it in their Google account.
  try {
    await fetch('https://oauth2.googleapis.com/revoke', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token: unseal(link.refreshToken, cfg.tokenKey) }),
      signal: AbortSignal.timeout(5_000),
    });
  } catch { /* unreadable token or Google unreachable */ }
}

// Progress of the running (or last) sync per user. A sync of a few hundred emails takes minutes on a
// small instance, so it runs in the background and the client polls GET /api/gmail for this.
// ponytail: in-process state, fine for one API instance; a restart drops it and the cursor resumes the work.
const progress = new Map<string, GmailSync>();
const finished = new WeakMap<GmailSync, Promise<void>>(); // settles when that sync stops
const MAX_FAILED_LISTED = 100;

export const syncProgress = (userId: string): GmailSync | null => progress.get(userId) ?? null;

/** Starts a sync in the background, or returns the one already running. `rescan` restarts the 12-month window. */
export async function startSync(cfg: GmailConfig, userId: string, rescan = false): Promise<GmailSync> {
  const current = progress.get(userId);
  if (current?.running) return current;
  // Registered before any await, so two quick clicks can't both start a sync.
  const state: GmailSync = {
    running: true,
    total: null,
    done: 0,
    counts: { created: 0, merged: 0, duplicate: 0, statement: 0, failed: 0 },
    failed: [],
    error: null,
    finishedAt: null,
  };
  progress.set(userId, state);
  try {
    if (!(await GmailLink.exists({ userId }))) throw new HttpError(409, 'Connect Gmail first');
    if (rescan) await GmailLink.updateOne({ userId }, { syncedThrough: null });
  } catch (err) {
    progress.delete(userId);
    throw err;
  }
  const run = runSync(cfg, userId, state)
    .catch(async (err) => {
      if (err instanceof AccessLost) {
        await GmailLink.deleteOne({ userId });
        state.error = 'Gmail access has expired. Connect Gmail again.';
      } else {
        if (!(err instanceof HttpError)) console.error('Gmail sync failed', err);
        state.error = err instanceof HttpError ? err.message : 'The sync stopped early. Press Sync again to continue.';
      }
    })
    .finally(() => {
      state.running = false;
      state.finishedAt = new Date().toISOString();
    });
  finished.set(state, run);
  return state;
}

/**
 * The server's timer: syncs every mailbox whose last sync finished more than AUTO_SYNC_MS ago (or never),
 * one at a time to stay well inside Gmail's quota. A link whose access expired is deleted by its sync, so
 * it isn't retried. One user's failure is logged and the rest still sync.
 */
export async function syncDueLinks(cfg: GmailConfig, now = new Date()): Promise<void> {
  const due = await GmailLink.find(
    { $or: [{ lastSyncedAt: null }, { lastSyncedAt: { $lt: new Date(now.getTime() - AUTO_SYNC_MS) } }] },
    { userId: 1 },
  ).sort({ lastSyncedAt: 1, _id: 1 }).lean();
  if (due.length) console.log(`Scheduled Gmail sync: ${due.length} mailbox(es) due`);
  for (const { userId } of due) {
    const id = String(userId);
    if (progress.get(id)?.running) continue; // the user started one; it moves the cursor all the same
    try {
      await finished.get(await startSync(cfg, id));
    } catch (err) {
      // 409: disconnected after the query above. Anything else is unexpected.
      if (!(err instanceof HttpError && err.status === 409)) console.error('Scheduled Gmail sync failed', id, err);
    }
  }
}

async function runSync(cfg: GmailConfig, userId: string, state: GmailSync): Promise<void> {
  const link = await GmailLink.findOne({ userId });
  if (!link) throw new HttpError(409, 'Connect Gmail first');
  let refreshToken: string;
  try {
    refreshToken = unseal(link.refreshToken, cfg.tokenKey);
  } catch {
    throw new AccessLost(); // GMAIL_TOKEN_KEY changed: the stored token is unreadable
  }
  const { access_token: token } = await tokenRequest(cfg, { grant_type: 'refresh_token', refresh_token: refreshToken });

  const since = link.syncedThrough ?? new Date(Date.now() - FIRST_SYNC_DAYS * 86_400_000);
  // Gmail lists newest first. Oldest first lets the cursor move forward only over processed mail,
  // so an interrupted sync resumes where it stopped.
  const ids = (await listIds(token, alertQuery(since))).reverse();
  state.total = ids.length;

  let newest = link.syncedThrough;
  let held = false; // a spend waiting on an exchange rate: the cursor stays before it so the next sync retries it
  for (let i = 0; i < ids.length; i += BATCH) {
    // format=raw is the whole message, so fromEml also sees attachment file names (HDFC statements need the
    // PDF's name). Attachments are parsed in memory and dropped with the rest; nothing but names is used.
    const messages = await Promise.all(
      ids.slice(i, i + BATCH).map((id) => gmailGet<{ raw: string; internalDate: string }>(token, `/messages/${id}?format=raw`)),
    );
    for (const message of messages) {
      let result: ImportResult;
      try {
        const src = await fromEml(Buffer.from(message.raw, 'base64url'));
        const name = src.subject?.trim() || 'Gmail message';
        // Gmail's from: also matches display names; only a bank's own address counts.
        result = !isBankSender(src.sender)
          ? { name, outcome: 'failed', message: 'Not sent from a bank’s email address' }
          : isMarketingSender(src.sender)
            ? { name, outcome: 'failed', message: 'From the bank’s marketing address, not an alert' }
            // A support thread quotes the fee being disputed; it isn't an alert. Forwarded alerts (Fwd:) still count.
            : /^\s*(re|aw)\s*:|^\s*<auto>/i.test(src.subject ?? '')
              ? { name, outcome: 'failed', message: 'A reply from the bank’s support, not an alert' }
              : await ingest(userId, name, 'email', src);
      } catch (err) {
        console.error('Gmail message import failed', err);
        result = { name: 'Gmail message', outcome: 'failed', message: "Couldn't read this email" };
      }
      state.counts[result.outcome] += 1;
      if (result.outcome === 'failed' && state.failed.length < MAX_FAILED_LISTED) {
        state.failed.push({ name: result.name, message: result.message ?? '' });
      }
      state.done += 1;
      held ||= result.message === RATE_UNAVAILABLE;
      const at = new Date(Number(message.internalDate));
      if (!held && (!newest || at > newest)) newest = at;
    }
    // updateOne, not save(): a disconnect during the sync must not be undone.
    await GmailLink.updateOne({ _id: link._id }, { syncedThrough: newest });
  }
  await GmailLink.updateOne({ _id: link._id }, { lastSyncedAt: new Date() });
}

async function listIds(token: string, q: string): Promise<string[]> {
  const ids: string[] = [];
  let pageToken: string | undefined;
  do {
    const params = new URLSearchParams({ q, maxResults: '500', ...(pageToken ? { pageToken } : {}) });
    const page = await gmailGet<{ messages?: { id: string }[]; nextPageToken?: string }>(token, `/messages?${params}`);
    ids.push(...(page.messages ?? []).map((m) => m.id));
    pageToken = page.nextPageToken;
  } while (pageToken && ids.length < MAX_LISTED);
  return ids;
}
