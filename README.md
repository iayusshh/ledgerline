# Ledgerline

**A spend ledger that builds itself from your bank alerts.**
Connect Gmail, or paste the transaction alert emails your bank already sends you (any Indian bank or credit
card issuer, from RBI's lists), or drop in UPI payment screenshots (GPay, PhonePe, Paytm). Ledgerline reads them,
categorises each payment, and shows where your money went this month. No bank login.

> **Live demo:** https://ledgerline-web-delta.vercel.app · **API:** https://ledgerline-api.openinvestor.in/api/health
> **Try the demo** on the sign-in screen: a private account with six months of sample payments, deleted when you sign out or after 24 hours. Or create an account, then **Import → Try sample alerts**.

## The problem
Indian spending is spread across UPI apps, credit cards, debit cards and NEFT/IMPS. Every bank sends an alert
for each transaction, but in its own format, and a UPI payment shows up twice (a bank email and an app receipt).
Budgeting apps either want your bank credentials or make you type everything in by hand.
Ledgerline uses what you already receive and treats the **UPI reference number** as the bank-wide ID of a
payment. An email and a screenshot of the same payment become **one** transaction.

## Features
- **Import alerts:** paste one or many alert emails (separated by `---`) or bank SMS (one per line), or upload `.eml` files.
- **Gmail linking:** connect Gmail (read-only) to pull bank alerts straight from the inbox. It syncs every 3 hours
  (server timer, plus on open when the server slept) and on **Sync now**.
  The first sync looks back 12 months and takes the whole backlog in the background with a progress bar;
  the next sync resumes where the last one stopped (or rescans the 12 months on request).
  Gmail messages go through the same pipeline as `.eml` uploads, so an email you already uploaded is not counted twice.
  Only mail from a bank's own address is read: any `.bank.in` domain (RBI requires it of every Indian bank) or a
  known card issuer's older domain. Banks' marketing addresses are skipped. Bank and card-issuer list from RBI:
  `docs/research-banks.md`. Gmail's rate limits and slow responses are retried with backoff.
- **Email files:** step-by-step instructions on the tab for saving an alert as `.eml` from Gmail, Outlook or Apple Mail.
- **Import UPI screenshots:** OCR with Tesseract, preprocessed with sharp. Tesseract has no "₹" and sometimes reads a
  receipt's big rupee sign as "2" (₹1,00,000 → 21,00,000). A leading "2" that is both the one unsure symbol and
  shorter than the digits is read as ₹, and when the receipt spells the amount out ("Rupees One Lakh Only") the
  words win. Avatar initials and badge noise next to the payee's name are dropped.
- **No double counting:**
  - re-imports of the same email or image are skipped (content hash);
  - an email and a screenshot of one payment are merged (unique UPI reference per user, safe under concurrent imports).
- **Extracts** amount, direction, mode (UPI / credit card / debit card / NEFT / IMPS / RTGS / ATM / net banking),
  merchant, date (IST), bank, account last-4 and UPI reference.
- **Rejects non-payments:** OTPs, e-mandate reminders, declined transactions, EMI and balance-transfer offers,
  fraud-awareness mails and anything dated after the email was sent are not saved.
- **Real payee names only:** the name comes from the alert's payee field or UPI ID, never from surrounding prose.
  An alert with no payee is named after the other account (`A/c ••1234`) or the mode ("UPI payment") and flagged
  for review.
- **Learns categories:** re-categorise a merchant once, and future imports follow (optionally re-tags past payments too).
  Placeholder names for alerts without a payee ("UPI payment", "A/c ••1234") never teach a rule.
- **Foreign-currency spends:** `USD 12.99 spent…` is converted at that day's ECB rate (Frankfurter API), keeps the
  original currency and amount, and is flagged for review so you can correct it to the statement's figure. Dirham,
  riyal and the other dollar-pegged Gulf currencies convert through the USD rate.
- **One-click demo:** "Try the demo" on the sign-in screen makes a private throwaway account ("Asha Rao", six
  months of salary, rent, SIP, subscriptions and everyday spends, two bank accounts, two cards with bills and
  payments, three budgets). Everything but Gmail works; it's deleted on sign-out or after 24 hours. Details:
  `docs/research-demo.md`.
- **Profile:** tap your avatar to list your bank accounts (bank, last 4 digits, today's balance) and credit cards.
  Accounts then shows only these, so a beneficiary's or debit card's digits in an alert never become an account,
  and transfers to them count as your own. Details: `docs/research-profile.md`.
- **Accounts tab:** each bank account's balance, kept up to date: the newer of the balance you typed and the last
  "Avl Bal" an alert printed, plus every credit and debit on that account since. Each credit card shows its
  current cycle (spend since the last statement, payments) and its last bill: amount, due date, and when it was
  paid (the card's own "payment received" alert, or a bill payment from your bank account). Statements come
  from the issuers' statement emails (Axis, HDFC, ICICI, Kotak, SBI Card); HDFC and ICICI put the amount only in the
  password-protected PDF, so those cards show the due date alone.
- **Split payments:** mark a payment as split equally or with a custom share; only your share counts in spending,
  categories, budgets and trends. The full amount stays on the row and in the card's cycle.
- **Monthly overview:** spent vs received, change vs last month, by category, by payment mode, daily spend.
  Credit card bill payments (CRED included) and transfers between your own accounts are kept out of spent and
  received; card repayments show as their own "Repaid to cards" figure. A transfer counts as your own when the
  payee is your name (banks' truncations like "ROHAN MEH" included) or one of your own accounts, and the row is
  renamed to your name.
- **Budgets** per category, with warnings at 80% and 100%.
- **Recurring payment detection:** weekly or monthly merchants with stable amounts, and when the next one is due.
- **Last 6 months** of spending on the Overview, filterable by category.
- **All time** on the Ledger: search and filter across every month, grouped by month with totals.
- **Manual entries** for cash, editing, deletion, and **CSV export** per month or for all time.
- **Review queue:** OCR reads that might be wrong are flagged until you've looked at them.
- **Privacy:** raw emails and images are never stored, only the parsed fields plus a SHA-256 hash.

## Tech stack
| Layer | Choice |
|---|---|
| Frontend | React 19, TypeScript, Vite, Tailwind CSS v4, React Router, TanStack Query, Recharts |
| Backend | Node.js 24, Express 5, TypeScript (run directly by Node, no build step), Zod |
| Database | MongoDB (Atlas) with Mongoose 9 |
| Parsing | mailparser (.eml), Tesseract.js + sharp (screenshots), custom field extractors |
| Auth | bcrypt-hashed passwords, JWT bearer tokens, rate-limited login |
| Tests | Vitest, Supertest, mongodb-memory-server; GitHub Actions CI |
| Hosting | Vercel (client), Oracle Cloud VM behind Caddy (API), MongoDB Atlas |

## Architecture
```
client/ (React) ──HTTP/JSON──▶ server/ (Express)
                                 ├─ routes/        auth · transactions · imports · gmail · insights · accounts (Zod)
                                 ├─ parsers/
                                 │   ├─ sources.ts  paste / .eml / screenshot ──▶ plain text + sha256
                                 │   ├─ extract.ts  text ──▶ { amount, direction, mode, merchant, date, bank, last4, utr, balance, foreign }
                                 │   ├─ statements.ts  card statement email ──▶ { card, statement date, amount due, due date }
                                 │   └─ banks.ts    RBI banks and card issuers, sender checks
                                 ├─ services/
                                 │   ├─ ingest.ts      duplicate? ─▶ merge by UTR? ─▶ create
                                 │   ├─ categorize.ts  card repayment / own name ─▶ learned rule ─▶ keyword table
                                 │   ├─ gmail.ts       OAuth, sealed refresh token, background oldest-first sync, retry
                                 │   ├─ fx.ts          ECB exchange rates (Frankfurter), USD pegs for Gulf currencies
                                 │   └─ insights.ts    month summary ($facet aggregation), trends, recurring detection
                                 └─ models/        User · Transaction · Budget · MerchantRule · GmailLink · CardStatement
shared/  constants + API types used by both client and server
```

**Import pipeline** (`server/src/services/ingest.ts`):
1. Hash the source. If this user already imported the same content, report `duplicate`.
2. Parse fields. If there's no amount, or it's an OTP or reminder, report `failed` with a reason.
3. If the UPI reference already exists for this user, report `merged`: attach the source and fill in missing fields.
   A unique `{userId, utr}` index makes this safe even when two imports race.
4. Otherwise categorise and report `created`: own-account transfer → Self transfer, card bill payment → Card repayment,
   else the learned rule, else keywords. Uncertain OCR reads and alerts with no payee get `needsReview`.

**Design decisions worth knowing:**
- **Money is integer paise everywhere**, so there's no floating-point arithmetic on amounts.
- **Months are Indian calendar months.** Range queries use `+05:30`, and the daily breakdown groups in IST.
- **Field extractors instead of per-bank templates.** Banks change wording often. Extracting each field independently
  means most new formats just work. See [docs/research-ingestion.md](docs/research-ingestion.md) for the formats,
  the gotchas, and an FAQ.
- **One error handler.** Express 5 forwards async errors. Zod, Mongoose cast, Multer and duplicate-key errors all map to a
  consistent `{ error, details? }` JSON with the right status code.

## Getting started
Requirements: Node.js 24+. No local MongoDB needed.

```bash
git clone https://github.com/iayusshh/ledgerline.git
cd ledgerline
npm install
cp server/.env.example server/.env      # MONGODB_URI=memory runs a throwaway in-memory MongoDB
cp client/.env.example client/.env
```

### Run
```bash
npm run dev            # API on :4000, web app on :5173
```
Open http://localhost:5173, create an account, go to **Import → Try sample alerts → Import alerts**.
Import the same alerts again to see them skipped as *Already imported*.

To use a real database, set `MONGODB_URI` in `server/.env` to a MongoDB Atlas connection string.

**Gmail linking** is optional. It needs a Google Cloud OAuth client (one-time setup, steps in
[docs/research-gmail.md](docs/research-gmail.md#google-cloud-setup-owner-does-this-once)) and three values in `server/.env`:
`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and `GMAIL_TOKEN_KEY` (32 random bytes, base64). Without them the Gmail tab
says linking isn't set up. The OAuth redirect URI is `<CLIENT_ORIGIN>/import`.

### Test
```bash
npm test               # 302 tests: parsers (real bank/app formats), OCR, API, de-duplication, insights, Gmail (Google faked at fetch)
npm run typecheck
```

## API
| Method | Path | Purpose |
|---|---|---|
| POST | `/api/auth/register`, `/api/auth/login` | Create account / sign in → `{ token, user }` |
| GET | `/api/auth/me` | Current user (`demo: true` for a demo account) |
| POST / DELETE | `/api/auth/demo` | Start a seeded demo account (10 per IP per hour) / end it, deleting it and its data |
| GET | `/api/transactions?month=YYYY-MM&category&mode&direction&q&review=true` | List with filters (no month = all time) → `{ transactions (≤500), count, spentPaise }` |
| POST | `/api/transactions` | Manual entry (amount in ₹) |
| PATCH / DELETE | `/api/transactions/:id` | Edit (category edits teach the merchant rule; `share` in ₹ splits it, `null` clears) / delete |
| GET | `/api/transactions/export.csv?month=` | CSV export |
| POST | `/api/imports/text` · `/emails` · `/screenshots` | Import pasted alerts / `.eml` files / images |
| GET | `/api/gmail` | Gmail link status `{ configured, connected, email, lastSyncedAt, sync }` (`sync` = progress) |
| POST | `/api/gmail/connect` · `/callback` | Get Google's consent URL / finish with `{ code, state }` |
| POST | `/api/gmail/sync` | Start a background sync (`{ rescan: true }` = back to 12 months) → 202 with progress |
| DELETE | `/api/gmail` | Disconnect: revoke at Google, keep transactions |
| GET | `/api/rules` | Learned merchant → category rules, newest first |
| DELETE | `/api/rules/:merchantKey` | Forget one rule (future imports only; 404 if there is none) |
| GET | `/api/summary?month=` | Month overview with budget status |
| GET | `/api/trends?months=6&category=` | Monthly spending, oldest first, zero-filled |
| GET | `/api/accounts` | Bank accounts with tracked balance, credit cards with cycle, latest statement and last payment |
| GET | `/api/profile` | Your registered accounts and cards, plus the bank names alerts report |
| PUT | `/api/profile/accounts` | Replace them: `{ accounts: [{ id?, kind: bank\|card, bank, last4, balance? (₹) }] }` |
| GET | `/api/recurring` | Detected recurring payments |
| GET / PUT / DELETE | `/api/budgets` | Per-category monthly limits |

## Deployment
- **Database:** MongoDB Atlas free M0 cluster. Network access allows the VM (`161.118.185.249/32`) and the IP Atlas added
  at setup, no longer `0.0.0.0/0`. Local dev uses `MONGODB_URI=memory`, so it needs no entry; add your current IP in
  Atlas → Network Access to reach the cluster from elsewhere.
- **API:** an always-on Oracle Cloud VM (Ubuntu 22.04, arm64), so the 3-hourly Gmail sync timer keeps running.
  `https://ledgerline-api.openinvestor.in` → Caddy (automatic TLS, one site block in `/etc/caddy/Caddyfile`) →
  `localhost:4000` → the `ledgerline-api` systemd service ([deploy/ledgerline-api.service](deploy/ledgerline-api.service)).
  - Deploy: `scripts/deploy-vm.sh` (fetches `main` into `/opt/ledgerline`, `npm ci` for the server workspace,
    installs the unit, restarts, prints `/api/health`). `scripts/deploy-vm.sh <ssh-host> <branch>` deploys a branch.
  - Logs: `ssh <ssh-host> journalctl -u ledgerline-api -f`. A timer run logs `Scheduled Gmail sync: N mailbox(es) due`.
  - Secrets: `/etc/ledgerline/api.env` (root, 0600): `NODE_ENV=production`, `PORT=4000`, `MONGODB_URI`, `JWT_SECRET`,
    `CLIENT_ORIGIN`, and for Gmail `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GMAIL_TOKEN_KEY`. Edit with
    `ssh -t <ssh-host> sudoedit /etc/ledgerline/api.env`, then `sudo systemctl restart ledgerline-api`.
    `JWT_SECRET` and `GMAIL_TOKEN_KEY` must not change between hosts: one signs sessions, the other decrypts the
    stored Gmail refresh tokens.
  - One-time setup, already done: Node 24 from the official arm64 tarball in `/opt/node-v24` (the system Node stays
    as it is), a `ledgerline` system user owning a clone of this repo in `/opt/ledgerline`, the env file, the
    Caddy site, and a DNS-only (grey cloud) Cloudflare A record. Ports 80/443 were already open in the OCI
    security list and iptables for the VM's other Caddy site.
  - Gmail linking: add `https://<vercel-domain>/import` as a redirect URI on the Google OAuth client. The redirect
    lands on the web app, so moving the API doesn't touch it.
- **Client:** Vercel project at the repo root. [vercel.json](vercel.json) builds only the `client` workspace (so the `shared` package resolves) and adds the SPA rewrite. Set `VITE_API_URL=https://ledgerline-api.openinvestor.in` for Production.

## Testing and known limitations
What's covered, and what's known not to work yet:
[docs/research-ingestion.md#known-limitations](docs/research-ingestion.md#known-limitations).
In short:
- PhonePe and Paytm receipt layouts are reconstructed, not checked against real screenshots.
- Foreign-currency amounts use the ECB reference rate without the card's markup (flagged for review).
- SMS formats are built from documented bank wording, not real messages.
- The JWT is kept in `localStorage` (simpler cross-site hosting; an httpOnly cookie would be safer against XSS).
- Gmail linking runs in Google's **Testing** mode: only test users added in Google Cloud can connect, Google shows an
  "unverified app" screen, and access expires after 7 days (the app then asks you to connect again). Opening it to
  everyone needs Google's verification and a security assessment for the restricted `gmail.readonly` scope.

## Screenshots
Dark-first fintech design: electric lime on violet-black with a light variant, a floating dock instead of a
sidebar, and glossy 3D art for every spending category (generated with Codex, shipped as WebP). Motion comes from
the `motion` package and switches off under reduced-motion; taps, saves and imports give haptic feedback on
Android and iOS 18+. Design notes: [docs/research-redesign.md](docs/research-redesign.md).

Added since the redesign:
- **Gmail tab:** connect, then **Sync now** shows a lime progress bar ("Reading 120 of 435 emails") while the
  server works through the backlog. It keeps running if you leave the page. When it finishes, the results card
  shows counts (new · merged · already imported · couldn't read) and lists only the emails it couldn't read, with
  the reason.
- **Overview:** a "Repaid to cards" figure under Spent and Received when you paid card bills that month. The totals
  column widens to fit lakh-size amounts.
- **Email files tab:** a "How do I save an email as a file?" panel with steps for Gmail, Outlook and Apple Mail.
- **New categories:** Card repayment and Self transfer reuse the Bills and Transfers art, and can't be budgeted.

| | |
|---|---|
| ![Sign in, dark theme](docs/screenshots/sign-in-dark.jpg) | ![Monthly overview, dark theme](docs/screenshots/overview-dark.jpg) |
| **Sign in:** floating 3D hero with sample entries | **Overview:** count-up total, Received and Repaid to cards, peak day in lime |
| ![Ledger, light theme](docs/screenshots/transactions-light.jpg) | ![Import result with success art](docs/screenshots/import-success.jpg) |
| **Ledger:** grouped by day, category art on every row | **Import:** paste, .eml or screenshots; results animate in |
| ![Budgets, light theme](docs/screenshots/budgets-light.jpg) | ![Mobile overview](docs/screenshots/mobile-overview.jpg) |
| **Budgets:** near limit at 80%, over limit at 100% | **Mobile:** the dock and sheets adapt at 375px |
| ![Email files tab with saving steps open](docs/screenshots/import-eml-steps.jpg) | |
| **Email files:** how to save an alert as `.eml`, per mail app | |

## AI development experience: Code0

I built Ledgerline with AI coding agents: Claude Code for the API, parser and tests, and Codex for the first pass of the
React UI. I then used **Code0 (CodeZero, `frigga.code0` v2.3.0)** with the Claude provider for the four tasks below.
The full log, including what I checked by hand, is in [docs/code0-guide.md](docs/code0-guide.md#my-log).

**Setup.** Signing in took a few attempts. The browser flow went into Frigga's account onboarding the first time, and
then the extension couldn't reach `api.code0.frigga.cloud`: my ISP's IPv4 route to it fails during the TLS handshake,
and VS Code tries IPv4 first. I confirmed that by reproducing the timeout in VS Code's own Node runtime, then worked
around it with `/etc/hosts` entries so the extension uses IPv6. After that, indexing took about a second
(68 files, 151 symbols).

**What worked well**
- **It asks before it plans.** For the rules API it read the model, the router, the error helper and the tests, then
  asked three real design questions (normalise the key or not, rewrite history on delete or not, response shape)
  before writing anything.
- **It checks claims against the code, including mine.** When I told it to stop the client's file picker offering
  HEIC, it found that `Import.tsx` already didn't and changed only the server.
- **The workflow is easy to audit.** Approved plans run on their own `code0/*` branch with one commit per task, each
  tagged `Co-authored-by: Code-Zero`, plus a `.code0/tasks/` note that links the commits back to the plan.
- **The Code Graph was accurate.** I checked the edges for `ingest.ts` and `insights.ts` against their imports, and
  every one matched.

**Where I had to step in**
- A plan sorted "newest first" by `updatedAt` alone. Two rules created in the same millisecond would make that test
  flaky, so I approved it on condition it adds an `_id` tiebreak.
- A refactor plan said both code paths were "already covered" by tests. The budget path had no test that rejects a
  zero or negative limit, so I had it add one before merging.
- For a small change it skipped the written plan and asked me to approve each edit instead. That's fine for 3 edits,
  but it means "asks first" doesn't always mean "plans first".

| # | Task | Code0 features | Outcome |
|---|---|---|---|
| 1 | Trace how a UPI screenshot becomes a transaction, and how it de-duplicates against the bank email | Code Graph, Chat | Walkthrough with 14 file:line references, all checked; it surfaced the HEIC bug below |
| 2 | Reject iPhone HEIC uploads with a clear message (sharp's prebuilt build can't decode HEVC) | Chat edits with per-edit approval, Git Tree commit | `bf6c209`, +1 test |
| 3 | `GET /api/rules` and `DELETE /api/rules/:merchantKey` for the categories the app learns | Plans & Tasks, clarifying questions | `c1ba5d7`, `b533fd4`, `82641b6`, +5 tests incl. user isolation |
| 4 | Share one rupees→paise helper between the transactions and budgets routes | Plans & Tasks | `15dc03a`, `2287d08`, +1 test for budget validation |

After every task I ran the server suite and the typecheck myself (53 → 60 tests) and reviewed the diff before it
reached `main`.

| ![Code Graph around ingest.ts](docs/screenshots/code0-1.png) | ![An approved plan with its tasks](docs/screenshots/code0-6.png) |
|---|---|
| **Code Graph:** `ingest.ts`, 1 dependent and 5 dependencies | **Plans & Tasks:** the refactor plan, approved, 2/2 tasks done |
