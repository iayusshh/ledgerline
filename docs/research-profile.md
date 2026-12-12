# Profile accounts, tracked balances and card bill payments

Why the Accounts tab needed the user's own word, and how it is used.

## The problem
Accounts were inferred from alerts: every `accountLast4` became an account. Alerts don't always print the
user's own account. Some print a debit card's digits, some a beneficiary's masked account, and OCR can misread
a digit. So the tab listed accounts the user doesn't have, and the real ones were split across several rows.
Only the user knows which accounts are theirs.

## Decisions (owner, 2026-12-12)
- **Profile sheet** opens from the avatar in the top bar. It lists the user's bank accounts and credit cards:
  bank (picked from the RBI list in `parsers/banks.ts`, so names match what alerts report), last 4 digits,
  and for bank accounts an optional current balance.
- **Profile accounts only.** Once a user registers a bank account, the Accounts tab lists only registered bank
  accounts, and the same holds for cards. An alert belongs to a registered account when its last 4 digits match
  and its bank is the same or unknown. With nothing registered, the tab falls back to the old detection and
  nudges the user to add accounts in Profile.
- **Balance = anchor + tracking.** A typed balance is stored with the time it was saved. The anchor is the newer
  of that and the newest alert that printed "Avl Bal". The shown balance is the anchor plus credits minus debits
  on that account after it. Debits use the full amount: a split doesn't change what left the account.
- **Last bill paid (cards).** Payments to a card are its card-side "payment received" credits. When the bank
  never sends those, they are the bank-side `Card repayment` debits that name the card's digits, name its issuer
  (only when the user has one card from that issuer), or equal the statement's total due. A payment naming another
  card's digits is never counted for this one. Payments count towards the latest bill from the day after its
  statement date, the same window as the cycle. Not both, so one payment never counts twice. The card shows the latest
  statement, what has been paid towards it since the statement date, and the date of the last payment.
- Registered accounts also mark transfers between the user's own accounts as `Self transfer` at import.

## Storage
`User.accounts: [{ kind: 'bank' | 'card', bank, last4, balancePaise, balanceAt }]`, embedded because a user
has a handful of them and they are always read with the user. `PUT /api/profile/accounts` replaces the list.
A balance keeps its anchor time unless its value changes.

## FAQ
- **Why not let the user type any bank name?** Alerts report a bank through the `ISSUERS` table. A free-text
  "HDFC" would never equal "HDFC Bank", and matching would fall back to digits alone.
- **Why does a debit card spend not move the balance?** The alert names the card's digits, not the account's.
  Register the account with the digits its alerts print; the next alert that prints "Avl Bal" re-anchors it.
- **What about alerts with a date but no time?** An email alert takes the email's send time when it was sent that
  same IST day, so it orders correctly against a typed balance. Pasted alerts stay at IST midnight: one dated the
  day the balance was typed and imported after it is counted, one imported before it is taken as already in the
  typed figure.
- **Can a bill paid to a registered card be a self transfer?** No: only registered bank accounts' digits mark a
  transfer as your own.
- **What if an alert prints a balance older than the typed one?** The newer of the two wins, so a typed
  balance isn't overwritten by an old import.
- **Two cards from the same bank, paid from another bank?** A payment named only by the issuer counts for neither.
  Card-side credits, the card's digits in the payee name, or an exact amount-due match still place it.
