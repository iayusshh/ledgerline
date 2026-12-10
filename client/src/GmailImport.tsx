import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { ArrowRight, LoaderCircle, RefreshCw } from 'lucide-react';
import type { GmailSyncResult } from '@ledgerline/shared';
import {
  errorMessage, finishGmailConnect, useConnectGmail, useDisconnectGmail, useGmail, useSyncGmail,
} from './api';
import { dateTimeLabel } from './format';
import { haptic } from './haptics';
import { Loading } from './ui';

// Query parameters Google appends when it redirects back to /import.
const GOOGLE_PARAMS = ['code', 'state', 'scope', 'error', 'authuser', 'prompt', 'hd', 'iss'];
export const isGoogleRedirect = (params: URLSearchParams) => params.has('code') || params.has('error');

export function GmailImport({ onSynced }: { onSynced: (sync: GmailSyncResult) => void }) {
  const status = useGmail();
  const connect = useConnectGmail();
  const sync = useSyncGmail();
  const disconnect = useDisconnectGmail();
  const [params, setParams] = useSearchParams();
  const [finishing, setFinishing] = useState(false);
  const [redirectError, setRedirectError] = useState('');
  const [lastSync, setLastSync] = useState<GmailSyncResult | null>(null);
  const handled = useRef(false);

  // Back from Google's consent screen: exchange the code once (a code is single-use), then tidy the URL.
  useEffect(() => {
    if (handled.current || !isGoogleRedirect(params)) return;
    handled.current = true;
    const code = params.get('code');
    const state = params.get('state');
    const next = new URLSearchParams(params);
    GOOGLE_PARAMS.forEach((key) => next.delete(key));
    setParams(next, { replace: true });
    if (!code || !state) {
      setRedirectError('Gmail wasn’t connected because Google access was not granted.');
      return;
    }
    setFinishing(true);
    finishGmailConnect({ code, state })
      .catch((err: unknown) => setRedirectError(errorMessage(err)))
      .finally(() => setFinishing(false));
  }, [params, setParams]);

  const actions = [connect, sync, disconnect];
  const error = actions.find((action) => action.error)?.error;
  const busy = actions.some((action) => action.isPending);
  const start = () => {
    actions.forEach((action) => action.reset());
    setRedirectError('');
  };

  if (status.isPending || finishing) {
    return <Loading label={finishing ? 'Connecting Gmail…' : 'Checking Gmail…'} />;
  }
  if (status.isError) return <p className="inline-error" role="alert">{errorMessage(status.error)}</p>;
  const gmail = status.data;

  if (!gmail.configured) {
    return (
      <>
        <h2 className="panel-title">Gmail</h2>
        <p className="gmail-note">
          Gmail linking isn’t set up on this server yet. You can still download alerts from Gmail
          (⋮ → Download message) and add them under Email files.
        </p>
      </>
    );
  }

  const feedback = (
    <>
      {redirectError && <p className="inline-error" role="alert">{redirectError}</p>}
      {error && <p className="inline-error" role="alert">{errorMessage(error)}</p>}
    </>
  );
  const privacy = (
    <p className="import-privacy muted">
      Read-only access. Ledgerline keeps the extracted transaction details and discards the emails.
      Disconnecting revokes access and keeps your transactions.
    </p>
  );

  if (!gmail.connected) {
    return (
      <>
        <h2 className="panel-title">Connect Gmail</h2>
        <p className="gmail-note">
          Ledgerline searches your inbox for transaction alerts from HDFC, ICICI, SBI, Axis, Kotak and
          IDFC FIRST. The first sync looks back 90 days.
        </p>
        <p className="gmail-note muted">
          Ledgerline is in Google’s testing mode, so Google shows an “unverified app” screen and asks
          you to connect again every 7 days.
        </p>
        {feedback}
        <div className="import-submit-row">
          <button
            className="button button-primary"
            type="button"
            disabled={busy}
            onClick={() => { haptic(); start(); connect.mutate(undefined, { onError: () => haptic('error') }); }}
          >
            Connect Gmail <ArrowRight size={16} aria-hidden="true" />
          </button>
        </div>
        {privacy}
      </>
    );
  }

  return (
    <>
      <h2 className="panel-title">Gmail</h2>
      <dl className="gmail-account">
        <div><dt>Connected as</dt><dd>{gmail.email}</dd></div>
        <div><dt>Last synced</dt><dd>{gmail.lastSyncedAt ? dateTimeLabel(gmail.lastSyncedAt) : 'Not yet'}</dd></div>
      </dl>
      {lastSync && lastSync.remaining > 0 && (
        <p className="gmail-note">{lastSync.remaining} more emails to go. Sync again to continue.</p>
      )}
      {lastSync?.results.length === 0 && <p className="gmail-note muted">No new bank alerts since the last sync.</p>}
      {feedback}
      <div className="import-submit-row">
        <button
          className="button button-primary"
          type="button"
          disabled={busy}
          onClick={() => {
            haptic();
            start();
            sync.mutate(undefined, {
              onSuccess: (result) => {
                const failed = result.results.filter(({ outcome }) => outcome === 'failed').length;
                haptic(failed && failed === result.results.length ? 'error' : failed ? 'warn' : 'success');
                setLastSync(result);
                onSynced(result);
              },
              onError: () => haptic('error'),
            });
          }}
        >
          <RefreshCw size={16} aria-hidden="true" /> Sync now
        </button>
        <button
          className="button button-quiet"
          type="button"
          disabled={busy}
          onClick={() => { haptic(); start(); disconnect.mutate(undefined, { onSuccess: () => setLastSync(null) }); }}
        >
          Disconnect
        </button>
        <span className="import-progress muted" role="status">
          {sync.isPending && (
            <>
              <LoaderCircle size={16} className="import-spinner" aria-hidden="true" />
              Searching Gmail for bank alerts…
            </>
          )}
        </span>
      </div>
      {privacy}
    </>
  );
}
