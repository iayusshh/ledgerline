import { useRef, useEffect, useState, type FormEvent } from 'react';
import { ArrowRight } from 'lucide-react';
import { ApiError, errorMessage, setSession, useAuthenticate } from './api';
import { money } from './format';
import { Brand, Field, ThemeToggle } from './ui';
import './auth.css';

const specimen = [
  { day: '08 Dec', merchant: 'Swiggy', category: 'Food', paise: -41200 },
  { day: '07 Dec', merchant: 'Amazon', category: 'Shopping', paise: -219900 },
  { day: '01 Dec', merchant: 'Acme Technologies', category: 'Income', paise: 8500000 },
];

function PassbookSpecimen() {
  return (
    <div className="passbook-specimen" aria-hidden="true">
      <div className="specimen-masthead">
        <span>December 2026</span>
        <span>Sample ledger</span>
      </div>
      <div className="specimen-total">
        <span>Spent this month</span>
        <span className="amount">{money(261100)}</span>
      </div>
      <div className="specimen-transactions">
        {specimen.map(({ day, merchant, category, paise }) => (
          <div className="specimen-entry" key={merchant}>
            <span className="specimen-date">{day}</span>
            <span className="specimen-merchant">{merchant}<small>{category}</small></span>
            <span className={paise > 0 ? 'amount specimen-credit' : 'amount'}>
              {paise > 0 ? '+' : '−'}{money(Math.abs(paise))}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function Auth() {
  const [registering, setRegistering] = useState(false);
  const auth = useAuthenticate();
  const form = useRef<HTMLFormElement>(null);
  const details = auth.error instanceof ApiError ? auth.error.details : [];

  useEffect(() => {
    if (auth.error) form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [auth.error]);

  function fieldError(name: string) {
    return details.find((detail) => detail.path === name)?.message;
  }

  function fieldProps(name: string) {
    const error = fieldError(name);
    return {
      id: name,
      name,
      'aria-invalid': error ? true : undefined,
      'aria-describedby': error ? `${name}-error` : undefined,
    };
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const name = String(values.get('name') ?? '').trim();
    const email = String(values.get('email') ?? '').trim().toLowerCase();
    const password = String(values.get('password') ?? '');
    auth.mutate(registering ? { name, email, password } : { email, password }, { onSuccess: setSession });
  }

  const nameError = fieldError('name');
  const emailError = fieldError('email');
  const passwordError = fieldError('password');
  const action = registering ? 'Create account' : 'Sign in';

  return (
    <div className="auth-frame">
      <header className="auth-header">
        <Brand />
        <ThemeToggle />
      </header>
      <main className="auth-layout" id="main-content">
        <section className="auth-intro" aria-labelledby="auth-pitch">
          <div className="auth-editorial">
            <h1 id="auth-pitch">Your spending,<br />in good order.</h1>
            <p>Turn bank alerts and UPI screenshots into a personal spending ledger.</p>
          </div>
          <PassbookSpecimen />
        </section>
        <section className="auth-account" aria-labelledby="auth-title">
          <div className="auth-account-inner">
            <h2 id="auth-title">{action}</h2>
            <form
              ref={form}
              noValidate
              onSubmit={submit}
              onChange={() => { if (auth.isError) auth.reset(); }}
            >
              <fieldset className="form-stack" disabled={auth.isPending}>
                {registering && (
                  <Field label="Name" htmlFor="name" error={nameError}>
                    <input {...fieldProps('name')} autoComplete="name" maxLength={80} required />
                  </Field>
                )}
                <Field label="Email address" htmlFor="email" error={emailError}>
                  <input {...fieldProps('email')} type="email" autoComplete="email" autoCapitalize="none" required />
                </Field>
                <Field label="Password" htmlFor="password" error={passwordError}>
                  <input
                    {...fieldProps('password')}
                    type="password"
                    autoComplete={registering ? 'new-password' : 'current-password'}
                    minLength={8}
                    maxLength={128}
                    required
                  />
                </Field>
                {auth.error && !(nameError || emailError || passwordError) && (
                  <p className="inline-error" role="alert">{errorMessage(auth.error)}</p>
                )}
                <button className="button button-primary auth-submit" type="submit">
                  {auth.isPending ? (registering ? 'Creating account…' : 'Signing in…') : action}
                  <ArrowRight size={17} aria-hidden="true" />
                </button>
              </fieldset>
            </form>
            <p className="auth-switch">
              {registering ? 'Already have an account?' : 'New to Ledgerline?'}
              {' '}
              <button
                type="button"
                disabled={auth.isPending}
                onClick={() => {
                  auth.reset();
                  setRegistering((previous) => !previous);
                }}
              >
                {registering ? 'Sign in' : 'Create account'}
              </button>
            </p>
          </div>
        </section>
      </main>
    </div>
  );
}
