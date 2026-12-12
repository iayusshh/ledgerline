import { CreditCard, Landmark, Plus, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useState, type FormEvent } from 'react';
import type { AccountKind, ProfileAccount, UserDTO } from '@ledgerline/shared';
import { ApiError, errorMessage, useProfile, useSaveProfileAccounts, type ProfileAccountInput } from './api';
import { haptic } from './haptics';
import { CategoryArt, Field, Loading, softSpring, Sheet, Status } from './ui';
import './profile.css';

type Row = { key: string; id?: string; kind: AccountKind; bank: string; last4: string; balance: string };

let nextKey = 0;
const toRow = (a: ProfileAccount): Row => ({
  key: a.id, id: a.id, kind: a.kind, bank: a.bank, last4: a.last4, balance: a.balancePaise === null ? '' : String(a.balancePaise / 100),
});
const blank = (kind: AccountKind): Row => ({ key: `new-${nextKey++}`, kind, bank: '', last4: '', balance: '' });

const SECTIONS = [
  { kind: 'bank', title: 'Bank accounts', add: 'Add bank account', icon: Landmark, hint: 'Enter today’s balance and Ledgerline keeps it up to date from the payments you import.' },
  { kind: 'card', title: 'Credit cards', add: 'Add credit card', icon: CreditCard, hint: 'Bills and payments are matched to these by their last 4 digits.' },
] as const;

function AccountsForm({ initial, banks, onClose }: { initial: ProfileAccount[]; banks: string[]; onClose: () => void }) {
  const save = useSaveProfileAccounts();
  const [rows, setRows] = useState(() => initial.map(toRow));
  const errors = save.error instanceof ApiError ? save.error.details : [];
  const errorFor = (index: number, field: string) => errors.find(({ path }) => path === `accounts.${index}.${field}`)?.message;
  const unmapped = errors.find(({ path }) => !/^accounts\.\d+\.(bank|last4|balance)$/.test(path));

  function update(key: string, patch: Partial<Row>) {
    setRows((current) => current.map((row) => (row.key === key ? { ...row, ...patch } : row)));
    if (save.isError) save.reset();
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    haptic();
    const accounts: ProfileAccountInput[] = rows.map(({ id, kind, bank, last4, balance }) => ({
      id, kind, bank: bank.trim(), last4: last4.trim(), balance: kind === 'bank' && balance.trim() !== '' ? Number(balance) : null,
    }));
    save.mutate(accounts, { onSuccess: () => { haptic('success'); onClose(); }, onError: () => haptic('error') });
  }

  return (
    <form className="form-stack" onSubmit={submit}>
      <datalist id="profile-banks">{banks.map((bank) => <option key={bank} value={bank} />)}</datalist>
      {SECTIONS.map(({ kind, title, add, icon: Icon, hint }) => (
        <section key={kind} className="profile-section" aria-labelledby={`profile-${kind}`}>
          <div className="profile-section-head">
            <h3 id={`profile-${kind}`}><Icon size={17} aria-hidden="true" />{title}</h3>
            <p className="muted">{hint}</p>
          </div>
          <ul className="profile-list">
            <AnimatePresence initial={false}>
              {rows.map((row, index) => row.kind === kind && (
                <motion.li
                  key={row.key}
                  className="profile-entry"
                  data-kind={kind}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.97 }}
                  transition={softSpring}
                  layout
                >
                  <Field htmlFor={`bank-${row.key}`} label="Bank" error={errorFor(index, 'bank')}>
                    <input
                      id={`bank-${row.key}`}
                      list="profile-banks"
                      required
                      autoComplete="off"
                      placeholder="Search banks"
                      disabled={save.isPending}
                      aria-invalid={!!errorFor(index, 'bank')}
                      aria-describedby={errorFor(index, 'bank') ? `bank-${row.key}-error` : undefined}
                      value={row.bank}
                      onChange={(event) => update(row.key, { bank: event.target.value })}
                    />
                  </Field>
                  <Field htmlFor={`last4-${row.key}`} label="Last 4 digits" error={errorFor(index, 'last4')}>
                    <input
                      id={`last4-${row.key}`}
                      inputMode="numeric"
                      pattern="[0-9]{4}"
                      required
                      placeholder="1234"
                      disabled={save.isPending}
                      aria-invalid={!!errorFor(index, 'last4')}
                      aria-describedby={errorFor(index, 'last4') ? `last4-${row.key}-error` : undefined}
                      value={row.last4}
                      onChange={(event) => update(row.key, { last4: event.target.value.replace(/\D/g, '').slice(0, 4) })}
                    />
                  </Field>
                  {kind === 'bank' && (
                    <Field htmlFor={`balance-${row.key}`} label="Balance (₹)" error={errorFor(index, 'balance')}>
                      <input
                        id={`balance-${row.key}`}
                        type="number"
                        inputMode="decimal"
                        min="0"
                        step="0.01"
                        placeholder="Optional"
                        disabled={save.isPending}
                        aria-invalid={!!errorFor(index, 'balance')}
                        aria-describedby={errorFor(index, 'balance') ? `balance-${row.key}-error` : undefined}
                        value={row.balance}
                        onChange={(event) => update(row.key, { balance: event.target.value })}
                      />
                    </Field>
                  )}
                  <button
                    type="button"
                    className="icon-button profile-remove"
                    aria-label={`Remove ${row.bank || title.slice(0, -1).toLowerCase()}${row.last4 ? ` ending ${row.last4}` : ''}`}
                    disabled={save.isPending}
                    onClick={() => { haptic(); setRows((current) => current.filter(({ key }) => key !== row.key)); }}
                  >
                    <X size={17} aria-hidden="true" />
                  </button>
                </motion.li>
              ))}
            </AnimatePresence>
          </ul>
          <button
            type="button"
            className="button button-quiet profile-add"
            disabled={save.isPending || rows.length >= 20}
            onClick={() => { haptic(); setRows((current) => [...current, blank(kind)]); }}
          >
            <Plus size={16} aria-hidden="true" />{add}
          </button>
        </section>
      ))}
      {save.isError && (unmapped || !errors.length) && (
        <p className="inline-error" role="alert">{unmapped?.message ?? errorMessage(save.error)}</p>
      )}
      <div className="transaction-sheet-actions">
        <button type="button" className="button" onClick={onClose} disabled={save.isPending}>Cancel</button>
        <button type="submit" className="button button-primary" disabled={save.isPending}>
          {save.isPending ? 'Saving…' : 'Save accounts'}
        </button>
      </div>
    </form>
  );
}

export function ProfileSheet({ user, onClose }: { user: UserDTO; onClose: () => void }) {
  const profile = useProfile();
  return (
    <Sheet
      title={user.name}
      description={user.demo ? 'Demo account: deleted when you sign out, or after 24 hours' : user.email}
      art={<div className="transaction-sheet-art"><CategoryArt category="Transfers" size={96} /></div>}
      onClose={onClose}
    >
      {profile.isPending ? <Loading label="Opening your profile…" /> : profile.isError ? (
        <Status
          error
          title="Couldn’t load your profile"
          description={errorMessage(profile.error)}
          action={<button type="button" className="button" onClick={() => void profile.refetch()}>Retry</button>}
        />
      ) : <AccountsForm initial={profile.data.accounts} banks={profile.data.banks} onClose={onClose} />}
    </Sheet>
  );
}
