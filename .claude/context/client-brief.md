# Client brief — Ledgerline web app

Read `.claude/context/ledgerline.md` first (API contract + settled decisions). The server is done and tested.

## Stack (fixed)
`client/` workspace: Vite + React 19 + TypeScript (strict) + Tailwind CSS v4 (`@tailwindcss/vite`) +
react-router + @tanstack/react-query + recharts. Import shared types/constants from `@ledgerline/shared`
(add `"@ledgerline/shared": "*"` to client deps; it's a workspace package exporting `shared/index.ts`).
API base URL from `import.meta.env.VITE_API_URL` (default `http://localhost:4000`). JWT kept in localStorage,
sent as `Authorization: Bearer`. A 401 from any call signs the user out. Add `client/vercel.json` with an SPA
rewrite to `/index.html`. No other UI kits (no MUI/shadcn/chakra); hand-built components with Tailwind.

## Screens
1. **Sign in / Create account** — one calm screen, toggle between the two. Inline field errors from the API's
   `details[]`. A one-line pitch of what the app does.
2. **Overview** (home) — month switcher (‹ Dec 2026 ›). Hero number: spent this month, with received and
   "vs last month" delta. Category breakdown (bars or a ring — not a rainbow pie), daily spend chart for the month,
   budgets with progress (ok / warn at 80% / over), upcoming recurring payments (next expected date), and a
   "N to review" nudge linking to transactions filtered by `review=true`. Good empty state that sends you to Import.
3. **Transactions** — grouped by day, filters (category, mode, direction, search, needs-review), CSV export link
   for the month. Each row: merchant, category, mode chip, source icons (email / screenshot / manual),
   signed amount (debit −, credit +). Click → edit sheet/drawer: amount, merchant, category (with
   "Apply to all payments to this merchant" toggle → `applyToMerchant`), date, note, delete with confirm.
   "Add manually" button opens the same sheet in create mode.
4. **Import** — three modes in one page: Paste alerts (textarea; tip that multiple alerts can be separated by a
   line of `---`; a "Try sample alerts" button that fills realistic sample alerts so a reviewer can test in one
   click), Upload .eml files, Upload UPI screenshots (drag & drop, multiple). Results list after import with a
   clear outcome per item: Created / Merged with existing (UPI ref match — explain briefly) / Already imported /
   Couldn't read (with message). Screenshot OCR can take a few seconds — show progress.
5. **Budgets** — set/edit/remove a monthly limit per category; shows this month's progress.

## Design direction — "Passbook" (user wants Apple-grade, calm, aesthetic; NO generic AI look)
Tailor-made for a ledger: it should feel like a beautifully typeset bank passbook reimagined by Apple.
- Typography carries the design. Amounts in a refined serif with tabular figures (e.g. Instrument Serif or
  Newsreader for display numbers); UI text in a quiet grotesk (e.g. Inter / Geist / "SF"-like). Google Fonts only.
- Warm paper-white background, ink-near-black text, hairline (1px, low-contrast) ledger rules instead of heavy cards
  and shadows. Generous whitespace. One restrained accent; payment modes get small muted tone chips.
- Dark mode ("night ink") via `prefers-color-scheme` + a toggle, using CSS variables as tokens.
- Motion: subtle and purposeful (sheet slide-in, number count-up on the hero, list fade) — respect
  `prefers-reduced-motion`.
- Avoid: purple/blue gradients, glassmorphism blobs, emoji icons, generic dashboard card grids, centered-hero
  landing-page clichés, Lorem ipsum. Use real-looking Indian merchants and ₹ formatting (`en-IN`, lakhs).
- Inspiration (study the feel, don't copy): Apple Wallet/Card, Copilot Money, Mercury, Linear's restraint,
  refero.design / mobbin patterns for finance apps.
- Responsive down to 375px (bottom tab bar or compact top nav on mobile). Accessible: labels, focus rings,
  keyboard-operable sheet, sufficient contrast in both themes.
- Format money with `Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' })` from paise.

## Code quality bar (graded)
Readable, small components, no dead code, no unused abstractions. A tiny `api.ts` fetch wrapper + React Query
hooks per resource. Types from `@ledgerline/shared`. Handle loading, empty and error states everywhere.
`npm run build -w client` and `npm run typecheck -w client` (`tsc -b` or `tsc --noEmit`) must pass.
