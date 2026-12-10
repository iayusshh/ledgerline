# Using Code0 (CodeZero) on Ledgerline: your task list

Frigga grades "AI tool usage" at 15% and wants 3–5 activities **you** did with Code0, plus what you
verified yourself. Do these in order, take a screenshot of Code0 during each one, and fill in the
log at the bottom as you go. That log becomes the README's Code0 section. Write down only what actually happened.

## What Code0 is
"CodeZero AI IDE" by Frigga Labs, a VS Code extension (id `frigga.code0`). It doesn't ship its own model:
it drives an agent CLI you already have (you have both `claude` and `codex` installed and signed in) and adds:
- **Code Graph**: how modules and dependencies connect
- **Feature Mapping**: traces one feature through the codebase
- **Context-aware chat** per repo
- **Plans & Tasks**: turns a request into a reviewable plan before any code changes
- **Auto / Coffee mode**: how much it asks you before each step
- **Git Workspace**: diffs, blame, branches

## Setup (about 10 minutes)
1. The GitHub repo must exist and be pushed first: Code0 needs a Git remote. (We'll do that together.)
2. In VS Code: Extensions → search **CodeZero** (publisher Frigga Labs) → Install, or open
   https://marketplace.visualstudio.com/items?itemName=frigga.code0
3. Open the CodeZero icon in the Activity Bar → create a Frigga account → verify the email OTP → pick
   your organisation → select the `ledgerline` repository. Wait for indexing to finish.
4. Pick an agent (Claude Code or Codex) for the conversation.
   If it says no agent was found, launch VS Code from a terminal (`code .`) so it sees your PATH.
5. If something breaks: View → Output → "CodeZero" shows the logs.

## The tasks
Each one is real work the project still needs, sized for 20–40 minutes.

### 1. Understand the import pipeline (Code Graph + Feature Mapping)
Ask Code0 to map the feature "importing a UPI screenshot" end to end:
`routes/imports.ts` → `parsers/sources.ts` (sharp + Tesseract) → `parsers/extract.ts` → `services/ingest.ts`
(content hash → UTR merge → create) → the `{userId, utr}` unique index in `models/transaction.ts`.
- **Verify yourself:** read `ingest.ts`. Explain to yourself why the E11000 catch exists. Run
  `npx vitest run -t "concurrently"` from `server/`.
- **Why it matters:** this is exactly what they'll ask in the interview ("Independent understanding", 5%).

### 2. Fix a real alert from your own inbox (debugging)
Find 2–3 real transaction alert emails in your Gmail and download them (⋮ → Download message → `.eml`).
Import them in the app. If one fails or a field is wrong:
- Use Code0 chat with the failing text (**replace your account digits and name first**) to find which pattern in
  `extract.ts` misses it.
- Add the anonymised text as a fixture row in `server/test/parsers.test.ts`, make it pass, and keep all other rows green.
- **Verify yourself:** `npm test -w server`, then re-import the `.eml` in the app.
- If everything parses on the first try, ask Code0 to support the **Axis multi-line SMS** format listed under
  "Known limitations" in `docs/research-ingestion.md` instead.

### 3. Add an endpoint with Plans & Tasks: manage learned category rules
Right now, when you re-categorise a merchant, the app saves a `MerchantRule`, but there is no way to see
or undo those rules. Ask Code0 to plan and build:
- `GET /api/rules`: list the user's merchant → category rules
- `DELETE /api/rules/:merchantKey`: forget one rule
- With Zod validation, a 404 for unknown keys, user isolation, and Supertest tests in `server/test/api.test.ts`.

Review the plan before letting it run. Optionally add a small "Learned rules" list to the Budgets page.
- **Verify yourself:** run the tests, and hit the endpoints with curl or the UI.

### 4. Review and refactor with the Git Workspace
Use Code0's Git view to review the diff from task 3 before committing. Ask it to point out anything
duplicated or unclear, then apply one small refactor you agree with. For example, `routes/transactions.ts`
and `routes/insights.ts` both convert rupees to paise; share that helper.
- **Verify yourself:** `npm run typecheck -w server && npm test -w server`.

### 5. (Optional) Test the client's money formatting
Ask Code0 to write unit tests for the client's money/date formatting (lakhs grouping, negative amounts,
IST dates).

## Log template (copy into the README when done)
For each task:
- **Task:**
- **How I used Code0:** which feature (Code Graph, Feature Mapping, chat, Plans & Tasks, Git view), and which agent
- **What it got right / what I had to correct:**
- **What I verified independently:** commands run, files read, what I checked by hand
- **Outcome:** commit hash / PR
- **Screenshot:** `docs/screenshots/code0-<n>.png`
