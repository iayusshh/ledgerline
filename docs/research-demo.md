# One-click demo

Why it exists, and the choices behind it.

## The problem
Gmail linking runs in Google's Testing mode, so only listed test users can connect. A recruiter who opens the
live link and signs up sees an empty ledger, and the sample alerts on the Import tab fill only one week. The
Overview trends, recurring payments, budgets, Accounts balances and card bills need months of data to mean
anything.

## Decisions (owner, 2026-12-12)
- **A fresh private demo per click.** "Try the demo" on the sign-in screen calls `POST /api/auth/demo`. That
  creates a throwaway user (`demoExpiresAt` = now + 24 h, an unusable password), seeds it and returns a session
  like sign-up does. Visitors never see each other's edits.
- **Seeded, same every time.** Six months (about 180 rows) of "Asha Rao", a salaried Bengaluru user: salary, rent, SIP, bills,
  subscriptions, food, transport, shopping. Amounts and merchants are fixed and dates count back from today
  (IST), so screenshots and the video are reproducible and the data never looks stale. Mixed sources (email,
  screenshot, manual), a few email + screenshot merges sharing a UPI reference, two screenshot reads in the
  review queue, and a USD subscription with its rate.
- **Profile pre-filled:** HDFC and SBI accounts with balances, Axis and HDFC credit cards. Each card has
  statements on a fixed day, totals equal to its seeded spends, and payments 10 days later. The Axis bill is
  paid from the HDFC account; the HDFC card gets its own "payment received" credit. The latest bill is unpaid
  until 10 days after its statement, so the due chip shows.
- **Budgets:** Food on track, Shopping near its limit, Entertainment over. Limits are set from this month's
  seeded spend, so the three states hold from the 3rd of the month on. On the 1st and 2nd too little of the month
  is seeded yet; a demo started on the last day of a month rolls into a near-empty month (older months still fill
  Overview's trends).
- **Everything works except Gmail.** Connecting returns 403 for a demo user, and the Gmail tab says so.
- **Abuse:** 10 demos per IP per hour. An hourly sweep (`index.ts`) deletes demo users past their 24 hours and
  everything they own. `requireAuth` also checks the user still exists and isn't an expired demo, so a token
  (valid 7 days) stops working the moment its demo ends and can't write rows that nothing would clean up. Signing out of a demo deletes it at once (`DELETE /api/auth/demo`).
- A small "Demo" chip sits by the avatar.

## FAQ
- **Why not one shared demo account?** One visitor deleting rows or changing budgets would change what the next
  one sees, and a nightly reset still leaves the day's edits visible.
- **Why seed on the server, not through the import pipeline?** Feeding fake alert texts through `ingest` would
  test the parser, not show the product. The seed writes rows that look like imports did (sources, UTRs,
  review flags), in one `insertMany`.
- **Can a demo become a real account?** No. Create an account to keep data.
- **What does an expired demo session see?** Its user is gone, so `/auth/me` returns 401 and the app signs out.
