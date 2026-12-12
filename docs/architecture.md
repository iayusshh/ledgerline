# Ledgerline architecture

![Ledgerline system and import pipeline](architecture.svg)

## Overview
Ledgerline is one repo with three npm workspaces. `shared/` holds the category and mode lists and the API
types that both sides import. `client/` is a React 19 app built with Vite; it fetches with TanStack Query and
animates with `motion`. Vercel serves it as a static SPA. `server/` is an Express 5 API with Mongoose 9. It runs
on Node 24, which runs the TypeScript files directly (type stripping), so there is no build step on the server
and `tsc` only type-checks. The API lives on an always-on Oracle Cloud VM: Caddy terminates TLS for
`ledgerline-api.openinvestor.in` and proxies to `localhost:4000`, where a systemd service runs the API. Data is
in MongoDB Atlas. The same process also runs two timers: a scheduled Gmail sync and the demo-user cleanup.

Some numbers, all from the code or a real run:

| What | Number |
|---|---|
| Server tests (Vitest, 8 files) | 302: parsers 193, api 40, accounts 22, gmail 17, statements 12, demo 11, ocr 4, recurring 3 |
| Alert-format fixtures in `parsers.test.ts` | 56 rows (23 reconstructed from documented wording), plus rejected look-alikes (OTPs, offers, reminders) |
| Banks and card issuers recognised (`ISSUERS`, RBI lists) | 53, with 60 older sender domains and 9 marketing domains |
| First 12-month Gmail sync of a real inbox (anonymised) | 1,953 bank emails: 1,006 created, 328 duplicates, 9 merged, 65 card statements, 545 rejected |
| Rescan after the parser fixes | 1,718 emails: 28 new, 1 statement, 1,299 already imported, 390 rejected, 0 errors |

## System and deployment

```mermaid
flowchart LR
  browser(["Browser"])
  subgraph vercel["Vercel"]
    spa["React SPA<br/>static Vite build"]
  end
  subgraph vm["Oracle Cloud VM"]
    caddy["Caddy<br/>automatic TLS, reverse proxy"]
    api["Express 5 API on Node 24<br/>systemd: ledgerline-api, :4000<br/>timers: Gmail sync, demo sweep"]
  end
  atlas[("MongoDB Atlas")]
  google["Google OAuth<br/>Gmail API"]
  fx["Frankfurter<br/>ECB exchange rates"]

  spa -->|"HTML, JS"| browser
  browser -->|"HTTPS JSON, Bearer JWT"| caddy
  caddy --> api
  api -->|"Mongoose"| atlas
  api -->|"plain fetch: token exchange,<br/>messages.list / get"| google
  api -->|"foreign-currency spends only"| fx
  browser -.->|"consent screen,<br/>redirect back to /import"| google
```

Google redirects to the web app's `/import`, not to the API. The page then posts `{ code, state }` to
`POST /api/gmail/callback` with the user's token, so moving the API never touches the OAuth client settings.

## Ways data gets in
Five inputs. Each turns its raw input into a `SourceText` (plain text, sender, send time, sha256 hash) in
`server/src/parsers/sources.ts`, then calls the same `ingest()` in `server/src/services/ingest.ts`.

| Input | User action | Endpoint | Turned into text by | Hash taken over |
|---|---|---|---|---|
| Pasted alert text | Paste one or more alerts, separated by a `---` line or two blank lines | `POST /api/imports/text` (`routes/imports.ts`) | `splitPaste` then `fromPastedText` | normalised, lowercased text |
| Bank SMS | Paste SMS, one per line | `POST /api/imports/text` | `splitPaste` splits per line only when every line has an amount and a debit/credit word | each line |
| `.eml` file | Upload up to 20 files, 5 MB each | `POST /api/imports/emails` | `fromEml` (mailparser; HTML bodies stripped to text; attachment file names kept) | the body without the subject, so a re-forwarded copy still matches |
| UPI screenshot | Upload GPay / PhonePe / Paytm receipts (PNG, JPEG, WebP) | `POST /api/imports/screenshots` | `fromScreenshot`: sharp (rotate, resize to 1,400 px, grayscale, normalise) then Tesseract.js, then `restoreRupeeSign` and UPI-ID joining | the image bytes |
| Gmail | Connect once, then sync runs by itself | `POST /api/gmail/connect`, `/callback`, `/sync` (`routes/gmail.ts`) | `services/gmail.ts` fetches each message `format=raw` and passes it to `fromEml` | as `.eml` |

Pasted text and SMS are stored with source kind `email`; screenshots with `screenshot`.

**OCR rules.** Tesseract has no rupee glyph. On a Paytm receipt it read ₹1,00,000 as 21,00,000. Two rules fix
it: `restoreRupeeSign` turns a leading "2" back into ₹ when Tesseract was unsure of it and it is shorter than
the digits after it, and when the receipt spells the amount out ("Rupees One Lakh Only"), `extract.ts` lets the
words win over digits that differ only by that slip.

**Gmail, step by step.**
1. `POST /gmail/connect` returns Google's consent URL. Its `state` is a JWT (10 minutes, audience
   `gmail-connect`) whose subject is the user, so a consent can't be attached to someone else's account.
2. Google redirects to the web app's `/import`; the page posts `{ code, state }` to `/gmail/callback`. The
   server exchanges the code, seals the refresh token with AES-256-GCM and stores it in `GmailLink`.
3. A sync starts from `POST /gmail/sync` (202, runs in the background), from the web app on open, or from the
   server timer (checks every 15 minutes, syncs a mailbox whose last sync is older than 3 hours).
4. The search query is built from the bank lists: `from:` every `.bank.in` sender and the 60 older domains,
   `-from:` the 9 marketing domains, alert words under 1 MB or a "card statement" subject, `after:` the cursor.
   The first sync looks back 365 days.
5. Message ids are processed oldest first, ten at a time. The cursor (`syncedThrough`) is saved after each
   batch, so an interrupted sync resumes where it stopped.
6. Each message is checked again before `ingest()`: the From address must be a bank's own domain, not a
   marketing domain, and the subject must not start with `Re:` or `<Auto>` (support replies quote fees).

## Import pipeline
`ingest()` returns one outcome per item: `created`, `merged`, `duplicate`, `statement` or `failed` (with a
reason the import screen shows).

```mermaid
flowchart TD
  paste["Pasted alerts<br/>--- between them"]
  sms["Bank SMS<br/>one per line"]
  eml[".eml upload"]
  shot["Screenshot<br/>sharp, Tesseract.js, OCR rules"]
  gmail["Gmail sync<br/>bank-domain query, oldest first"]
  gfilter{"Gmail only: bank address?<br/>not marketing? subject not<br/>Re: or #lt;Auto#gt;?"}
  split["splitPaste"]
  src["parsers/sources.ts<br/>text + sender + sentAt + sha256<br/>raw input dropped"]

  paste --> split
  sms --> split
  split --> src
  eml --> src
  shot --> src
  gmail --> gfilter
  gfilter -->|"yes, fromEml"| src
  gfilter -->|"no"| failed

  src --> seen{"sources.hash already<br/>on a Transaction?"}
  seen -->|"yes"| duplicate(["duplicate"])
  seen -->|"no"| stmt{"Card statement?<br/>parsers/statements.ts"}
  stmt -->|"yes"| cs[("CardStatement")]
  cs --> statement(["statement"])
  stmt -->|"no"| parse["parseAlert (parsers/extract.ts)<br/>reject OTP, declined, reminder, promo<br/>amount, direction, mode, merchant, date,<br/>bank, last4, UTR, balance, foreign amount"]
  parse -->|"no amount or direction"| failed(["failed + reason"])
  parse --> dated{"dated more than a day<br/>after the email?"}
  dated -->|"yes"| failed
  dated -->|"no"| fx{"foreign currency?"}
  fx -->|"yes: services/fx.ts rate"| utr
  fx -->|"no rate"| failed
  fx -->|"no"| utr{"same UTR already<br/>stored for this user?"}
  utr -->|"yes"| merge["attach source,<br/>fill bank, last4, balance"]
  merge --> merged(["merged"])
  utr -->|"no"| cat["categorise<br/>own account: Self transfer<br/>card bill: Card repayment<br/>else MerchantRule, else keyword table"]
  cat --> tx[("Transaction")]
  tx --> created(["created"])
  tx -.->|"E11000 on userId + utr:<br/>lost a race"| merge
```

Notes on the steps:
- A card statement email is recognised only from a bank sender whose subject names both "card" and
  "statement". It goes to `CardStatement` and never into the ledger, because it mentions amounts too.
- When there is no exchange rate, nothing is written and the hash isn't stored, so a later retry is not a
  duplicate. The Gmail cursor also stays before that message.
- `needsReview` is set when the payee or date is missing, when a screenshot has no UTR, or when the amount was
  converted from another currency. A merge with a bank email clears it; a merge whose amount differs sets it.

## How data is stored and used

**Stored for a transaction** (`server/src/models/transaction.ts`): `userId`; `amountPaise` (integer); `sharePaise`
(your part of a split, `null` = all yours); `direction` (debit or credit); `mode` (upi, credit_card, debit_card,
neft, imps, rtgs, netbanking, atm, cash, other); `merchant` and `merchantKey` (lowercased key for grouping and
rules); `category`; `occurredAt`; `bank`; `accountLast4`; `utr`; `note`; `needsReview`; `balancePaise` (the
"Avl Bal" printed in the alert); `foreignCurrency`, `foreignAmountMinor`, `fxRate` for spends in another
currency; and `sources[]`, one `{ kind, hash, importedAt }` per input that reported this payment.

**Never stored:** the email, its attachments, the SMS text or the image. Uploads stay in memory (Multer
memory storage) and are dropped after parsing. The sha256 in `sources[].hash` is the only trace, and it exists
to recognise the same input next time.

```mermaid
flowchart LR
  tx[("Transaction")]
  tx -->|"index userId + sources.hash"| dup["duplicate check<br/>on every import"]
  tx -->|"unique index userId + utr"| mrg["UPI-reference merge"]
  tx -->|"category edit upserts"| rule[("MerchantRule")]
  rule -->|"next import from that merchant"| tx
  tx -->|"$facet in IST, SPENT = sharePaise ?? amountPaise,<br/>debits, OUTSIDE_TOTALS excluded"| sum["month summary, budgets,<br/>trends, recurring"]
  tx -->|"last 4 + same-or-unknown bank"| acc["Accounts: balances,<br/>card cycles, bill payments"]
  cs[("CardStatement")] --> acc
  tx -->|"month filter"| csv["CSV export"]
```

How each feature reads it:
- **Duplicate check:** `Transaction.findOne({ userId, 'sources.hash': hash })`, backed by the
  `{userId, 'sources.hash'}` index. Statements have their own unique `{userId, hash}`.
- **UPI-reference merge:** the unique, partial `{userId, utr}` index (only rows that have a UTR).
- **Category rules:** changing a row's category upserts `MerchantRule { merchantKey, category }`; `categorize()`
  checks it before the keyword table. Placeholder payees like "UPI payment" never become rules.
- **Month insights** (`services/insights.ts`): one `$facet` aggregation over the IST month gives totals, by
  category, by mode and per day. Spending sums `SPENT = $ifNull: ['$sharePaise', '$amountPaise']` over debits and
  leaves out `Card repayment` and `Self transfer`. "Repaid to cards" sums those repayments at full amount.
- **Budgets:** the same per-category spend, compared to `Budget.limitPaise` (warn at 80%).
- **Recurring:** a merchant with 3+ payments at steady ~7 or ~30 day gaps.
- **Accounts** (`routes/accounts.ts`): rows are matched to an account or card by last 4 digits plus same or
  unknown bank. A balance is the newer of the Profile balance and the newest alert's `balancePaise`, plus
  credits minus debits since. A card's cycle starts the day after its latest `CardStatement`.
- **CSV export:** `GET /api/transactions/export.csv`, amounts converted back to rupees.

**One payment, two sources.** A made-up, anonymised example. At 20:41 IST on 5 Dec 2026 the user pays a food
delivery app ₹450 by UPI. First they upload the GPay screenshot:

```
₹450
Paid to Zomato
5 Dec 2026, 8:41 pm
UPI transaction ID: 634512345678
```

No row has this image's hash or this UTR, so `ingest()` creates one: merchant Zomato, mode `upi`, the time
from the receipt, category Food from the keyword table, `needsReview: false` (payee, date and UTR all read),
one source `{ kind: 'screenshot' }`. Later the Gmail sync
reads the bank's alert:

```
Rs.450.00 has been debited from account **1234 to VPA zomato@hdfcbank on 05-12-26.
Your UPI transaction reference number is 634512345678. Avl Bal Rs.12,550.00
```

Its hash is new, but UTR 634512345678 already exists, so the result is `merged`. The email fills the gaps the
screenshot couldn't: bank, account digits and balance. The ledger still shows one ₹450 spend. The stored document (abridged):

```json
{
  "amountPaise": 45000, "sharePaise": null, "direction": "debit", "mode": "upi",
  "merchant": "Zomato", "merchantKey": "zomato", "category": "Food",
  "occurredAt": "2026-12-05T15:11:00.000Z", "bank": "HDFC Bank", "accountLast4": "1234",
  "utr": "634512345678", "balancePaise": 1255000, "needsReview": false,
  "foreignCurrency": null, "foreignAmountMinor": null, "fxRate": null,
  "sources": [
    { "kind": "screenshot", "hash": "3b1f…e09a" },
    { "kind": "email", "hash": "c47d…12f8" }
  ]
}
```

Uploading the same screenshot again now returns `duplicate`.

## Data model
Six collections. Every document except `User` carries `userId`, and every query filters on it.

```mermaid
erDiagram
  USER ||--o{ ACCOUNT : "embeds (Profile)"
  USER ||--o{ TRANSACTION : owns
  TRANSACTION ||--o{ SOURCE : "embeds sources[]"
  USER ||--o{ BUDGET : sets
  USER ||--o{ MERCHANT_RULE : "learns from edits"
  USER ||--o| GMAIL_LINK : "links one mailbox"
  USER ||--o{ CARD_STATEMENT : receives

  USER {
    ObjectId _id PK
    string name
    string email UK "lowercased"
    string passwordHash "bcrypt"
    date demoExpiresAt "null for a real user"
  }
  ACCOUNT {
    string kind "bank or card"
    string bank "an ISSUERS name"
    string last4
    int balancePaise "bank accounts only"
    date balanceAt "tracking starts here"
  }
  TRANSACTION {
    ObjectId userId FK
    int amountPaise
    int sharePaise "your part of a split, or null"
    string direction "debit or credit"
    string mode
    string merchant
    string merchantKey
    string category
    date occurredAt
    string bank
    string accountLast4
    string utr "unique per user when set"
    bool needsReview
    int balancePaise "Avl Bal from the alert"
    string foreignCurrency
    int foreignAmountMinor
    float fxRate
  }
  SOURCE {
    string kind "email, screenshot or manual"
    string hash "sha256, never the content"
    date importedAt
  }
  BUDGET {
    ObjectId userId FK
    string category "unique per user"
    int limitPaise
  }
  MERCHANT_RULE {
    ObjectId userId FK
    string merchantKey "unique per user"
    string category
  }
  GMAIL_LINK {
    ObjectId userId FK "unique"
    string email
    string refreshToken "AES-256-GCM sealed"
    date syncedThrough "sync cursor"
    date lastSyncedAt
  }
  CARD_STATEMENT {
    ObjectId userId FK
    string bank
    string cardHint "2 or 4 digits"
    date statementDate "IST midnight"
    date periodStart
    int totalDuePaise
    int minDuePaise
    date dueDate
    string hash "unique per user"
  }
```

## Request lifecycle
`server/src/app.ts` builds the app in this order:
1. `helmet()`, `cors` limited to `CLIENT_ORIGIN` (a comma-separated list), `express.json` capped at 100 kB.
   `trust proxy` is 1, so the rate limiter sees the client's IP behind Caddy, not Caddy's.
2. `GET /api/health`, `POST /api/auth/register`, `/login` and `/demo` are public. Everything else, including
   `GET /api/auth/me` and `DELETE /api/auth/demo`, goes through `requireAuth`.
3. `requireAuth` (`middleware/auth.ts`) reads `Authorization: Bearer <jwt>`, verifies it (subject is the user
   id, 7-day expiry), then checks the user still exists and is not a demo past `demoExpiresAt`. A token
   outlives a deleted demo user, so the signature alone is not enough. Any failure is a 401.
4. The handler validates its input with Zod (`schema.parse(req.body)`), calls a service, and returns DTOs from
   `@ledgerline/shared`. The API takes rupees on input (manual entry, budgets, split share) and returns paise.
5. Handlers don't catch errors. They throw `HttpError(status, message)`; Express 5 forwards rejected promises
   to the one `errorHandler` in `lib/errors.ts`, which answers `{ error, details? }`:

| Thrown | Status | Body |
|---|---|---|
| `HttpError` | its status | `{ error }` |
| `ZodError` | 400 | `{ error: 'Validation failed', details: [{ path, message }] }` |
| Mongoose `CastError` (bad id) | 400 | `{ error: 'Invalid <path>' }` |
| `MulterError` | 413 for file size, else 400 | `{ error }` |
| Malformed JSON body | 400 | `{ error: 'Malformed JSON body' }` |
| Duplicate key `11000` | 409 | `{ error: 'Already exists' }` |
| Anything else | 500 | `{ error: 'Something went wrong' }`, logged |

Unknown paths throw a 404 the same way. On the client, `api.ts` turns any non-2xx into an `ApiError` with
`status`, `message` and field `details` (forms show them next to the field), and a 401 clears the session.

Limits: login and register allow 20 attempts per 15 minutes per IP; starting a demo allows 10 per hour per IP.
Both limiters reply through `HttpError`, so a 429 has the same `{ error }` shape. Uploads: 5 MB per file, 20
files per request. Limiters are off when `NODE_ENV=test`.

## Design decisions
- **Money is integer paise.** `toPaise` parses "1,23,456.50" by string arithmetic. No floats touch an amount,
  so totals never drift by a paisa.
- **Months are IST months.** `monthRange()` builds `[start, end)` with `+05:30`, and the daily breakdown groups
  with `timezone: '+05:30'`. A 23:30 UPI payment on the 31st belongs to that month, not the next.
- **The UPI reference (UTR) is the payment's ID across sources.** The bank alert and the UPI app receipt print
  the same 12-digit number. The unique `{userId, utr}` index merges them, and makes two concurrent imports of
  one payment safe: the loser gets error 11000 and merges instead.
- **Field extractors, not per-bank templates.** Each field has its own small set of patterns in `extract.ts`.
  Banks reword alerts often; a new wording usually breaks one field, not the whole alert.
- **Never store raw email or images.** Only parsed fields plus a sha256 of the source. From Gmail only
  attachment file names are read (HDFC card statements put the card and date there; PDFs are never opened).
- **Gmail token handling.** Only the refresh token is stored, sealed with AES-256-GCM under `GMAIL_TOKEN_KEY`.
  Access tokens live in memory for one sync. Google is called with plain `fetch`, so the tests replace `fetch`
  and run the real OAuth, retry and sync code.
- **Spending is your share; own money moves are left out.** Totals use `sharePaise ?? amountPaise`, debits only.
  Paying your card bill or moving money to your own account is not spending, so `Card repayment` and
  `Self transfer` stay out of totals and budgets. Card cycles still use the full amount the card was charged.
- **Demo users are real, throwaway users.** `POST /api/auth/demo` creates a user with `demoExpiresAt` 24 hours
  out and seeds six months of data. Signing out deletes it; an hourly sweep deletes expired ones. The demo runs
  the same queries as a real account.
- **Gmail stays in Google's Testing mode.** `gmail.readonly` is a restricted scope; a public launch needs
  Google verification plus a CASA security assessment. Testing mode allows up to 100 listed users, and its
  refresh tokens expire after 7 days, which the sync reports as "connect again".
- **An always-on VM, not serverless.** A year-long Gmail sync is long background work with in-process progress
  and timers, and the OCR worker stays warm between requests. A sleeping free tier cut that work short.
- **Real mail drove the parser.** Reviewing the 509 rejects from bank addresses in the first sync found 32 real
  payments the parser missed (HDFC card spends with a SmartEMI footer, Kotak "has been done on", Axis USD
  outward remittances, an HDFC statement PDF name without a counter). Separately, 165 created rows turned out to
  come from bank marketing addresses. Those domains joined `MARKETING_DOMAINS`, the rows were removed, and each case became
  an anonymised fixture.

## Where to look

| Concern | File |
|---|---|
| App wiring, middleware order, Gmail config | `server/src/app.ts` |
| Boot, timers (Gmail sync, demo sweep) | `server/src/index.ts` |
| Environment validation at boot | `server/src/config/env.ts` |
| JWT check, live-user check | `server/src/middleware/auth.ts` |
| Error shape | `server/src/lib/errors.ts` |
| Import endpoints, upload limits | `server/src/routes/imports.ts` |
| Paste / SMS / `.eml` / screenshot to text + hash, OCR | `server/src/parsers/sources.ts` |
| Alert field extraction | `server/src/parsers/extract.ts` |
| Card statement emails | `server/src/parsers/statements.ts` |
| Bank list, sender and marketing checks | `server/src/parsers/banks.ts` |
| Duplicate, merge, create | `server/src/services/ingest.ts` |
| Categories, card repayments, own name | `server/src/services/categorize.ts` |
| Gmail OAuth, token sealing, sync, retries | `server/src/services/gmail.ts`, `routes/gmail.ts` |
| Exchange rates | `server/src/services/fx.ts` |
| Month summary, trends, recurring | `server/src/services/insights.ts` |
| Account balances, card cycles | `server/src/routes/accounts.ts` |
| Edits that teach rules, CSV export | `server/src/routes/transactions.ts` |
| Demo seed and cleanup | `server/src/services/demo.ts` |
| Shared types and categories | `shared/index.ts` |
| API client, sessions, query hooks | `client/src/api.ts` |
| Client routes | `client/src/App.tsx` |
| Parser fixtures and API tests | `server/test/` |

## FAQ

**How do you stop the same payment being counted twice?**
Two checks. The same input imported again has the same sha256, so it is reported as `duplicate` and nothing
is written. The same UPI payment from a different source (bank email and app screenshot) has the same UTR, so
it is `merged` into the existing row; the unique `{userId, utr}` index backs this even when two imports race.
Card payments have no UTR, so a card alert and a hand-typed entry for the same purchase are not matched.

**What happens when Gmail rate-limits?**
Gmail allows 6,000 quota units per minute per user, and a raw message with a PDF costs far more than the
documented 5 units, so a 12-month sync hits the limit. `google()` in `services/gmail.ts` retries 429, 5xx,
timeouts and 403 rate-limit errors with backoff from 0.5 s up to 60 s (`RETRY_DELAYS_MS`), honouring
`Retry-After`. Messages are fetched ten at a time and the cursor is saved after each batch, so a sync that
still fails resumes next time. A revoked or expired grant deletes the link and asks the user to reconnect.

**Why not per-bank regex templates?**
53 banks and card issuers, each with several alert formats that change without notice. One template per
format breaks completely on a small rewording. Independent extractors degrade one field at a time, and a new
format starts as a fixture row in `server/test/parsers.test.ts` (56 so far).

**Why does the Gmail sync go oldest first?**
Gmail lists newest first. Processing in reverse means the cursor only moves past mail that has been handled,
so an interrupted sync (restart, quota, deploy) loses nothing and repeats nothing.

**How do you keep bank marketing out of the ledger?**
Offers and fraud notices quote amounts too. The Gmail query excludes the 9 known marketing domains, each
message is checked again against the bank's real sender address, support replies (`Re:`, `<Auto>`) are
skipped, and the parser rejects OTPs, declines, reminders and promotions in the amount's sentence. On the
rescan after these fixes, 390 of 1,718 emails were rejected this way and 0 failed with an error.

**What are the known scaling limits?**
One API instance by design. The OCR worker handles one image at a time, and Gmail sync progress is an
in-memory map, so a restart drops the progress display (the cursor survives). Several instances would need
an OCR worker pool and sync progress stored in MongoDB.
