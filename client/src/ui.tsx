import { ChevronLeft, ChevronRight, Moon, Sun, X } from 'lucide-react';
import { animate, AnimatePresence, motion, useInView, useReducedMotion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import type { BudgetProgress, Category } from '@ledgerline/shared';
import { currentMonth, money, monthLabel } from './format';
import { haptic } from './haptics';

export const spring = { type: 'spring', stiffness: 420, damping: 34 } as const;
export const softSpring = { type: 'spring', stiffness: 260, damping: 28 } as const;

/** Stagger children in with a short rise. Delay is capped so long lists don't crawl in. */
export const rise = (index = 0) => ({
  initial: { opacity: 0, y: 14 },
  animate: { opacity: 1, y: 0 },
  transition: { ...softSpring, delay: Math.min(index * 0.04, 0.4) },
});

export function BrandMark({ className = 'brand-mark' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 48 48" aria-hidden="true">
      <rect width="48" height="48" rx="14" fill="#c6ff3d" />
      <path d="M15.5 12.5v23h17" fill="none" stroke="#12100a" strokeWidth="4.4" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="32" cy="16" r="4.6" fill="#7c5cff" />
    </svg>
  );
}

export function Brand() {
  return <span className="brand"><BrandMark />Ledgerline</span>;
}

// Categories without their own render reuse the closest one.
const SHARED_ART: Partial<Record<Category, string>> = { 'Card repayment': 'bills', 'Self transfer': 'transfers' };

export function CategoryArt({ category, size = 44 }: { category: Category; size?: number }) {
  return (
    <span className="cat-art" style={{ width: size, height: size }}>
      <img src={`/art/${SHARED_ART[category] ?? category.toLowerCase()}.webp`} alt="" width={size} height={size} loading="lazy" decoding="async" />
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
  function toggle() {
    haptic();
    const next = dark ? 'light' : 'dark';
    const apply = () => {
      document.documentElement.dataset.theme = next;
      document.querySelectorAll('meta[name="theme-color"]').forEach((meta) => {
        meta.setAttribute('content', next === 'dark' ? '#0b0814' : '#f4f2fa');
      });
      setDark(!dark);
    };
    try { localStorage.setItem('ledgerline-theme', next); } catch { /* Keep the session preference. */ }
    if (document.startViewTransition && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      document.startViewTransition(apply);
    } else apply();
  }

  return (
    <button className="icon-button" type="button" aria-label={label} title={label} onClick={toggle}>
      <AnimatePresence mode="wait" initial={false}>
        <motion.span
          key={dark ? 'sun' : 'moon'}
          style={{ display: 'grid' }}
          initial={{ rotate: -90, scale: 0.4, opacity: 0 }}
          animate={{ rotate: 0, scale: 1, opacity: 1 }}
          exit={{ rotate: 90, scale: 0.4, opacity: 0 }}
          transition={spring}
        >
          {dark ? <Sun size={18} aria-hidden="true" /> : <Moon size={18} aria-hidden="true" />}
        </motion.span>
      </AnimatePresence>
    </button>
  );
}

/** A money figure that counts up from zero the first time it scrolls into view, and springs between values after. */
export function Money({ paise, className = 'amount' }: { paise: number; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const seen = useInView(ref, { once: true });
  const reduce = useReducedMotion();
  const shown = useRef(0);

  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    if (reduce || !seen) {
      if (reduce) node.textContent = money(paise);
      return;
    }
    const controls = animate(shown.current, paise, {
      duration: 0.9,
      ease: [0.16, 1, 0.3, 1],
      onUpdate: (value) => {
        shown.current = value;
        node.textContent = money(Math.round(value));
      },
    });
    return () => controls.stop();
  }, [paise, seen, reduce]);

  return (
    <span className={className}>
      <span ref={ref} aria-hidden="true">{money(reduce ? paise : 0)}</span>
      <span className="sr-only">{money(paise)}</span>
    </span>
  );
}

export function PageHeading({ title, description, actions }: {
  title: string; description?: string; actions?: ReactNode;
}) {
  return (
    <motion.header className="page-heading" {...rise()}>
      <div>
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </motion.header>
  );
}

const monthPattern = /^\d{4}-(0[1-9]|1[0-2])$/;

export function useMonth() {
  const [params, setParams] = useSearchParams();
  const selected = params.get('month');
  const now = currentMonth();
  // There's nothing to show after this month: a future month in the URL falls back to this one.
  const month = selected && monthPattern.test(selected) && selected <= now ? selected : now;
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

const slide = {
  enter: (direction: number) => ({ y: direction * 18, opacity: 0 }),
  center: { y: 0, opacity: 1 },
  exit: (direction: number) => ({ y: direction * -18, opacity: 0 }),
};

export function MonthControl({ month, onChange }: { month: string; onChange: (month: string) => void }) {
  const [direction, setDirection] = useState(1);
  function step(offset: number) {
    haptic();
    setDirection(offset);
    onChange(adjacentMonth(month, offset));
  }

  return (
    <div className="month-control" role="group" aria-label="Statement month">
      <button className="icon-button" type="button" aria-label="Previous month" onClick={() => step(-1)}>
        <ChevronLeft size={17} aria-hidden="true" />
      </button>
      <span aria-live="polite" style={{ overflow: 'hidden' }}>
        <AnimatePresence mode="popLayout" initial={false} custom={direction}>
          <motion.time
            key={month}
            dateTime={month}
            style={{ display: 'block' }}
            custom={direction}
            variants={slide}
            initial="enter"
            animate="center"
            exit="exit"
            transition={spring}
          >
            {monthLabel(month)}
          </motion.time>
        </AnimatePresence>
      </span>
      <button className="icon-button" type="button" aria-label="Next month" disabled={month >= currentMonth()} onClick={() => step(1)}>
        <ChevronRight size={17} aria-hidden="true" />
      </button>
    </div>
  );
}

export function Status({ title, description, action, error, art }: {
  title: string; description?: string; action?: ReactNode; error?: boolean; art?: string;
}) {
  return (
    <motion.div className={art ? 'status status-art' : 'status'} {...rise(1)}>
      {art && <img src={`/art/${art}.webp`} alt="" width={200} height={200} decoding="async" />}
      <div role={error ? 'alert' : undefined}>
        {art ? <h2 className="status-title">{title}</h2> : <p className="status-title">{title}</p>}
        {description && <p className="muted">{description}</p>}
      </div>
      {action && <div>{action}</div>}
    </motion.div>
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
      <AnimatePresence>
        {error && (
          <motion.span
            className="inline-error"
            id={`${htmlFor}-error`}
            initial={{ opacity: 0, x: -6 }}
            animate={{ opacity: 1, x: [6, -4, 2, 0] }}
            exit={{ opacity: 0 }}
          >
            {error}
          </motion.span>
        )}
      </AnimatePresence>
    </div>
  );
}

export function Sheet({ title, description, onClose, children, busy, art }: {
  title: string; description?: string; onClose: () => void; children: ReactNode; busy?: boolean; art?: ReactNode;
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
            {art}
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
        <motion.div
          initial={{ scaleX: 0 }}
          whileInView={{ scaleX: Math.min(percent, 100) / 100 }}
          viewport={{ once: true }}
          transition={{ ...softSpring, delay: 0.15 }}
        />
      </div>
      <p className="budget-meter-amount"><span className="amount">{money(budget.spentPaise)}</span> of {money(budget.limitPaise)}</p>
    </div>
  );
}
