# Ledgerline: notes for AI agents and contributors

Read `.claude/context/ledgerline.md` (settled decisions + API contract) and `docs/research-ingestion.md`
(why the parser looks the way it does) before changing code. For client UI work also read
`docs/research-redesign.md` (tokens, motion vocabulary, haptics, art pipeline).
Gmail linking: `docs/research-gmail.md` (OAuth flow, sync cursor, why the redirect lands on the web app).
Banks and card issuers: `docs/research-banks.md` (RBI lists, `.bank.in` rule, `server/src/parsers/banks.ts`).
v2 features (balances, card statements, foreign currency, SMS, splits, all time, trends, auto sync): `docs/research-v2.md`.
Profile accounts, tracked balances, card bill payments: `docs/research-profile.md`.
One-click demo (seeded throwaway users, cleanup, no Gmail): `docs/research-demo.md`. The seed in `services/demo.ts`
is what recruiters see first: a change to insights, accounts or budgets should still leave the demo screens full.

## Commands
- `npm install` at the root: npm workspaces `shared`, `server`, `client`
- `npm run dev`: API on :4000 (`MONGODB_URI=memory` = throwaway in-memory Mongo) + web on :5173
- `npm test`: server Vitest suite (parsers, OCR, API with in-memory Mongo)
- `npm run typecheck`: both packages; `npm run build -w client`

## Rules of this codebase
- The server runs TypeScript directly on Node 24 (type stripping). Use erasable-only TS: no enums, no
  parameter properties, and add `.ts` extensions on relative imports. `tsc` only type-checks.
- Money is integer paise. The API takes rupees on input (manual entry, budgets, split share) and returns paise.
- Spending totals use your share: `SPENT` (`$ifNull: ['$sharePaise', '$amountPaise']`) in `services/insights.ts`, debits only,
  `OUTSIDE_TOTALS` excluded. Card cycles and "Repaid to cards" use the full amount.
- Months and dates are IST (`+05:30`).
- Accounts: once a user registers any bank account (or card) in Profile, `/accounts` lists only registered ones of
  that kind. Match alerts by last 4 + same-or-unknown bank (`routes/accounts.ts`), never by bank alone.
- Never store raw email text or images: only parsed fields plus a sha256 hash.
- Gmail: only the AES-256-GCM sealed refresh token is stored (`GMAIL_TOKEN_KEY`), never access tokens. Google is
  called with plain `fetch`; tests fake it at that boundary (`server/test/gmail.test.ts`).
- New bank/app format: add a fixture row in `server/test/parsers.test.ts` first, then a pattern in `extract.ts`.
- Validation with Zod inside route handlers. Throw `HttpError`; the central error handler formats responses.
- Client design: colours only through the tokens in `client/src/styles.css` (lime is a fill, never text on white).
  Animate with `motion` (`rise`, `spring`, `softSpring` in `ui.tsx`); never put a CSS keyframe and a motion
  animation on the same element's `transform`. Call `haptic()` synchronously inside the user event.
- Category art lives at `client/public/art/<category lowercased>.webp`; a new category needs a new render, or an
  entry in `SHARED_ART` (`client/src/ui.tsx`) to reuse a close one (Card repayment → bills, Self transfer → transfers).
- Commits: small, per feature, no AI co-author trailers.
