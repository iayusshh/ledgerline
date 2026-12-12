# Research: reading Indian bank alerts and UPI receipts

How Ledgerline turns bank alert emails and UPI payment screenshots into transactions, and why the
parser is built the way it is. Templates and gotchas below were collected from open-source parsers'
test fixtures (real alerts with personal data replaced), official Paytm/PhonePe docs, and reconstruction.
Where a format is reconstructed rather than verified, it is marked in `server/test/parsers.test.ts`.

## The problem
Every Indian bank emails (and texts) an alert for each debit/credit, but each bank words it differently,
and the wording changes over time. UPI apps (GPay, PhonePe, Paytm) show a receipt screen with a different
layout again. We want one ledger out of all of them, without counting the same payment twice.

## Key findings

### 1. Same facts, many phrasings
| Field | Examples seen |
|---|---|
| Amount | `Rs.412.00`, `Rs 2,199.00`, `INR5,819.62`, `₹412`, `debited by 450.0` (SBI, no currency) |
| Direction | `debited`, `spent`, `Sent`, `has a debit by NACH`, `Thank you for using your card`, `credited`, `Received`, `deposited` |
| Date | `13-10-26`, `30-MAR-26`, `17 Oct, 2026`, `Oct 14, 2026`, `02Dec26`, `01/10/26`, `10 Dec 2026, 8:32 pm` |
| Account | `**1234`, `XX1234`, `X1234`, `XXXXX713851`, `ending 1234`, `Card 1234`, `HDFC Bank - 1234` |
| Counterparty | `to VPA x@y NAME`, `towards VPA x@y (NAME)`, `; NAME credited`, `trf to NAME`, `at MERCHANT on`, `Info: MERCHANT`, `UPI/P2M/<ref>/NAME`, `NEFT-<ref>-NAME`, `Merchant Name: X`, `Paid to\nNAME` |

**Decision:** extract each field independently with a few patterns (`server/src/parsers/extract.ts`)
instead of one full template per bank. A new bank usually works without code changes; when it doesn't,
the fix is one extra pattern plus a fixture.

### 2. The UPI reference (UTR / RRN) is the join key
A UPI payment has a 12-digit reference assigned by the bank network. It appears in the bank alert
(`UPI transaction reference number is …`, `UPI:…`, `Refno …`, `RRN …`, `UPI/P2M/…/`) **and** on every
UPI app receipt (GPay "UPI transaction ID", PhonePe "UTR", Paytm "UPI Ref No").
App-specific IDs are **not** the UTR: PhonePe `T2612…`, Google `CICAg…`. NEFT references are 16
alphanumerics (`CMS…`, `FDRLM…`) and are deliberately not treated as UTRs.

**Decision:** a unique index on `{ userId, utr }`. An email and a screenshot of the same payment merge
into one transaction; even two concurrent imports cannot create a duplicate (the loser catches E11000 and
merges). Exact re-imports of the same email/image are caught earlier by a sha256 of the content.

### 3. Things that look like payments but aren't
OTPs ("OTP for the transaction of INR 2,000…"), e-mandate reminders ("will be debited"), declined
transactions and EMI promotions all contain amounts. They are rejected with a clear message. A real inbox
added more: balance-transfer offers ("Maximum Transfer Amount: ₹3,00,000"), fraud-awareness mails quoting
a victim's loss, and offers whose only date is an expiry after the email was sent. Banks send these from
separate marketing addresses, which the Gmail sync skips (`docs/research-banks.md`).

Real alerts carry promotions too, as footers: HDFC's card alert ends with a "SmartEMI" tip, Kotak's with "To
convert your transaction into EMI". A 12-month scan of the owner's inbox (2026-12-12) found 19 card spends
rejected that way. So the hard signals (OTP, declined, unsuccessful, will be debited, e-mandate, minimum amount
due) count anywhere, while promotion and safety words (SmartEMI, convert … EMI, offer details, fraudsters,
beware) count only up to the end of the sentence holding the amount, a full stop or line break, since an offer
asks ("Rs.5,000 spent? Convert it…"). The same scan added "outward/inward remittance" as a direction (Axis
forex, in USD) and HDFC's pre-2026 statement PDF name, which has no trailing counter.
Running the new rules over the scan's 509 rejected emails then caught what fixtures missed: an ICICI promo
("convert them into EMIs", plural), Kotak's "has been done on" with an "available Credit Limit" read as a credit,
support replies quoting a disputed fee ("Re: … Formal Complaint"), and six more marketing domains (offers,
loans, safety notes only). Those are fixed and covered; the Gmail sync skips "Re:" and "<Auto>" subjects.

### 4. Gotchas handled
- **Balance or limit before the amount:** amounts in a sentence that mentions `Avl Bal`, `Available balance` or `Avl Limit` are skipped.
- **The payee "credited" inside a debit:** ICICI/IDFC UPI debits say "…; NAME credited". The direction comes from the earliest verb, so `debited` wins.
- **"Credit card" / "debit card" are instruments, not directions:** those phrases are removed before the direction check.
- **UPI handles name the payee's bank:** in `swiggy@icici`, ICICI is not your bank. VPAs are ignored when detecting the bank.
- **Unicode "math sans" letters in some SBI Card SMS:** fixed by NFKC normalisation.
- **OCR misreads:** `₹` can come out as `%`, `?` or `=`; UPI IDs get split (`swiggy @icici`); date candidates can span lines; Paytm's large `₹` can vanish entirely, leaving a bare `1,00,000` under "Amount" (accepted as a last resort); a verified badge after a payee name reads as a trailing `I`, `{2 -` or `&`, and the avatar's initials land on the name's line (`Sneha Raj SR`): all trimmed. **`₹` read as `2`:** at some widths (828, 1179 and 2000 px on one Paytm receipt) `₹1,00,000` came out as `21,00,000`. Tesseract's symbol output shows that `2` as the only unsure symbol (84–88 against 96–99) and ~93% of the digits' height, so `restoreRupeeSign` (sources.ts) turns a leading `2` that is both back into `₹`. Receipts that spell the amount out ("Rupees One Lakh Only") are also checked against the words, which win. All are handled. Screenshots are upscaled, grayscaled and contrast-normalised with `sharp` before Tesseract.
- **Time zone:** all times in alerts are IST. Months are summarised as Indian calendar months.
- **Senders moved to `*.bank.in`:** RBI moved banks to `.bank.in` domains in 2025. The bank is read from the sender's name or domain using the RBI-based table in `parsers/banks.ts` (old and new domains), then from the text with UPI IDs removed. Specific names win: "State Bank of India" and "Union Bank of India" are not read as Bank of India.
- **Masked UPI IDs:** HDFC hides part of the other side's ID (`**twan@ptyes`) and gives the name in brackets or after `Sender:`. The name is used, not the ID.
- **Card bill payments from both sides:** the bank-side debit is judged by its payee (CRED, "credit card payment"); the card-side "payment of Rs X has been received on your card" is a credit only when a card is named in the same sentence, since "NEFT payment … credited to the beneficiary" is money going out.

## Known limitations
- PhonePe and Paytm receipt layouts are reconstructed, not verified against real screenshots. Tests cover the expected labels.
- Kotak alerts were only found as SMS text. Kotak emails are assumed to use the same wording.
- Axis multi-line SMS formats (fields on separate lines in varying order) are not specifically handled.
- Foreign-currency card spends (`USD 99.99 spent`) are converted at the ECB rate for that day, without the card's
  markup, and flagged for review (`docs/research-v2.md`).
- ICICI credit card emails use a 12-hour time without AM/PM; we take it at face value.
- A card bill payment shows up as both a bank debit and a card credit. Both are filed as Card repayment and kept out of totals, but they are not paired into one row.
- Merchant names come from alert text and can be truncated by the bank (Axis cuts them at ~11 characters).

## FAQ
**Why not use an LLM to parse alerts?**
It costs money per alert, adds latency, and makes the core logic something we can't test
deterministically. Regex extraction plus fixtures is free and explainable, and the tests show it works.
The user reviews anything flagged `needsReview`.

**Why Tesseract and not a cloud OCR or vision API?**
No API keys, no per-call cost, and images never leave the server. UPI receipts are clean, high-contrast
screens where Tesseract does well after preprocessing.

**Why do we not store the email or screenshot?**
They are financial documents. We keep only the parsed fields plus a sha256 hash, which is enough to
detect re-imports without being able to reconstruct the content.

**What happens if a screenshot is read wrongly?**
Screenshot imports without a UTR are flagged `needsReview`. If an email later arrives with the same UTR
but a different amount, the transaction is also flagged rather than silently overwritten.

**How do categories work?**
A starter keyword table maps merchants (Swiggy → Food, Netflix → Subscriptions…). When a user changes a
category, a per-user `MerchantRule` is saved, and it wins over the table for every future import from that
merchant.

**How do I add a new bank format?**
Add the alert text as a row in `server/test/parsers.test.ts` and run `npm test -w server`. If a field fails,
add a pattern for it in `extract.ts` (`MERCHANT_PATTERNS` for payees) and keep the whole table green.

## Sources
- github.com/sarim2000/pennywiseai-tracker: SMS fixtures for all six banks
- github.com/shanbit200/expense_report_dashboard: email senders, subjects and bodies
- github.com/akhilnarang/financial-dashboard: `.bank.in` senders, ICICI card email
- github.com/avamsi/expenses: Axis and HDFC credit card email patterns
- github.com/intern10mindron-hub/gpay-screenshot-extractor: GPay OCR labels
- paytm.com/support (UPI Ref No = 12-digit RRN); developer.phonepe.com (T/P-prefixed transaction IDs vs UTR)
