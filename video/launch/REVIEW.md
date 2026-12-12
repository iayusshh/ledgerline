# REVIEW: Ledgerline launch film (storyline A)

Checked with `check --json` (ok) and `snapshot --review` (.hyperframes/review), plus targeted stills at every punch-in.

| QA point | Seen | Verdict |
|---|---|---|
| 0.3 s first frame | phone at 8:32 with the SMS already in | not black: pass |
| 2.25 s | three notifications, title readable | pass |
| 4.7 / 7.5 s | inbox scrolling, "1,953 bank emails in one year." | pass (number now enters at 0.05 s) |
| 12.5 s | mark + wordmark + line | pass (ribbons cut to 35% so the line reads) |
| 18.6 s | **Created** Swiggy −₹412.00, sharp (2x still) | pass |
| 24.3 s | **Merged with existing**, hdfc-swiggy.eml | pass |
| 31.1 s | **Merged with existing**, swiggy-receipt.png (OCR) | pass |
| 35.3 s | Ledger filtered to swiggy: one 12 Dec row with mail + image source icons | pass |
| 37.8 s | Overview ₹54,738.00 (the demo month plus this ₹412) | pass |
| 47 s | claim + three app renders turning | pass |
| 52.9 s | end card, URL readable | pass |

Fixed in review: ribbons too loud behind type; stray cursor at (0,0) on Overview; label pill covered
"Import results" when zoomed (zoom origin moved to y 560); empty left half at the tension cut; overlapping
scale tweens on the Overview frame.

Accepted warnings: the phone notifications' 18-20 px text and the inbox rows sit under the 28 px floor and
leave before they could be read in full. They are texture: the hook's title and the "1,953" carry the read.

Sound: HeyGen catalog bed (122 BPM, starts at 2.615 s so its first full bar lands on the reveal at 10.5 s),
three notification pops, clicks on each real click, whooshes on the flying cards, a thud on each Merged,
a riser into the Overview. Every UI moment is real footage from the demo account (capture/record.mjs).
