import { ArrowRight, CalendarClock, CircleCheck, UserRound } from 'lucide-react';
import { motion } from 'motion/react';
import { Link, useOutletContext } from 'react-router';
import type { BankAccount, Card } from '@ledgerline/shared';
import { errorMessage, useAccounts } from './api';
import type { SessionContext } from './App';
import { dateLabel, dayKey, money, todayKey } from './format';
import { CategoryArt, Loading, Money, PageHeading, rise, Status } from './ui';
import './accounts.css';

const DAY_MS = 86_400_000;

type Due = { tone: 'paid' | 'later' | 'soon' | 'overdue'; label: string; at: string };

/** A card's bill: urgent within 5 days or once past, unless payments since the statement cover the amount due. */
function dueState(card: Card): Due | null {
  const statement = card.latestStatement;
  if (!statement?.dueDate) return null;
  const at = statement.dueDate;
  const paid = card.paidSinceStatementPaise;
  if (paid > 0 && (statement.totalDuePaise === null || paid >= statement.totalDuePaise)) return { tone: 'paid', label: 'Paid', at };
  const days = Math.round((Date.parse(dayKey(at)) - Date.parse(todayKey())) / DAY_MS);
  if (days < 0) return { tone: 'overdue', label: `Was due ${dateLabel(at)}`, at };
  if (days === 0) return { tone: 'soon', label: 'Due today', at };
  if (days <= 5) return { tone: 'soon', label: `Due in ${days} ${days === 1 ? 'day' : 'days'}`, at };
  return { tone: 'later', label: `Due ${dateLabel(at)}`, at };
}

function Digits({ value }: { value: string }) {
  return <span className="accounts-digits"><span aria-hidden="true">••</span><span className="sr-only">ending </span>{value}</span>;
}

function AccountRow({ account, index }: { account: BankAccount; index: number }) {
  return (
    <motion.li className="accounts-row card" {...rise(index + 2)}>
      <CategoryArt category="Transfers" size={52} />
      <div className="accounts-name">
        <strong>{account.bank ?? 'Bank account'}</strong>
        <Digits value={account.last4} />
      </div>
      <div className="accounts-figure">
        {account.balancePaise !== null && account.balanceAt ? (
          <>
            <Money paise={account.balancePaise} />
            <small>as of <time dateTime={dayKey(account.balanceAt)}>{dateLabel(account.balanceAt)}</time></small>
          </>
        ) : <small>{account.profileId ? 'Add today’s balance in Profile' : 'Balance not in alerts yet'}</small>}
      </div>
    </motion.li>
  );
}

/** When the bill was paid: what has gone towards the latest statement, or the last payment seen at all. */
function LastPayment({ card }: { card: Card }) {
  const { lastPayment, latestStatement, paidSinceStatementPaise } = card;
  if (latestStatement && paidSinceStatementPaise > 0 && lastPayment) {
    const part = latestStatement.totalDuePaise !== null && paidSinceStatementPaise < latestStatement.totalDuePaise;
    return (
      <p className="accounts-paid">
        <CircleCheck size={14} aria-hidden="true" />
        <span>
          {part ? `${money(paidSinceStatementPaise)} paid so far, last on ` : `Paid ${money(paidSinceStatementPaise)} on `}
          <time dateTime={dayKey(lastPayment.paidAt)}>{dateLabel(lastPayment.paidAt)}</time>
        </span>
      </p>
    );
  }
  if (latestStatement) return <p className="accounts-paid" data-none>No payment seen for this bill yet</p>;
  if (!lastPayment) return null;
  return (
    <p className="accounts-paid">
      <CircleCheck size={14} aria-hidden="true" />
      <span>Last payment {money(lastPayment.amountPaise)} on <time dateTime={dayKey(lastPayment.paidAt)}>{dateLabel(lastPayment.paidAt)}</time></span>
    </p>
  );
}

function CardTile({ card, index }: { card: Card; index: number }) {
  const statement = card.latestStatement;
  const due = dueState(card);
  return (
    <motion.li className="accounts-card card" data-due={due?.tone} {...rise(index + 2)}>
      <div className="accounts-card-head">
        <CategoryArt category="Bills" size={52} />
        <div className="accounts-name">
          <strong>{card.bank ?? 'Credit card'}</strong>
          <Digits value={card.digits} />
        </div>
      </div>
      <dl className="accounts-cycle">
        <div>
          <dt>Spent since <time dateTime={dayKey(card.cycle.since)}>{dateLabel(card.cycle.since)}</time></dt>
          <dd><Money paise={card.cycle.spentPaise} className="amount accounts-spent" /></dd>
        </div>
        {card.cycle.creditsPaise > 0 && (
          <div>
            <dt>Payments and refunds</dt>
            <dd className="amount accounts-credit">+{money(card.cycle.creditsPaise)}</dd>
          </div>
        )}
      </dl>
      <div className="accounts-statement">
        {statement ? (
          <>
            <p className="eyebrow">Last bill · {dateLabel(statement.statementDate)}</p>
            {statement.totalDuePaise !== null ? (
              <p className="accounts-due-amount">
                <span className="amount">{money(statement.totalDuePaise)}</span> due
                {statement.minDuePaise !== null && <small> · minimum {money(statement.minDuePaise)}</small>}
              </p>
            ) : <p className="muted">Amount due is in the statement PDF</p>}
            {due && (
              <span className="chip accounts-due" data-tone={due.tone}>
                <CalendarClock size={13} aria-hidden="true" />{due.label}
              </span>
            )}
            <LastPayment card={card} />
          </>
        ) : (
          <>
            <p className="muted">No statement email yet, so this cycle follows the calendar month.</p>
            <LastPayment card={card} />
          </>
        )}
      </div>
    </motion.li>
  );
}

export function Accounts() {
  const accounts = useAccounts();
  const { openProfile } = useOutletContext<SessionContext>();
  const data = accounts.data;
  const detected = data && [...data.accounts, ...data.cards].some((item) => item.profileId === null);

  return (
    <div className="accounts-page">
      <PageHeading title="Accounts" description="Your balances, kept up to date from bank alerts, and each credit card’s last bill and when you paid it." />
      {accounts.isPending ? <Loading label="Opening your accounts…" /> : accounts.isError ? (
        <Status
          title="Couldn’t load your accounts"
          description={errorMessage(accounts.error)}
          error
          action={<button type="button" className="button" onClick={() => void accounts.refetch()}>Retry</button>}
        />
      ) : data && (!data.accounts.length && !data.cards.length ? (
        <Status
          art="empty-ledger"
          title="No accounts yet"
          description="Bank accounts and cards show up here once their alerts or statement emails are imported."
          action={
            <div className="flex flex-wrap gap-3">
              <Link className="button button-primary" to="/import">Import alerts <ArrowRight size={16} aria-hidden="true" /></Link>
              <button type="button" className="button" onClick={openProfile}>Add your accounts</button>
            </div>
          }
        />
      ) : (
        <>
          {detected && (
            <motion.div className="accounts-nudge card" {...rise(1)}>
              <UserRound size={20} aria-hidden="true" />
              <p>
                <strong>Some of these are guesses from your alerts.</strong>
                <span className="muted"> Add your accounts and cards in Profile so only yours show here, with your balance kept up to date.</span>
              </p>
              <button type="button" className="button" onClick={openProfile}>Open Profile</button>
            </motion.div>
          )}
          <section aria-labelledby="accounts-banks">
            <h2 id="accounts-banks" className="panel-title accounts-section-title">Bank accounts</h2>
            {data.accounts.length ? (
              <ul className="accounts-list">
                {data.accounts.map((account, index) => <AccountRow key={account.profileId ?? `${account.bank}:${account.last4}`} account={account} index={index} />)}
              </ul>
            ) : <p className="accounts-section-empty">An account appears when an alert names it, like A/c XX1234.</p>}
          </section>
          <section aria-labelledby="accounts-cards">
            <h2 id="accounts-cards" className="panel-title accounts-section-title">Credit cards</h2>
            {data.cards.length ? (
              <ul className="accounts-list">
                {data.cards.map((card, index) => <CardTile key={card.profileId ?? `${card.bank}:${card.digits}`} card={card} index={index + data.accounts.length} />)}
              </ul>
            ) : <p className="accounts-section-empty">Cards appear from card alerts and monthly statement emails.</p>}
          </section>
        </>
      ))}
    </div>
  );
}

/** Overview: what the accounts hold and the next card bill, linking to the Accounts page. */
export function AccountsSummary() {
  const { data } = useAccounts();
  if (!data || (!data.accounts.length && !data.cards.length)) return null;
  const known = data.accounts.filter((account) => account.balancePaise !== null);
  const next = data.cards
    .flatMap((card) => {
      const due = dueState(card);
      return due && (due.tone === 'soon' || due.tone === 'later') ? [{ card, due }] : [];
    })
    .sort((a, b) => a.due.at.localeCompare(b.due.at))[0];

  return (
    <motion.div {...rise(2)}>
      <Link className="accounts-summary card" to="/accounts">
        <CategoryArt category="Transfers" size={48} />
        <dl>
          <div>
            <dt>In your accounts</dt>
            <dd>{known.length
              ? <Money paise={known.reduce((sum, account) => sum + account.balancePaise!, 0)} />
              : <small>Balance not in alerts yet</small>}
            </dd>
          </div>
          {data.cards.length > 0 && (
            <div>
              <dt>Next card bill</dt>
              <dd>{next
                ? <><time dateTime={dayKey(next.due.at)}>{dateLabel(next.due.at)}</time> <small>{next.card.bank} ••{next.card.digits}</small></>
                : <small>Nothing due</small>}
              </dd>
            </div>
          )}
        </dl>
        <ArrowRight size={17} aria-hidden="true" />
      </Link>
    </motion.div>
  );
}
