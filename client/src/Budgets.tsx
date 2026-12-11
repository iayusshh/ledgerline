import { useState, type FormEvent } from 'react';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { BUDGET_CATEGORIES, type BudgetProgress, type Category } from '@ledgerline/shared';
import { ApiError, errorMessage, useDeleteBudget, useSaveBudget, useSummary } from './api';
import { currentMonth, monthLabel } from './format';
import { motion } from 'motion/react';
import { haptic } from './haptics';
import { BudgetMeter, CategoryArt, Field, Loading, PageHeading, rise, Sheet, Status } from './ui';
import './budgets.css';

type BudgetDialog = { kind: 'new' } | { kind: 'edit' | 'remove'; budget: BudgetProgress };

interface BudgetFormProps {
  existing?: BudgetProgress;
  available: readonly Category[];
  onClose: () => void;
}

function BudgetForm({ existing, available, onClose }: BudgetFormProps) {
  const save = useSaveBudget();
  const [category, setCategory] = useState<Category | ''>(existing?.category ?? '');
  const [limit, setLimit] = useState(existing ? String(existing.limitPaise / 100) : '');
  const fieldErrors = save.error instanceof ApiError ? save.error.details : [];
  const categoryError = fieldErrors.find(({ path }) => path === 'category')?.message;
  const limitError = fieldErrors.find(({ path }) => path === 'limit')?.message;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!category) return;
    haptic();
    save.mutate({ category, limit: Number(limit) }, { onSuccess: () => { haptic('success'); onClose(); }, onError: () => haptic('error') });
  }

  return (
    <Sheet
      title={existing ? `Edit ${existing.category} budget` : 'Set a budget'}
      art={existing && <div className="transaction-sheet-art"><CategoryArt category={existing.category} size={96} /></div>}
      description="The same limit applies each month."
      onClose={onClose}
      busy={save.isPending}
    >
      <form className="form-stack" onSubmit={submit}>
        {!existing && (
          <Field htmlFor="budget-category" label="Category" error={categoryError}>
            <select
              id="budget-category"
              required
              disabled={save.isPending}
              aria-invalid={!!categoryError}
              aria-describedby={categoryError ? 'budget-category-error' : undefined}
              value={category}
              onChange={(event) => {
                setCategory(BUDGET_CATEGORIES.find((item) => item === event.target.value) ?? '');
                if (save.isError) save.reset();
              }}
            >
              <option value="" disabled>Choose a category</option>
              {available.map((item) => <option key={item}>{item}</option>)}
            </select>
          </Field>
        )}
        <Field htmlFor="budget-limit" label="Monthly limit (₹)" error={limitError}>
          <input
            id="budget-limit"
            type="number"
            inputMode="decimal"
            min="0.01"
            max="10000000"
            step="0.01"
            required
            disabled={save.isPending}
            aria-invalid={!!limitError}
            aria-describedby={limitError ? 'budget-limit-error' : undefined}
            value={limit}
            onChange={(event) => {
              setLimit(event.target.value);
              if (save.isError) save.reset();
            }}
          />
        </Field>
        {save.isError && !categoryError && !limitError && (
          <p className="inline-error" role="alert">{errorMessage(save.error)}</p>
        )}
        <div className="budget-sheet-actions">
          <button type="button" className="button" onClick={onClose} disabled={save.isPending}>Cancel</button>
          <button type="submit" className="button button-primary" disabled={save.isPending}>
            {save.isPending ? 'Saving…' : existing ? 'Save changes' : 'Set budget'}
          </button>
        </div>
      </form>
    </Sheet>
  );
}

function RemoveBudget({ category, onClose }: { category: Category; onClose: () => void }) {
  const remove = useDeleteBudget();

  return (
    <Sheet
      title={`Remove ${category} budget?`}
      busy={remove.isPending}
      onClose={onClose}
    >
      {remove.isError && <p className="inline-error" role="alert">{errorMessage(remove.error)}</p>}
      <div className="budget-sheet-actions">
        <button type="button" className="button" onClick={onClose} disabled={remove.isPending}>Cancel</button>
        <button
          type="button"
          className="button button-danger"
          onClick={() => { haptic('warn'); remove.mutate(category, { onSuccess: onClose, onError: () => haptic('error') }); }}
          disabled={remove.isPending}
        >
          {remove.isPending ? 'Removing…' : 'Remove budget'}
        </button>
      </div>
    </Sheet>
  );
}

export function Budgets() {
  const month = currentMonth();
  const summary = useSummary(month);
  const [dialog, setDialog] = useState<BudgetDialog | null>(null);
  const budgets = summary.data?.budgets ?? [];
  const available = BUDGET_CATEGORIES.filter((category) => !budgets.some((budget) => budget.category === category));
  const openNew = () => { haptic(); setDialog({ kind: 'new' }); };
  const allOnTrack = budgets.length > 0 && budgets.every(({ status }) => status === 'ok');
  const close = () => setDialog(null);

  return (
    <div className="budgets-page">
      <PageHeading
        title="Budgets"
        description="Set monthly spending limits by category."
        actions={budgets.length > 0 && available.length > 0 && (
          <button type="button" className="button button-primary" onClick={openNew}>
            <Plus size={16} aria-hidden="true" /> Set a budget
          </button>
        )}
      />
      {summary.isPending ? <Loading label="Opening your budgets…" /> : summary.isError ? (
        <Status
          title="Couldn’t load your budgets"
          description={errorMessage(summary.error)}
          error
          action={<button type="button" className="button" onClick={() => void summary.refetch()}>Retry</button>}
        />
      ) : budgets.length ? (
        <section aria-labelledby="budget-progress-title">
          {allOnTrack && (
            <motion.div className="budgets-win card" {...rise(1)}>
              <img src="/art/budget-win.webp" alt="" width={96} height={96} />
              <div>
                <p className="panel-title">Every budget is on track</p>
                <p className="muted">Nothing is past 80% of its limit in {monthLabel(month)}.</p>
              </div>
            </motion.div>
          )}
          <header className="budgets-period">
            <h2 className="panel-title" id="budget-progress-title">Monthly progress</h2>
            <span className="muted">{monthLabel(month)}</span>
          </header>
          <ul className="budgets-list">
            {budgets.map((budget, index) => (
              <motion.li className="budgets-row card" key={budget.category} data-status={budget.status} {...rise(index + 2)} whileHover={{ y: -3 }}>
                <CategoryArt category={budget.category} size={72} />
                <div className="budgets-meter"><BudgetMeter budget={budget} /></div>
                <div className="budgets-row-actions">
                  <button
                    type="button"
                    className="icon-button"
                    aria-label={`Edit ${budget.category} budget`}
                    title={`Edit ${budget.category} budget`}
                    onClick={() => { haptic(); setDialog({ kind: 'edit', budget }); }}
                  >
                    <Pencil size={16} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="icon-button budgets-remove"
                    aria-label={`Remove ${budget.category} budget`}
                    title={`Remove ${budget.category} budget`}
                    onClick={() => { haptic(); setDialog({ kind: 'remove', budget }); }}
                  >
                    <Trash2 size={16} aria-hidden="true" />
                  </button>
                </div>
              </motion.li>
            ))}
          </ul>
        </section>
      ) : (
        <Status
          art="empty-budgets"
          title="No budgets yet"
          description="Pick a spending category and give it a monthly limit. Ledgerline warns you at 80%."
          action={<button type="button" className="button button-primary" onClick={openNew}><Plus size={16} aria-hidden="true" /> Set a budget</button>}
        />
      )}
      {dialog?.kind === 'remove' ? <RemoveBudget category={dialog.budget.category} onClose={close} /> : dialog && (
        <BudgetForm
          existing={dialog.kind === 'edit' ? dialog.budget : undefined}
          available={available}
          onClose={close}
        />
      )}
    </div>
  );
}
