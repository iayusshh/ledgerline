import { useEffect, useState } from 'react';
import { ArrowDown, ArrowRight, ArrowUp, Flag, Plus } from 'lucide-react';
import { Link } from 'react-router';
import { errorMessage, useRecurring, useSummary, useTransactions } from './api';
import { dateLabel, dayKey, money, monthLabel, todayKey } from './format';
import { BudgetMeter, Loading, MonthControl, PageHeading, Status, useMonth } from './ui';
import { DailySpend } from './DailySpend';
import type { MonthSummary } from '@ledgerline/shared';
import './overview.css';

function CountedAmount({ paise }: { paise: number }) {
  const [display, setDisplay] = useState(() =>
    window.matchMedia('(prefers-reduced-motion: reduce)').matches ? paise : 0,
  );

  useEffect(() => {
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const start = performance.now();
    let frame: number;
    function tick(now: number) {
      const progress = paise === 0 || reduceMotion.matches ? 1 : Math.min((now - start) / 450, 1);
      setDisplay(Math.round(paise * (1 - (1 - progress) ** 3)));
      if (progress < 1) frame = requestAnimationFrame(tick);
    }
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [paise]);

  return (
    <p className="amount overview-total">
      <span aria-hidden="true">{money(display)}</span>
      <span className="sr-only">{money(paise)}</span>
    </p>
  );
}

function MonthComparison({ spent, previous }: { spent: number; previous: number }) {
  const change = spent - previous;
  if (!previous) return <span>No spending last month</span>;
  if (!change) return <span>Same as last month</span>;
  const Trend = change > 0 ? ArrowUp : ArrowDown;

  return (
    <>
      <Trend size={14} aria-hidden="true" />
      <span>{money(Math.abs(change))} {change > 0 ? 'more' : 'less'} than last month</span>
    </>
  );
}

function SpendingStatement({ summary }: { summary: MonthSummary }) {
  return (
    <div className="overview-statement">
      <section className="overview-statement-totals" aria-labelledby="overview-spent">
        <h2 id="overview-spent" className="eyebrow">Spent this month</h2>
        <CountedAmount key={`${summary.month}:${summary.spentPaise}`} paise={summary.spentPaise} />
        <p className="overview-comparison">
          <MonthComparison spent={summary.spentPaise} previous={summary.previousSpentPaise} />
        </p>
        <dl className="overview-received">
          <dt>Received</dt>
          <dd className="amount">{money(summary.receivedPaise)}</dd>
        </dl>
      </section>
      <DailySpend month={summary.month} daily={summary.daily} />
    </div>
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
  const count = review.data?.length ?? 0;
  if (!count) return null;
  const label = count === 500 ? '500+ transactions to review' : `${count} to review`;

  return (
    <Link className="overview-review" to={`/transactions?month=${month}&review=true`}>
      <span className="overview-review-icon"><Flag size={16} aria-hidden="true" /></span>
      <span><strong>{label}</strong><small>Check the details on flagged entries.</small></span>
      <ArrowRight size={17} aria-hidden="true" />
    </Link>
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
          {summary.byCategory.map(({ category, paise }) => {
            const share = summary.spentPaise ? (paise / summary.spentPaise) * 100 : 0;
            const params = new URLSearchParams({ month: summary.month, category, direction: 'debit' });
            return (
              <li key={category}>
                <Link className="overview-category" to={`/transactions?${params}`}>
                  <span className="overview-category-label">{category}</span>
                  <span className="amount overview-category-amount">{money(paise)}</span>
                  <span className="overview-category-track" aria-hidden="true">
                    <span style={{ width: `${share}%` }} />
                  </span>
                  <span className="overview-category-share"><span className="sr-only">Share of spending </span>{Math.round(share)}%</span>
                </Link>
              </li>
            );
          })}
        </ul>
      ) : <p className="overview-panel-empty">Spending will appear here by category.</p>}
    </section>
  );
}

function BudgetPreview({ budgets }: { budgets: MonthSummary['budgets'] }) {
  return (
    <section aria-labelledby="overview-budgets">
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
    <section aria-labelledby="overview-recurring">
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
      <PageHeading title="Monthly overview" actions={<MonthControl month={month} onChange={setMonth} />} />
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
          <ReviewNudge month={month} />
          {!data.spentPaise && !data.receivedPaise && (
            <div className="overview-empty">
              <div>
                <h2 className="panel-title">No entries for {monthLabel(month)}</h2>
                <p>Import an alert to start your ledger.</p>
              </div>
              <Link className="button button-primary" to="/import">Import alerts <ArrowRight size={16} aria-hidden="true" /></Link>
            </div>
          )}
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
