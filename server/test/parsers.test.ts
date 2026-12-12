import { describe, expect, it } from 'vitest';
import { extractBank, isPlaceholderMerchant, parseAlert, type ParsedAlert } from '../src/parsers/extract.ts';
import { isBankSender, isMarketingSender } from '../src/parsers/banks.ts';
import { splitPaste } from '../src/parsers/sources.ts';
import { parseStatement } from '../src/parsers/statements.ts';
import { isOwnName } from '../src/services/categorize.ts';

// Templates collected in docs/research-ingestion.md. [V] = wording taken from open-source parser fixtures
// of real alerts, [R] = reconstructed and unverified. Personal data replaced with placeholders.
// `at` is the expected local time in IST.

type Expect = Partial<Omit<ParsedAlert, 'occurredAt'>> & { at?: string };

const FIXTURES: [string, string, Expect][] = [
  ['outgoing NEFT "payment credited to the beneficiary" [R]',
    'Dear Customer, your NEFT payment of Rs 25,000.00 has been credited to the beneficiary account. Your A/c XX1234 was debited on 05-12-26.',
    { amountPaise: 2500000, direction: 'debit' }],
  // [I] = wording from the owner's inbox, Dec 2026, name/account/VPA replaced
  ['HDFC UPI credit, "Sender: NAME (VPA: **id)" [I]',
    "Dear Customer, Greetings from HDFC Bank! We're writing to inform you that Rs.902.00 has been successfully credited to your HDFC Bank account ending in 1234. Transaction Details: a. Date: 04-12-26 b. Sender: PRIYA SHARMA (VPA: **priya@ptyes) c. UPI Reference No.: 222020667207 Need Help?",
    { amountPaise: 90200, direction: 'credit', merchant: 'Priya Sharma', accountLast4: '1234', utr: '222020667207', at: '2026-12-04 00:00' }],
  ['HDFC UPI debit to a masked VPA [I]',
    'Dear Customer, Greetings from HDFC Bank! Rs.469.00 is debited from your account ending 1234 towards VPA **priya@ptyes (PRIYA SHARMA) on 05-11-26. UPI transaction reference no.: 219775967945.',
    { amountPaise: 46900, direction: 'debit', merchant: 'Priya Sharma', utr: '219775967945', at: '2026-11-05 00:00' }],
  // HDFC
  ['HDFC UPI debit, new wording [V]',
    'Rs.1902.00 is debited from your account ending 1234 towards VPA ramesh.k@ibl (RAMESH KUMAR) on 13-10-26. Your UPI transaction reference number is 529812345678.',
    { amountPaise: 190200, direction: 'debit', mode: 'upi', merchant: 'Ramesh Kumar', accountLast4: '1234', utr: '529812345678', at: '2026-10-13 00:00' }],
  ['HDFC UPI debit, old wording',
    'Dear Customer, Rs.645.00 has been debited from account **1234 to VPA swiggy@icici SWIGGY on 03-10-26. Your UPI transaction reference number is 527612345678.',
    { amountPaise: 64500, direction: 'debit', mode: 'upi', merchant: 'Swiggy', accountLast4: '1234', utr: '527612345678' }],
  ['HDFC UPI credit [R]',
    'Dear Customer, Rs.500.00 is successfully credited to your account **1234 by VPA priya@okaxis PRIYA SHARMA on 10-12-26. Your UPI transaction reference number is 434500011122.',
    { amountPaise: 50000, direction: 'credit', mode: 'upi', merchant: 'Priya Sharma', utr: '434500011122' }],
  ['HDFC credit card, new wording [V]',
    'Dear Customer, Rs. 316.00 has been debited from your HDFC Bank Credit Card ending 1234 towards Swiggy on 17 Oct, 2026 at 17:41:29.',
    { amountPaise: 31600, direction: 'debit', mode: 'credit_card', merchant: 'Swiggy', accountLast4: '1234', bank: 'HDFC Bank', at: '2026-10-17 17:41' }],
  ['HDFC card, old wording [V]',
    'Thank you for using your HDFC Bank Card XX1234 for Rs. 649.0 at NETFLIX on 18-10-2026 00:33:30. Authorization code:- 012345',
    { amountPaise: 64900, direction: 'debit', merchant: 'Netflix', accountLast4: '1234', at: '2026-10-18 00:33' }],
  ['HDFC NEFT credit [V]',
    'Update! INR 1.00 deposited in HDFC Bank A/c XX1234 on 30-MAR-26 for NEFT Cr-CITI0100000-ACME CORP-RAHUL-CITIN99999999999.Avl bal INR 8.00.',
    { amountPaise: 100, direction: 'credit', mode: 'neft', merchant: 'Acme Corp', accountLast4: '1234', utr: null, at: '2026-03-30 00:00' }],

  // ICICI
  ['ICICI UPI debit with payee "credited" [V]',
    'ICICI Bank Acct XX123 debited for Rs 180.00 on 10-Nov-25; ANITA DESAI credited. UPI:531412345678. Call 18002662 for dispute. SMS BLOCK 123 to 9215676766. 06:33 PM',
    { amountPaise: 18000, direction: 'debit', mode: 'upi', merchant: 'Anita Desai', accountLast4: '123', utr: '531412345678', at: '2025-11-10 18:33' }],
  ['ICICI credit card email [V]',
    'Your ICICI Bank Credit Card XX1234 has been used for a transaction of INR 37,152.00 on Oct 14, 2026 at 06:52:42. Info: CROMA RETAIL. The Available Credit Limit on your card is INR 1,20,000.00.',
    { amountPaise: 3715200, direction: 'debit', mode: 'credit_card', merchant: 'Croma Retail', at: '2026-10-14 06:52' }],
  ['ICICI card SMS, merchant after date [V]',
    'INR 500.00 spent using ICICI Bank Card XX1234 on 06-Sep-25 on Swiggy. Avl Limit: INR 1,50,000.00.',
    { amountPaise: 50000, direction: 'debit', merchant: 'Swiggy', accountLast4: '1234' }],
  ['ICICI NEFT credit, balance after [V]',
    'ICICI Bank Account XX316 credited:Rs. 6,000.00 on 24-Jun-26. Info NEFT-FDRLM1000000001-MEERA NAIR. Available Balance is Rs. 16,000.00.',
    { amountPaise: 600000, direction: 'credit', mode: 'neft', merchant: 'Meera Nair', accountLast4: '316' }],
  ['ICICI ATM withdrawal [V]',
    'ICICI Bank Acc XX904 debited Rs. 10,000.00 on 20-Jan-26 NFS*CASH WDL*. Avb Bal Rs. 3,900.00.',
    { amountPaise: 1000000, direction: 'debit', mode: 'atm', merchant: 'ATM withdrawal', accountLast4: '904' }],

  // SBI
  ['SBI UPI debit, no currency symbol',
    'Dear UPI user A/C X1234 debited by 450.0 on date 02Dec26 trf to SWIGGY Refno 534212345678.',
    { amountPaise: 45000, direction: 'debit', mode: 'upi', merchant: 'Swiggy', accountLast4: '1234', utr: '534212345678', at: '2026-12-02 00:00' }],
  ['SBI debit card [V]',
    'Dear Customer, transaction number 1234 for Rs.383.00 by SBI Debit Card 1234 done at DMART AVENUE on 13Sep25 at 21:38:26. Your updated available balance is Rs.5,000.00.',
    { amountPaise: 38300, direction: 'debit', mode: 'debit_card', merchant: 'Dmart Avenue', accountLast4: '1234', bank: 'SBI', at: '2025-09-13 21:38' }],
  ['SBI Card spend [V]',
    'Rs.259.00 spent on your SBI Credit Card ending with 1234 at ZOMATO on 15Jan26.',
    { amountPaise: 25900, direction: 'debit', mode: 'credit_card', merchant: 'Zomato', accountLast4: '1234' }],
  ['SBI transfer credit',
    'Dear Customer, Your A/C XXXXX1234 Credited INR 85,000.00 on 01/10/26 -Deposit by transfer from ACME TECHNOLOGIES. Avl Bal INR 3,77,400.00-SBI',
    { amountPaise: 8500000, direction: 'credit', merchant: 'Acme Technologies', accountLast4: '1234', at: '2026-10-01 00:00' }],
  ['SBI NACH debit, long account mask [V]',
    'Dear Customer, Your A/C XXXXX713851 has a debit by NACH of Rs 2000.00 on 26/10/26. Avl Bal Rs 10.00',
    { amountPaise: 200000, direction: 'debit', accountLast4: '3851' }],
  ['SBI Card SMS in Unicode "math sans" letters [V]',
    'Rs.259.00 𝗌𝗉𝖾𝗇𝗍 on your SBI Credit Card ending with 1234 at ZOMATO on 15Jan26.',
    { amountPaise: 25900, direction: 'debit', merchant: 'Zomato' }],

  // Axis
  ['Axis UPI debit',
    'INR 649.00 debited from A/c no. XX1234 on 04-10-2026 at 18:22:01 IST. Info- UPI/P2M/534412345678/ZOMATO.',
    { amountPaise: 64900, direction: 'debit', mode: 'upi', merchant: 'Zomato', utr: '534412345678', at: '2026-10-04 18:22' }],
  ['Axis credit card email with subject [V]',
    'INR 81.8 spent on credit card no. XX1234\nTransaction Amount: INR 81.8\nMerchant Name: BLINKIT\nAxis Bank Credit Card No. XX1234',
    { amountPaise: 8180, direction: 'debit', mode: 'credit_card', merchant: 'Blinkit', accountLast4: '1234', bank: 'Axis Bank' }],

  // Kotak
  ['Kotak UPI debit to a QR merchant [V]',
    'Sent Rs.15.00 from Kotak Bank AC X1234 to paytmqr2810050501@paytm on 14-10-25.UPI Ref 534512345678.',
    { amountPaise: 1500, direction: 'debit', mode: 'upi', merchant: 'paytmqr2810050501@paytm', accountLast4: '1234', utr: '534512345678', bank: 'Kotak Bank' }],
  ['Kotak UPI credit [V]',
    'Received Rs.250.00 in your Kotak Bank AC X1234 from rohit@oksbi on 14-10-25.UPI Ref 534512345679.',
    { amountPaise: 25000, direction: 'credit', mode: 'upi', merchant: 'Rohit', utr: '534512345679' }],

  // IDFC FIRST
  ['IDFC UPI debit [V]',
    'Your A/c XX1234 debited by Rs. 1,172.06 on 15/01/26; REDBUS credited. RRN 534612345678. Available balance Rs. 9,134.15.',
    { amountPaise: 117206, direction: 'debit', merchant: 'Redbus', utr: '534612345678', accountLast4: '1234' }],
  ['IDFC NEFT credit, NEFT ref is not a UTR [V]',
    'Your A/C XXXXXXX1234 has been credited with INR 32,729.33 on 21-10-2026 17:02:09 vide NEFT payment reference CMS1000000000001 received from GLOBEX LTD . New balance is INR 500,000.00CR',
    { amountPaise: 3272933, direction: 'credit', mode: 'neft', merchant: 'Globex Ltd', utr: null, at: '2026-10-21 17:02' }],

  // SMS, documented wording from docs/research-v2.md "SMS" [R]. Pasted SMS have no sender.
  ['HDFC UPI SMS "Sent Rs. From A/C To NAME On" [R]',
    'Sent Rs.412.00 From HDFC Bank A/C *1234 To SWIGGY On 08/12/26 Ref 434512345678',
    { amountPaise: 41200, direction: 'debit', mode: 'upi', merchant: 'Swiggy', accountLast4: '1234', utr: '434512345678', bank: 'HDFC Bank', at: '2026-12-08 00:00' }],
  ['ICICI UPI SMS "; NAME credited" [R]',
    'ICICI Bank Acct XX583 debited for Rs 1,240.00 on 04-Dec-26; BIGBASKET credited. UPI:433212345678',
    { amountPaise: 124000, direction: 'debit', mode: 'upi', merchant: 'Bigbasket', accountLast4: '583', utr: '433212345678', bank: 'ICICI Bank', at: '2026-12-04 00:00' }],
  ['SBI UPI SMS without "UPI" or a currency [R]',
    'A/C X1234 debited by 412.0 on date 10Dec26 trf to SWIGGY Refno 434512345678',
    { amountPaise: 41200, direction: 'debit', mode: 'upi', merchant: 'Swiggy', accountLast4: '1234', utr: '434512345678', at: '2026-12-10 00:00' }],
  ['Axis UPI SMS "UPI/P2M/ref/NAME" [R]',
    'INR 649.00 debited A/c no. XX1234 05-12-26 UPI/P2M/433112345678/NETFLIX',
    { amountPaise: 64900, direction: 'debit', mode: 'upi', merchant: 'Netflix', accountLast4: '1234', utr: '433112345678', at: '2026-12-05 00:00' }],
  ['Kotak UPI SMS to a VPA [R]',
    'Sent Rs.250.00 from Kotak Bank AC X1234 to uber@ybl on 06-12-26.UPI Ref 433012345678',
    { amountPaise: 25000, direction: 'debit', mode: 'upi', merchant: 'Uber', accountLast4: '1234', utr: '433012345678', bank: 'Kotak Bank', at: '2026-12-06 00:00' }],
  ['card SMS "spent on Bank Card" is a credit card [R]',
    'Rs.2199.00 spent on HDFC Bank Card x9876 at AMAZON on 2026-12-07',
    { amountPaise: 219900, direction: 'debit', mode: 'credit_card', merchant: 'Amazon', accountLast4: '9876', utr: null, bank: 'HDFC Bank', at: '2026-12-07 00:00' }],

  // Promo and safety footers after the payment sentence don't make it a promotion (owner's inbox, 2026) [V]
  ['HDFC card alert with a SmartEMI tip in the footer [V]',
    'Rs.222.00 debited via Credit Card **1234\nDear Customer,\nGreetings from HDFC Bank!\nRs.222.00 is debited from your HDFC Bank Credit Card ending 1234 towards PYU*Swiggy Food on 11 Apr, 2026 at 21:32:13.\nIf you did not authorize this transaction, please report it immediately.\nSmart Spend Tip: All your recent HDFC Bank Credit Card spends may be eligible for conversion into SmartEMI, allowing you to pay in smaller monthly amounts.',
    { amountPaise: 22200, direction: 'debit', mode: 'credit_card', accountLast4: '1234', at: '2026-04-11 21:32' }],
  ['Kotak card alert with an EMI offer in the footer [V]',
    'Kotak Bank Credit Card Transaction Alert\nDear Customer,\nA Transaction of INR 427 has been done on your Kotak Bank Credit Card No.xx1234 at X CORP. PAID FEATURES on 21-Feb-2026. The available Credit Limit in your Card Account is Rs.25973.00.\nYou can convert your Credit Card transactions of Rs.2500 or above into easy EMIs of 3/6/9/12/24/36 and 48 months.\nTo convert your transaction into EMI\nSMS EMI to 5676788.',
    { amountPaise: 42700, direction: 'debit', mode: 'credit_card', accountLast4: '1234', at: '2026-02-21 00:00' }],
  ['Kotak card alert: "has been done on", and "Credit Limit" is not a credit [V]',
    'Kotak Bank Credit Card Transaction Alert\nDear Customer,\nA Transaction of INR 299 has been done on your Kotak Bank Credit Card No.xx1234 at YOUTUBEGOOGLE on 14-Feb-2026. The available Credit Limit in your Card Account is Rs.26400.00.',
    { amountPaise: 29900, direction: 'debit', mode: 'credit_card', merchant: 'Youtubegoogle', at: '2026-02-14 00:00' }],
  ['refund of a transaction "done on" a date is a credit',
    'Dear Customer, the amount of Rs.300.00 for the transaction done on 01-12-2026 has been refunded to your A/c XX1234.',
    { amountPaise: 30000, direction: 'credit', accountLast4: '1234' }],
  ['IMPS "done on" a date, credited',
    'IMPS of Rs.5,000.00 done on 05-12-2026 is credited to your account XX1234 from RAHUL.',
    { amountPaise: 500000, direction: 'credit' }],
  ['Axis forex outward remittance in USD [V]',
    'Axis Bank Forex Services : 0000RI00000000 - Outward Remittance\nUntitled Document\n01-09-2026\nDear Customer,\nThank you for choosing Axis Bank for your outward remittance transaction of USD 22.43.\nPlease find a copy of the SWIFT message pertaining to this transaction.',
    { amountPaise: 0, foreignCurrency: 'USD', foreignAmountMinor: 2243, direction: 'debit', merchant: 'Outward remittance', at: '2026-09-01 00:00' }],

  // Foreign-currency card spends: the parser keeps the original; ingest converts it to rupees [R]
  ['USD card spend [R]',
    'USD 12.99 spent on your HDFC Bank Credit Card XX1234 at NETFLIX.COM on 05-12-26.',
    { amountPaise: 0, foreignCurrency: 'USD', foreignAmountMinor: 1299, direction: 'debit', mode: 'credit_card', merchant: 'Netflix.Com', accountLast4: '1234', at: '2026-12-05 00:00' }],
  ['"Transaction of USD … using Credit Card" [R]',
    'Transaction of USD 25.00 using Credit Card XX1234 at AMAZON WEB SERVICES on 06-12-26. Avl Limit: INR 1,20,000.00',
    { amountPaise: 0, foreignCurrency: 'USD', foreignAmountMinor: 2500, direction: 'debit', mode: 'credit_card', merchant: 'Amazon Web Services', accountLast4: '1234', balancePaise: null }],
  ['EUR card spend [R]',
    'EUR 1,040.50 spent on ICICI Bank Card XX1234 on 07-Dec-26 on BOOKING.COM.',
    { foreignCurrency: 'EUR', foreignAmountMinor: 104050, direction: 'debit', mode: 'credit_card', merchant: 'Booking.Com' }],
  ['GBP card spend [R]',
    'GBP 8.40 spent on your SBI Credit Card ending with 1234 at TFL TRAVEL on 07Dec26.',
    { foreignCurrency: 'GBP', foreignAmountMinor: 840, merchant: 'Tfl Travel' }],
  ['AED card spend [R]',
    'Transaction of AED 150.00 using Credit Card XX1234 at DUBAI MALL on 08-12-26.',
    { foreignCurrency: 'AED', foreignAmountMinor: 15000, merchant: 'Dubai Mall' }],
  ['SGD card spend [R]',
    'SGD 42.10 spent on your Axis Bank Credit Card XX1234 at GRAB on 09-12-26.',
    { foreignCurrency: 'SGD', foreignAmountMinor: 4210, merchant: 'Grab' }],
  ['JPY has no minor unit [R]',
    'JPY 1,200 spent on your HDFC Bank Credit Card XX1234 at LAWSON on 10-12-26.',
    { foreignCurrency: 'JPY', foreignAmountMinor: 1200 }],
  ['rupees win over a foreign amount in the same alert [R]',
    'INR 2,163.45 spent on your HDFC Bank Credit Card XX1234 at NETFLIX.COM on 05-12-26 (USD 25.00).',
    { amountPaise: 216345, foreignCurrency: null, foreignAmountMinor: null }],

  ['full month names in the date [R]',
    'Rs.1,250.00 spent on your Axis Bank Credit Card XX1234 at CROMA on 14 November 2026.',
    { amountPaise: 125000, merchant: 'Croma', at: '2026-11-14 00:00' }],

  // UPI app receipts (OCR text)
  ['GPay receipt [R]',
    'To Swiggy\n₹412\nCompleted\n10 Dec 2026, 8:32 pm\nHDFC Bank 1234\nUPI transaction ID\n434512345678\nTo: Swiggy\nGoogle Pay • swiggy@icici\nGoogle transaction ID\nCICAgKDj7aXfTQ',
    { amountPaise: 41200, direction: 'debit', mode: 'upi', merchant: 'Swiggy', accountLast4: '1234', utr: '434512345678', at: '2026-12-10 20:32' }],
  ['PhonePe receipt: app transaction ID is not the UTR [R]',
    'Transaction Successful\n04:05 pm on 10 Dec 2026\nPaid to\nAirtel Prepaid\n₹299\nairtelpredirect@airtel\nTransfer Details\nTransaction ID\nT2612101605123456789\nDebited from\nXXXXXX1234\n₹299\nUTR: 534712345678',
    { amountPaise: 29900, direction: 'debit', mode: 'upi', merchant: 'Airtel Prepaid', accountLast4: '1234', utr: '534712345678', at: '2026-12-10 16:05' }],
  ['Paytm receipt [R]',
    'Paid Successfully\n₹500\nTo: Sharma Kirana Store\nUPI ID: sharmakirana@ptys\nFrom: Asha\nHDFC Bank - 1234\nUPI Ref No: 534812345678\n10 Dec 2026, 04:05 PM',
    { amountPaise: 50000, direction: 'debit', mode: 'upi', merchant: 'Sharma Kirana Store', accountLast4: '1234', utr: '534812345678', at: '2026-12-10 16:05' }],
  ['Paytm "Sent Successfully", real OCR: ₹ dropped, badge read as "I" [V]',
    '< Sent Successfully Share Help\nAmount\n1,00,000\nRupees One Lakh Only\n£s1 Money Transfer Edit\nTo\nRiya Sen I\nUPI ID: ******1234@ptsbi on PAYTIM\nFrom\nMr Asha Rao -~\nUPI ID: asha@ptyes\nIndian Bank - 1234 ©\nPaid at 01:49 PM, 10 Dec 2026\nUPI Ref No: 534912345678 Copy\nPayment Details Vv\nView Payment Location\nEy\nPaytm | ~: LJP | ~/ YES BANK',
    { amountPaise: 10000000, direction: 'debit', mode: 'upi', merchant: 'Riya Sen', accountLast4: '1234', utr: '534912345678', at: '2026-12-10 13:49' }],
  ['amount in words in boilerplate does not replace the digits [R]',
    'Rs 500.00 debited from A/c XX1234 on 05-12-26 to VPA shop@ybl. UPI transactions are limited to Rupees One Lakh Only per day.',
    { amountPaise: 50000 }],
  ['amount in words in a cash-limit note does not replace the digits [R]',
    'Rs. 1,200 debited from A/c XX1234 on 05-12-26 to VPA shop@ybl. Note: cash withdrawals above Rs. Ten Thousand only need an OTP.',
    { amountPaise: 120000 }],
  ['UPI SMS ending the sentence right after the VPA [R]',
    'Rs.1,500.00 debited from A/c XX9517 on 11-12-26 to VPA zomato@ybl. UPI Ref 534999912345. Avl Bal Rs.48,200.00 -Indian Bank',
    { amountPaise: 150000, merchant: 'Zomato', accountLast4: '9517', balancePaise: 4820000, bank: 'Indian Bank' }],
  // Same receipt OCR'd at 1179px wide (an iPhone screenshot): "₹" read as "2", avatar initials kept on the name line
  ['Paytm "Sent Successfully", real OCR: ₹ read as 2, amount in words wins, avatar initials [V]',
    '< Sent Successfully Share Help\nAmount\n21,00,000 &\nRupees One Lakh Only\n£s2 Money Transfer Edit\nTo\nRiya Sen RS\nUPI ID: ******1234@ptsbi on PayY\'m\nFrom\nMr Asha Rao ry\nUPI ID: asha@ptyes\nIndian Bank - 1234 ©\nPaid at 01:49 PM, 10 Dec 2026\nUPI Ref No: 534912345678 Copy',
    { amountPaise: 10000000, merchant: 'Riya Sen', utr: '534912345678' }],
  ['Paytm at 828px: badge read as "{2 -" after the name [V]',
    'Sent Successfully\nAmount\n21,23,450.50 &\nRupees One Lakh Twenty Three Thousand Four Hundred Fifty and Fifty Paise Only\nTo\nRiya Sen {2 -\nUPI ID: ******1234@ptsbi on PAYTM\nIndian Bank - 1234 ©\nUPI Ref No: 534912345678 Copy',
    { amountPaise: 12345050, merchant: 'Riya Sen' }],
];

const NOT_PAYMENTS: [string, string][] = [
  ['card balance-transfer offer [I]', 'Transfer your balance and pay smarter, limited time offer! Move your outstanding balance to an ICICI Bank Credit Card. Offer details: Minimum Outstanding Amount: ₹15,000. Maximum Transfer Amount: ₹3,00,000.'],
  ['fraud awareness mail', 'Beware of fraudsters! Customers lost Rs 54,938 after sharing card details. Never share your OTP. Your A/c XX1234 is safe.'],
  ['OTP', 'OTP for the transaction of INR 2,000.00 at AMAZON on your HDFC Bank Credit Card is 482913. Do not share it with anyone.'],
  ['e-mandate reminder', 'Your e-mandate: Rs.649.00 will be debited from your account on 15-12-26 towards NETFLIX.'],
  ['declined', 'Transaction of Rs.5,000.00 on your ICICI Bank Credit Card XX1234 has been declined due to incorrect PIN.'],
  ['EMI promotion', 'Convert Rs.3619 spent on your HDFC Bank Credit Card into SmartEMI at low interest.'],
  ['declined, with a SmartEMI footer', 'Transaction of Rs.1,200.00 on your Axis Bank Credit Card XX1234 has been declined. Convert big spends into EMI with SmartEMI.'],
  ['EMI promotion that says "EMIs" (ICICI) [V]', 'Make big spends easier, convert them into EMIs!\nDid you know? Rs 54,938 was debited from a customer\'s account in one scam.\nStay alert to fraudsters.'],
  // Audit, 2026-12-12: promotions with a direction word, and no card, account, reference or date
  ['spend-then-EMI promo', 'You spent Rs 12,000 last month. Convert it into SmartEMI.'],
  ['cashback promo', 'Get ₹500 cashback on your HDFC Bank Credit Card. Offer details: spend Rs 5,000 by 31 Dec.'],
  ['pre-approved loan promo', 'Get up to Rs. 5,00,000 credited to your account in 10 seconds.\nLimited-time offer. Offer details at hdfcbank.com'],
  ['HTML promo, one phrase per line', 'Your Credit Card offer\nGet\n₹500 cashback\non your first UPI transaction\nLimited-time offer\nOffer details: T&C apply'],
  ['amount in the subject, promo in the body', 'Rs.15,000 spent on Amazon? Pay in EMIs\nDear Customer,\nConvert your recent spends into SmartEMI. Limited-time offer.'],
  ['LRS remittance advert', 'Send money abroad with Axis Bank\nDear Customer,\nMake an outward remittance of up to USD 2,50,000 per financial year under LRS.'],
  ['inward remittance promo', 'Receive inward remittance of upto USD 10,000 free. Limited time offer.'],
  ['EMI offer naming the amount first', 'Rs.5,000 spent at Croma? Convert your purchase into SmartEMI today.'],
  ['no amount', 'Your HDFC Bank NetBanking password was changed successfully.'],
];

const toIst = (d: Date) => new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 16).replace('T', ' ');

describe('parseAlert: real-world templates', () => {
  it.each(FIXTURES)('%s', (_name, text, { at, ...fields }) => {
    const result = parseAlert(text);
    expect(result.ok, result.ok ? '' : result.reason).toBe(true);
    if (!result.ok) return;
    expect(result.alert).toMatchObject(fields);
    if (at) expect(toIst(result.alert.occurredAt!)).toBe(at);
  });

  it.each(FIXTURES)('%s is not read as a card statement', (_name, text) => {
    for (const subject of ['', 'Alert: Transaction on your Credit Card', 'You have done a UPI txn. Check details!']) {
      expect(parseStatement(`${subject}\n${text}`, 'alerts@hdfcbank.bank.in', subject, [])).toBeNull();
    }
  });

  it.each(NOT_PAYMENTS)('rejects %s', (_name, text) => {
    expect(parseAlert(text).ok).toBe(false);
  });

  it('ignores "Avl Bal" when it comes before the transaction amount', () => {
    const r = parseAlert('Available balance in A/c XX1234 is INR 12,000.00. INR 500.00 debited on 10-12-26 towards NAMMA METRO.');
    expect(r.ok && r.alert.amountPaise).toBe(50000);
  });

  it.each([
    ['HDFC NEFT credit', 'Update! INR 1.00 deposited in HDFC Bank A/c XX1234 on 30-MAR-26 for NEFT Cr-CITI0100000-ACME CORP-RAHUL-CITIN99999999999.Avl bal INR 8.00.', 800],
    ['ICICI NEFT credit', 'ICICI Bank Account XX316 credited:Rs. 6,000.00 on 24-Jun-26. Info NEFT-FDRLM1000000001-MEERA NAIR. Available Balance is Rs. 16,000.00.', 1600000],
    ['ICICI ATM', 'ICICI Bank Acc XX904 debited Rs. 10,000.00 on 20-Jan-26 NFS*CASH WDL*. Avb Bal Rs. 3,900.00.', 390000],
    ['SBI debit card', 'Dear Customer, transaction number 1234 for Rs.383.00 by SBI Debit Card 1234 done at DMART AVENUE on 13Sep25 at 21:38:26. Your updated available balance is Rs.5,000.00.', 500000],
    ['SBI transfer', 'Dear Customer, Your A/C XXXXX1234 Credited INR 85,000.00 on 01/10/26 -Deposit by transfer from ACME TECHNOLOGIES. Avl Bal INR 3,77,400.00-SBI', 37740000],
    ['IDFC UPI', 'Your A/c XX1234 debited by Rs. 1,172.06 on 15/01/26; REDBUS credited. RRN 534612345678. Available balance Rs. 9,134.15.', 913415],
    ['IDFC NEFT, "New balance … CR"', 'Your A/C XXXXXXX1234 has been credited with INR 32,729.33 on 21-10-2026 17:02:09 vide NEFT payment reference CMS1000000000001 received from GLOBEX LTD . New balance is INR 500,000.00CR', 50000000],
    ['SBI, bare amount then balance', 'Dear UPI user A/C X1234 debited by 450.0 on date 02Dec26 trf to SWIGGY Refno 534212345678. Avl Bal Rs 1,550.00', 155000],
    ['ICICI card email: credit limit is not a balance', 'Your ICICI Bank Credit Card XX1234 has been used for a transaction of INR 37,152.00 on Oct 14, 2026 at 06:52:42. Info: CROMA RETAIL. The Available Credit Limit on your card is INR 1,20,000.00.', null],
    ['ICICI card SMS: Avl Limit is not a balance', 'INR 500.00 spent using ICICI Bank Card XX1234 on 06-Sep-25 on Swiggy. Avl Limit: INR 1,50,000.00.', null],
    ['balance printed before the transaction', 'Available balance in A/c XX1234 is INR 12,000.00. INR 500.00 debited on 10-12-26 towards NAMMA METRO.', null],
    ['card outstanding is not a balance', 'Rs.259.00 spent on your SBI Credit Card ending with 1234 at ZOMATO on 15Jan26. Total outstanding balance is Rs 5,259.00.', null],
    ['no balance', 'Rs.259.00 spent on your SBI Credit Card ending with 1234 at ZOMATO on 15Jan26.', null],
  ])('balance after the transaction: %s', (_name, text, balancePaise) => {
    const r = parseAlert(text);
    expect(r.ok && r.alert.balancePaise).toBe(balancePaise);
  });

  it('never takes a payee name from boilerplate sentences', () => {
    for (const text of [
      'We wish to inform you that Rs 7,817.97 has been debited from your A/c no. XX5821 on 11-10-26.',
      'Rs 621.00 credited to your account XX1234 on 03-10-26. The information set out herein is entirely at your own risk.',
      'Payment of Rs 5,000.00 has been received on your ICICI Bank Credit Card XX0042 from using ICICI Bank iMobile on 03-10-26.',
      'Rs 2,100.00 credited to your account XX1234 on 03-10-26 to continue availing insurance benefits.',
    ]) {
      const r = parseAlert(text);
      expect(r.ok && r.alert.merchant).toBeNull();
    }
  });

  it("reads the other side's masked account, not the user's own", () => {
    const debit = parseAlert('Rs 8000.00 debited from A/c XX5821 on 27-09-26 and credited to A/c XX1234 via IMPS. Ref 627012345678.');
    expect(debit.ok && [debit.alert.accountLast4, debit.alert.counterpartyLast4]).toEqual(['5821', '1234']);
    const credit = parseAlert('Rs 8000.00 credited to your A/c XX1234 on 27-09-26 from A/c XX5821 via IMPS.');
    expect(credit.ok && credit.alert.counterpartyLast4).toBe('5821');
  });

  it('does not take the bank from the merchant\'s UPI handle', () => {
    const r = parseAlert('Rs.412.00 has been debited from account **1234 to VPA swiggy@icici SWIGGY on 10-12-26. UPI ref 434512345678.', 'HDFC Bank InstaAlerts <alerts@hdfcbank.bank.in>');
    expect(r.ok && r.alert.bank).toBe('HDFC Bank');
  });
});

const SMS = [
  'Sent Rs.412.00 From HDFC Bank A/C *1234 To SWIGGY On 08/12/26 Ref 434512345678',
  'ICICI Bank Acct XX583 debited for Rs 1,240.00 on 04-Dec-26; BIGBASKET credited. UPI:433212345678',
  'A/C X1234 debited by 412.0 on date 10Dec26 trf to SWIGGY Refno 434512345678',
  'INR 649.00 debited A/c no. XX1234 05-12-26 UPI/P2M/433112345678/NETFLIX',
  'Sent Rs.250.00 from Kotak Bank AC X1234 to uber@ybl on 06-12-26.UPI Ref 433012345678',
  'Rs.2199.00 spent on HDFC Bank Card x9876 at AMAZON on 2026-12-07',
];

describe('splitting a paste into alerts', () => {
  it('splits SMS pasted one per line', () => {
    expect(splitPaste(SMS.join('\n'))).toEqual(SMS);
  });

  it('splits a foreign-currency SMS among rupee ones', () => {
    const usd = 'USD 12.99 spent on your HDFC Bank Credit Card XX9876 at NETFLIX.COM on 05-12-26.';
    expect(splitPaste([SMS[0], usd, SMS[1]].join('\n'))).toEqual([SMS[0], usd, SMS[1]]);
  });

  it('splits SMS with blank lines between them', () => {
    expect(splitPaste(SMS.slice(0, 3).join('\n\n'))).toEqual(SMS.slice(0, 3));
  });

  it('keeps an email whose lines are parts of one alert together', () => {
    const axis = 'INR 81.8 spent on credit card no. XX1234\nTransaction Amount: INR 81.8\nMerchant Name: BLINKIT\nAxis Bank Credit Card No. XX1234';
    const hdfc = 'Dear Customer,\nRs.412.00 has been debited from account **1234 to VPA swiggy@icici SWIGGY on 10-12-26.\nYour UPI transaction reference number is 434512345678.\nWarm Regards, HDFC Bank';
    expect(splitPaste(axis)).toEqual([axis]);
    expect(splitPaste(hdfc)).toEqual([hdfc]);
  });

  it('still splits on a line of dashes', () => {
    expect(splitPaste(`${SMS[0]}\n---\n${SMS[1]}`)).toEqual([SMS[0], SMS[1]]);
  });
});

describe('banks and card issuers (RBI lists, docs/research-banks.md)', () => {
  it.each([
    ['HDFC Bank InstaAlerts <alerts@hdfcbank.bank.in>', true],
    ['alerts@tgb.bank.in', true], // a regional rural bank: any .bank.in domain is a bank
    ['SBI Card <onlinestatements@sbicard.com>', true],
    ['American Express <AmericanExpress@welcome.aexp.com>', true],
    ['HDFC Bank Rewards <offers@hdfc-rewards.example>', false],
    ['someone@bank.in.example.com', false],
    ['', false],
  ])('sender %s is a bank: %s', (from, expected) => {
    expect(isBankSender(from)).toBe(expected);
  });

  it.each([
    ['ICICI Bank <services@customer.icici.bank.in>', true],
    ['ICICI Bank <services@custcomm.icici.bank.in>', true],
    ['promotional@communications.bankofindia.bank.in', true],
    // marketing addresses seen in the owner's 12-month scan: offers, loans, safety notices, never alerts
    ['ICICI Bank <customercare@custcomm.icicibank.com>', true],
    ['ICICI Bank <customer.care@customercomm.icicibank.com>', true],
    ['HDFC Bank <emailers@mailers.hdfcbank.bank.in>', true],
    ['HDFC Bank <emailers@mailers.hdfcbank.net>', true],
    ['HDFC Bank <info@updates.hdfcbank.bank.in>', true],
    ['Axis Bank <info@digital.axisbankmail.bank.in>', true],
    ['HDFC Bank InstaAlerts <alerts@hdfcbank.bank.in>', false],
    // real alert senders from the owner's inbox
    ['ICICI Bank <credit_cards@icici.bank.in>', false],
    ['Kotak Bank <creditcardalerts@kotak.bank.in>', false],
    ['hoboiomni@bankofindia.bank.in', false],
    ['SBI Card <onlinesbicard@sbicard.com>', false],
  ])('sender %s is marketing: %s', (from, expected) => {
    expect(isMarketingSender(from)).toBe(expected);
  });

  it.each([
    ['', 'Your Bank of India Debit Card XX1234 was used for Rs 500.00', 'Bank of India'],
    ['', 'Rs 500.00 debited from your State Bank of India A/c XX1234', 'SBI'],
    ['', 'Rs 500.00 debited from your City Union Bank A/c XX1234', 'City Union Bank'],
    ['alerts@unionbankofindia.bank.in', 'Rs 500.00 debited from A/c XX1234', 'Union Bank of India'],
    ['BOBCARD <alerts@bobcard.co.in>', 'Rs 500.00 spent on your card XX1234', 'Bank of Baroda'],
    ['', 'Rs 500.00 spent on your AU Small Finance Bank credit card', 'AU Small Finance Bank'],
    ['', 'Rs 199.00 debited from A/c XX1234 to Paytm', null], // Paytm is the merchant, not the bank
  ])('bank from sender %j and text %j', (sender, text, expected) => {
    expect(extractBank(text, sender)).toBe(expected);
  });
});

describe('own name and placeholder payees', () => {
  it.each([
    ['ROHAN MEHTA', true],
    ['ROHAN MEH', true], // bank truncation
    ['Rohan Mehta Kumar', false],
    ['ROHAN M', false], // too short to tell from Rohan Malik
    ['ROHAN MALIK', false],
    ['ROHAN', false],
  ])('%s is Rohan Mehta: %s', (payee, expected) => {
    expect(isOwnName(payee, 'Rohan Mehta')).toBe(expected);
  });

  it.each([
    ['UPI payment', true],
    ['Net banking payment', true],
    ['NETBANKING payment', true], // named before the labels changed
    ['CREDIT CARD payment', true],
    ['A/c ••1234', true],
    ['Card bill payment', true],
    ['Swiggy', false],
    ['Rent payment', false],
  ])('%s is a placeholder: %s', (name, expected) => {
    expect(isPlaceholderMerchant(name)).toBe(expected);
  });
});
