import { BookOpenText, ChevronLeft, ChevronRight, Moon, Sun, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import type { BudgetProgress } from '@ledgerline/shared';
import { currentMonth, money, monthLabel } from './format';

export function Brand() {
  return (
    <span className="brand">
      <span className="brand-mark"><BookOpenText size={19} strokeWidth={1.5} aria-hidden="true" /></span>
      Ledgerline
    </span>
  );
}

export function ThemeToggle() {
  const preference = window.matchMedia('(prefers-color-scheme: dark)');
  const [dark, setDark] = useState(() => document.documentElement.dataset.theme
    ? document.documentElement.dataset.theme === 'dark'
    : preference.matches);

  useEffect(() => {
    const system = window.matchMedia('(prefers-color-scheme: dark)');
    function update() {
      if (!document.documentElement.dataset.theme) setDark(system.matches);
    }
    system.addEventListener('change', update);
    return () => system.removeEventListener('change', update);
  }, []);

  const label = dark ? 'Use light theme' : 'Use dark theme';
  return (
    <button className="icon-button theme-toggle" type="button" aria-label={label} title={label} onClick={() => {
      const next = dark ? 'light' : 'dark';
      document.documentElement.dataset.theme = next;
      try { localStorage.setItem('ledgerline-theme', next); } catch { /* Keep the session preference. */ }
      setDark(!dark);
    }}>
      {dark ? <Sun size={17} aria-hidden="true" /> : <Moon size={17} aria-hidden="true" />}
    </button>
  );
}

export function PageHeading({ title, description, actions }: {
  title: string; description?: string; actions?: ReactNode;
}) {
  return (
    <header className="page-heading">
      <div>
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </header>
  );
}

const monthPattern = /^\d{4}-(0[1-9]|1[0-2])$/;

export function useMonth() {
  const [params, setParams] = useSearchParams();
  const selected = params.get('month');
  const month = selected && monthPattern.test(selected) ? selected : currentMonth();
  return [
    month,
    (next: string) => setParams((previous) => {
      const updated = new URLSearchParams(previous);
      updated.set('month', next);
      return updated;
    }),
  ] as const;
}

function adjacentMonth(month: string, offset: number) {
  const date = new Date(`${month}-01T12:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + offset);
  return date.toISOString().slice(0, 7);
}

export function MonthControl({ month, onChange }: { month: string; onChange: (month: string) => void }) {
  return (
    <div className="month-control" role="group" aria-label="Statement month">
      <button className="icon-button" type="button" aria-label="Previous month" onClick={() => onChange(adjacentMonth(month, -1))}>
        <ChevronLeft size={17} aria-hidden="true" />
      </button>
      <span aria-live="polite"><time dateTime={month}>{monthLabel(month)}</time></span>
      <button className="icon-button" type="button" aria-label="Next month" onClick={() => onChange(adjacentMonth(month, 1))}>
        <ChevronRight size={17} aria-hidden="true" />
      </button>
    </div>
  );
}

export function Status({ title, description, action, error }: {
  title: string; description?: string; action?: ReactNode; error?: boolean;
}) {
  return (
    <div className="status">
      <div role={error ? 'alert' : undefined}>
        <p className="status-title">{title}</p>
        {description && <p className="muted">{description}</p>}
      </div>
      {action && <div>{action}</div>}
    </div>
  );
}

export function Loading({ label = 'Loading…' }: { label?: string }) {
  return <div role="status" className="loading"><span className="spinner" aria-hidden="true" />{label}</div>;
}

export function Field({ label, htmlFor, error, children }: {
  label: string; htmlFor: string; error?: string; children: ReactNode;
}) {
  return (
    <div className="field">
      <label htmlFor={htmlFor}>{label}</label>
      {children}
      {error && <span className="inline-error" id={`${htmlFor}-error`}>{error}</span>}
    </div>
  );
}

export function Sheet({ title, description, onClose, children, busy }: {
  title: string; description?: string; onClose: () => void; children: ReactNode; busy?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    const trigger = document.activeElement;
    dialog?.showModal();
    return () => {
      dialog?.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
    };
  }, []);

  return (
    <dialog
      ref={ref}
      className="sheet"
      aria-labelledby="sheet-title"
      aria-describedby={description ? 'sheet-description' : undefined}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <div className="sheet-inner">
        <header className="sheet-heading">
          <div>
            <h2 id="sheet-title">{title}</h2>
            {description && <p id="sheet-description" className="muted">{description}</p>}
          </div>
          <button className="icon-button" type="button" aria-label="Close dialog" onClick={onClose} disabled={busy}>
            <X size={20} aria-hidden="true" />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  );
}

const budgetStatus = { ok: 'On track', warn: 'Near limit', over: 'Over limit' } as const;

export function BudgetMeter({ budget }: { budget: BudgetProgress }) {
  const percent = budget.limitPaise > 0 ? Math.round(budget.spentPaise / budget.limitPaise * 100) : 0;
  return (
    <div className="budget-meter" data-status={budget.status}>
      <div className="budget-meter-title">
        <strong>{budget.category}</strong>
        <span>{budgetStatus[budget.status]}</span>
      </div>
      <div className="budget-track" role="meter" aria-label={`${budget.category} budget used`}
        aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, percent)} aria-valuetext={`${percent}% used`}>
        <div style={{ width: `${Math.min(percent, 100)}%` }} />
      </div>
      <p className="budget-meter-amount"><span className="amount">{money(budget.spentPaise)}</span> of {money(budget.limitPaise)}</p>
    </div>
  );
}
