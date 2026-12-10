# Ledgerline client research

The settled [client brief](../.claude/context/client-brief.md) and [API contract](../.claude/context/ledgerline.md) define the screens and supported operations. The server routes and shared types were checked against both before implementation.

## API implications

- Use the shared DTOs and vocabulary. Keep returned amounts in integer paise and submit amounts in rupees. Use Asia/Kolkata for month and day boundaries and preserve a transaction's timestamp when its date is untouched.
- Auth validation supplies `details[]` with `path` and `message`. The list endpoint accepts only `review=true` for review filtering. The CSV needs a Bearer-authenticated fetch and a browser download.
- Category patches teach the merchant rule. Send the category when it changes or when the user explicitly applies it to all matching payments.
- Multipart endpoints expect repeated `files` parts, up to 20 files of 5 MiB each. Screenshot OCR returns a batch result, so the waiting state is indeterminate.
- A month summary includes budget progress. The budgets resource returns saved limits, while the recurring resource is independent of the selected month.

## Design and implementation

[Copilot's dashboard](https://help.copilot.money/en/articles/6045480-dashboard-tab-overview) and [category views](https://help.copilot.money/en/articles/9504513-categories-tab-overview) informed the order of spending, review, and recurring information. [Mobbin](https://mobbin.com/), [Recent](https://recent.design/), and [Refero](https://refero.design/) were considered as visual references for navigation, layout, and type. The provided Notion page was unavailable. The passbook uses Newsreader figures, Geist UI text, warm paper, fine rules, and a single dark-green accent, with separate night-ink tokens.

Use [React Router's declarative routes](https://reactrouter.com/start/declarative/installation), the [Tailwind Vite plugin](https://tailwindcss.com/docs/installation/using-vite), and [TanStack Query cancellation](https://tanstack.com/query/latest/docs/framework/react/guides/query-cancellation) with fetch signals. Invalidate cached summaries and lists after mutations. Use Recharts for the month plot and native dialog, controls, and CSS motion for the rest.

Astryx is a full design system and the brief calls for local components. Animate UI and React Bits add primitives or effects that native controls and short CSS transitions cover here. Lenis and scroll-world suit scroll-driven experiences. Inspira UI targets Vue. No UI kit is needed.

## FAQ

**Why does review clear when I save an edit?** The patch endpoint explicitly marks the entry as reviewed.

**Where does the selected month live?** The URL, so review links and browser navigation preserve it.

**How do I try an empty ledger?** Create an account, open Import, fill the paste field with the sample alerts, and submit. The samples are dated December 2026.
