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
`from:(<bank domains>) {debited credited debit credit spent transaction UPI} after:<epoch seconds>`

Both halves must match (owner's choice: fewest false hits). Gmail matches whole words, so both
"debited" and "debit" are listed. Domains: banks are moving to `.bank.in` (Axis transaction alerts now
come from `alerts@axis.bank.in`, HDFC from `@hdfc.bank.in`), so old and new domains are both listed.
ICICI/SBI/Kotak/IDFC `.bank.in` domains are an assumption; an unlisted domain only means a missed email,
never a wrong one. Spam and trash are excluded by default.

## Sync window and cap
- First sync looks back **90 days**. Later syncs start at `syncedThrough`, the newest Gmail
  `internalDate` already processed.
- At most **200** emails per sync. We list all matching ids, process them **oldest first**, and move
  `syncedThrough` forward after each batch, so a capped or interrupted sync resumes where it stopped.
  The response says how many are `remaining`.
- A per-user in-memory lock refuses a second sync while one is running (single Render instance).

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
   `http://localhost:5173/import` and `https://ledgerline-web-delta.vercel.app/import`.
5. Copy the client ID and secret into `server/.env` (local) and Render's environment (live), plus
   `GMAIL_TOKEN_KEY` from `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`.

## FAQ
**Why not the browser-popup flow with no stored token?** Owner chose server-side refresh tokens so
"Sync now" works without a Google popup each time.

**Why not sync automatically in the background?** Render's free tier sleeps, so a cron is unreliable;
the owner chose a manual button.

**Why does Gmail ask me to reconnect every week?** Testing-mode apps get 7-day refresh tokens. Only a
verified production app avoids that.

**Why oldest first?** So the cursor only ever moves forward over emails we actually processed. Newest
first with a cap would skip the older ones forever.

**What if Google is down mid-sync?** Batches already processed keep their cursor; the error is shown
and the next sync carries on from there.

**Why do some alerts show as "Couldn't read"?** The query is broad enough to catch OTP mails, statement
notices etc. from the same senders. They fail parsing and nothing is saved.
