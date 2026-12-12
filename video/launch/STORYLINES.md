# Ledgerline launch film: three storylines

The one thing: **your bank already tells you about every payment; Ledgerline turns those messages into your
ledger, with no bank login.** What a viewer should remember: "the same payment from SMS, email and a screenshot
ends up as one row."
Facts only from the repo:
- five inputs: Gmail, SMS, pasted alerts, `.eml`, UPI screenshots;
- the UPI reference merges sources;
- 53 banks;
- raw emails and images are never stored;
- 1,953 bank emails in one real 12-month sync;
- the demo account's real figures (₹54,326 spent in Dec, budgets over, near and on track).

All UI is captured from the demo account.

Assumptions for every storyline:
- length 55–60 s, 16:9 at 1920×1080, 30 fps;
- music and sound effects, no voice;
- music made locally in code (free), nothing paid.

---

## A. One payment, three messages (recommended: a situation everyone with UPI knows)
**Device:** one object across apps. **Form:** an object-to-object chain.
- **The story:** a single ₹412 Swiggy payment pings the phone three times: a bank SMS, a bank email and the GPay
  receipt. We follow that one ₹412 as each message is pulled into Ledgerline and the three collapse into one row,
  then pull back to the whole month it belongs to.
- **First 2 s:** a phone lock screen, 8:32 pm. Three notifications stack in quick succession, each showing −₹412.00:
  "HDFC Bank", "Gmail · HDFC Bank InstaAlerts", "GPay · Paid to Swiggy".
- **Beats:**
  1. Hook: the three pings.
  2. Tension: the inbox scrolls past "1,953 bank emails this year", and the spreadsheet stays empty.
  3. Reveal: Ledgerline.
  4. Proof:
     - paste the SMS → *Created*;
     - drop the screenshot → OCR reads it → *Merged*;
     - the Gmail sync bar fills.
  5. Payoff: the row flies into the Ledger, then the camera pulls back to Overview counting up to ₹54,326, the
     category art, and a budget crossing 80%.
  6. Claim: "Your bank already tells you."
  7. End card.
- **Look:** the app's violet-black ground. Lime appears only as a fill (the merge flash, the Created chip, the end
  card). The app's own 3D category renders carry the eye between worlds.
- **Sound:** a soft pulse bed. Each notification is a pitched ping on the beat. The merge is one low "thunk" and the
  count-up ticks.

## B. Asha's December
**Device:** a moment in someone's day, stretched over a month. **Form:** a flight through one world.
- **The story:** the camera flies along a 3D calendar strip of December, and each day's real alerts rise off it as
  the app's 3D category objects: salary, rent, Swiggy, Netflix, a split dinner. They fall into the ledger as real
  rows, until the month closes on the Overview and the budgets.
- **First 2 s:** "1 Dec": a salary credit of +₹85,000 lands as a coin stack, and the camera starts moving forward
  along the days.
- **Beats:**
  1. Hook: payday.
  2. Tension: the spends pile up faster than she can track.
  3. Reveal.
  4. Proof:
     - an SMS arrives;
     - a screenshot is read;
     - a split dinner counts only her half.
  5. Payoff: the month view.
  6. Claim.
  7. End card.
- **Look:** a warm-to-cool gradient that moves through the month, with 3D category objects on a matte calendar set
  and real UI panels at full size at each stop.
- **Sound:** a lo-fi beat that speeds up as the spends pile up and settles at the payoff. Each day passes with a
  soft tick.

## C. The rupee that OCR lost (the bold one)
**Device:** the object is the explanation. **Form:** an endless zoom.
- **The story:** we dive into a UPI receipt. OCR reads ₹1,00,000 as ₹21,00,000 (a real bug we fixed), and the
  number swells and wobbles. Ledgerline catches it, the 2 snaps back into a ₹, and the dive continues through the
  pipeline into one clean row, then out to the app.
- **First 2 s:** a payment-successful screen in extreme close-up. The "₹" flickers and becomes a "2", and the amount
  balloons to 21,00,000.
- **Beats:**
  1. Hook: the wrong number.
  2. Tension: it would wreck the month's total.
  3. Reveal: the correction.
  4. Proof: a dive through the five inputs → one pipeline → MongoDB.
  5. Payoff: the Overview.
  6. Claim.
  7. End card.
- **Look:** macro typography on white paper-receipt texture, then a hard cut into the dark app world.
- **Sound:** a glitch stutter on the misread, a clean chime on the fix, then a driving bed through the dive.
