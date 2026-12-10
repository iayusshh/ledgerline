import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import type { GmailStatus, GmailSyncResult, ImportResult } from '@ledgerline/shared';
import { HttpError } from '../lib/errors.ts';
import { GmailLink } from '../models/gmailLink.ts';
import { fromEml } from '../parsers/sources.ts';
import { ingest } from './ingest.ts';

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
const FIRST_SYNC_DAYS = 90;
const MAX_PER_SYNC = 200;
const MAX_LISTED = 2000; // ponytail: ids beyond the newest 2000 matches are never seen; page by date if anyone gets close
const BATCH = 10; // messages.get costs 5 of the 250 quota units/user/second

// Old and new (.bank.in) sender domains. Missing one only means a missed email, never a wrong one.
const BANK_DOMAINS = [
  'hdfcbank.net', 'hdfc.bank.in', 'hdfcbank.bank.in',
  'icicibank.com', 'icici.bank.in',
  'sbi.co.in', 'alerts.sbi', 'sbicard.com', 'sbi.bank.in',
  'axisbank.com', 'axis.bank.in',
  'kotak.com', 'kotak.bank.in',
  'idfcfirstbank.com', 'idfcfirst.bank.in',
];
const ALERT_WORDS = ['debited', 'credited', 'debit', 'credit', 'spent', 'transaction', 'UPI'];

export function alertQuery(since: Date): string {
  const after = Math.floor(since.getTime() / 1000);
  return `from:(${BANK_DOMAINS.join(' OR ')}) {${ALERT_WORDS.join(' ')}} smaller:1M after:${after}`;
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

async function google<T>(url: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { ...init, signal: AbortSignal.timeout(15_000) });
  } catch {
    throw new HttpError(502, "Gmail didn't respond. Try again in a minute.");
  }
  const body = await res.json().catch(() => ({}));
  if (res.ok) return body as T;
  if (body?.error === 'invalid_grant' || res.status === 401) throw new AccessLost();
  console.error('Google API error', res.status, url.split('?')[0], body?.error);
  throw new HttpError(502, "Gmail didn't respond. Try again in a minute.");
}

const tokenRequest = (cfg: GmailConfig, params: Record<string, string>) =>
  google<{ access_token: string; refresh_token?: string }>(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: cfg.clientId, client_secret: cfg.clientSecret, ...params }),
  });

const gmailGet = <T>(accessToken: string, path: string) =>
  google<T>(`${GMAIL}${path}`, { headers: { Authorization: `Bearer ${accessToken}` } });

export function statusOf(cfg: GmailConfig | null, link: { email: string; lastSyncedAt?: Date | null } | null): GmailStatus {
  return {
    configured: cfg !== null,
    connected: link !== null,
    email: link?.email ?? null,
    lastSyncedAt: link?.lastSyncedAt?.toISOString() ?? null,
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
      // A different mailbox starts its own 90-day window.
      ...(previous && previous.email !== emailAddress ? { syncedThrough: null, lastSyncedAt: null } : {}),
    },
    { upsert: true, returnDocument: 'after' },
  );
  return statusOf(cfg, link);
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

const syncing = new Set<string>(); // ponytail: in-process lock, fine for one API instance

export async function sync(cfg: GmailConfig, userId: string): Promise<GmailSyncResult> {
  if (syncing.has(userId)) throw new HttpError(409, 'A Gmail sync is already running');
  syncing.add(userId);
  try {
    return await runSync(cfg, userId);
  } catch (err) {
    if (!(err instanceof AccessLost)) throw err;
    await GmailLink.deleteOne({ userId });
    throw new HttpError(409, 'Gmail access has expired. Connect Gmail again.');
  } finally {
    syncing.delete(userId);
  }
}

async function runSync(cfg: GmailConfig, userId: string): Promise<GmailSyncResult> {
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
  const ids = await listIds(token, alertQuery(since));
  // Gmail lists newest first. Oldest first lets the cursor move forward only over processed mail,
  // so a capped or interrupted sync resumes where it stopped.
  const batch = ids.reverse().slice(0, MAX_PER_SYNC);

  const results: ImportResult[] = [];
  let newest = link.syncedThrough;
  for (let i = 0; i < batch.length; i += BATCH) {
    const messages = await Promise.all(
      batch.slice(i, i + BATCH).map((id) => gmailGet<{ raw: string; internalDate: string }>(token, `/messages/${id}?format=raw`)),
    );
    for (const message of messages) {
      try {
        const src = await fromEml(Buffer.from(message.raw, 'base64url'));
        results.push(await ingest(userId, src.subject?.trim() || 'Gmail message', 'email', src));
      } catch (err) {
        console.error('Gmail message import failed', err);
        results.push({ name: 'Gmail message', outcome: 'failed', message: "Couldn't read this email" });
      }
      const at = new Date(Number(message.internalDate));
      if (!newest || at > newest) newest = at;
    }
    // updateOne, not save(): a disconnect during the sync must not be undone.
    await GmailLink.updateOne({ _id: link._id }, { syncedThrough: newest });
  }
  await GmailLink.updateOne({ _id: link._id }, { lastSyncedAt: new Date() });
  return { results, remaining: ids.length - batch.length };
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
