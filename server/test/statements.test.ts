import { describe, expect, it } from 'vitest';
import { parseStatement, type ParsedStatement } from '../src/parsers/statements.ts';
import { fromEml } from '../src/parsers/sources.ts';

// Card statement emails, wording and layout from the owner's inbox (docs/research-v2.md "Card statement
// emails"); names, card digits and amounts changed. `text` is what fromEml produces: subject, then the body.

type Fixture = { from: string; subject: string; body: string; attachments?: string[] };
type Expect = Partial<Record<keyof ParsedStatement, unknown>>;

const day = (d: Date | null) => d && new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 16).replace('T', ' ');
const parse = ({ from, subject, body, attachments = [] }: Fixture) => parseStatement(`${subject}\n${body}`, from, subject, attachments);

const STATEMENTS: [string, Fixture, Expect][] = [
  ['Axis: one table row under labelled headers',
    {
      from: 'Axis Bank <cc.statements@axis.bank.in>',
      subject: 'Your Axis Bank Neo Credit Card Statement ending XX42 - November 2026',
      body: 'Dear Card Member,\nYour Axis Bank Neo Credit Card statement is now available.\nTotal Amount Due INR | Minimum Amount Due (INR) | Payment Due Date (DD-MM-YYYY)\n4810.75 Dr | 250 Dr | 28/11/2026\nPay now to avoid late charges.',
    },
    { bank: 'Axis Bank', cardHint: '42', totalDuePaise: 481075, minDuePaise: 25000, dueDate: '2026-11-28 00:00', statementDate: null, periodStart: null }],
  ['Axis: the same table flattened one cell per line',
    {
      from: 'cc.statements@axis.bank.in',
      subject: 'Your Axis Bank Neo Credit Card Statement ending XX42 - November 2026',
      body: 'Total Amount Due INR\nMinimum Amount Due (INR)\nPayment Due Date (DD-MM-YYYY)\n4810.75 Dr\n250 Dr\n28/11/2026',
    },
    { cardHint: '42', totalDuePaise: 481075, minDuePaise: 25000, dueDate: '2026-11-28 00:00' }],
  ['HDFC: nothing in the body, card and date from the PDF name',
    {
      from: 'HDFC Bank <Emailstatements.cards@hdfcbank.bank.in>',
      subject: 'Your HDFC Bank - Millennia HDFC Bank Credit Card Statement - November-2026',
      body: 'Dear Customer,\nPlease find attached your Millennia HDFC Bank Credit Card statement. The attachment is password protected.\nWarm Regards, HDFC Bank',
      attachments: ['4893XXXXXXXXXX57_03-11-2026_212.pdf'],
    },
    { bank: 'HDFC Bank', cardHint: '57', statementDate: '2026-11-03 00:00', totalDuePaise: null, minDuePaise: null, dueDate: null }],
  ['HDFC 2025: PDF name without the counter, totals as a row under their labels',
    {
      from: 'HDFC Bank Credit Cards <InstaEmailstatements.cards@hdfcbank.net>',
      subject: 'Your HDFC Bank - Swiggy HDFC Bank Credit Card Statement - December-2025',
      body: 'HDFC Bank\nHere is your E-statement for your\nSwiggy HDFC Bank Credit Card\nTotal amount\ndue (Rs.) Minimum amountdue (Rs.) Payment due date\n(DD-MM-YYYY)\n8,179.00 410.00 06-01-2026\nYour latest e-statement is attached with this mail.',
      attachments: ['5268XXXXXXXXXX51_17-12-2025.PDF'],
    },
    { bank: 'HDFC Bank', cardHint: '51', statementDate: '2025-12-17 00:00', totalDuePaise: 817900, dueDate: '2026-01-06 00:00' }],
  ['ICICI: period in the subject, due date and card in the body',
    {
      from: 'ICICI Bank <credit_cards@icici.bank.in>',
      subject: 'ICICI Bank Credit Card Statement for the period October 5 2026 to November 4 2026',
      body: 'Dear Customer,\nYour ICICI Bank Credit Card statement is attached.\nPayment due by November 22, 2026\nICICI Bank Credit Card | XX7302',
    },
    { bank: 'ICICI Bank', cardHint: '7302', periodStart: '2026-10-05 00:00', statementDate: '2026-11-04 00:00', dueDate: '2026-11-22 00:00', totalDuePaise: null }],
  ['ICICI: period with commas (Amazon Pay card)',
    {
      from: 'credit_cards@icici.bank.in',
      subject: 'Amazon Pay ICICI Bank Credit Card Statement for the period September 14, 2026 to October 13, 2026',
      body: 'Payment due by October 31, 2026\nICICI Bank Credit Card | XX7302',
    },
    { cardHint: '7302', periodStart: '2026-09-14 00:00', statementDate: '2026-10-13 00:00', dueDate: '2026-10-31 00:00' }],
  ['Kotak: each label, then its value on the next line',
    {
      from: 'Kotak Mahindra Bank <cardstatement@kotak.bank.in>',
      subject: 'Oct-2026 Statement for League Credit Card X2718',
      body: 'Dear Customer,\nYour statement is ready.\nTotal Amount Due (Rs.)\n2,904.40\nMinimum Amount Due (Rs.)\n150.00\nPayment Due Date\n06-Nov-2026',
    },
    { bank: 'Kotak Bank', cardHint: '2718', totalDuePaise: 290440, minDuePaise: 15000, dueDate: '2026-11-06 00:00' }],
  ['SBI Card: rupee glyph lost as "()"',
    {
      from: 'SBI Card <Statements@sbicard.com>',
      subject: 'Your Flipkart SBI Card Monthly Statement -Nov 2026',
      body: 'Dear Cardholder,\nThe statement for your Flipkart SBI Credit Card ending with XXXX XXXX XXXX XX27 is attached.\nTotal amount due ()\n17,240.00\nMinimum amount due ()\n880.00\nPayment due date\n19-Nov-2026',
    },
    { bank: 'SBI', cardHint: '27', totalDuePaise: 1724000, minDuePaise: 88000, dueDate: '2026-11-19 00:00' }],
];

describe('parseStatement: five issuers', () => {
  it.each(STATEMENTS)('%s', (_name, fixture, { statementDate, periodStart, dueDate, ...fields }) => {
    const s = parse(fixture);
    expect(s).not.toBeNull();
    expect(s).toMatchObject(fields);
    if (statementDate !== undefined) expect(day(s!.statementDate)).toBe(statementDate);
    if (periodStart !== undefined) expect(day(s!.periodStart)).toBe(periodStart);
    if (dueDate !== undefined) expect(day(s!.dueDate)).toBe(dueDate);
  });

  it('ignores CRED "smart statements": not a bank', () => {
    expect(parse({
      from: 'CRED <protect@cred.club>',
      subject: 'Your smart statement for Axis Bank Credit Card XX42',
      body: 'Total Amount Due\n4,810.75\nPayment Due Date\n28-Nov-2026',
    })).toBeNull();
  });

  it('ignores a statement pasted without a sender, or sent from a lookalike domain', () => {
    const [, kotak] = STATEMENTS[5];
    expect(parse({ ...kotak, from: '' })).toBeNull();
    expect(parse({ ...kotak, from: 'Kotak <cardstatement@kotak-cards.example>' })).toBeNull();
  });

  it('ignores card mails that only mention a statement', () => {
    // A bill payment confirmation: amount, card and "statement", but no due date or period.
    expect(parse({
      from: 'credit_cards@icici.bank.in',
      subject: 'Payment received towards your Credit Card statement',
      body: 'Dear Customer, payment of Rs 5,000.00 has been received on your ICICI Bank Credit Card XX0042 on 23-11-26. Thank you.',
    })).toBeNull();
    // A purchase alert whose footer talks about the statement.
    expect(parse({
      from: 'credit_cards@icici.bank.in',
      subject: 'Transaction alert for your ICICI Bank Credit Card',
      body: 'Your ICICI Bank Credit Card XX0042 has been used for a transaction of INR 1,500.00 on Nov 24, 2026. It will appear in your next statement. Payment due date stays the same.',
    })).toBeNull();
    // A savings account e-statement is not a card statement.
    expect(parse({
      from: 'estatement@hdfcbank.bank.in',
      subject: 'Your HDFC Bank Account Statement for November 2026',
      body: 'Account XX1234. Closing balance Rs 12,000.00. Payment Due Date 01-12-2026',
    })).toBeNull();
  });
});

describe('fromEml passes attachment names, never their content', () => {
  it('lists the PDF name so an HDFC statement can be read', async () => {
    const raw = [
      'From: HDFC Bank <Emailstatements.cards@hdfcbank.bank.in>',
      'To: asha@gmail.com',
      'Subject: Your HDFC Bank - Millennia HDFC Bank Credit Card Statement - November-2026',
      'Date: Tue, 03 Nov 2026 09:12:00 +0530',
      'MIME-Version: 1.0',
      'Content-Type: multipart/mixed; boundary="b1"',
      '',
      '--b1',
      'Content-Type: text/plain; charset=utf-8',
      '',
      'Dear Customer, please find attached your Millennia HDFC Bank Credit Card statement.',
      '--b1',
      'Content-Type: application/pdf; name="4893XXXXXXXXXX57_03-11-2026_212.pdf"',
      'Content-Disposition: attachment; filename="4893XXXXXXXXXX57_03-11-2026_212.pdf"',
      'Content-Transfer-Encoding: base64',
      '',
      Buffer.from('%PDF-1.4 not really').toString('base64'),
      '--b1--',
      '',
    ].join('\r\n');
    const src = await fromEml(Buffer.from(raw));
    expect(src.attachmentNames).toEqual(['4893XXXXXXXXXX57_03-11-2026_212.pdf']);
    expect(src.text).not.toContain('PDF-1.4');
    const s = parseStatement(src.text, src.sender, src.subject ?? '', src.attachmentNames ?? []);
    expect(s).toMatchObject({ bank: 'HDFC Bank', cardHint: '57' });
  });
});
