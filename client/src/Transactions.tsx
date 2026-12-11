import { ChevronRight, Download, Image, Mail, PencilLine, Plus, Search } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useDeferredValue, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { CATEGORIES, MODES, MODE_LABELS, OUTSIDE_TOTALS } from '@ledgerline/shared';
import type { SourceKind, TransactionDTO } from '@ledgerline/shared';
import { errorMessage, exportTransactions, useTransactions } from './api';
import { currentMonth, dateLabel, dayKey, money, monthLabel } from './format';
import { haptic } from './haptics';
import { CategoryArt, Loading, MonthControl, PageHeading, rise, spring, Status, useMonth } from './ui';
import { TransactionSheet } from './TransactionSheet';
import './transactions.css';

const sources = {
  email: { icon: Mail, label: 'Bank alert' },
  screenshot: { icon: Image, label: 'Screenshot' },
  manual: { icon: PencilLine, label: 'Manual entry' },
} satisfies Record<SourceKind, { icon: typeof Mail; label: string }>;

const filterKeys = ['q', 'category', 'mode', 'direction', 'review'] as const;
type FilterKey = (typeof filterKeys)[number];

const ALL_TIME = 'all'; // ?month=all; useMonth reads anything that isn't YYYY-MM as the current month

/** Your spending in these entries: debits at your share, leaving out money moved between your own accounts. */
const spentIn = (entries: TransactionDTO[]) => entries.reduce(
  (total, { direction, category, amountPaise, sharePaise }) =>
    total + (direction === 'debit' && !OUTSIDE_TOTALS.includes(category) ? sharePaise ?? amountPaise : 0),
  0,
);

function EntryRow({ entry, index, onEdit }: { entry: TransactionDTO; index: number; onEdit: () => void }) {
  const credit = entry.direction === 'credit';

  return (
    <motion.li layout="position" {...rise(index)} exit={{ opacity: 0, x: -12, transition: { duration: 0.15 } }}>
      <button type="button" className="transaction-row" onClick={() => { haptic(); onEdit(); }}>
        <CategoryArt category={entry.category} size={46} />
        <span className="transaction-main">
          <span className="transaction-merchant">
            {entry.merchant}
            {entry.needsReview && (
              <span className="transaction-review">
                <span className="transaction-review-dot" aria-hidden="true" />
                Needs review
              </span>
            )}
          </span>
          <span className="transaction-meta">
            <span>{entry.category}</span>
            <span aria-hidden="true">·</span>
            <span>{MODE_LABELS[entry.mode]}</span>
            <span className="transaction-sources">
              {entry.sources.map((source) => {
                const { icon: Icon, label } = sources[source];
                return (
                  <span key={source} role="img" aria-label={label} title={label}>
                    <Icon size={13} strokeWidth={1.8} aria-hidden="true" />
                  </span>
                );
              })}
            </span>
          </span>
        </span>
        <span className="transaction-figures">
          <span className={credit ? 'transaction-amount amount transaction-credit' : 'transaction-amount amount'}>
            <span aria-hidden="true">{credit ? '+' : '−'}</span>
            <span className="sr-only">{credit ? 'Credit ' : 'Debit '}</span>
            {money(entry.amountPaise)}
          </span>
          {entry.sharePaise !== null && <span className="transaction-share">Your share {money(entry.sharePaise)}</span>}
        </span>
        <ChevronRight className="transaction-chevron" size={16} aria-hidden="true" />
      </button>
    </motion.li>
  );
}

function TransactionList({
  entries,
  byMonth,
  onEdit,
}: {
  entries: TransactionDTO[];
  byMonth: boolean;
  onEdit: (entry: TransactionDTO) => void;
}) {
  // One pass. Entries arrive newest first, so insertion order is already the display order.
  const months = new Map<string, Map<string, TransactionDTO[]>>();
  for (const entry of entries) {
    const day = dayKey(entry.occurredAt);
    const month = day.slice(0, 7);
    let days = months.get(month);
    if (!days) months.set(month, days = new Map());
    const group = days.get(day);
    if (group) group.push(entry);
    else days.set(day, [entry]);
  }
  const DayHeading = byMonth ? 'h3' : 'h2';
  let position = 0;

  const dayCards = (days: Map<string, TransactionDTO[]>) => [...days].map(([day, items]) => (
    <section key={day} className="transaction-day card" aria-labelledby={`entries-${day}`}>
      <DayHeading id={`entries-${day}`}>
        <time dateTime={day}>{dateLabel(day)}</time>
        <span className="amount"><span className="sr-only">Spent </span>{money(spentIn(items))}</span>
      </DayHeading>
      <ul className="ledger-list">
        <AnimatePresence initial={false}>
          {items.map((entry) => (
            <EntryRow key={entry.id} index={position++} entry={entry} onEdit={() => onEdit(entry)} />
          ))}
        </AnimatePresence>
      </ul>
    </section>
  ));

  return (
    <div className="transaction-list">
      {[...months].map(([month, days]) => byMonth ? (
        <section key={month} className="transaction-month" aria-labelledby={`entries-${month}`}>
          <h2 id={`entries-${month}`}>
            <time dateTime={month}>{monthLabel(month)}</time>
            <span className="amount"><span className="sr-only">Spent </span>{money(spentIn([...days.values()].flat()))}</span>
          </h2>
          {dayCards(days)}
        </section>
      ) : dayCards(days))}
    </div>
  );
}

function PeriodSwitch({ allTime, onChange }: { allTime: boolean; onChange: (allTime: boolean) => void }) {
  return (
    <fieldset className="ledger-period">
      <legend className="sr-only">Period</legend>
      {[{ id: false, label: 'Month' }, { id: true, label: 'All time' }].map(({ id, label }) => (
        <label className="ledger-period-option" key={label} data-active={allTime === id || undefined}>
          {allTime === id && <motion.span layoutId="ledger-period-pill" className="ledger-period-pill" transition={spring} />}
          <input
            className="sr-only"
            type="radio"
            name="ledger-period"
            checked={allTime === id}
            onChange={() => { haptic(); onChange(id); }}
          />
          <span>{label}</span>
        </label>
      ))}
    </fieldset>
  );
}

export function Transactions() {
  const [params, setParams] = useSearchParams();
  const [month, setMonth] = useMonth();
  const [editor, setEditor] = useState<{ entry?: TransactionDTO } | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState('');
  const search = (params.get('q') ?? '').slice(0, 60);
  const q = useDeferredValue(search.trim());
  const category = CATEGORIES.find((value) => value === params.get('category'));
  const mode = MODES.find((value) => value === params.get('mode'));
  const rawDirection = params.get('direction');
  const direction = rawDirection === 'debit' || rawDirection === 'credit' ? rawDirection : undefined;
  const review = params.get('review') === 'true';
  const filtered = Boolean(search.trim() || category || mode || direction || review);
  const allTime = params.get('month') === ALL_TIME;
  const period = allTime ? undefined : month; // the API reads no month as every month
  const entries = useTransactions({ month: period, category, mode, direction, q, review });

  function setFilter(key: FilterKey, value: string) {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: key === 'q', preventScrollReset: true });
  }

  function clearFilters() {
    const next = new URLSearchParams(params);
    for (const key of filterKeys) next.delete(key);
    setParams(next, { preventScrollReset: true });
  }

  async function download() {
    setExportError('');
    setExporting(true);
    try {
      const blob = await exportTransactions(period);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `ledgerline-${period ?? ALL_TIME}.csv`;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      setExportError(errorMessage(error));
    } finally {
      setExporting(false);
    }
  }

  return (
    <>
      <PageHeading
        title="Ledger"
        actions={
          <button type="button" className="button button-primary" onClick={() => { haptic(); setEditor({}); }}>
            <Plus size={16} aria-hidden="true" />
            Add manually
          </button>
        }
      />
      <div className="transaction-toolbar">
        <div className="ledger-period-row">
          <PeriodSwitch allTime={allTime} onChange={(next) => {
            setExportError('');
            setMonth(next ? ALL_TIME : currentMonth());
          }} />
          {!allTime && (
            <MonthControl month={month} onChange={(next) => {
              setExportError('');
              setMonth(next);
            }} />
          )}
        </div>
        <button type="button" className="button button-quiet" onClick={() => void download()} disabled={exporting}>
          <Download size={16} aria-hidden="true" />
          {exporting ? 'Exporting…' : 'Export CSV'}
        </button>
      </div>
      {exportError && <p className="inline-error" role="alert">{exportError}</p>}

      <div className="transaction-filters" role="group" aria-label="Filter transactions">
        <label className="transaction-search">
          <span className="sr-only">Search merchants</span>
          <Search size={17} aria-hidden="true" />
          <input
            className="form-control"
            type="search"
            name="merchant-search"
            maxLength={60}
            placeholder="Search merchants"
            value={search}
            onChange={(event) => setFilter('q', event.currentTarget.value)}
          />
        </label>
        <label className="transaction-filter">
          <span className="sr-only">Filter by category</span>
          <select className="form-control" value={category ?? ''} onChange={(event) => setFilter('category', event.currentTarget.value)}>
            <option value="">All categories</option>
            {CATEGORIES.map((value) => <option key={value}>{value}</option>)}
          </select>
        </label>
        <label className="transaction-filter">
          <span className="sr-only">Filter by payment mode</span>
          <select className="form-control" value={mode ?? ''} onChange={(event) => setFilter('mode', event.currentTarget.value)}>
            <option value="">All modes</option>
            {MODES.map((value) => <option key={value} value={value}>{MODE_LABELS[value]}</option>)}
          </select>
        </label>
        <label className="transaction-filter">
          <span className="sr-only">Filter by direction</span>
          <select className="form-control" value={direction ?? ''} onChange={(event) => setFilter('direction', event.currentTarget.value)}>
            <option value="">All directions</option>
            <option value="debit">Debits</option>
            <option value="credit">Credits</option>
          </select>
        </label>
        <label className="transaction-filter-review" data-on={review || undefined}>
          <input
            type="checkbox"
            className="sr-only"
            checked={review}
            onChange={(event) => { haptic(); setFilter('review', event.currentTarget.checked ? 'true' : ''); }}
          />
          <span className="transaction-review-dot" aria-hidden="true" />
          Needs review
        </label>
      </div>

      <div className="transaction-list-region" aria-busy={entries.isFetching}>
        {entries.isPending && <Loading label="Loading transactions…" />}
        {entries.isError && (
          <Status
            error
            title="Couldn’t load transactions"
            description={errorMessage(entries.error)}
            action={<button type="button" className="button" onClick={() => void entries.refetch()}>Try again</button>}
          />
        )}
        {entries.isSuccess && (entries.data.count > 0 ? (
          <>
            <div className="transaction-list-meta">
              <p className="muted" role="status">
                {entries.data.count} {entries.data.count === 1 ? 'entry' : 'entries'}
                {allTime && <> · <span className="amount transaction-list-spent">{money(entries.data.spentPaise)}</span> spent</>}
                {entries.data.transactions.length < entries.data.count && <> · showing the latest {entries.data.transactions.length}</>}
              </p>
              {filtered && <button type="button" className="button button-quiet" onClick={clearFilters}>Clear filters</button>}
            </div>
            <TransactionList entries={entries.data.transactions} byMonth={allTime} onEdit={(entry) => setEditor({ entry })} />
          </>
        ) : (
          <Status
            art={filtered ? undefined : 'empty-ledger'}
            title={filtered ? 'No matching transactions' : allTime ? 'Nothing recorded yet' : `Nothing recorded for ${monthLabel(month)}`}
            description={filtered
              ? `Try ${allTime ? '' : 'All time, '}a different search, or clear the filters.`
              : 'Add a payment by hand, or import bank alerts and screenshots.'}
            action={filtered ? (
              <button type="button" className="button" onClick={clearFilters}>Clear filters</button>
            ) : (
              <Link className="button button-primary" to={allTime ? '/import' : `/import?month=${month}`}>Import alerts</Link>
            )}
          />
        ))}
      </div>
      {editor && <TransactionSheet month={month} entry={editor.entry} onClose={() => setEditor(null)} />}
    </>
  );
}
