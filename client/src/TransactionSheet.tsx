import { Minus, Plus, Trash2 } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { CATEGORIES, MODES, MODE_LABELS } from '@ledgerline/shared';
import type { Direction, TransactionDTO } from '@ledgerline/shared';
import { ApiError, errorMessage, useDeleteTransaction, useSaveTransaction } from './api';
import { dateInputISO, dayKey, money, todayKey } from './format';
import { haptic } from './haptics';
import { CategoryArt, Field, Sheet, spring } from './ui';

const SPLIT_MODES = [
  { id: 'off', label: 'Not split' },
  { id: 'ways', label: 'Equally' },
  { id: 'custom', label: 'Custom' },
] as const;
type SplitMode = (typeof SPLIT_MODES)[number]['id'];

/** How many equal ways give this share, so a saved equal split reopens as one. */
function waysFor(amountPaise: number, sharePaise: number) {
  for (let ways = 2; ways <= 10; ways++) if (Math.round(amountPaise / ways) === sharePaise) return ways;
  return undefined;
}

const toPaise = (rupees: string) => Math.round(Number(rupees) * 100) || 0;

const reveal = {
  initial: { opacity: 0, y: -6 },
  animate: { opacity: 1, y: 0 },
  exit: { opacity: 0, transition: { duration: 0.12 } },
  transition: spring,
};

export function TransactionSheet({
  entry,
  month,
  onClose,
}: {
  entry?: TransactionDTO;
  month: string;
  onClose: () => void;
}) {
  const fieldPrefix = useId();
  const save = useSaveTransaction();
  const remove = useDeleteTransaction();
  const [confirming, setConfirming] = useState(false);
  const cancelDelete = useRef<HTMLButtonElement>(null);
  const openDelete = useRef<HTMLButtonElement>(null);
  const busy = save.isPending || remove.isPending;
  const details = save.error instanceof ApiError ? save.error.details ?? [] : [];
  const hasFormError = save.error && (details.length === 0 || details.some(({ path }) => !path));
  const today = todayKey();
  const initialDay = entry ? dayKey(entry.occurredAt) : month < today.slice(0, 7) ? `${month}-01` : today;
  const savedWays = entry?.sharePaise != null ? waysFor(entry.amountPaise, entry.sharePaise) : undefined;
  const [direction, setDirection] = useState<Direction>(entry?.direction ?? 'debit');
  const [amountPaise, setAmountPaise] = useState(entry?.amountPaise ?? 0);
  const [split, setSplit] = useState<SplitMode>(entry?.sharePaise == null ? 'off' : savedWays ? 'ways' : 'custom');
  const [ways, setWays] = useState(savedWays ?? 2);
  const [customPaise, setCustomPaise] = useState(entry?.sharePaise ?? 0);
  const sharePaise = direction !== 'debit' || split === 'off' ? null : split === 'ways' ? Math.round(amountPaise / ways) : customPaise;

  useEffect(() => {
    if (confirming) cancelDelete.current?.focus();
  }, [confirming]);

  function fieldError(key: string) {
    return details.find(({ path }) => path === key)?.message;
  }

  function fieldProps(key: string) {
    const id = `${fieldPrefix}-${key}`;
    const invalid = Boolean(fieldError(key));
    return {
      id,
      name: key,
      'aria-invalid': invalid,
      'aria-describedby': invalid ? `${id}-error` : undefined,
    };
  }

  const saved = { onSuccess: () => { haptic('success'); onClose(); }, onError: () => haptic('error') };

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || confirming) return;
    haptic();

    const form = new FormData(event.currentTarget);
    const amount = Number(form.get('amount'));
    const merchant = String(form.get('merchant')).trim();
    const day = String(form.get('occurredAt'));
    const note = String(form.get('note')).trim();
    const category = CATEGORIES.find((value) => value === form.get('category'));

    if (!entry) {
      const mode = MODES.find((value) => value === form.get('mode')) ?? 'cash';
      const share = sharePaise === null ? undefined : sharePaise / 100;
      save.mutate(
        { body: { amount, merchant, category, occurredAt: dateInputISO(day), note, direction, mode, share } },
        saved,
      );
      return;
    }

    const applyToMerchant = form.get('applyToMerchant') === 'on';
    const body = {
      ...(amount !== entry.amountPaise / 100 && { amount }),
      ...(merchant !== entry.merchant && { merchant }),
      ...(day !== initialDay && { occurredAt: dateInputISO(day) }),
      ...(note !== entry.note && { note }),
      ...(sharePaise !== entry.sharePaise && { share: sharePaise === null ? null : sharePaise / 100 }),
      ...(category && (category !== entry.category || applyToMerchant) && { category, applyToMerchant }),
    };
    if (Object.keys(body).length === 0) {
      if (entry.needsReview) save.mutate({ id: entry.id, body: { note } }, saved);
      else onClose();
      return;
    }
    save.mutate({ id: entry.id, body }, saved);
  }

  return (
    <Sheet
      title={entry ? 'Edit transaction' : 'Add a transaction'}
      description={entry ? undefined : 'Enter a payment directly in your ledger.'}
      busy={busy}
      onClose={onClose}
      art={entry && <div className="transaction-sheet-art"><CategoryArt category={entry.category} size={96} /></div>}
    >
      {entry && (
        <div className="transaction-sheet-entry">
          <div>
            <p>{entry.merchant}</p>
            <p className="muted">
              {[entry.bank, entry.accountLast4 && `•• ${entry.accountLast4}`, MODE_LABELS[entry.mode]].filter(Boolean).join(' · ')}
            </p>
          </div>
          <span className={entry.direction === 'credit' ? 'amount transaction-credit' : 'amount'}>
            {entry.direction === 'credit' ? '+' : '−'}{money(entry.amountPaise)}
          </span>
        </div>
      )}
      <form className="form-stack" onSubmit={submit}>
        <fieldset disabled={busy} className="transaction-fields">
          <Field label="Merchant" htmlFor={fieldProps('merchant').id} error={fieldError('merchant')}>
            <input {...fieldProps('merchant')} required maxLength={120} defaultValue={entry?.merchant ?? ''} />
          </Field>
          <div className="transaction-field-row">
            <Field label="Amount (₹)" htmlFor={fieldProps('amount').id} error={fieldError('amount')}>
              <input
                {...fieldProps('amount')}
                required
                type="number"
                inputMode="decimal"
                min="0.01"
                max="10000000"
                step="0.01"
                placeholder="0.00"
                defaultValue={entry ? (entry.amountPaise / 100).toFixed(2) : ''}
                onChange={(event) => setAmountPaise(toPaise(event.currentTarget.value))}
              />
            </Field>
            <Field label="Date (IST)" htmlFor={fieldProps('occurredAt').id} error={fieldError('occurredAt')}>
              <input {...fieldProps('occurredAt')} type="date" required max={entry ? undefined : today} defaultValue={initialDay} />
            </Field>
          </div>
          {!entry && (
            <div className="transaction-field-row">
              <Field label="Direction" htmlFor={fieldProps('direction').id} error={fieldError('direction')}>
                <select {...fieldProps('direction')} value={direction} onChange={(event) => setDirection(event.currentTarget.value === 'credit' ? 'credit' : 'debit')}>
                  <option value="debit">Debit</option>
                  <option value="credit">Credit</option>
                </select>
              </Field>
              <Field label="Payment mode" htmlFor={fieldProps('mode').id} error={fieldError('mode')}>
                <select {...fieldProps('mode')} defaultValue="cash">
                  {MODES.map((mode) => <option key={mode} value={mode}>{MODE_LABELS[mode]}</option>)}
                </select>
              </Field>
            </div>
          )}
          {direction === 'debit' && (
            <fieldset className="split">
              <legend>Split this payment</legend>
              <div className="split-modes">
                {SPLIT_MODES.map(({ id, label }) => (
                  <label key={id} className="split-mode" data-active={split === id || undefined}>
                    {split === id && <motion.span layoutId="split-pill" className="split-pill" transition={spring} />}
                    <input
                      className="sr-only"
                      type="radio"
                      name="split"
                      checked={split === id}
                      onChange={() => {
                        haptic();
                        if (id === 'custom' && sharePaise !== null) setCustomPaise(sharePaise);
                        setSplit(id);
                      }}
                    />
                    <span>{label}</span>
                  </label>
                ))}
              </div>
              <AnimatePresence mode="wait" initial={false}>
                {split === 'ways' && (
                  <motion.div key="ways" className="split-ways" role="group" aria-label="Number of people sharing" {...reveal}>
                    <button type="button" className="icon-button" aria-label="Fewer people" disabled={ways <= 2} onClick={() => { haptic(); setWays(ways - 1); }}>
                      <Minus size={17} aria-hidden="true" />
                    </button>
                    <span>{ways} ways</span>
                    <button type="button" className="icon-button" aria-label="More people" disabled={ways >= 10} onClick={() => { haptic(); setWays(ways + 1); }}>
                      <Plus size={17} aria-hidden="true" />
                    </button>
                  </motion.div>
                )}
                {split === 'custom' && (
                  <motion.div key="custom" {...reveal}>
                    <Field label="Your share (₹)" htmlFor={fieldProps('share').id} error={fieldError('share')}>
                      <input
                        {...fieldProps('share')}
                        required
                        type="number"
                        inputMode="decimal"
                        min="0.01"
                        max={amountPaise > 0 ? (amountPaise / 100).toFixed(2) : undefined}
                        step="0.01"
                        placeholder="0.00"
                        defaultValue={customPaise > 0 ? (customPaise / 100).toFixed(2) : ''}
                        onChange={(event) => setCustomPaise(toPaise(event.currentTarget.value))}
                      />
                    </Field>
                  </motion.div>
                )}
              </AnimatePresence>
              <p className="split-summary" role="status">
                {sharePaise !== null && sharePaise > 0 && amountPaise > 0 && (
                  <>Your share <span className="amount">{money(sharePaise)}</span> of {money(amountPaise)}</>
                )}
              </p>
            </fieldset>
          )}
          <Field label="Category" htmlFor={fieldProps('category').id} error={fieldError('category')}>
            <select {...fieldProps('category')} defaultValue={entry?.category ?? ''}>
              {!entry && <option value="">Choose automatically</option>}
              {CATEGORIES.map((category) => <option key={category}>{category}</option>)}
            </select>
          </Field>
          {entry && (
            <label className="transaction-apply">
              <input type="checkbox" name="applyToMerchant" />
              Apply to all payments to this merchant
            </label>
          )}
          <Field label="Note" htmlFor={fieldProps('note').id} error={fieldError('note')}>
            <textarea {...fieldProps('note')} rows={3} maxLength={500} defaultValue={entry?.note ?? ''} />
          </Field>
        </fieldset>

        {hasFormError && <p className="inline-error" role="alert">{errorMessage(save.error)}</p>}
        {confirming && entry && (
          <div className="transaction-delete" role="group" aria-label="Confirm transaction deletion">
            <p>Delete this payment?</p>
            <p className="muted">The entry will be permanently removed from your ledger.</p>
            {remove.error && <p className="inline-error" role="alert">{errorMessage(remove.error)}</p>}
            <div className="transaction-delete-actions">
              <button
                type="button"
                className="button"
                ref={cancelDelete}
                disabled={busy}
                onClick={() => {
                  setConfirming(false);
                  remove.reset();
                  openDelete.current?.focus();
                }}
              >
                Keep entry
              </button>
              <button
                type="button"
                className="button button-danger"
                disabled={busy}
                onClick={() => remove.mutate(entry.id, { onSuccess: () => { haptic('success'); onClose(); }, onError: () => haptic('error') })}
              >
                {remove.isPending ? 'Deleting…' : 'Delete entry'}
              </button>
            </div>
          </div>
        )}
        <div className="transaction-sheet-actions">
          {entry && (
            <button
              type="button"
              ref={openDelete}
              className="button button-quiet transaction-delete-toggle"
              disabled={busy}
              aria-expanded={confirming}
              onClick={() => { haptic('warn'); setConfirming(true); }}
            >
              <Trash2 size={16} aria-hidden="true" />
              Delete
            </button>
          )}
          <button type="button" className="button transaction-cancel" disabled={busy} onClick={onClose}>Cancel</button>
          <button type="submit" className="button button-primary" disabled={busy || confirming}>
            {save.isPending ? 'Saving…' : entry ? 'Save changes' : 'Add transaction'}
          </button>
        </div>
      </form>
    </Sheet>
  );
}
