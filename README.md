# Ledgerline

**A spend ledger that builds itself from your bank alerts.**
Forward or paste the transaction alert emails your bank already sends you (HDFC, ICICI, SBI, Axis, Kotak,
IDFC FIRST), or drop in UPI payment screenshots (GPay, PhonePe, Paytm). Ledgerline reads them, categorises
each payment, and shows where your money went this month. Nothing to link, and no bank login.

> **Live demo:** https://ledgerline-web-delta.vercel.app · **API:** https://ledgerline-api-zz3c.onrender.com/api/health
> Create an account, then **Import → Try sample alerts**. The API is on Render's free tier, so the first request after idle can take ~30–50s.

## The problem
Indian spending is spread across UPI apps, credit cards, debit cards and NEFT/IMPS. Every bank sends an alert
for each transaction, but in its own format, and a UPI payment shows up twice (a bank email and an app receipt).
Budgeting apps either want your bank credentials or make you type everything in by hand.
Ledgerline uses what you already receive and treats the **UPI reference number** as the bank-wide ID of a
payment. An email and a screenshot of the same payment become **one** transaction.

## Features
- **Import alerts:** paste one or many alert emails (separated by `---`) or upload `.eml` files.
- **Import UPI screenshots:** OCR with Tesseract, preprocessed with sharp.
- **No double counting:**
  - re-imports of the same email or image are skipped (content hash);
  - an email and a screenshot of one payment are merged (unique UPI reference per user, safe under concurrent imports).
- **Extracts** amount, direction, mode (UPI / credit card / debit card / NEFT / IMPS / RTGS / ATM / net banking),
  merchant, date (IST), bank, account last-4 and UPI reference.
- **Rejects non-payments:** OTPs, e-mandate reminders, declined transactions and EMI offers are not saved.
- **Learns categories:** re-categorise a merchant once, and future imports follow (optionally re-tags past payments too).
- **Monthly overview:** spent vs received, change vs last month, by category, by payment mode, daily spend.
- **Budgets** per category, with warnings at 80% and 100%.
- **Recurring payment detection:** weekly or monthly merchants with stable amounts, and when the next one is due.
- **Manual entries** for cash, editing, deletion, and **CSV export** per month.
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
| Hosting | Vercel (client), Render (API), MongoDB Atlas |

## Architecture
```
client/ (React) ──HTTP/JSON──▶ server/ (Express)
                                 ├─ routes/        auth · transactions · imports · insights (validation with Zod)
                                 ├─ parsers/
                                 │   ├─ sources.ts  paste / .eml / screenshot ──▶ plain text + sha256
                                 │   └─ extract.ts  text ──▶ { amount, direction, mode, merchant, date, bank, last4, utr }
                                 ├─ services/
                                 │   ├─ ingest.ts      duplicate? ─▶ merge by UTR? ─▶ create
                                 │   ├─ categorize.ts  user's learned rule ─▶ keyword table
                                 │   └─ insights.ts    month summary ($facet aggregation), recurring detection
                                 └─ models/        User · Transaction · Budget · MerchantRule
shared/  constants + API types used by both client and server
```

**Import pipeline** (`server/src/services/ingest.ts`):
1. Hash the source. If this user already imported the same content, report `duplicate`.
2. Parse fields. If there's no amount, or it's an OTP or reminder, report `failed` with a reason.
3. If the UPI reference already exists for this user, report `merged`: attach the source and fill in missing fields.
   A unique `{userId, utr}` index makes this safe even when two imports race.
4. Otherwise categorise (learned rule first, then keywords) and report `created`. Uncertain OCR reads get `needsReview`.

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

### Test
```bash
npm test               # 53 tests: parsers (25 real bank/app formats), OCR, API, de-duplication, insights
npm run typecheck
```

## API
| Method | Path | Purpose |
|---|---|---|
| POST | `/api/auth/register`, `/api/auth/login` | Create account / sign in → `{ token, user }` |
| GET | `/api/auth/me` | Current user |
| GET | `/api/transactions?month=YYYY-MM&category&mode&direction&q&review=true` | List with filters |
| POST | `/api/transactions` | Manual entry (amount in ₹) |
| PATCH / DELETE | `/api/transactions/:id` | Edit (category edits teach the merchant rule) / delete |
| GET | `/api/transactions/export.csv?month=` | CSV export |
| POST | `/api/imports/text` · `/emails` · `/screenshots` | Import pasted alerts / `.eml` files / images |
| GET | `/api/rules` | Learned merchant → category rules, newest first |
| DELETE | `/api/rules/:merchantKey` | Forget one rule (future imports only; 404 if there is none) |
| GET | `/api/summary?month=` | Month overview with budget status |
| GET | `/api/recurring` | Detected recurring payments |
| GET / PUT / DELETE | `/api/budgets` | Per-category monthly limits |

## Deployment
- **Database:** MongoDB Atlas free M0 cluster. Allow access from anywhere (`0.0.0.0/0`), since Render's IPs aren't fixed.
- **API:** Render → New → Blueprint → this repo. The service is defined in [render.yaml](render.yaml). Set `MONGODB_URI` and
  `CLIENT_ORIGIN`; `JWT_SECRET` is generated.
- **Client:** Vercel project at the repo root. [vercel.json](vercel.json) builds only the `client` workspace (so the `shared` package resolves) and adds the SPA rewrite. Set `VITE_API_URL=<Render URL>` for Production.

## Testing and known limitations
What's covered, and what's known not to work yet:
[docs/research-ingestion.md#known-limitations](docs/research-ingestion.md#known-limitations).
In short:
- PhonePe and Paytm receipt layouts are reconstructed, not checked against real screenshots.
- Foreign-currency card spends are rejected.
- The Render free tier sleeps, so the first request after idle takes ~30s.
- The JWT is kept in `localStorage` (simpler cross-site hosting; an httpOnly cookie would be safer against XSS).

## Screenshots
The "Passbook" design language: serif figures, warm paper, hairline ledger rules, and a "night ink" dark theme.

| | |
|---|---|
| ![Sign in, dark theme](docs/screenshots/sign-in-dark.jpg) | ![Monthly overview, dark theme](docs/screenshots/overview-dark.jpg) |
| **Sign in:** a sample ledger explains the product at a glance | **Overview:** spent vs received, daily spend, categories |
| ![Transactions, light theme](docs/screenshots/transactions-light.jpg) | ![Screenshot merged with an email by UPI reference](docs/screenshots/import-merged.jpg) |
| **Transactions:** grouped by day; Swiggy shows two sources (email + screenshot) | **Import:** a GPay screenshot merged with the bank email for the same payment |
| ![Budgets](docs/screenshots/budgets-light.jpg) | ![Mobile overview](docs/screenshots/mobile-overview.jpg) |
| **Budgets:** warning at 80%, over limit at 100% | **Mobile:** bottom tab bar at 375px |

## AI development experience: Code0
_To be written from my actual Code0 sessions. See [docs/code0-guide.md](docs/code0-guide.md)._
