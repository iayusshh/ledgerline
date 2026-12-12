# Gmail linking: research and design

How Ledgerline reads bank alert emails straight from a user's Gmail, and why it is built this way.
Decisions below were settled with the project owner on 2026-12-11.

## What it does
A fourth import mode on the Import page. The user connects Gmail once, then clicks **Sync now**.
Each sync searches their inbox for bank alerts, downloads each match as a raw RFC 822 message and runs
it through the same path an uploaded `.eml` file takes (`fromEml` → `ingest`). So everything the
pipeline already does still applies: duplicate detection by content hash, UPI-reference (UTR) merging
with screenshots, learned categories. An email uploaded as `.eml` earlier and then found by a Gmail
sync produces the same body hash and shows as "Already imported".

## Google side
- **Scope:** `https://www.googleapis.com/auth/gmail.readonly`. It is a *restricted* scope: a public
  launch needs Google verification plus a third-party security assessment (CASA). We stay in
  **Testing** publishing status: up to 100 test users added by hand, an "unverified app" screen on
  consent, and **refresh tokens that expire 7 days after consent** (Google's "Manage App Audience"
  page). Sync handles the expiry: Google answers `invalid_grant`, we delete the stored link and the
  UI asks the user to connect again.
- **Endpoints** (plain `fetch`, no `googleapis` package; it is a large dependency for five calls):
  - consent: `https://accounts.google.com/o/oauth2/v2/auth` with `access_type=offline` and
    `prompt=consent` (so Google always returns a refresh token, even on reconnect)
  - token exchange and refresh: `POST https://oauth2.googleapis.com/token`
  - revoke: `POST https://oauth2.googleapis.com/revoke`
  - account address: `GET gmail/v1/users/me/profile` (avoids asking for an extra `email` scope)
  - search: `GET gmail/v1/users/me/messages?q=…&maxResults=500&pageToken=…` (ids only)
  - message: `GET gmail/v1/users/me/messages/{id}?format=raw` (base64url RFC 822 + `internalDate`)
- **Quota:** `messages.get` costs 5 units against a 250 units/user/second limit, so we fetch 10
  messages at a time.

## Search query
`from:(bank.in OR <known .bank.in senders> OR <card issuers' older domains>) -from:(<marketing domains>)
(((debited OR credited OR debit OR credit OR spent OR transaction OR UPI) smaller:1M) OR subject:(card statement))
after:<epoch seconds>`

Card statement emails carry their PDF and run past 1 MB (ICICI ~2.2 MB, SBI Card ~1.5 MB, checked in the owner's
inbox 2026-12-12), so card statements are exempt from the size cap; the shape was tried against the real inbox
through the Gmail connector and returned both statements and the usual alerts. The subject must name both card
and statement (as `parseStatement` requires): a bare `subject:statement` also pulled account and loan statements,
multi-MB mails that no card parser reads and whose summary lines ("Total debits Rs …") could pass for an alert.

Both halves must match (owner's choice: fewest false hits). Gmail matches whole words, so both
"debited" and "debit" are listed. `from:bank.in` matches every bank's `.bank.in` subdomain (confirmed live:
it found a Bank of India alert no listed domain covered). Older domains come from the RBI-based issuer table
in `server/src/parsers/banks.ts`; details in `docs/research-banks.md`. Each message is checked again after
download: the sender's address must be a bank's (`isBankSender`), and not one of its marketing addresses
(`isMarketingSender`), since Gmail's `from:` also matches display names. Spam and trash are excluded by default.

## Sync window and progress
- First sync looks back **12 months** (90 days while the API was on Render's free tier, whose idle spin-down cut
  long background syncs short; the always-on VM doesn't). Later syncs start at `syncedThrough`, the newest Gmail
  `internalDate` already processed. `POST /api/gmail/sync {rescan: true}` resets it to the 12-month window
  (already-imported emails come back as duplicates by hash).
- One sync takes the whole backlog (listing stops at 5,000 ids; a busy inbox had ~470 matches in 90 days). It runs **in the background**: `POST /sync`
  answers 202 at once, and the web app polls `GET /api/gmail` every second for `sync` progress
  (`total`, `done`, outcome counts, up to 100 failed emails, `error`) to draw a progress bar. ~200 emails took
  about 145 s on Render's free instance (the API's first host), too long to hold one HTTP request open.
- Google calls retry on 429, a 403 rate-limit reason, 5xx and timeouts (backoff 0.5 s → 8 s, honours
  `Retry-After`). Before this, a rescan of mostly already-imported mail fetched fast enough to hit Gmail's
  per-user quota and stopped at 130 of 479.
- Emails are processed **oldest first** and `syncedThrough` moves forward after each batch of 10, so a sync
  cut short by a restart or deploy resumes where it stopped on the next press.
- Progress lives in process memory per user, which also stops a second sync from starting while one runs
  (a single API process on the Oracle VM). A restart forgets it; the cursor keeps the work.

## What counts as spending
Real inboxes showed money moving between the user's own accounts and cards, and it was inflating spend:
- **Card repayment**: bank-side debits whose *payee* is CRED, an SBI Card biller or "credit card payment",
  and money into a credit card that isn't a refund ("payment … received"). Kept out of spent and received;
  the Overview shows it as "Repaid to cards". The payee decides, not the mode: Axis words a bill paid from
  the bank as "CreditCard Payment XX 8820", which reads as a card spend. The first
  version matched the whole email, and ICICI's footer ("pay your credit card bill…") filed 72 card purchases
  as repayments, so debits are now judged by the payee alone.
- **Self transfer**: the payee is the user's own name (banks truncate it: "ROHAN MEH" matches Rohan Mehta,
  first word equal, later words prefixes), or the other side's masked account is one of the user's own
  (an account last-4 already seen in their alerts). Named with the user's name, kept out of all totals.
- No payee name from prose: a capture containing words like "you", "that", "information", "e-mail" is
  dropped and the row falls back to the other side's masked account (`A/c ••1234`) or "UPI payment",
  marked for review. Fraud-awareness mails ("beware of fraudsters") and alerts dated more than a day
  after the email was sent (offer expiries, due dates) are rejected.

## OAuth flow and why the redirect lands on the web app
1. `POST /api/gmail/connect` (signed in) returns Google's consent URL. Its `state` is a 10-minute JWT
   whose subject is the user id.
2. Google redirects the browser to `<web app>/import?code=…&state=…`.
3. The web app posts `{code, state}` to `POST /api/gmail/callback` **with the user's bearer token**.
   The server checks that the state's subject is the signed-in user, exchanges the code, reads the
   Gmail address and stores the encrypted refresh token.

Landing on the API instead would need an unauthenticated callback that trusts `state` alone. Then an
attacker could start a flow with *their* state and trick a victim into consenting, attaching the
victim's mailbox to the attacker's account. Finishing the flow with the bearer token closes that.

## Storage and privacy
- `GmailLink` collection: `userId` (unique), `email`, encrypted refresh token, `syncedThrough`,
  `lastSyncedAt`. Access tokens are never stored; each sync gets a fresh one.
- Refresh tokens are sealed with AES-256-GCM using `GMAIL_TOKEN_KEY` (32 random bytes, base64),
  separate from `JWT_SECRET` so either can rotate alone.
- As with uploads, message content is parsed in memory and dropped. Only parsed fields + a body hash
  are stored.
- **Disconnect** revokes the token at Google (best effort), deletes the link, keeps transactions.

## Configuration
`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GMAIL_TOKEN_KEY`. All three or none: without them the
API reports `configured: false` and the Gmail tab explains that linking isn't set up. The redirect URI
is `<first CLIENT_ORIGIN>/import`.

### Google Cloud setup (owner does this once)
1. console.cloud.google.com → create a project (e.g. "Ledgerline").
2. APIs & Services → Library → **Gmail API** → Enable.
3. Google Auth Platform → Branding: app name, support email. Audience: **External**, keep
   **Testing**, add your own Gmail under **Test users**. Data access: add scope `.../auth/gmail.readonly`.
4. Clients → Create client → **Web application**. Authorised redirect URIs:
   `http://localhost:5173/import`, `https://ledgerline.openinvestor.in/import` and
   `https://ledgerline-web-delta.vercel.app/import`.
5. Copy the client ID and secret into `server/.env` (local) and `/etc/ledgerline/api.env` on the VM (live), plus
   `GMAIL_TOKEN_KEY` from `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`.

## FAQ
**Why not pull the backlog 200 at a time?** It was first built that way; the owner asked for one sync with a
progress bar instead. A background job plus polling needs no new infrastructure on one instance.

**Is a sender allowlist used?** Not yet: the query matches bank domains. Exact alert addresses are to be
taken from the owner's inbox and confirmed before they're added.

**Why not the browser-popup flow with no stored token?** Owner chose server-side refresh tokens so
"Sync now" works without a Google popup each time.

**Does it sync automatically?** Since v2, yes: every 3 hours (`AUTO_SYNC_MS`), from a server timer
(`syncDueLinks`, checked every 15 minutes, one mailbox at a time) and from the web app on open. The API first ran
on Render's free tier, which sleeps through the timer, hence the on-open sync. Since 2026-12-12 it runs on an
always-on Oracle VM (README → Deployment), so the timer fires on schedule and each run with due mailboxes logs
`Scheduled Gmail sync: N mailbox(es) due` (`journalctl -u ledgerline-api`). The on-open sync stays as a backstop
for restarts. "Sync now" stays. See docs/research-v2.md "Automatic sync".

**Why does Gmail ask me to reconnect every week?** Testing-mode apps get 7-day refresh tokens. Only a
verified production app avoids that.

**Why oldest first?** So the cursor only ever moves forward over emails we actually processed. Newest
first with a cap would skip the older ones forever.

**What if Google is down mid-sync?** Batches already processed keep their cursor; the error is shown
and the next sync carries on from there.

**Why do some alerts show as "Couldn't read"?** The query is broad enough to catch OTP mails, statement
notices etc. from the same senders. They fail parsing and nothing is saved.
