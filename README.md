# Ledgerline

**A spend ledger that builds itself from your bank alerts.**
Connect Gmail, paste the alert emails or SMS your bank already sends (any Indian bank or card issuer on RBI's
lists), upload `.eml` files, or drop in UPI payment screenshots (GPay, PhonePe, Paytm). Ledgerline reads them,
files each payment by category, and shows where your money went this month. No bank login.

> **Live app:** https://ledgerline.openinvestor.in · **API health:** https://ledgerline-api.openinvestor.in/api/health
> **Videos:** [1-minute launch film](https://youtu.be/trSJ2XGskWA) · [2-minute narrated walkthrough](https://youtu.be/690FH_aJW5A)
> **Reviewing this?** Click **Try the demo** on the sign-in screen: a private account with six months of sample
> payments, deleted when you sign out or after 24 hours. [SUBMISSION.md](SUBMISSION.md) has a 5-minute tour and maps
> each evaluation criterion to where it is in the code.

![Five ways in, one pipeline, one ledger](docs/architecture.svg)

**In numbers:**
- **302 tests**, all passing: 193 of them parser cases over 56 alert formats (most from real alerts, 23 reconstructed from bank wording).
- **53 banks and card issuers** recognised by sender, from RBI's lists.
- **Tested on a real inbox:** the first 12-month Gmail sync of my own inbox read **1,953 bank emails**. Reviewing the
  ones it rejected led to the parser fixes listed under [Testing and debugging](#testing-and-debugging).
- **MERN:** MongoDB Atlas, Express 5, React 19 and Node 24, in TypeScript end to end. Architecture:
  [docs/architecture.md](docs/architecture.md).

## The problem
Indian spending is spread across UPI apps, credit cards, debit cards and NEFT/IMPS. Every bank sends an alert
for each transaction, but in its own format, and a UPI payment shows up twice (a bank email and an app receipt).
Budgeting apps either want your bank credentials or make you type everything in by hand.
Ledgerline uses what you already receive and treats the **UPI reference number** as the bank-wide ID of a
payment. An email and a screenshot of the same payment become **one** transaction.

## How data gets in
Five inputs, one pipeline. Every input becomes plain text, the text is parsed into the same fields, and the same
de-duplication decides whether it is a new payment, a second copy of one you already have, or the same payment from
another source.

| Input | What you do | Endpoint | What reads it |
|---|---|---|---|
| **Gmail** | Connect once (read-only). It syncs every 3 hours and on **Sync now**; the first sync goes back 12 months | `POST /api/gmail/sync` | `services/gmail.ts`: searches bank domains only, then skips marketing addresses and support replies |
| **Bank SMS** | Paste them, one per line | `POST /api/imports/text` | `parsers/sources.ts` splits them, `parsers/extract.ts` parses each |
| **Alert text** | Paste one or more alert emails, separated by a `---` line or two blank lines | `POST /api/imports/text` | same as SMS |
| **`.eml` files** | Save the alert from your mail app and upload it (steps for Gmail, Outlook, Apple Mail on the tab) | `POST /api/imports/emails` | `mailparser`, then the same parser; card statements go to `parsers/statements.ts` |
| **UPI screenshot** | Upload the app's "payment successful" screen | `POST /api/imports/screenshots` | `sharp` cleans the image, Tesseract OCR reads it, then the same parser |

| ![Bank SMS pasted one per line](docs/screenshots/import-sms-dark.jpg) | ![A UPI screenshot read by OCR](docs/screenshots/import-screenshot-dark.jpg) |
|---|---|
| **SMS:** three banks' formats in one paste, three payments | **Screenshot:** OCR reads payee, amount and UPI reference |
| ![An .eml file imported](docs/screenshots/import-eml-dark.jpg) | ![The Gmail tab](docs/screenshots/import-gmail-dark.jpg) |
| **`.eml`:** the same parser as Gmail | **Gmail:** linking is real but limited to test users (see limitations); the demo explains this |

**What is stored, and what isn't.** Each payment is one `Transaction` document: amount in integer paise, your share
if it was split, direction, mode, payee, category, bank, account last 4, UPI reference, date (IST), any foreign
currency, a review flag, and a list of `sources`, each holding only the input kind and a SHA-256 hash. The raw email
text and the image are never stored. The hash is how an import of the same email or image is recognised. The UPI
reference (unique per user) is how a bank email and a screenshot of the same payment become one row. Everything
else (month totals, budgets, recurring payments, account balances, card bills, CSV export) is computed from these
documents. Details and a worked example: [docs/architecture.md](docs/architecture.md).

## Features
- **Import alerts:** paste one or many alert emails (separated by `---`) or bank SMS (one per line), or upload `.eml` files.
- **Gmail linking:** connect Gmail (read-only) to pull bank alerts straight from the inbox. It syncs every 3 hours
  (a server timer, plus when you open the app if the last sync is over 3 hours old) and on **Sync now**.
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
  fraud-awareness mails and anything dated more than a day after the email was sent are not saved.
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
  payee is your name (banks' truncations like "ASHA RA" included) or one of your own accounts, and the row is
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
| Tests | Vitest, Supertest, mongodb-memory-server (302 tests); GitHub Actions CI |
| Hosting | Vercel (client), Oracle Cloud VM behind Caddy (API), MongoDB Atlas |

## Architecture
The full write-up, with diagrams of the deployment, the import pipeline and the data model, a worked example and
an FAQ, is in [docs/architecture.md](docs/architecture.md). In short:

```
client/ (React) ──HTTP/JSON──▶ server/ (Express)
                                 ├─ routes/        auth · transactions · imports · gmail · insights · accounts · profile · rules (Zod)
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
npm test               # 302 tests: parsers (56 alert formats), OCR, API, de-duplication, accounts, Gmail (Google faked at fetch)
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
| GET | `/api/profile` | Your registered accounts and cards, plus the 53 bank names you can pick from |
| PUT | `/api/profile/accounts` | Replace them: `{ accounts: [{ id?, kind: bank\|card, bank, last4, balance? (₹) }] }` |
| GET | `/api/recurring` | Detected recurring payments |
| GET / PUT | `/api/budgets` | Per-category monthly limits |
| DELETE | `/api/budgets/:category` | Remove one category's limit |

## Deployment
- **Database:** MongoDB Atlas free M0 cluster. Network access allows only the API's VM and the IP Atlas added at setup, no longer
  `0.0.0.0/0`. Local dev uses `MONGODB_URI=memory`, so it needs no entry; add your current IP in
  Atlas → Network Access to reach the cluster from elsewhere.
- **API:** an always-on Oracle Cloud VM (Ubuntu 22.04, arm64), so the Gmail sync timer keeps running (it checks every 15 minutes and syncs a mailbox last synced over 3 hours ago).
  `https://ledgerline-api.openinvestor.in` → Caddy (automatic TLS, one site block in `/etc/caddy/Caddyfile`) →
  `localhost:4000` → the `ledgerline-api` systemd service ([deploy/ledgerline-api.service](deploy/ledgerline-api.service)).
  <details><summary>Operating the VM (deploy, logs, secrets, one-time setup)</summary>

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

  </details>
- **Client:** Vercel project at the repo root. [vercel.json](vercel.json) builds only the `client` workspace (so the `shared` package resolves) and adds the SPA rewrite. Set `VITE_API_URL=https://ledgerline-api.openinvestor.in` for Production. Domain:
  `ledgerline.openinvestor.in` (Cloudflare CNAME to Vercel, DNS only); `ledgerline-web-delta.vercel.app` still works.

## Testing and debugging
**Automated:** `npm test` runs 302 server tests (Vitest + Supertest) against an in-memory MongoDB, with Google faked at
`fetch`. CI runs them and typechecks the server on every push to `main` and every pull request; `npm run typecheck` checks both packages.

| File | Tests | What it covers |
|---|---|---|
| `parsers.test.ts` | 193 | 56 alert formats across banks, cards, UPI apps and SMS (anonymised; 23 reconstructed from documented wording); OTPs, declines, promotions and EMI offers that must be rejected; sender checks |
| `api.test.ts` | 40 | Auth, validation errors, imports, duplicates, UPI-reference merges under concurrent imports, edits, budgets, insights, CSV |
| `accounts.test.ts` | 22 | Profile accounts, balances, card cycles, statements, bill payments, user isolation |
| `gmail.test.ts` | 17 | OAuth state, sealed token, oldest-first sync and resume, rate-limit retries, skipped senders and replies |
| `statements.test.ts` | 12 | Card statement emails and PDF names from Axis, HDFC, ICICI, Kotak, SBI Card |
| `demo.test.ts` | 11 | Seeded demo data, rate limit, deletion on sign-out and expiry |
| `ocr.test.ts` | 4 | Real OCR on rendered receipts, the ₹-read-as-2 fix |
| `recurring.test.ts` | 3 | Weekly and monthly recurring detection |

**On real data.** I ran the first 12-month Gmail sync on my own inbox: **1,953 bank emails**, 1,006 new payments,
328 already imported, 9 merged with another source, 65 card statements, 545 rejected. I then checked the 509 rejects
that came from bank addresses by hand. **32 were real payments the parser missed:**
- HDFC card spends with a SmartEMI tip in the footer;
- Kotak's "has been done on your card" wording;
- Axis USD remittances;
- an HDFC statement whose PDF name had no counter.

The same review found the opposite problem: **165 offer emails from bank marketing addresses** had been accepted as
payments. Those addresses are skipped now and the rows were deleted.

After the fixes, a 12-month rescan of **1,718 emails** added 28 payments and 1 statement, recognised 1,299 as
already imported, rejected 390 (OTPs, reminders, notices, support replies), and had 0 errors.

**Bugs found and fixed** (each with a test that failed first):

| Bug | Cause | Fix |
|---|---|---|
| A ₹1,00,000 receipt read as ₹21,00,000 | Tesseract has no ₹ and reads the big sign as "2" | A leading "2" that is OCR's only unsure symbol is read as ₹; "Rupees One Lakh Only" wins when present |
| Gmail sync stopped after ~100 of ~2,000 emails | Gmail's per-user quota is 6,000 units a minute, and a message with a PDF costs far more than 5 units | Retries back off for up to 60 s per attempt, so a sync waits out the minute window instead of failing |
| Real card alerts rejected as promotions | HDFC and Kotak add EMI offers in the footer | Promo words only count up to the end of the amount's sentence, unless the mail has no card, account, reference or date |
| Kotak spends saved as credits | "available Credit Limit" matched "credit" | "Credit Limit" is ignored for direction; "has been done on" is a debit |
| Profile crashed for older accounts | Users created before Profile had no `accounts` field, and `.lean()` skips defaults | Missing field treated as empty in both readers |
| A signed-out demo could still write data | A demo's 7-day token outlived the deleted user | `requireAuth` checks the user exists and isn't an expired demo |
| Overview could open on a future month | The month picker had no upper bound | Next stops at the current IST month; a future `?month=` falls back to it |

**Known limitations** (full list: [docs/research-ingestion.md](docs/research-ingestion.md#known-limitations)):
- When OCR drops the ₹ entirely (it can on some fonts), a bare amount like `180.00` isn't accepted, and the screenshot
  is reported as unreadable instead of guessed. Tesseract can also skip a very large, isolated amount line: a 720 px
  receipt with a 64 px amount (about 125 px after the upscale to 1,400 px) lost the line, while 40–56 px read every
  time.
- PhonePe and Paytm receipt layouts are reconstructed, not checked against many real screenshots.
- Foreign-currency amounts use the ECB reference rate without the card's markup (flagged for review).
- SMS formats come from documented bank wording; I didn't have real SMS exports to test against.
- HDFC and ICICI put the statement amount only in a password-protected PDF, so those cards show the due date alone.
- The JWT is kept in `localStorage` (simpler cross-site hosting; an httpOnly cookie would be safer against XSS).
- Gmail linking runs in Google's **Testing** mode: only test users added in Google Cloud can connect, Google shows an
  "unverified app" screen, and access expires after 7 days. Opening it to everyone needs Google's verification and a
  security assessment for the restricted `gmail.readonly` scope.

## Videos
- **[Launch film](https://youtu.be/trSJ2XGskWA)** (56 s): one ₹412 Swiggy payment arrives as an SMS, a bank email and a UPI
  screenshot, and Ledgerline turns the three into one row.
- **[Walkthrough](https://youtu.be/690FH_aJW5A)** (2 min, voiceover and captions): the architecture, then the demo account
  screen by screen, each scene labelled with the endpoint or service behind it.

Both are recorded from the real app on a demo account (no personal data) and built as
[HyperFrames](https://hyperframes.heygen.com) projects in [video/](video): `capture/record.mjs` drives the app with
Playwright, `build.py` writes the scenes, and each project's `REVIEW.md` lists what review caught and fixed.

## Screenshots
Dark-first design: electric lime on violet-black, with a light theme, a floating dock instead of a sidebar, and 3D
art for every spending category. Motion uses the `motion` package and switches off under reduced motion; taps, saves
and imports give haptic feedback on Android and iOS 18+. Design notes: [docs/research-redesign.md](docs/research-redesign.md).
All screenshots are of the demo account.

| | |
|---|---|
| ![Sign in](docs/screenshots/sign-in-dark.jpg) | ![Monthly overview](docs/screenshots/overview-dark.jpg) |
| **Sign in:** sign in, create an account, or try the demo | **Overview:** spent vs received, change vs last month, daily spend, money in your accounts |
| ![Last 6 months and categories](docs/screenshots/overview-trends-dark.jpg) | ![Overview, light theme](docs/screenshots/overview-light.jpg) |
| **Trends:** last 6 months by category, spending by category, budgets | **Light theme** |
| ![Ledger](docs/screenshots/ledger-dark.jpg) | ![All time](docs/screenshots/ledger-all-time-dark.jpg) |
| **Ledger:** filters, search, review flags, CSV export | **All time:** every month, grouped, with totals |
| ![Edit and split a payment](docs/screenshots/edit-sheet-dark.jpg) | ![Accounts](docs/screenshots/accounts-dark.jpg) |
| **Edit:** category (optionally for every payment to that merchant), split equally or by share | **Accounts:** balances kept up to date, each card's cycle, last bill and when it was paid |
| ![Profile](docs/screenshots/profile-dark.jpg) | ![Pasted alerts imported](docs/screenshots/import-results-dark.jpg) |
| **Profile:** your bank accounts with today's balance, and your cards | **Import:** each alert's result, here all created |
| ![Budgets](docs/screenshots/budgets-dark.jpg) | ![Budgets, light theme](docs/screenshots/budgets-light.jpg) |
| **Budgets:** on track, near the limit at 80%, over at 100% | **Budgets, light theme** |

| ![Mobile overview](docs/screenshots/mobile-overview.jpg) | ![Mobile accounts](docs/screenshots/mobile-accounts.jpg) | ![Mobile ledger](docs/screenshots/mobile-ledger.jpg) |
|---|---|---|
| **Mobile:** Overview | **Mobile:** Accounts | **Mobile:** Ledger |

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
| 2 | Reject iPhone HEIC uploads with a clear message (sharp's prebuilt build can't decode HEVC) | Chat edits with per-edit approval, Git Tree commit | `ee5f48d`, +1 test |
| 3 | `GET /api/rules` and `DELETE /api/rules/:merchantKey` for the categories the app learns | Plans & Tasks, clarifying questions | `efc969c`, `71a10f1`, `71f5e89`, +5 tests incl. user isolation |
| 4 | Share one rupees→paise helper between the transactions and budgets routes | Plans & Tasks | `5c174b2`, `038cd77`, +1 test for budget validation |

After every task I ran the server suite and the typecheck myself (53 → 60 tests) and reviewed the diff before it
reached `main`.

| ![Code Graph around ingest.ts](docs/screenshots/code0-1.png) | ![An approved plan with its tasks](docs/screenshots/code0-6.png) |
|---|---|
| **Code Graph:** `ingest.ts`, 1 dependent and 5 dependencies | **Plans & Tasks:** the refactor plan, approved, 2/2 tasks done |
