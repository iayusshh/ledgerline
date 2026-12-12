# Walkthrough video script (2–3 minutes)

The long video: every screen in the order a user meets it, with how to reach it, what it is for, and how it works
underneath. AI voiceover with burned-in captions. All footage comes from the demo account (Asha Rao), never real
data. Narration is about 340 words, roughly 2 min 15 s at 150 words a minute, plus pauses on screen.

Each scene lists what's on screen, the narration, and an on-screen tag naming the code behind it (a small chip in
the corner, one line).

---

### 1. Hook (0:00–0:10)
**Screen:** the architecture diagram (`docs/architecture.svg`). The five inputs light up one at a time, then the
MongoDB cylinder.
**Narration:** "Every bank in India sends you an alert for every payment. Ledgerline turns those alerts into a
ledger: no bank login, no typing."

### 2. Sign in and the demo (0:10–0:22)
**Screen:** the sign-in page, then a click on *Try the demo, no sign-up*, landing on Overview.
**Narration:** "Anyone can try it. The demo makes a private account with six months of payments, and deletes it when
you sign out or after twenty-four hours."
**Tag:** `POST /api/auth/demo · services/demo.ts`

### 3. Overview (0:22–0:45)
**Screen:** the total counting up; the change against last month; the daily spend chart; *In your accounts*. Scroll
to *Last 6 months*, tap the Food chip, then back to *All*. Tap the month picker back one month, then forward until
Next is disabled.
**Narration:** "Overview shows what you spent this month against last month, day by day, and how much is in your
accounts. Card bill payments and transfers between your own accounts are kept out of spending, so nothing is counted
twice. The last six months can be filtered by category. You cannot go past the current month."
**Tag:** `GET /api/summary · one $facet aggregation in IST`

### 4. Ledger (0:45–1:08)
**Screen:** Ledger: type "swi" in search, then switch to *All time*. Open a payment; change its category with
*Apply to all payments to this merchant* ticked; choose *Split → Equally*.
**Narration:** "The Ledger has every payment, searchable, month by month or all time. Change a category once and
future payments to that merchant follow. Split a dinner, and only your share counts in totals and budgets."
**Tag:** `PATCH /api/transactions/:id · MerchantRule · sharePaise`

### 5. Budgets (1:08–1:20)
**Screen:** Budgets, before anything is imported: the three meters, one on track, one near the limit, one over it.
**Narration:** "Set a monthly budget per category. It warns you at eighty percent and again when you go over."
**Tag:** `PUT /api/budgets`

### 6. Import: five ways in (1:20–1:57)
**Screen:** Import, tab by tab:
- *Paste alerts → Try sample alerts → Import*: nine results animate in.
- *Import* again: nine *Already imported*.
- Paste the Swiggy SMS: *Merged*.
- *Screenshots*: upload `docs/samples/upi-receipt.png` (Chai Point), *Created*.
- *Email files*: upload `docs/samples/hdfc-alert.eml`.
- *Gmail*: the tab.

**Narration:** "Data comes in five ways: Gmail, pasted alert emails, bank SMS, saved email files, and UPI
screenshots, which are read with OCR. They all go through one pipeline. The same email twice is caught by a
fingerprint of its content. The same payment from two sources, say an SMS and an email, is matched by its UPI
reference and becomes one row. Only the extracted fields are stored, never the email or the image."
**Tag:** `services/ingest.ts · sha256 · unique {userId, utr}`

### 7. Gmail (1:57–2:12)
**Screen:** the diagram's Gmail path highlighted, then the Gmail tab's progress bar from a real sync, with the
counts only and no names or subjects (record it yourself or reuse a cropped capture).
**Narration:** "Connect Gmail once, read-only. It reads only mail from banks' own addresses, skips their marketing,
and syncs in the background every three hours. On my own inbox the first sync read nearly two thousand bank emails
from the past year."
**Tag:** `services/gmail.ts · AES-256-GCM sealed token`

### 8. Accounts and Profile (2:12–2:32)
**Screen:** Accounts: the two bank balances, then a card's *Spent since*, *Last bill*, *Paid*. Tap the avatar to
open Profile with the accounts listed.
**Narration:** "Accounts keeps each balance up to date from your alerts. For each card it shows this cycle's
spending, the last bill and when you paid it. In Profile you list your own accounts, so someone else's account
number in an alert never shows up as yours."
**Tag:** `GET /api/accounts · CardStatement`

### 9. Close (2:32–2:45)
**Screen:** "302 tests · 53 banks · 1,953 real emails" over the diagram, then the repo URL and the live URL.
**Narration:** "It's tested with three hundred and two automated tests and on a year of real bank email. Built with
MongoDB, Express, React and Node."

---

**Production notes**
- Capture at 1440×900, dark theme, with the mouse cursor visible and slow. Cut each scene on the click that starts
  it.
- Captions: sentence case, two lines at most, bottom-centre, above the dock.
- Music: a quiet bed, ducked under the voice.
