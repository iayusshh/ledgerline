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

## My log

### Task 1: Understand the screenshot import pipeline
- **How I used Code0:** Code Graph (Files view) on `server/src/services/ingest.ts` and `services/insights.ts`, then
  Chat (Claude provider) to map "importing a UPI screenshot" from the React page to MongoDB (1m 17s, 11 tool calls).
- **What it got right / what I had to correct:** `ingest.ts` showed 1 dependent (`routes/imports.ts`) and 5
  dependencies (`shared/index.ts`, `models/transaction.ts`, `parsers/extract.ts`, `parsers/sources.ts`,
  `services/categorize.ts`), plus 3 symbols (`ingest`, `mergeIntoExisting`, `fallbackMerchant`). `insights.ts` showed
  2 dependents and 3 dependencies. Everything matched the code. The graph doesn't say that the `sources.ts` edge is a
  type-only import (`SourceText`): the OCR call actually happens in `routes/imports.ts` before `ingest` runs.
- **What I verified independently:** compared each edge against the `import` lines in both files, and listed the
  top-level functions in `ingest.ts`.
- **Chat answer, checked:** all 14 file:line references it cited pointed at the right code (e.g. `ingest.ts:50` is the
  E11000 catch, `transaction.ts:36` the unique `{userId, utr}` index, `imports.ts:59` the per-file OCR catch). It
  correctly explained duplicate-by-hash vs merge-by-UTR vs the race handled by the unique index. One loose claim: "errors
  anywhere throw HttpError". Unexpected errors are plain errors that the central handler turns into a 500.
- **Bug it led me to:** the route accepts `image/heic` (iPhone photos), but sharp's prebuilt build can't decode HEVC.
  Confirmed outside Code0 (with Claude Code): converting an image to HEIC and feeding it to sharp fails with "Support for
  this compression format has not been built in: HEVC".
  So an iPhone HEIC upload passes the filter and then fails as "Couldn't read this image". Fixed in task 2.
- **Ran myself:** `cd server && npx vitest run -t "concurrently"`: 1 passed, 52 skipped. This is the test that fires the
  email and the screenshot of the same payment at the same time and expects exactly one transaction.
- **Outcome:** understood the pipeline end to end; found the HEIC bug (task 2). No code change.
- **Screenshots:** `docs/screenshots/code0-1.png` (graph), `docs/screenshots/code0-2.png` (chat answer)

### Task 2: Reject iPhone HEIC uploads with a clear message (bug found in task 1)
- **How I used Code0:** Chat (Claude provider) in "asks first" mode. I described the bug and the fix I wanted; Code0
  read `imports.ts`, searched the client for the file picker, then asked me to approve each edit (3 edits, 1m 48s).
- **What it got right / what I had to correct:** my prompt told it to make the client picker stop offering HEIC. It
  checked first and pushed back: `client/src/Import.tsx:40-42` already only accepts PNG/JPEG/WebP, so it changed only the
  server. It also caught a case I hadn't thought of: browsers sometimes send HEIC as `application/octet-stream`, so
  `isHeic` checks the `.heic`/`.heif` filename as well as the MIME type. It did not write a plan for approval first;
  for a 3-edit change it went straight to per-edit approvals.
- **What I verified independently:** reviewed each edit before approving it, then ran the full server suite myself
  (`npx vitest run`: 54 passed, up from 53). A second check with Claude Code read the final `git diff` (2 files, +17 −1)
  and ran `npm run typecheck` (clean on both packages).
- **Outcome:** commit `bf6c209`, made from Code0's Git Tree view (Code0 adds a `Co-authored-by: Code-Zero` trailer).
- **Screenshots:** `docs/screenshots/code0-3.png` (approved edits), `docs/screenshots/code0-4.png` (test + summary),
  `docs/screenshots/code0-5.png` (reviewing the staged diff in Git Tree before committing)

### Task 3: List and forget learned category rules (Plans & Tasks)
- **How I used Code0:** Chat → Plans & Tasks (Claude provider). I asked for `GET /api/rules` and
  `DELETE /api/rules/:merchantKey`, and told it to plan before touching files. Before writing the plan it read the model,
  `categorize.ts`, the transactions router, `errors.ts` and the tests, then asked me 3 questions: normalise the key in the
  path or match it exactly; whether deleting a rule should rewrite past transactions; and the response shape. I chose
  normalise, don't touch history, and `{ rules: [{ merchantKey, category, updatedAt }] }`.
- **What it got right / what I had to correct:** the plan matched the codebase's conventions (router factory, Zod in
  the handler, `HttpError(404)`, `.limit(500)` like the transaction list, 204 on delete) and scoped every query by
  `userId`. It also flagged in advance that `InferSchemaType` drops the `timestamps` fields, so `updatedAt` needed an
  explicit type. **My correction:** its "newest first" sort was `-updatedAt` alone. Two rules created back-to-back can
  share a millisecond, which would make that test flaky. I approved the plan on condition it sorts by
  `{ updatedAt: -1, _id: -1 }`, and the final code has that tiebreak. It worked on its own branch,
  `code0/merchant-rules-api`, with one commit per task, and wrote a `.code0/tasks/` note linking the commits to the
  plan. One small departure from the plan: the tests create rules through manually entered transactions rather than
  an imported alert. Same code path, simpler.
- **What I verified independently:** read the plan file before approving; ran `npm test` (59 passed, up from 54) and
  `npm run typecheck` (clean). Claude Code reviewed the branch diff (6 files, +118) before it was fast-forwarded into
  `main`. That review also turned up an unrelated mistake from earlier: a 5 MB Tesseract language file had been committed.
  It is now gitignored and untracked (`58bdde7`).
- **Outcome:** commits `c1ba5d7` (router), `b533fd4` (tests), `82641b6` (docs) on `main`.

### Task 4: Refactor duplicated rupee → paise conversion (Plans & Tasks + Git review)
- **How I used Code0:** Chat → Plans & Tasks. I asked it to plan a minimal refactor: `transactions.ts` had a `rupees`
  Zod helper, while `insights.ts` converted budget limits by hand with `Math.round(limit * 100)`.
- **What it got right / what I had to correct:** before planning, it confirmed the two validation chains were already
  identical (`z.number().positive().max(10_000_000)`), so sharing one helper changes no behaviour. It put the helper in
  `server/src/lib/money.ts` rather than the `shared` package, because `shared` has no zod and the browser imports it. It
  also kept the diff small (left `MONTH` where it was). **My correction:** its plan said "both paths are already
  covered, no new tests". That was only half true. Transactions had a negative-amount test, but nothing tested that
  budgets reject 0 or negative limits, so a refactor that weakened budget validation would have passed silently. I approved on
  condition it added that test; it did ("refuses a budget limit of zero or less").
- **What I verified independently:** checked both validation chains myself before approving; ran `npx vitest run`
  (60 passed, up from 59). Claude Code reviewed the branch diff (5 files, +30 −4) before it was fast-forwarded into `main`.
- **Outcome:** commits `15dc03a` (shared helper) and `2287d08` (budget validation test) on `main`.
- **Screenshot:** `docs/screenshots/code0-6.png` (the approved plan, "Approved by Ayush Anand", tasks 2/2)
