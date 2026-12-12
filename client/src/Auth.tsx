import { useRef, useEffect, useState, type FormEvent } from 'react';
import { ArrowRight, Sparkles } from 'lucide-react';
import { motion } from 'motion/react';
import { haptic } from './haptics';
import { ApiError, errorMessage, setSession, useAuthenticate, useStartDemo } from './api';
import { money } from './format';
import { Brand, Field, ThemeToggle } from './ui';
import './auth.css';

const specimen = [
  { merchant: 'Swiggy', detail: 'Food · UPI', paise: -41200, art: 'food' },
  { merchant: 'Acme Technologies', detail: 'Income · NEFT', paise: 8500000, art: 'income' },
  { merchant: 'Amazon', detail: 'Merged email + screenshot', paise: -219900, art: 'shopping' },
];

function HeroArt() {
  return (
    <div className="auth-art" aria-hidden="true">
      <img className="auth-ribbons only-dark" src="/art/bg-ribbons-dark.webp" alt="" />
      <img className="auth-ribbons only-light" src="/art/bg-ribbons-light.webp" alt="" />
      <div className="auth-hero">
        <motion.img
          src="/art/auth-hero.webp"
          alt=""
          initial={{ opacity: 0, scale: 0.9, y: 30 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          transition={{ type: 'spring', stiffness: 120, damping: 18 }}
        />
      </div>
      {specimen.map(({ merchant, detail, paise, art }, index) => (
        <div className={`auth-float auth-float-${index}`} key={merchant}>
          <motion.div
            className="auth-float-card"
            initial={{ opacity: 0, y: 24, scale: 0.92 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            transition={{ type: 'spring', stiffness: 200, damping: 20, delay: 0.35 + index * 0.12 }}
          >
            <img src={`/art/${art}.webp`} alt="" width={40} height={40} />
            <span><strong>{merchant}</strong><small>{detail}</small></span>
            <span className={paise > 0 ? 'amount auth-credit' : 'amount'}>{paise > 0 ? '+' : '−'}{money(Math.abs(paise))}</span>
          </motion.div>
        </div>
      ))}
    </div>
  );
}

export function Auth() {
  const [registering, setRegistering] = useState(false);
  const auth = useAuthenticate();
  const demo = useStartDemo();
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
    haptic();
    auth.mutate(registering ? { name, email, password } : { email, password }, {
      onSuccess: (session) => { haptic('success'); setSession(session); },
      onError: () => haptic('error'),
    });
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
          <motion.div
            className="auth-editorial"
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.6, ease: [0.16, 1, 0.3, 1] }}
          >
            <h1 id="auth-pitch">Every payment, <em>one ledger.</em></h1>
            <p>Ledgerline reads Indian bank alert emails and UPI screenshots, then files each payment by category. A payment that arrives both ways is stored once.</p>
          </motion.div>
          <HeroArt />
        </section>
        <section className="auth-account" aria-labelledby="auth-title">
          <motion.div
            className="auth-account-inner card"
            initial={{ opacity: 0, y: 24 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ type: 'spring', stiffness: 200, damping: 24, delay: 0.1 }}
          >
            <h2 id="auth-title">{action}</h2>
            <form
              ref={form}
              noValidate
              onSubmit={submit}
              onChange={() => { if (auth.isError) auth.reset(); }}
            >
              <fieldset className="form-stack" disabled={auth.isPending || demo.isPending}>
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
            <div className="auth-demo">
              <span className="auth-or">or</span>
              <button
                type="button"
                className="button auth-demo-button"
                disabled={auth.isPending || demo.isPending}
                onClick={() => {
                  haptic();
                  demo.mutate(undefined, {
                    onSuccess: (session) => { haptic('success'); setSession(session); },
                    onError: () => haptic('error'),
                  });
                }}
              >
                <Sparkles size={17} aria-hidden="true" />
                {demo.isPending ? 'Setting up your demo…' : 'Try the demo, no sign-up'}
              </button>
              <p className="auth-demo-note">Six months of sample payments, yours alone. Deleted when you sign out, or after 24 hours.</p>
              {demo.isError && <p className="inline-error" role="alert">{errorMessage(demo.error)}</p>}
            </div>
            <p className="auth-switch">
              {registering ? 'Already have an account?' : 'New to Ledgerline?'}
              {' '}
              <button
                type="button"
                disabled={auth.isPending || demo.isPending}
                onClick={() => {
                  haptic();
                  auth.reset();
                  setRegistering((previous) => !previous);
                }}
              >
                {registering ? 'Sign in' : 'Create account'}
              </button>
            </p>
          </motion.div>
        </section>
      </main>
    </div>
  );
}
