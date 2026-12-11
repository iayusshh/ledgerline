# Research: which senders count as a bank

Ledgerline only reads alerts from regulated banks and card issuers. The list comes from the Reserve Bank
of India (RBI), not from guesswork. Code: `server/src/parsers/banks.ts`.

## Sources (fetched 11 Dec 2026)
- **List of Banks in India**, https://www.rbi.org.in/commonman/english/scripts/banksinindia.aspx (no "as on"
  date on the page).
- **Bank Links**, https://www.rbi.org.in/scripts/banklinks.aspx (updated 11 Dec 2026): each bank's official
  website.
- **Bank-wise ATM/POS/Card Statistics, October 2026** (provisional),
  https://rbi.org.in/scripts/ATMView.aspx?atmid=188: credit cards outstanding per bank. This is the
  card-issuer list.
- **Circular "Migration to .bank.in domain"**, 22 Apr 2025: banks had to move to `<name>.bank.in` by
  31 Oct 2025. The registry (IDRBT) gives `.bank.in` to banks only. NBFCs are slated for `.fin.in`.

## What the code does with it
1. **Gmail query:** `from:(bank.in OR <known .bank.in senders> OR <legacy domains>)`. `bank.in` covers every
   Indian bank, including all 28 regional rural banks. The named `.bank.in` senders (hdfcbank.bank.in,
   icici.bank.in…) are ones seen in real inboxes, kept in case Gmail's `from:` doesn't match a parent domain.
2. **Sender check:** Gmail's `from:` also matches display names, so every message's From address must end
   in `.bank.in` or be one of the issuers' legacy domains (`isBankSender`). Anything else is reported as
   "Not sent from a bank's email address".
3. **Bank name:** taken from the sender first, then from the alert text with UPI IDs removed. More
   specific names are tried first ("State Bank of India" before "Bank of India", "City Union Bank" before
   "Union Bank"). Payments banks need their full name, because "Paytm" or "Airtel" on its own is usually
   the merchant.

Legacy domains (sbicard.com, aexp.com, hdfcbank.net and so on) are the banks' former websites or known
alert senders, from general knowledge. None is confirmed from a real inbox yet except HDFC's
(hdfcbank.net, hdfcbank.bank.in). Confirm the rest against the owner's inbox once the Gmail connector works.

## Banks (RBI, List of Banks in India)
Website domains from Bank Links. Every Indian bank is on `.bank.in`.

**State Bank of India and nationalised banks (12):** State Bank of India (sbi.bank.in), Bank of Baroda
(bankofbaroda.bank.in), Bank of India (bankofindia.bank.in), Bank of Maharashtra (bankofmaharashtra.bank.in),
Canara Bank (canarabank.bank.in), Central Bank of India (centralbank.bank.in), Indian Overseas Bank
(iob.bank.in), Indian Bank (indianbank.bank.in), Punjab National Bank (pnb.bank.in), Union Bank of India
(unionbankonline.bank.in), Punjab & Sind Bank (punjabandsind.bank.in), UCO Bank (uco.bank.in).

**Private sector banks (21):** Axis (axis.bank.in), Bandhan (bandhan.bank.in), CSB (csb.bank.in), City Union
(cityunionbank.bank.in), DCB (dcb.bank.in), Dhanlaxmi (dhan.bank.in), Federal (federal.bank.in), HDFC
(hdfc.bank.in), ICICI (icici.bank.in), IndusInd (indusind.bank.in), IDFC FIRST (idfcfirst.bank.in), Jammu &
Kashmir (jkb.bank.in), Karnataka (karnatakabank.bank.in), Karur Vysya (kvb.bank.in), Kotak Mahindra
(kotak.bank.in), Nainital (nainitalbank.bank.in), RBL (rbl.bank.in), South Indian (southindianbank.bank.in),
Tamilnad Mercantile (tmb.bank.in), YES (yes.bank.in), IDBI (idbi.bank.in).

**Small finance banks (11):** AU (au.bank.in), Capital (capital.bank.in), Equitas (equitas.bank.in), ESAF
(esaf.bank.in), Suryoday (suryoday.bank.in), Ujjivan (ujjivansfb.bank.in), Utkarsh (utkarsh.bank.in), slice,
formerly North East SFB (slice.bank.in), Jana (jana.bank.in), Shivalik (shivalik.bank.in), Unity (unity.bank.in).

**Payments banks (5, plus Paytm):** Airtel (airtelpayments.bank.in), India Post (ippbonline.bank.in), Fino
(fino.bank.in), Jio (jiopayments.bank.in), NSDL (nsdlpayments.bank.in). Paytm Payments Bank
(paytm.bank.in) is still on Bank Links but no longer in List of Banks in India.

**Local area banks (2):** Coastal (coastal.bank.in), Krishna Bhima Samruddhi (kbsbank.bank.in).

**Regional rural banks (28), all on .bank.in:** Andhra Pradesh Grameena (apgb), Assam Gramin (agvb),
Arunachal Pradesh Rural (aprb), Bihar Gramin (bgb), Chhattisgarh Gramin (cgb), Gujarat Gramin (ggb),
Haryana Gramin (shgb), Himachal Pradesh Gramin (hpgb), Jharkhand Gramin (jrgbank), J&K Grameen (jkgrameen),
Karnataka Grameena (karnatakagb), Kerala Grameena (kgb), Maharashtra Gramin (mahagramin), Madhya Pradesh
Gramin (mpgb), Manipur Rural (manipurrural), Meghalaya Rural (meghalayaruralbank), Mizoram Rural (mrb),
Nagaland Rural (nrb), Odisha Grameen (odishabank), Punjab Gramin (pgb), Puducherry Grama (pygb), Rajasthan
Gramin (rgb), Tamil Nadu Grama (tngb), Telangana Grameena (tgb), Tripura Gramin (tripuragramin), Uttar
Pradesh Gramin (upgb), Uttarakhand Gramin (ukgb), West Bengal Gramin (wbgb).

**Foreign banks:** 42 in branch mode, plus 2 wholly owned subsidiaries (DBS Bank India, SBM Bank India).
About half are on `.bank.in` (HSBC hsbc.bank.in, Standard Chartered sc.bank.in, DBS dbs.bank.in, Deutsche,
Barclays, BNP Paribas…). The rest keep global domains (americanexpress.com, citigroup.com, …). Most are
corporate-only. The card-issuing ones are handled below.

Not covered: state and urban co-operative banks (RBI lists them separately; few send email alerts).

## Credit card issuers (RBI card statistics, October 2026)
40 issuers report credit cards outstanding. The total is 12,67,16,195 cards. There is no separate NBFC row:
SBI Card's cards are reported under State Bank of India, and BOBCARD's under Bank of Baroda.

| Group | Issuer (cards outstanding) |
|---|---|
| Public sector | State Bank of India incl. SBI Card (2,34,21,281), Bank of Baroda incl. BOBCARD (36,06,445), Canara (13,27,852), Punjab National (11,27,999), Union Bank of India (5,03,273), Indian Bank (2,65,974), Indian Overseas (2,26,478), Bank of India (1,78,810) |
| Private sector | HDFC (2,74,32,415), ICICI (2,00,75,644), Axis (1,68,35,053), IDFC FIRST (50,69,060), Kotak Mahindra (49,50,606), RBL (47,26,596), YES (31,61,545), IndusInd (29,89,776), Federal (28,73,172), South Indian (3,22,587), J&K (1,90,708), CSB (1,87,443), City Union (70,005), IDBI (54,305), DCB (51,393), Bandhan (33,959), Tamilnad Mercantile (19,519), Dhanlaxmi (13,530), Karur Vysya (8,449) |
| Foreign | American Express (12,75,833), HSBC (10,36,889), SBM Bank India (7,10,523), Standard Chartered (5,27,748), Citibank (2,87,327), DBS Bank India (2,74,355) |
| Small finance | AU (11,98,272), slice (6,97,231), Unity (4,95,226), Utkarsh (3,85,484), Suryoday (63,901), Equitas (31,958), ESAF (7,571) |

Payments banks issue no credit cards. Co-branded and fintech cards (OneCard, Scapia, Jupiter and the like)
are issued by banks in this table (SBM, Federal, BOB, and others), so their alerts come from those banks or
from a fintech domain this list doesn't cover.

## Live check (owner's inbox, 11 Dec 2026)
- A 90-day rescan with the new query listed 479 emails, against 469 with the old six-bank list. One new
  alert, a ₹2,70,000 Bank of India IMPS debit from `hoboiomni@bankofindia.bank.in`, was found that the old
  query never listed; the owner confirmed it. That domain is matched only by the bare `bank.in` term, so
  Gmail's `from:bank.in` does match bank subdomains.
- Real alert senders seen: `alerts@hdfcbank.bank.in`, `alerts@axis.bank.in`, `credit_cards@icici.bank.in`,
  `cards@icici.bank.in`, `creditcardalerts@kotak.bank.in`, `onlinesbicard@sbicard.com`,
  `hoboiomni@bankofindia.bank.in`. `alerts@axis.bank.in` also sends offers, so the parser still filters.
- Marketing senders on bank domains: `services@customer.icici.bank.in`, `services@custcomm.icici.bank.in`,
  `promotional@communications.bankofindia.bank.in`. They send offers, scam-awareness quizzes and advisories,
  never alerts. Two ICICI "balance transfer" offers ("Maximum Transfer Amount: ₹3,00,000") and a scam quiz
  (₹54,938) had parsed as spends. The query now excludes these domains (`MARKETING_DOMAINS`), and
  `isMarketingSender` also rejects `promotional@`, `marketing@`, `offers@` and `newsletter@` addresses.
- Gmail's Promotions tab can't be excluded wholesale: a real Kotak card alert was filed there.

## FAQ
**Why not hardcode every bank's email domain?** The email domain often differs from the website: HDFC's
website is hdfc.bank.in, but its alerts come from hdfcbank.bank.in. RBI's rule gives the reliable part:
anything under `.bank.in` is a bank. So the code trusts the suffix and keeps a short list of older domains.

**Can a scammer send from `.bank.in`?** Not from a domain of their own: registration goes through IDRBT and
is limited to banks. A forged From header that fails SPF/DKIM usually lands in spam, which the Gmail API
search leaves out by default.

**Why are co-operative banks left out?** There are about 1,500 of them, RBI lists them in separate PDFs,
and they rarely send transaction email. They're also on `.bank.in` if they migrated, so `bank.in` still
catches the ones that do.

**How do I add an issuer?** Add a row to `ISSUERS` in `banks.ts` (name, a text pattern, any non-.bank.in
domains), then a test row in `server/test/parsers.test.ts`.
