import { ArrowDown, ArrowRight, ArrowUp, Flag, Plus } from 'lucide-react';
import { motion } from 'motion/react';
import { Link } from 'react-router';
import { errorMessage, useRecurring, useSummary, useTransactions } from './api';
import { dateLabel, dayKey, money, monthLabel, todayKey } from './format';
import { BudgetMeter, CategoryArt, Loading, Money, MonthControl, PageHeading, rise, softSpring, Status, useMonth } from './ui';
import { DailySpend } from './DailySpend';
import { AccountsSummary } from './Accounts';
import { Trends } from './Trends';
import type { MonthSummary } from '@ledgerline/shared';
import './overview.css';

function MonthComparison({ spent, previous }: { spent: number; previous: number }) {
  const change = spent - previous;
  if (!previous) return <span className="chip">No spending last month</span>;
  if (!change) return <span className="chip">Same as last month</span>;
  const Trend = change > 0 ? ArrowUp : ArrowDown;

  return (
    <span className="chip overview-trend" data-trend={change > 0 ? 'up' : 'down'}>
      <Trend size={13} aria-hidden="true" />
      {money(Math.abs(change))} {change > 0 ? 'more' : 'less'} than last month
    </span>
  );
}

function SpendingStatement({ summary }: { summary: MonthSummary }) {
  return (
    <motion.div className="overview-statement card" {...rise(1)}>
      <section className="overview-statement-totals" aria-labelledby="overview-spent">
        <h2 id="overview-spent" className="eyebrow">Spent in {monthLabel(summary.month)}</h2>
        <Money paise={summary.spentPaise} className="amount overview-total" />
        <p className="overview-comparison">
          <MonthComparison spent={summary.spentPaise} previous={summary.previousSpentPaise} />
        </p>
        <dl className="overview-received">
          <dt>Received</dt>
          <dd><Money paise={summary.receivedPaise} /></dd>
        </dl>
        {summary.repaidPaise > 0 && (
          <dl className="overview-received overview-repaid">
            <dt>Repaid to cards</dt>
            <dd><Money paise={summary.repaidPaise} /></dd>
          </dl>
        )}
      </section>
      <DailySpend month={summary.month} daily={summary.daily} />
    </motion.div>
  );
}

function ReviewNudge({ month }: { month: string }) {
  const review = useTransactions({ month, review: true });
  if (review.isError) {
    return (
      <p className="overview-review-error" role="status">
        Review count unavailable.{' '}
        <button type="button" className="overview-text-button" onClick={() => void review.refetch()}>Retry</button>
      </p>
    );
  }
  const count = review.data?.count ?? 0;
  if (!count) return null;
  const label = count === 500 ? '500+ transactions to review' : `${count} to review`;

  return (
    <motion.div {...rise(2)}><Link className="overview-review" to={`/transactions?month=${month}&review=true`}>
      <span className="overview-review-icon"><Flag size={16} aria-hidden="true" /></span>
      <span><strong>{label}</strong><small>Check the details on flagged entries.</small></span>
      <ArrowRight size={17} aria-hidden="true" />
    </Link></motion.div>
  );
}

function Categories({ summary }: { summary: MonthSummary }) {
  return (
    <section aria-labelledby="overview-categories">
      <header className="overview-section-heading">
        <h2 id="overview-categories" className="panel-title">Spending by category</h2>
      </header>
      {summary.byCategory.length ? (
        <ul className="overview-category-list">
          {summary.byCategory.map(({ category, paise }, index) => {
            const share = summary.spentPaise ? (paise / summary.spentPaise) * 100 : 0;
            const params = new URLSearchParams({ month: summary.month, category, direction: 'debit' });
            return (
              <motion.li key={category} {...rise(index + 3)} whileHover={{ y: -4 }}>
                <Link className="overview-category card" to={`/transactions?${params}`}>
                  <CategoryArt category={category} size={64} />
                  <span className="overview-category-label">{category}</span>
                  <span className="amount overview-category-amount">{money(paise)}</span>
                  <span className="overview-category-track" aria-hidden="true">
                    <motion.span
                      initial={{ scaleX: 0 }}
                      whileInView={{ scaleX: share / 100 }}
                      viewport={{ once: true }}
                      transition={{ ...softSpring, delay: 0.2 + Math.min(index * 0.05, 0.4) }}
                    />
                  </span>
                  <span className="overview-category-share"><span className="sr-only">Share of spending </span>{Math.round(share)}%</span>
                </Link>
              </motion.li>
            );
          })}
        </ul>
      ) : <p className="overview-panel-empty">Spending will appear here by category.</p>}
    </section>
  );
}

function BudgetPreview({ budgets }: { budgets: MonthSummary['budgets'] }) {
  return (
    <section className="card overview-panel" aria-labelledby="overview-budgets">
      <header className="overview-section-heading">
        <h2 id="overview-budgets" className="panel-title">Budgets</h2>
        <Link className="overview-link" to="/budgets" aria-label={budgets.length ? 'Manage budgets' : undefined}>
          {budgets.length ? 'Manage' : 'Set a budget'}
          {budgets.length ? <ArrowRight size={14} aria-hidden="true" /> : <Plus size={14} aria-hidden="true" />}
        </Link>
      </header>
      {budgets.length ? (
        <ul className="overview-budget-list">
          {budgets.map((budget) => <li key={budget.category}><BudgetMeter budget={budget} /></li>)}
        </ul>
      ) : <p className="overview-panel-empty">Set a monthly limit for any spending category.</p>}
    </section>
  );
}

function RecurringPayments() {
  const recurring = useRecurring();
  const today = todayKey();
  const items = (recurring.data ?? [])
    .filter((item) => dayKey(item.nextExpectedAt) >= today)
    .sort((a, b) => a.nextExpectedAt.localeCompare(b.nextExpectedAt));

  return (
    <section className="card overview-panel" aria-labelledby="overview-recurring">
      <header className="overview-section-heading">
        <h2 id="overview-recurring" className="panel-title">Coming up</h2>
      </header>
      {recurring.isPending ? <Loading label="Checking for recurring payments…" /> : recurring.isError ? (
        <Status
          title="Couldn’t load recurring payments"
          description={errorMessage(recurring.error)}
          error
          action={<button type="button" className="button" onClick={() => void recurring.refetch()}>Retry</button>}
        />
      ) : items.length ? (
        <ul className="overview-recurring-list">
          {items.map((item) => (
            <li key={`${item.merchant}:${item.lastPaidAt}`}>
              <div>
                <strong>{item.merchant}</strong>
                <small>Expected <time dateTime={dayKey(item.nextExpectedAt)}>{dateLabel(item.nextExpectedAt)}</time> · {item.cadence}</small>
              </div>
              <span className="amount">{money(item.typicalPaise)}</span>
            </li>
          ))}
        </ul>
      ) : <p className="overview-panel-empty">Recurring payments appear after Ledgerline sees a regular pattern.</p>}
    </section>
  );
}

export function Overview() {
  const [month, setMonth] = useMonth();
  const summary = useSummary(month);
  const data = summary.data;

  return (
    <div className="overview-page">
      <PageHeading title="Overview" actions={<MonthControl month={month} onChange={setMonth} />} />
      {summary.isPending ? <Loading label="Opening your monthly overview…" /> : summary.isError ? (
        <Status
          title="Couldn’t open your monthly overview"
          description={errorMessage(summary.error)}
          error
          action={<button type="button" className="button" onClick={() => void summary.refetch()}>Retry</button>}
        />
      ) : data && (
        <>
          <SpendingStatement summary={data} />
          <AccountsSummary />
          <ReviewNudge month={month} />
          {!data.spentPaise && !data.receivedPaise && (
            <Status
              art="empty-ledger"
              title={`Nothing recorded for ${monthLabel(month)}`}
              description="Paste a bank alert or drop a UPI screenshot and it shows up here."
              action={<Link className="button button-primary" to="/import">Import alerts <ArrowRight size={16} aria-hidden="true" /></Link>}
            />
          )}
          <Trends />
          <div className="overview-columns">
            <Categories summary={data} />
            <div className="overview-aside">
              <BudgetPreview budgets={data.budgets} />
              <RecurringPayments />
            </div>
          </div>
        </>
      )}
    </div>
  );
}
