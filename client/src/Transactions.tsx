import { ChevronRight, Download, Image, Mail, PencilLine, Plus, Search } from 'lucide-react';
import { useDeferredValue, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { CATEGORIES, MODES, MODE_LABELS } from '@ledgerline/shared';
import type { SourceKind, TransactionDTO } from '@ledgerline/shared';
import { errorMessage, exportTransactions, useTransactions } from './api';
import { dateLabel, dayKey, money, monthLabel } from './format';
import { Loading, MonthControl, PageHeading, Status, useMonth } from './ui';
import { TransactionSheet } from './TransactionSheet';
import './transactions.css';

const sources = {
  email: { icon: Mail, label: 'Bank alert' },
  screenshot: { icon: Image, label: 'Screenshot' },
  manual: { icon: PencilLine, label: 'Manual entry' },
} satisfies Record<SourceKind, { icon: typeof Mail; label: string }>;

const filterKeys = ['q', 'category', 'mode', 'direction', 'review'] as const;
type FilterKey = (typeof filterKeys)[number];

function EntryRow({ entry, onEdit }: { entry: TransactionDTO; onEdit: () => void }) {
  const credit = entry.direction === 'credit';

  return (
    <li>
      <button type="button" className="transaction-row" onClick={onEdit}>
        <span className="transaction-merchant">
          <span>{entry.merchant}</span>
          {entry.needsReview && (
            <span className="transaction-review">
              <span className="transaction-review-dot" aria-hidden="true" />
              <span>Needs review</span>
            </span>
          )}
        </span>
        <span className="transaction-category">{entry.category}</span>
        <span className="transaction-mode">
          <span className="chip" data-mode={entry.mode}>{MODE_LABELS[entry.mode]}</span>
        </span>
        <span className="transaction-sources">
          {entry.sources.map((source) => {
            const { icon: Icon, label } = sources[source];
            return (
              <span key={source} role="img" aria-label={label} title={label}>
                <Icon size={14} strokeWidth={1.6} aria-hidden="true" />
              </span>
            );
          })}
        </span>
        <span className={credit ? 'transaction-amount amount transaction-credit' : 'transaction-amount amount'}>
          <span aria-hidden="true">{credit ? '+' : '−'}</span>
          <span className="sr-only">{credit ? 'Credit ' : 'Debit '}</span>
          {money(entry.amountPaise)}
        </span>
        <ChevronRight className="transaction-chevron" size={15} aria-hidden="true" />
      </button>
    </li>
  );
}

function TransactionList({
  entries,
  onEdit,
}: {
  entries: TransactionDTO[];
  onEdit: (entry: TransactionDTO) => void;
}) {
  const groups = new Map<string, TransactionDTO[]>();
  for (const entry of entries) {
    const day = dayKey(entry.occurredAt);
    const group = groups.get(day);
    if (group) group.push(entry);
    else groups.set(day, [entry]);
  }

  return (
    <div className="transaction-list">
      <div className="transaction-columns transaction-grid" aria-hidden="true">
        <span>Merchant</span>
        <span>Category</span>
        <span>Payment mode</span>
        <span>Source</span>
        <span>Amount</span>
      </div>
      {[...groups].map(([day, items]) => (
        <section key={day} className="transaction-day" aria-labelledby={`entries-${day}`}>
          <h2 id={`entries-${day}`}>
            <time dateTime={day}>{dateLabel(day)}</time>
          </h2>
          <ul className="ledger-list">
            {items.map((entry) => (
              <EntryRow key={entry.id} entry={entry} onEdit={() => onEdit(entry)} />
            ))}
          </ul>
        </section>
      ))}
    </div>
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
  const entries = useTransactions({ month, category, mode, direction, q, review });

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
      const blob = await exportTransactions(month);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `ledgerline-${month}.csv`;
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
        title="Transactions"
        actions={
          <button type="button" className="button button-primary" onClick={() => setEditor({})}>
            <Plus size={16} aria-hidden="true" />
            Add manually
          </button>
        }
      />
      <div className="transaction-toolbar">
        <MonthControl month={month} onChange={(next) => {
          setExportError('');
          setMonth(next);
        }} />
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
        <label className="transaction-filter-review">
          <input type="checkbox" checked={review} onChange={(event) => setFilter('review', event.currentTarget.checked ? 'true' : '')} />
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
        {entries.isSuccess && (entries.data.length > 0 ? (
          <>
            <div className="transaction-list-meta">
              <p className="muted" role="status">
                {entries.data.length === 500 ? 'Showing the latest ' : ''}
                {entries.data.length} {entries.data.length === 1 ? 'entry' : 'entries'}
              </p>
              {filtered && <button type="button" className="button button-quiet" onClick={clearFilters}>Clear filters</button>}
            </div>
            <TransactionList entries={entries.data} onEdit={(entry) => setEditor({ entry })} />
          </>
        ) : (
          <Status
            title={filtered ? 'No matching transactions' : 'This page of your ledger is empty'}
            description={filtered ? 'Try a different search or clear the filters.' : `Add a payment or import bank alerts for ${monthLabel(month)}.`}
            action={filtered ? (
              <button type="button" className="button" onClick={clearFilters}>Clear filters</button>
            ) : (
              <Link className="button button-primary" to={`/import?month=${month}`}>Import alerts</Link>
            )}
          />
        ))}
      </div>
      {editor && <TransactionSheet month={month} entry={editor.entry} onClose={() => setEditor(null)} />}
    </>
  );
}
