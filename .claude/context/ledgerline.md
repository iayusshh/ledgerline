# Ledgerline — shared build context

Read this before touching the repo. Append to "Log" when you finish a chunk.

## What it is
MERN take-home for Frigga Cloud (software dev intern). A personal spend ledger that builds itself from
Indian bank alert emails (paste or .eml upload) and UPI payment screenshots (Tesseract OCR). The same UPI
payment arriving as an email and a screenshot is stored once, matched on the 12-digit UPI reference (UTR).

## Decisions (settled with the user — do not relitigate)
- TypeScript everywhere. Server runs .ts directly on Node 24 (type stripping): no build step. `tsc` only typechecks.
  => server code must be erasable-only TS: no enums, no parameter properties, no namespaces with values.
  Relative imports use `.ts` extensions.
- Express 5 (async errors reach the error handler automatically), Mongoose 9, Zod 4, JWT (Bearer header), bcryptjs.
- Money is integer paise everywhere. API accepts rupees on input (manual entry, budgets), returns paise.
- Privacy: only parsed fields + a sha256 of the source are stored. Raw email text and images are never stored.
- Months are Indian calendar months (IST, +05:30).
- Shared vocabulary/types live in `shared/index.ts` (`@ledgerline/shared`) — client imports them too.
- Hosting: MongoDB Atlas + Oracle VM (API, systemd + Caddy, since 2026-12-12; Render retired) + Vercel (client). Local dev: `MONGODB_URI=memory`.
- Tests: Vitest + Supertest + mongodb-memory-server. No E2E.
- Gmail import (2026-12-11): server-side OAuth with an encrypted refresh token, Google Testing mode, manual
  "Sync now", 90-day first lookback, whole backlog per sync in the background with a progress bar (owner's call,
  replaced the 200 cap), bank-sender + keyword query, counts + failed list in the UI,
  disconnect revokes and keeps transactions. Details: docs/research-gmail.md.
- Code0 (Frigga's VS Code extension) tasks are left for the user to do themselves — do NOT write the README's
  Code0 section as if it happened.
- Commits: small, per feature, NO AI co-author trailer.

## API (all under /api, JSON errors are `{ error, details? }`)
- POST /auth/register {name,email,password} -> {token,user}; POST /auth/login; GET /auth/me
- GET /transactions?month=YYYY-MM&category&mode&direction&q&review=true -> {transactions: TransactionDTO[]}
- GET /transactions/export.csv?month=... (CSV download)
- POST /transactions {amount(₹), direction, mode?, merchant, category?, occurredAt, note?} -> 201 {transaction}
- PATCH /transactions/:id {amount?, merchant?, category?, occurredAt?, note?, applyToMerchant?} -> {transaction}
  (category change also saves a MerchantRule so future imports learn it)
- DELETE /transactions/:id -> 204
- GET /gmail -> GmailStatus {configured, connected, email, lastSyncedAt}
- POST /gmail/connect -> {url}; POST /gmail/callback {code, state} -> GmailStatus (state subject must be the caller)
- GET /gmail -> GmailStatus incl. sync: GmailSync | null (running, total, done, counts, failed, error, finishedAt)
- POST /gmail/sync {rescan?} -> 202 GmailSync (returns the running one if any); 409 when not connected.
  Access expiry shows up as sync.error and the link is dropped.
- Categories 'Card repayment' and 'Self transfer' (OUTSIDE_TOTALS) stay out of spent/received/byCategory/byMode/
  daily/budgets; MonthSummary.repaidPaise totals card repayments.
- DELETE /gmail -> 204 (revokes at Google, keeps transactions)
- GET /rules -> {rules: [{merchantKey, category, updatedAt}]} (newest first)
- DELETE /rules/:merchantKey -> 204, 404 if no such rule (key is normalised, past transactions keep their category)
- POST /imports/text {text} (several alerts separated by a `---` line) -> {results: ImportResult[]}
- POST /imports/emails multipart `files` (.eml) -> {results}
- POST /imports/screenshots multipart `files` (png/jpeg/webp) -> {results}
  ImportResult.outcome: created | merged (UTR match) | duplicate (same source hash) | statement (card statement
  email, stored as a CardStatement, message "<bank> card ••<digits>, due <date>") | failed (with message)
- GET /accounts -> {accounts: BankAccount[], cards: Card[]} (shared/index.ts): balance = newest alert with one;
  card cycle from the day after its latest statement (or the IST month's 1st), full amounts, credits on the card
- GET /summary?month=YYYY-MM -> MonthSummary (spent, received, previous month, byCategory, byMode, daily, budgets with ok/warn/over)
- GET /recurring -> {recurring: RecurringItem[]}
- GET /trends?months=1..12 (default 6)&category=<spending category> -> Trends {months: [{month, spentPaise}] oldest first,
  zero-filled, ending this IST month; categories: spending categories in the window, most first, ignoring the filter}.
  Share-aware, debits only, OUTSIDE_TOTALS excluded (and rejected as `category`, 400).
- GET /budgets; PUT /budgets {category, limit(₹)} (upsert); DELETE /budgets/:category

## Layout
- server/src/parsers/extract.ts — pure field extractors + parseAlert()
- server/src/parsers/sources.ts — paste / .eml (mailparser) / screenshot (sharp + tesseract.js) -> text + hash
- server/src/services/ingest.ts — duplicate / merge / create pipeline
- server/src/services/insights.ts — month summary ($facet), detectRecurring (pure)
- server/src/services/categorize.ts — user MerchantRule first, then keyword table

## Log
- Server core + 19 passing tests (auth, imports, UTR merge incl. concurrent race, isolation, CSV, IST month summary, budgets, recurring).

- Built the React Passbook client with account access, monthly overview, transaction editing and CSV export, three import modes with eight sample alerts, and category budgets. Added keyboard-accessible sheets, light and night-ink themes, and a mobile navigation bar. The sample parser and dependency lock checks passed. The full build and live API smoke remain unverified in the restricted environment.
- Merged feat/client into main. Audit (live, in browser): register validation, sample import (8/8), re-import -> all
  "Already imported", GPay-style PNG upload -> OCR -> "Merged" with the HDFC email by UTR, overview totals checked by hand,
  category edit (PATCH sends only changed fields), budget over-limit, light/dark, 375px mobile (no overflow).
  Fixed: react-router 7.13 -> 7.18 (security advisories). Typecheck, build, 53 tests green.
- Deployed: web https://ledgerline-web-delta.vercel.app (Vercel, root vercel.json builds the client workspace,
  VITE_API_URL set for Production), API https://ledgerline-api-zz3c.onrender.com (Render blueprint, Atlas M0 Mumbai,
  IP access 0.0.0.0/0). Live checks: health, CORS for the Vercel origin, validation, 401s, helmet headers.
- 2026-12-11 redesign (branch redesign): bold fintech look per user, lime/violet dark-first + light, Unbounded + Geist,
  floating dock (no sidebar), motion v15, haptics.ts (vibrate + iOS switch trick), 25 Codex-generated 3D renders
  (WebP, 1.0 MB total) in client/public/art. Client-only; API untouched. Verified in browser: all screens both
  themes, 375px no overflow, sample import, new import -> success art + vibrate [8, [12,50,18]], sheets, validation.
  Typecheck, build, 60 tests green. Rules screen deliberately not added.
- Audit (independent self-review agent) found 12 issues; all fixed and re-verified: CSS import order (styles.css
  must be imported before App in main.tsx), --shadow can't use light-dark(), lime-on-white needs --lime-edge, peak
  bar uses --peak, chip text mixed toward ink for 4.5:1, file-picker focus/disabled, month slide variants, dock
  before main + layoutRoot, iOS switch hosted in open dialog, sr-only user name, theme-color follows toggle.
- Gmail linking on feat/gmail: research doc, API (7 tests, Google faked at fetch), Gmail tab on Import. Browser check
  with fake Google credentials: consent URL params, access-denied and forged-state redirects, connected view, sync
  receipt (counts + failed only, stubbed response), expired-access fallback, 375px fit. Fixed: code exchange started
  as a useMutation from a mount effect hung under StrictMode, now a plain call. 67 tests, typecheck, build green.
  Not verified: a real Google consent + sync (needs the owner's OAuth client).
- 2026-12-11 after the first real sync: background sync with progress + rescan; Card repayment / Self transfer
  categories out of totals + "Repaid to cards"; parser drops prose payee names, reads the other side's masked
  account, rejects fraud-awareness and future-dated mails; .eml save steps on the Email files tab. 73 tests.
  Pending: exact-sender allowlist from the owner's inbox (Gmail connector was disconnected).
- 2026-12-11 live rescan (469 emails → 305 rows, 160 rejected): card repayments now 23 real bill payments (was 72 with
  purchases mixed in), 40 self transfers. Open: two ICICI ₹3,00,000 and two ₹54,938 "Credit card payment" rows are
  credit limits read as spends (flagged for review; wording unknown), "Twan"/"Datwan" credits (31, Income) unverified.
  Both need real samples from the Gmail connector, as does the exact-sender allowlist.
- 2026-12-11 RBI bank + card-issuer lists (docs/research-banks.md). One ISSUERS table (parsers/banks.ts) drives the
  Gmail query (`bank.in` + legacy domains), a per-message sender check (non-bank From = failed "Not sent from a
  bank's email address") and bank-name detection. Legacy domains beyond HDFC's are unconfirmed.
- 2026-12-11 category learning skips placeholder payee names (isPlaceholderMerchant in parsers/extract.ts, next to
  fallbackMerchant): PATCH saves no rule and ignores applyToMerchant for them; categorize() ignores old rules under them.
- 2026-12-11 with real inbox samples: "Twan"/"Datwan" were the owner's own Paytm UPI IDs (HDFC "Sender: NAME
  (VPA: **id)" and "towards VPA **id (NAME)" templates, now parsed -> Self transfer). ₹3,00,000 / ₹54,938 rows were
  ICICI marketing mails (balance-transfer offer, scam quiz); marketing senders are excluded. Real alert senders
  are listed in docs/research-banks.md.
- 2026-12-11 review fixes: card-side "payment received" needs a card in the same sentence (outgoing NEFT "credited to
  the beneficiary" stays a debit); own-name match ignores bare initials ("ROHAN M"); old "NETBANKING payment" rows count
  as placeholders; a DB error before a sync starts no longer leaves it stuck running; the expired-access message shows
  on the Connect screen and is cleared on reconnect.
- 2026-12-11 docs pass: README (banks, review fixes, UI added since the redesign, 115 tests), research-gmail query,
  research-ingestion gotchas, research-redesign "Screens added", CLAUDE.md SHARED_ART rule; CRED payment added to sample alerts.

## v2 (2026-12-12): eight features, see docs/research-v2.md
Integration branch `feat/v2` (off feat/banks). Each chunk works on its own branch in its own worktree, then I merge
into feat/v2 and audit (tests + live browser run) before the next wave. Append a Log line when you finish.
- Wave 1 (parallel): `feat/v2-parsers` (SMS paste, foreign currency + Frankfurter, balancePaise from Avl Bal),
  `feat/v2-splits` (sharePaise, share-aware totals/budgets/CSV, sheet UI), `feat/v2-autosync` (3 h timer + on-open).
- Wave 2 (parallel, after wave 1 is merged): `feat/v2-search-trends` (All time on Ledger, /trends + Overview section),
  `feat/v2-accounts` (CardStatement + statement parser + Accounts dock tab with balances and cards).
- Shared files several chunks touch: shared/index.ts (TransactionDTO), server/src/models/transaction.ts (+toDTO).
  Add only your own fields, in the order given in research-v2.md "Data model", so merges stay mechanical.
- 2026-12-12 feat/v2-autosync: AUTO_SYNC_MS (3 h) in shared; syncDueLinks(cfg, now) in services/gmail.ts syncs due links
  one at a time (awaits each, skips running, logs and continues on errors; expired links are deleted by their sync),
  started from index.ts (1 min after boot, then every 3 h, unref'd, only when Gmail is configured). Client:
  autoSyncGmail() in api.ts once per load+token from SessionLayout, silent, polls to the end then refreshes the ledger.
  4 new tests (120 total), typecheck + client build green. Not verified against a real Google account.
- 2026-12-12 feat/v2-splits: `sharePaise` (before `needsReview`), POST/PATCH `share` in ₹ (null clears; debit only, ≥ ₹0.01,
  ≤ amount; amount edited below a share = 400, no clamping). Share-aware: summary spent, byCategory, byMode, daily,
  previous month, budget progress, ledger day totals. Unchanged: repaid, received, recurring. CSV `Your share (INR)`.
  Sheet: Not split / Equally (2–10) / Custom + "Your share ₹X of ₹Y"; row shows "Your share ₹X". 120 tests. Browser not run.
- 2026-12-12 feat/v2-parsers: `balancePaise` (first "bal/balance"-labelled amount after the transaction amount, same
  sentence; limit/lmt/outstanding/due excluded; merge fills it if missing). Foreign spends: curated ISO list
  (`CURRENCIES` in extract.ts), minor digits via Intl, parser returns amountPaise 0 + foreignCurrency/foreignAmountMinor,
  `services/fx.ts` calls Frankfurter (IST day), failure = failed "Couldn't get the exchange rate, try again", rows
  needsReview. Bare "Card" + "spent"/"Avl Limit" now reads as credit_card; "using card" is a debit word.
  `splitPaste` (sources.ts) splits per line when every non-empty line is a whole alert (blank lines between SMS
  allowed). All six documented SMS shapes pass. 151 tests. Not verified: real SMS/foreign alert wording (all [R]);
  live Frankfurter only checked by hand for USD (AED returns 404 on v1 = ECB set, so AED imports fail with the rate
  message); merchants like "NETFLIX.COM" prettify to "Netflix.Com". README still says foreign spends are rejected.
- 2026-12-12 feat/v2-search-trends: Ledger has a Month / All time switch (`?month=all`; useMonth reads it as the current
  month elsewhere, so Overview/Import/Budgets are unaffected). All time sends no month, groups month -> day in one pass,
  and the meta line adds the share-aware spent total (`spentIn` in Transactions.tsx, also used for day + month totals).
  The list keeps the server's 500 cap ("Showing the latest 500"; totals then cover only those). CSV exports
  `ledgerline-all.csv`. GET /trends + `Trends` type; the response also carries `categories` for the chip row (the
  months-only shape couldn't tell the client which categories had spending). Overview "Last 6 months" card
  (Trends.tsx) between the statement and the category columns: recharts bars, current month in `--peak`, lime chip
  pill with layoutId, keepPreviousData while switching, `<details>` monthly table. 165 tests. Browser not run.
- 2026-12-12 feat/v2-accounts: `parsers/statements.ts` parseStatement (bank sender + subject with "statement" and
  "card" + card digits + a due date, amount due or statement date; labels paired with values in reading order, so
  Axis's header row and Kotak/SBI label-then-value both read; ICICI period from the subject; HDFC card + date from
  the PDF name). `CardStatement` model, ingest tries it before parseAlert -> outcome `statement` (dup by body hash),
  GmailSync.counts.statement. `SourceText.attachmentNames` from mailparser (Gmail sync already fetches format=raw,
  so names come along; content is dropped). extractDate now reads full month names ("December 20, 2026").
  GET /api/accounts (routes/accounts.ts). Client: Accounts dock tab (between Ledger and Import, tighter dock under
  400px), Overview AccountsSummary right after the statement card. 226 tests, typecheck + build green. Not verified:
  browser run, real statement emails beyond the doc's wording, whether every issuer's PDF stays under Gmail's
  `smaller:1M` query filter.
- 2026-12-12 deploy/oracle-vm: API moved off Render's free tier to the Oracle VM (Ubuntu 22.04
  arm64) so the Gmail timer runs. https://ledgerline-api.openinvestor.in (Cloudflare A record, DNS
  only) → Caddy site block → :4000 → systemd `ledgerline-api` (deploy/ledgerline-api.service, user `ledgerline`,
  /opt/ledgerline clone, Node 24 tarball in /opt/node-v24 beside the system Node 12). Secrets in
  /etc/ledgerline/api.env (root 0600), same JWT_SECRET/GMAIL_TOKEN_KEY as Render. scripts/deploy-vm.sh [host]
  [branch]. syncDueLinks now logs `Scheduled Gmail sync: N mailbox(es) due`. Vercel VITE_API_URL → the new URL.
  Then Render retired: service suspended, render.yaml removed, Atlas network access narrowed to the VM's IP (plus the auto-setup IP; 0.0.0.0/0 removed).

## 2026-12-12 Profile + fixes (branch feat/profile, off feat/v2)
- Gmail first sync / rescan 12 months (FIRST_SYNC_DAYS 365, MAX_LISTED 5000): the API moved to an always-on VM.
- OCR: `restoreRupeeSign` (sources.ts, Tesseract `blocks` output: unsure + short leading "2" = ₹), `amountInWords`
  overrides digits when "Rupees … Only" is printed, `dropAvatarInitials`, Paytm "To" line skips badge noise, VPA may
  end a sentence. The owner's Paytm receipt (₹1,00,000) now reads right at 828/1179/1290/1400/2000 px.
- Profile (docs/research-profile.md): `User.accounts` embedded; GET /api/profile {accounts, banks}; PUT
  /api/profile/accounts {accounts:[{id?, kind, bank, last4, balance?(₹)}]} replaces the list (bank must be an ISSUERS
  name, 4 digits, cards no balance, ≤20, no duplicates; a balance keeps its anchor time unless it changes).
  /accounts: registered-only per kind once any exist; balance = newer of typed anchor and newest alert Avl Bal +
  credits − debits after; cards get profileId, paidSinceStatementPaise, lastPayment. Ingest: counterparty digits of
  a registered account = Self transfer. Client: avatar opens ProfileSheet (Outlet context `openProfile`), Accounts
  nudge when anything is detected-only, LastPayment line on cards. 247 tests. Browser-verified locally: all three
  import methods (paste incl. SMS lines, .eml alert + statement, Paytm screenshots at 828/1179 merged by UTR),
  Profile validation + save, registered-only Accounts, bill paid line, 375 px.
- Audit (independent agent) found 8; fixed: words only undo the ₹→2 slip (boilerplate "Rupees One Lakh Only per
  day" no longer overrides digits); restoreRupeeSign replaces only the standalone amount; same-day date-only alerts
  imported after a typed balance count; registered cards' digits never make a Self transfer; issuer-name payments
  only with one card per issuer, never one naming another card's digits; payments from the cycle start; duplicate
  ids 400; Profile field errors wired with aria-describedby. Kept: a late payment of the previous bill after a new
  statement counts towards the new one. 257 tests; real receipt re-checked at 5 widths.
- Re-audit: fixes hold. Also fixed: a date-only email alert takes the email's send time that IST day (ingest), a
  card's own alert digits no longer make a Self transfer (pre-existing), Profile shows an unmapped error next to
  field errors. 259 tests.
- Demo (2026-12-12, feat/demo): POST /api/auth/demo (10/IP/h) creates a user with demoExpiresAt = now+24h and
  seeds demoLedger(now) (services/demo.ts): 6 months of Asha Rao dated back from now in IST, Profile accounts
  (HDFC 4821, SBI 0937, Axis card 4417, HDFC card 9942), statements = sum of each cycle's spends paid 10 days
  later, budgets sized from this month's spend (Food ok, Shopping warn, Entertainment over), review rows, USD
  OpenAI spend, merged email+screenshot rows. Everyday spends swing ±40% and shift a few days so only bills are
  recurring. DELETE /api/auth/demo deletes it (sign-out), hourly sweepDemos in index.ts. Gmail connect 403.
  Client: Try the demo on sign-in, Demo chip, Gmail tab note. 268 tests; browser-checked desktop + 375 px.
- Demo audit: fixed: requireAuth now checks the user exists and isn't an expired demo (a deleted demo's 7-day
  token could write orphan rows); the auth limiters answer JSON { error } (was plain text → "Request failed
  (429)"); demo error shows in the danger colour; Profile shows "Demo account" instead of the generated email;
  demo sign-out doesn't wait for the DELETE; sign-in form disabled while a demo starts. Kept: budgets only hold
  from the 3rd; a demo started on a month's last day rolls into a near-empty month. 270 tests.
- Gmail parser on real mail (2026-12-12): a scan of the owner's 12-month inbox found 509 rejects. Fixed (with
  anonymised fixtures): promo footers on real alerts (HDFC SmartEMI tip, Kotak EMI offer) only count up to the
  end of the amount's sentence; a promo word anywhere still rejects a mail with no card/account digits, UTR or
  date; "outward remittance transaction" is a debit; Kotak "has been done on" is a debit and "Credit Limit" isn't
  a credit; HDFC pre-2026 statement PDF name has no counter; the sync skips "Re:"/"<Auto>" subjects (support
  replies); MARKETING_DOMAINS gained ICICI custcomm/customercomm.icicibank.com, HDFC mailers./updates., Axis
  digital.axisbankmail.bank.in. Those domains had put 165 fake rows in the owner's ledger (deleted on the VM).
  Independent audit + fixes. 301 tests. Deployed 0a514d3.
- Submission docs (2026-12-12, under 24 h left). Frigga's brief grades: Technical skills 25%, Code quality 20%,
  Problem solving 15%, AI tool usage (Code0) 15%, Functionality & testing 10%, GitHub repo & docs 10%,
  Independent understanding 5%. README must have: name/description, features, tech, architecture, setup, run,
  screenshots or demo, Code0 experience with 3-5 tasks. Decisions: README keeps a one-screen recruiter summary on
  top, full reference below; SUBMISSION.md at root maps each criterion to evidence; docs/architecture.md with
  Mermaid diagrams + one rendered SVG (app colours) at the top of the README; evidence = design decisions, bugs
  found and fixed, anonymised real-inbox numbers (12-month scan: 1,953 bank emails, 509 rejects reviewed, 165
  marketing rows caught), test coverage by area. Screenshots from the demo account only (Asha Rao), never real
  data. Code0 section stays as written. Videos after docs: a 1-minute public launch video (3D + real UI, user's
  hyperframes/3D skills, and the animatedshorts project) and a 2-3 minute walkthrough with AI voiceover +
  captions, script in docs/walkthrough-script.md.
- 2026-12-12 domain: web moved to https://ledgerline.openinvestor.in (Cloudflare CNAME `ledgerline` ->
  Vercel's per-project target, DNS only; the domain was already attached in the Vercel project). The vercel.app
  address still serves. VM `CLIENT_ORIGIN` lists both; the first entry sets the Gmail redirect
  (`<first>/import`), so the new domain goes first only once Google's client lists its /import URI.
- 2026-12-13 public-repo cleanup: history rewritten with git filter-repo (author email -> GitHub noreply; real account
  endings, balances, card-statement figures and NEFT refs in fixtures/research notes -> fixed fakes; owner's name in
  test data -> "Rohan Mehta"; SSH host and local paths removed). Old hashes cited in docs remapped. Remote feature
  branches (all merged) deleted. Videos linked from README "Videos" and SUBMISSION.md.
