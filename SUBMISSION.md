# Ledgerline: submission notes

Software Developer Intern challenge, Frigga Cloud Labs. MERN application, built and documented by Ayush Anand.

- **Repository:** https://github.com/iayusshh/ledgerline
- **Live app:** https://ledgerline.openinvestor.in
- **Videos:** [1-minute launch film](https://youtu.be/trSJ2XGskWA) · [2-minute narrated walkthrough](https://youtu.be/690FH_aJW5A)
- **API health:** https://ledgerline-api.openinvestor.in/api/health
- **Architecture:** [docs/architecture.md](docs/architecture.md) · **README:** [README.md](README.md)

## The problem it solves
Every Indian bank sends an alert for each payment, but each bank uses its own format. A UPI payment also arrives
twice: once as the bank's email and once as the app's receipt. Budgeting apps either ask for your bank login or make
you type every payment in. Ledgerline reads what you already receive and builds the ledger from it:
- Gmail
- pasted alerts or SMS
- `.eml` files
- UPI screenshots

## A 5-minute tour
1. Open the live app and click **Try the demo**. You get a private account with six months of payments, deleted
   when you sign out or after 24 hours.
2. **Overview:** this month's spending against last month, daily spend, money in your accounts, and the last 6
   months by category. The month picker stops at the current month.
3. **Budgets:** one on track, one near the limit, one over it. (Look before step 5: the sample alerts add spends
   that move them.)
4. **Ledger:** open any payment.
   - Change its category: future imports from that merchant follow. Tick *Apply to all payments to this merchant*
     to re-tag past ones too.
   - Split it: only your share counts in totals and budgets.
5. **Import → Paste alerts → Try sample alerts → Import alerts.** Bank emails from several banks become payments.
   Click Import again: everything is reported as *Already imported*, not added twice.
6. **Import → Paste alerts:** paste bank SMS, one per line, for example:
   ```
   Sent Rs.412.00 From HDFC Bank A/C *4821 To SWIGGY On 08/12/26 Ref 434512345678
   INR 349.00 debited A/c no. XX0937 05-12-26 UPI/P2M/433112345678/RAPIDO
   ```
   The Swiggy one carries the same UPI reference as the sample email, so it is **merged** into that payment, not
   added again. The Rapido one is new.
7. **Screenshots and Email files:** upload [docs/samples/upi-receipt.png](docs/samples/upi-receipt.png) (read by
   OCR) and [docs/samples/hdfc-alert.eml](docs/samples/hdfc-alert.eml).
8. **Accounts:** bank balances kept up to date from the alerts, and each card's current cycle, last bill and when it
   was paid. **Profile** (the avatar) is where you register your own accounts.

Gmail sync is real, and it ran on my own inbox. Google only lets listed test users link an unverified app that
reads Gmail, so it is not part of the demo. I can add your Google account as a test user if you want to try it.

## Where to find each evaluation criterion

| Criterion | Where to look |
|---|---|
| **Technical skills and implementation (25%)** | MERN in TypeScript: React 19 + TanStack Query ([client/src](client/src)), Express 5 + Zod ([server/src/routes](server/src/routes)), Mongoose 9 on Atlas ([server/src/models](server/src/models)), Node 24 running TypeScript directly. Five inputs feed one pipeline: [services/ingest.ts](server/src/services/ingest.ts). Other pieces: Gmail OAuth with a sealed refresh token and a background sync that resumes ([services/gmail.ts](server/src/services/gmail.ts)); OCR with sharp + Tesseract ([parsers/sources.ts](server/src/parsers/sources.ts)); month insights as one `$facet` aggregation in IST ([services/insights.ts](server/src/services/insights.ts)). Deployed: Vercel for the web app, an Oracle VM behind Caddy for the API. |
| **Code quality and maintainability (20%)** | npm workspaces with a `shared` package of API types used by both sides. One error type and one error handler ([lib/errors.ts](server/src/lib/errors.ts)): every route throws `HttpError`, and Zod, Mongoose and Multer errors all come out as `{ error, details? }`. Money is integer paise everywhere ([lib/money.ts](server/src/lib/money.ts)). The parser extracts each field independently rather than one template per bank ([parsers/extract.ts](server/src/parsers/extract.ts)). The reasons are written down in `docs/research-*.md`, each with an FAQ. |
| **Problem solving (15%)** | The UPI reference is used as the payment's ID across sources, with a unique `{userId, utr}` index, so an email and a screenshot of one payment are one row even when imported at the same moment. Promo footers inside real alerts are told apart from promotions. OCR reads ₹1,00,000 as 21,00,000, and the parser corrects it. Gmail's per-minute quota is waited out. Design decisions: [docs/architecture.md](docs/architecture.md). Bugs found and fixed: [README → Testing and debugging](README.md#testing-and-debugging). |
| **AI tool usage (15%)** | [README → AI development experience: Code0](README.md#ai-development-experience-code0): four tasks done with Code0 (Code Graph, Chat, Plans & Tasks), what it got right, where I stepped in, and what I verified. Full log: [docs/code0-guide.md](docs/code0-guide.md#my-log). |
| **Functionality and testing (10%)** | 302 automated tests against in-memory MongoDB, with Google faked at `fetch`, run in CI. They were tested against real data too: a 12-month sync of 1,953 bank emails from my own inbox, a manual review of what it rejected, then a rescan of 1,718 emails with 0 errors. Details and known limitations: [README → Testing and debugging](README.md#testing-and-debugging). |
| **GitHub repository and documentation (10%)** | README with every section the brief asks for; this file; [docs/architecture.md](docs/architecture.md); research notes per feature in [docs/](docs); small commits, one per change. |
| **Independent understanding (5%)** | [docs/architecture.md](docs/architecture.md) explains each component and its FAQ answers the questions a reviewer would ask. The research notes record why each decision was made and which alternatives were rejected. I'm happy to walk through any file. |

## Run it locally
```bash
git clone https://github.com/iayusshh/ledgerline.git && cd ledgerline
npm install
cp server/.env.example server/.env && cp client/.env.example client/.env   # MONGODB_URI=memory: no database needed
npm run dev      # API :4000, web :5173
npm test         # 302 tests
```
