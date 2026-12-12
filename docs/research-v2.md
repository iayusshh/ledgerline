# Research: the eight v2 features

Decisions settled with the owner on 2026-12-12 (16 questions over four rounds). Every agent working on v2 reads this
first, then `.claude/context/ledgerline.md`. Don't reopen a decision here; if one turns out impossible, write why in
the context file's Log and stop.

## What ships

| # | Feature | Owner's call |
|---|---|---|
| 1 | Account balances | Latest balance per bank account (bank + last 4), on a new **Accounts** dock tab |
| 2 | Credit card view | Cycles come from **statement emails**; same Accounts tab: cycle spend, repaid, amount due, due date |
| 3 | Automatic Gmail sync | In-process timer **every 3 h** (for an always-on host later) **plus** sync on app open when the last sync is older than 3 h (works on Render's sleeping free tier) |
| 4 | Foreign-currency spends | Keep original currency + amount, convert at that day's **ECB rate (Frankfurter API)**, **flag for review**; no markup |
| 5 | Search across months | Ledger month picker gets **All time**; filters and search run over everything, grouped by month with a matching total |
| 6 | Trends | Overview section, **last 6 months** of spending as bars, tap a category to see only it |
| 7 | SMS alerts | Pasted into the **existing Paste box**, built from **documented bank SMS wording** (no real samples) |
| 8 | Splits | **My share only**: a split payment counts only your share in spent, categories, budgets, daily, trends; full amount stays visible |

Delivery: integration branch `feat/v2` (off `feat/banks`), one branch per chunk merged into it after an audit, one PR
to `main`, reviewed and merged, then deploy (Vercel + Render). The Oracle VM move is a separate, later task.

## Data model (fixed, so parallel branches agree)

All money is integer paise. New `Transaction` fields, all optional/nullable so old rows stay valid:

- `balancePaise: number | null`: the account's "Avl Bal" printed in the same alert, after this transaction.
  The account's current balance = `balancePaise` of its newest transaction (by `occurredAt`) that has one, keyed by
  `bank` + `accountLast4`. No separate Account collection.
- `foreignCurrency: string | null` (ISO 4217, e.g. `USD`), `foreignAmountMinor: number | null` (integer in the
  currency's minor unit, cents for USD), `fxRate: number | null` (rupees per 1 unit, as used). `amountPaise` holds
  the converted rupees. Such rows are `needsReview: true`.
- `sharePaise: number | null`: your share when split; `null` = the whole amount is yours. Must be `<= amountPaise`.
  Every total (summary facets, budgets, daily, byCategory, byMode, recurring stays on full amounts, trends) sums
  `{ $ifNull: ['$sharePaise', '$amountPaise'] }`. CSV export gets a `Your share` column.

`TransactionDTO` in `shared/index.ts` gains the same fields (`balancePaise`, `foreignCurrency`,
`foreignAmountMinor`, `fxRate`, `sharePaise`), each `null` when absent.

New collection (wave 2) `CardStatement`: `userId, bank, cardHint` (the digits the email shows: 2 or 4, e.g. `"96"`,
`"4004"`), `statementDate` (Date, IST), `periodStart` (Date | null), `totalDuePaise`, `minDuePaise`, `dueDate`
(all nullable), `hash` (sha256 of the body, unique per user). A card in the UI is a (`bank`, card digits) pair; a
card transaction (`mode: 'credit_card'`) belongs to a statement's card when banks match and its `accountLast4`
ends with `cardHint`.

## Card statement emails (read from the owner's inbox, 2026-12-12)

Five issuers send monthly statement emails. What the **body** carries differs a lot:

| Issuer | Sender | Subject | In the body |
|---|---|---|---|
| Axis | `cc.statements@axis.bank.in` | `Your Axis Bank <Card> Credit Card Statement ending XX96 - December 2026` | Table: `Total Amount Due INR`, `Minimum Amount Due (INR)`, `Payment Due Date (DD-MM-YYYY)` then a row `3200.5 Dr \| 100 Dr \| 30/12/2026` |
| HDFC | `Emailstatements.cards@hdfcbank.bank.in` | `Your HDFC Bank - <Card> HDFC Bank Credit Card Statement - December-2026` | **Nothing numeric.** Only the card name. Attachment filename `6529XXXXXXXXXX86_01-12-2026_584.pdf` = card ending `86`, statement date 01-12-2026 |
| ICICI | `credit_cards@icici.bank.in` | `ICICI Bank Credit Card Statement for the period November 3 2026 to December 2 2026` (also `Amazon Pay ICICI … October 13, 2026 to November 12, 2026`, with commas) | `Payment due by December 20, 2026`, `ICICI Bank Credit Card \| XX4004`. No amounts |
| Kotak | `cardstatement@kotak.bank.in` | `Nov-2026 Statement for League Credit Card X5095` | `Total Amount Due (Rs.)` / `1735.80`, `Minimum Amount Due (Rs.)` / `100.00`, `Payment Due Date` / `08-Dec-2026` on separate lines |
| SBI Card | `Statements@sbicard.com` | `Your Flipkart SBI Card Monthly Statement -Dec 2026` | `…Credit Card ending with XXXX XXXX XXXX XX91`, `Total amount due ()` / `22,251.00` (rupee glyph lost), `Minimum amount due ()` / `445.00`, `Payment due date` / `22-Dec-2026` |

Also seen and to be **ignored**: CRED "smart statement" mails (`protect@cred.club`), not a bank.

Consequences:
- The statement date is the period end where the subject gives one (ICICI), the attachment filename date (HDFC), else
  the email's own date (Axis, Kotak, SBI send within a day of generation).
- Amount due is unknown for HDFC and ICICI; the UI says "Amount due in the statement PDF" instead of a figure. PDFs are
  password protected; we don't open them.
- Body amounts are labelled tables flattened to text, so the parser looks for the label, then the first amount after
  it (same line or next non-empty line). `Dr` suffix = owed.
- Statement mails already pass the Gmail query (`credit` is in `ALERT_WORDS`) but `parseAlert` rejects them as
  non-transactions today. Route: in `ingest`, try `parseStatement(text, sender, subject, attachmentNames)` first;
  a hit stores a `CardStatement` and returns outcome `statement` (new `ImportResult.outcome`).
- Gmail sync must pass attachment **filenames** (metadata only, never content) through `SourceText`; `.eml` uploads
  get them from mailparser.
- Test fixtures are anonymised: different amounts, card digits and names than the owner's.

## Foreign currency

- Card alert shapes: `USD 12.99 spent on your HDFC Bank Credit Card XX1234 at NETFLIX.COM`,
  `Transaction of USD 25.00 using Credit Card XX1234 at AMAZON WEB SERVICES`. Today `MONEY` only accepts ₹/Rs/INR, and a
  foreign-only alert ends up with no amount (rejected).
- Frankfurter (`https://api.frankfurter.dev/v1/<YYYY-MM-DD>?base=USD&symbols=INR`): free, no key, ECB reference rates,
  INR included. Weekends/holidays return the previous working day's rate (response `date` differs, fine).
- Called with plain `fetch` from ingest; tests fake it at `fetch` like `gmail.test.ts`. If the call fails, save
  nothing and return `failed` with "Couldn't get the exchange rate, try again", so a retry works (the hash isn't
  stored on failure).

## SMS

- Paste box today splits on a `---` line or 3+ newlines. New rule: when a chunk has no blank line and several lines
  that each look like a complete alert (amount + debit/credit word), split it per line too.
- Documented shapes to cover (fixtures in `parsers.test.ts`): HDFC `Sent Rs.412.00 From HDFC Bank A/C *1234 To
  SWIGGY On 08/12/26 Ref 434512345678`, ICICI `ICICI Bank Acct XX567 debited for Rs 1,240.00 on 04-Dec-26;
  BIGBASKET credited. UPI:433212345678`, SBI `A/C X1234 debited by 412.0 on date 10Dec26 trf to SWIGGY Refno
  434512345678`, Axis `INR 649.00 debited A/c no. XX1234 05-12-26 UPI/P2M/433112345678/NETFLIX`, Kotak `Sent
  Rs.250.00 from Kotak Bank AC X1234 to uber@ybl on 06-12-26.UPI Ref 433012345678`, card `Rs.2199.00 spent on
  HDFC Bank Card x9876 at AMAZON on 2026-12-07`. Pasted SMS have no sender, so `isBankSender` doesn't apply
  (it already doesn't for paste).

## Automatic sync

- `services/gmail.ts` already has `startSync(cfg, userId, rescan)` that returns the running sync if any.
- Server: one `setInterval` (every 15 min, so no link waits up to 6 h) started from `index.ts` only when Gmail is
  configured; each tick syncs every connected user whose `lastSyncedAt` is older than 3 h, one at a time. `unref()` the timer; skip under tests.
- Client: on app load (signed in), if `GET /gmail` says connected and `lastSyncedAt` is older than 3 h and no sync is
  running, `POST /gmail/sync` silently; the Gmail tab shows progress as it does now.
- Expired access (7-day testing mode) already surfaces as `sync.error`; the timer must not retry a dropped link.

## Splits UI

- In `TransactionSheet` (debits only): "Split this payment": ways (2–10) or "custom share" in rupees. Saving sends
  `share` (rupees) or `null` to clear. The API validates share > 0 and <= amount.
- Ledger row shows `your share ₹X of ₹Y` under the amount when split.

## All-time search and trends

- `GET /transactions` without `month` already returns everything. The client sends no month when the picker is on
  All time; the list groups by month then day; a header shows the matching count and debit total (share-aware,
  `OUTSIDE_TOTALS` excluded, like day totals).
- `GET /trends?months=6&category=X` -> `{ months: [{ month: 'YYYY-MM', spentPaise }] }`, oldest first, IST months,
  share-aware, `OUTSIDE_TOTALS` excluded. Overview section "Last 6 months" with a category chip row.

## FAQ

**Why not a separate Account collection for balances?** The balance only ever comes from an alert, so the newest
alert with one is the truth; a second store could drift.

**Why store `foreignAmountMinor` instead of a decimal?** Same reason as paise: integers don't round.

**Why can't HDFC/ICICI cards show amount due?** Their emails don't contain it; it's only inside a password-protected
PDF, and asking for the PDF password means storing a secret derived from name + date of birth. Not worth it.

**Why both a timer and on-open sync?** Render's free tier sleeps, so a timer alone misses syncs; on-open alone means
nothing syncs on an always-on host until someone opens the app. Together they work on both hosts. The API has since
moved to the always-on Oracle VM (2026-12-12), where the timer does the work and on-open covers restarts.

**Why does the Frankfurter call failing fail the import?** Saving a wrong rupee amount silently is worse than asking
to retry; a failed import stores nothing, so the retry isn't counted as a duplicate.

**Does a split change the card cycle or "Repaid to cards"?** No. The card was charged the full amount; splits only
change *your spending*. Card cycle totals use `amountPaise`.

## As built (2026-12-12): where the code differs from the plan above
- **Gulf currencies:** the ECB (and so Frankfurter) has no AED, SAR, QAR, OMR or BHD. They're pegged to the dollar, so
  `services/fx.ts` converts them through the day's USD rate divided by the peg.
- **SMS split:** a line counts as a complete alert when it has a rupee *or* foreign amount and a direction word; blank
  lines between SMS are fine. One non-alert line keeps the chunk whole (emails stay intact).
- **All time totals:** `GET /transactions` returns at most 500 rows, plus `count` and `spentPaise` computed over every
  match, so the All time line is right past 500 entries.
- **Trends** returns `categories` (spending categories in the window) alongside `months`, for the chip row.
- **Gmail query:** statement emails carry their PDF and exceed 1 MB (ICICI ~2.2 MB, SBI Card ~1.5 MB), so
  `subject:(card statement)` is exempt from `smaller:1M` (a bare `subject:statement` pulled account statements too). Sync still downloads `format=raw`; attachment bytes are parsed in
  memory and dropped, only filenames are used (HDFC's card digits and statement date).
- **Card mode:** a bare "Card" alert with "spent" or "Avl Limit" is read as a credit card (HDFC's card SMS).
- **Accounts:** a card bill paid from a bank account can read as `credit_card` with the account's digits, so a
  `Card repayment` debit stays with the bank account. Debit-card digits are listed as an account only when the alert
  printed a balance (otherwise every card would show up as an account with no balance).
- **Exchange rate outages:** an alert whose rate can't be fetched fails without storing its hash; Gmail sync keeps
  its cursor before that message (`RATE_UNAVAILABLE`), so the next sync retries it.
- **Currencies:** only ones `fx.ts` can convert are read (ECB list plus the USD-pegged Gulf ones). KWD, LKR, NPR, BDT,
  VND and TWD were dropped: no ECB rate, so they could never convert.
- **Dates:** `extractDate` now reads full month names ("December 20, 2026"), needed for ICICI statements.
