# SPEC: Ledgerline launch film, storyline A "One payment, three messages"

GOAL:    the viewer recognises the 8:32 pm moment (one payment, three pings) and leaves knowing Ledgerline turns
         those messages into one ledger row, then a month, without a bank login. Ends on "Try the demo".
OUTPUT:  HyperFrames, 1920 x 1080, 30 fps.
TIME:    ~57 s x 30 = 1,710 frames. Music sets the clock: the payoff lands on the track's strongest downbeat,
         the mark on a bar line (`npx hyperframes beats` once the track is picked).

LOOK:    the app's own material, nothing invented.
         - Ground for the app world: #0b0814 with the app's own `bg-ribbons-dark.webp` at 100% (not a void).
           Surface #151022, raised #1e172e, line rgba(244,241,251,.09). Ink #f4f1fb, muted #a49cba.
         - The old-way world: the light theme's ground #f4f2fa with ink #140f20. A pale, crowded inbox.
         - Accent: lime #c6ff3d, only as a fill: the merge flash, the Created and Merged chips (real UI), the
           end card's field. Never lime text on light.
         - Display: Unbounded 700, title lines 96 px, tracking -2%. Body: Geist 500, 34 px. Both from
           assets/fonts (the app's own faces).
         - 3D: the app's own category renders (food.webp for Swiggy, import-drop.webp, import-success.webp),
           which may turn in 3D. Product UI is never tilted.
         - Shadows: 0 40 px 80 px rgba(0,0,0,.55) under the phone and lifted UI panels. No grain, no vignette.

OBJECTS:
         - The phone: a matte graphite body (#1a1724) with a 14 px bezel and a 64 px corner radius, a 2 px
           highlight on the left edge, a lock-screen clock "8:32" in Geist 600 at 150 px, and a contact shadow.
         - Three notifications on it, each 860 x 150 px on rgba(255,255,255,.12) with an 18 px radius, an app
           label in Geist 600 and the real message text:
           1. "Messages · HDFC Bank": "Sent Rs.412.00 From HDFC Bank A/C *4821 To SWIGGY On 12/12/26 Ref 612340000412"
           2. "Mail · HDFC Bank InstaAlerts": "Rs.412.00 has been debited from account **4821 to VPA swiggy@icici"
           3. "UPI app · Payment successful": "Paid ₹412.00 to Swiggy"
           No brand logos for Gmail or GPay: generic glyphs only.
         - The receipt: the real PNG we import (capture/swiggy-receipt.png).
         - Real UI: video captured from the demo account (capture/*.webm), never rebuilt.

MOTION:
         - Eases: enter `expo.out` (0.5 s), move `power3.inOut` (0.5 s), exit `power2.in` (0.3 s), camera
           `power2.inOut` (0.6 s).
         - Springs on chips and the phone notifications only: `back.out(1.6)`.
         - Staggers: 4 frames between the three notifications; 1 frame between inbox rows.
         - Cursor: 96 px (5% of frame height), enters from off-frame, each click lands on the frame the UI reacts.

SHOTS:
  1. 0.0-4.5 s, Hook. Phone fills 70% of the height, at 8:32. Three notifications drop in on the beat, each
     showing -Rs.412. Title above the phone: "One dinner. Three messages." (1.2 s in). Sound: three
     notification pops. Hand-off: the notifications slide off the phone, left.
  2. 4.5-10.5 s, Tension. Light world: the three cards become the top of an inbox that keeps filling (rows
     of real-looking alert subjects, generic), the scroll accelerates. Number lands: "1,953 bank emails in a year"
     (the real first-sync figure). Second line: "Where did the money go?". Sound: a rising flutter, the bed
     thin. Hand-off: the inbox squeezes into a single lime square.
  3. 10.5-14.0 s, Reveal. The lime square is the Ledgerline mark; the wordmark wipes in. Line: "Your bank
     already tells you. Ledgerline writes it down." The music opens. Hand-off: the mark becomes the app's top-bar
     logo as the real Import screen arrives.
  4. 14.0-21.5 s, Proof 1 "Paste the SMS". Real UI: the SMS card from shot 1 flies into the text box, the cursor
     clicks Import alerts, the result shows Created · Swiggy · -Rs.412.00. Punch-in 1.7x on the result.
  5. 21.5-28.5 s, Proof 2 "Drop the email". The mail card flies to the Email files drop zone, the cursor clicks
     Import emails, the result shows Merged: "Matched an existing payment by UPI reference". Punch-in on Merged.
  6. 28.5-36.5 s, Proof 3 "Add the screenshot". The receipt PNG flies in, OCR runs, Merged again. Line: "Same UPI
     reference. Same payment." Sound: pops on each chip.
  7. 36.5-46.0 s, Payoff. The Ledger, filtered to Swiggy: one row, -Rs.412.00 with the mail and image source icons.
     Line: "Three messages. One row." Pull back to Overview: the real count-up to the month's spend, then the
     categories and budgets. Riser into the impact on the payoff downbeat.
  8. 46.0-50.5 s, Claim. "Every payment, one ledger." (the app's own sign-in headline) over the Overview,
     then "No bank login." Line 2 smaller.
  9. 50.5-57.0 s, End card. Lime field. The mark is carried in from the Overview's top bar, the wordmark wipes in,
     then the CTA "Try the demo" as the app's real button style with the URL ledgerline.openinvestor.in.
     Hold 2.5 s.

BANNED: a dark void with small floating UI; glow, bloom, particles; glass cards as decoration; mesh gradients;
        everything fading and sliding up; three cards in a row; a title over a dimmed screenshot; the logo docked
        in a corner; tilted product UI; invented screens or numbers; brand logos of Gmail, GPay or banks; "unlock",
        "seamless", "effortless", "in seconds".

QA:     frame 0 (phone with the first notification, never black); 3.5 s (all three, the title readable); 8 s (the
        number readable); 12.5 s (mark + wordmark); 19 s (Created readable at punch-in); 26 s (Merged readable);
        34 s (third Merged); 40 s (one row, the source icons visible); 44 s (Overview total); 55 s (end card, URL
        readable). Every transition's middle frame: nothing jumps, no text is covered.
