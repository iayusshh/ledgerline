import { useState, type DragEvent, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import {
  ArrowRight, Check, CircleAlert, Copy, CreditCard, FileText, GitMerge, Image,
  Inbox, LoaderCircle, Mail, MailSearch, Upload, X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import type { GmailSync, ImportOutcome, ImportResult } from '@ledgerline/shared';
import { errorMessage, useImport, useMe } from './api';
import { dayKey, money } from './format';
import { GmailImport, isGoogleRedirect } from './GmailImport';
import { SAMPLE_ALERTS } from './sample-alerts';
import { haptic } from './haptics';
import { PageHeading, rise, spring, useMonth } from './ui';
import './import.css';

const modes = [
  { id: 'text', label: 'Paste alerts', short: 'Paste', icon: FileText },
  { id: 'emails', label: 'Email files', short: 'Files', icon: Mail },
  { id: 'screenshots', label: 'Screenshots', short: 'Images', icon: Image },
  { id: 'gmail', label: 'Gmail', short: 'Gmail', icon: MailSearch },
] as const;
type ImportMode = (typeof modes)[number]['id'];
type UploadMode = Exclude<ImportMode, 'text' | 'gmail'>;

const outcomes = {
  created: { label: 'Created', icon: Check },
  merged: { label: 'Merged with existing', icon: GitMerge },
  duplicate: { label: 'Already imported', icon: Copy },
  statement: { label: 'Card statement', icon: CreditCard },
  failed: { label: 'Couldn’t read', icon: CircleAlert },
} satisfies Record<ImportOutcome, { label: string; icon: typeof Check }>;

const formats = {
  emails: {
    title: 'Upload bank emails',
    label: 'Choose email files',
    accept: '.eml,message/rfc822',
    description: '.eml files',
    accepts: (file: File) => /\.eml$/i.test(file.name) || file.type === 'message/rfc822',
  },
  screenshots: {
    title: 'Upload UPI screenshots',
    label: 'Choose screenshots',
    accept: 'image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp',
    description: 'PNG, JPEG or WebP images',
    accepts: (file: File) => ['image/png', 'image/jpeg', 'image/webp'].includes(file.type),
  },
};

const MAX_FILES = 20;
const MAX_BYTES = 5 * 1024 * 1024;
const fileKey = (file: File) => `${file.name}:${file.size}:${file.lastModified}`;

function UploadField({
  mode, files, pending, onFiles, onError,
}: {
  mode: UploadMode;
  files: File[];
  pending: boolean;
  onFiles: (files: File[]) => void;
  onError: (error: string) => void;
}) {
  const [dragging, setDragging] = useState(false);
  const format = formats[mode];

  function addFiles(incoming: File[]) {
    const next = new Map(files.map((file) => [fileKey(file), file]));
    const errors: string[] = [];
    for (const file of incoming) {
      if (!format.accepts(file)) {
        errors.push(`${file.name} must be one of these types: ${format.description}.`);
      } else if (file.size > MAX_BYTES) {
        errors.push(`${file.name} exceeds 5 MB.`);
      } else if (next.has(fileKey(file))) {
        continue;
      } else if (next.size >= MAX_FILES) {
        errors.push(`Choose up to ${MAX_FILES} files per import.`);
        break;
      } else {
        next.set(fileKey(file), file);
      }
    }
    onFiles([...next.values()]);
    onError(errors.join(' '));
  }

  function drop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragging(false);
    if (!pending) {
      haptic();
      addFiles(Array.from(event.dataTransfer.files));
    }
  }

  return (
    <>
      <h2 className="panel-title">{format.title}</h2>
      <div
        className="import-drop"
        data-dragging={dragging || undefined}
        onDragOver={(event) => {
          event.preventDefault();
          event.dataTransfer.dropEffect = pending ? 'none' : 'copy';
          setDragging(!pending);
        }}
        onDragLeave={(event) => {
          if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) {
            setDragging(false);
          }
        }}
        onDrop={drop}
      >
        <motion.img
          className="import-drop-art"
          src="/art/import-drop.webp"
          alt=""
          width={150}
          height={150}
          animate={{ y: dragging ? -10 : 0, scale: dragging ? 1.08 : 1, rotate: dragging ? -4 : 0 }}
          transition={spring}
        />
        <span className="import-drop-copy"><Upload size={17} aria-hidden="true" /> Drop files here or choose files to upload.</span>
        <input
          id="import-files"
          type="file"
          className="sr-only"
          multiple
          accept={format.accept}
          aria-describedby="import-file-formats"
          disabled={pending}
          onChange={(event) => {
            addFiles(Array.from(event.currentTarget.files ?? []));
            event.currentTarget.value = '';
          }}
        />
        <label className="button" htmlFor="import-files">{format.label}</label>
        <span id="import-file-formats" className="muted">
          {format.description} · Up to {MAX_FILES} files, 5 MB each
        </span>
      </div>
      {files.length > 0 && (
        <ul className="import-files" aria-label="Attached files">
          {files.map((file, index) => (
            <motion.li key={fileKey(file)} {...rise(index)}>
              <FileText size={15} aria-hidden="true" />
              <span>{file.name}</span>
              <button
                className="icon-button"
                type="button"
                aria-label={`Remove ${file.name}`}
                disabled={pending}
                onClick={() => {
                  onFiles(files.filter((entry) => entry !== file));
                  onError('');
                }}
              >
                <X size={16} aria-hidden="true" />
              </button>
            </motion.li>
          ))}
        </ul>
      )}
      {mode === 'screenshots' && (
        <p className="import-file-hint muted">
          Use a clear payment confirmation that includes the amount and UPI reference.
        </p>
      )}
    </>
  );
}

// A Gmail sync can return hundreds of rows, so it shows counts and only the emails that failed.
const countLine = (counts: Record<ImportOutcome, number>) => [
  `${counts.created} new`,
  `${counts.merged} merged`,
  `${counts.duplicate} already imported`,
  ...(counts.statement ? [`${counts.statement} card ${counts.statement === 1 ? 'statement' : 'statements'}`] : []),
  `${counts.failed} couldn’t read`,
].join(' · ');

function tally(results: ImportResult[]) {
  const counts = { created: 0, merged: 0, duplicate: 0, statement: 0, failed: 0 };
  for (const { outcome } of results) counts[outcome] += 1;
  return counts;
}

function ImportReceipt({ results, month, gmail }: { results: ImportResult[]; month: string; gmail: GmailSync | null }) {
  const firstTransaction = results.find((result) => result.transaction)?.transaction;
  const ledgerMonth = firstTransaction ? dayKey(firstTransaction.occurredAt).slice(0, 7) : month;
  const counts = gmail?.counts ?? tally(results);
  const total = counts.created + counts.merged + counts.duplicate + counts.statement + counts.failed;
  const processed = total - counts.failed;
  const created = counts.created + counts.merged + counts.statement;
  // A Gmail sync can cover hundreds of emails, so it lists only the ones that couldn't be read.
  const shown: ImportResult[] = gmail
    ? gmail.failed.map(({ name, message }) => ({ name, message, outcome: 'failed' }))
    : results;

  return (
    <section className="import-receipt card" aria-labelledby="import-receipt-title">
      <h2 className="panel-title" id="import-receipt-title">Import results</h2>
      <p className="sr-only" role="status">
        {total > 0 && `Import complete. ${processed} of ${total} ${total === 1 ? 'item' : 'items'} processed.`}
      </p>
      {total === 0 ? (
        <div className="import-receipt-empty">
          <Inbox size={24} aria-hidden="true" />
          <p>New entries, matches and anything that needs a second look show up here.</p>
        </div>
      ) : (
        <>
          {created > 0 && (
            <motion.img
              className="import-success-art"
              src="/art/import-success.webp"
              alt=""
              width={140}
              height={140}
              initial={{ scale: 0.3, rotate: -20, opacity: 0 }}
              animate={{ scale: 1, rotate: 0, opacity: 1 }}
              transition={{ type: 'spring', stiffness: 260, damping: 14 }}
            />
          )}
          {gmail ? (
            <p className="import-receipt-count">{countLine(counts)}</p>
          ) : (
            <p className="import-receipt-count"><strong className="amount">{processed}</strong> of {total} processed</p>
          )}
          <ul className="import-results">
            {shown.map(({ name, outcome, message, transaction }, index) => {
              const { label, icon: OutcomeIcon } = outcomes[outcome];
              return (
                <motion.li key={`${index}-${name}`} {...rise(index + 2)}>
                  <span className={`import-outcome import-outcome-${outcome}`}>
                    <OutcomeIcon size={14} aria-hidden="true" />{label}
                  </span>
                  <div className="import-result-title">
                    <span>{transaction?.merchant || name}</span>
                    {transaction && (
                      <span className="amount">
                        {transaction.direction === 'credit' ? '+' : '−'}{money(transaction.amountPaise)}
                      </span>
                    )}
                  </div>
                  {transaction && <p>{name}</p>}
                  {outcome === 'merged' && (
                    <p>Matched the same UPI reference and added this source to the existing entry.</p>
                  )}
                  {message && (outcome === 'failed' || outcome === 'statement') && <p>{message}</p>}
                </motion.li>
              );
            })}
          </ul>
          {processed > counts.statement && (
            <Link className="import-ledger-link" to={`/transactions?month=${ledgerMonth}`}>
              View transactions <ArrowRight size={15} aria-hidden="true" />
            </Link>
          )}
          {counts.statement > 0 && (
            <Link className="import-ledger-link" to="/accounts">
              View cards <ArrowRight size={15} aria-hidden="true" />
            </Link>
          )}
        </>
      )}
    </section>
  );
}

// Saving an alert as a file isn't something most people have done, so spell it out per mail app.
function EmlSteps() {
  return (
    <details className="eml-steps">
      <summary>How do I save an email as a file?</summary>
      <h3>Gmail on a computer</h3>
      <ol>
        <li>Open the bank alert email.</li>
        <li>Click the <strong>⋮</strong> (More) button next to Reply, at the top right of the message.</li>
        <li>Choose <strong>Download message</strong>. Gmail saves a <code>.eml</code> file to your Downloads folder.</li>
        <li>Repeat for each alert, then choose those files here (up to {MAX_FILES} at a time).</li>
      </ol>
      <p className="muted">
        The Gmail phone app can’t download emails. Use gmail.com on a computer, or connect Gmail under the Gmail tab.
      </p>
      <h3>Outlook.com</h3>
      <ol>
        <li>Open the email, click <strong>…</strong> (More actions), then <strong>Save as</strong>.</li>
      </ol>
      <h3>Apple Mail</h3>
      <ol>
        <li>Select the email, then drag it from the message list to your desktop, or use <strong>File → Save As</strong> with the format set to Raw Message Source.</li>
      </ol>
    </details>
  );
}

export function Import() {
  const demoUser = useMe().data?.demo ?? false;
  const [month] = useMonth();
  const [params] = useSearchParams();
  const [mode, setMode] = useState<ImportMode>(() => (isGoogleRedirect(params) ? 'gmail' : 'text'));
  const [text, setText] = useState('');
  const [queued, setQueued] = useState<Record<UploadMode, File[]>>({ emails: [], screenshots: [] });
  const [fileError, setFileError] = useState('');
  const [results, setResults] = useState<ImportResult[]>([]);
  const [gmailSync, setGmailSync] = useState<GmailSync | null>(null);
  const upload = useImport();
  const pending = upload.isPending;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (mode === 'gmail') return;
    const payload = mode === 'text' ? { kind: mode, text: text.trim() } : { kind: mode, files: queued[mode] };
    haptic();
    upload.mutate(payload, {
      onSuccess: (entries) => {
        const failed = entries.filter(({ outcome }) => outcome === 'failed').length;
        haptic(failed === entries.length ? 'error' : failed ? 'warn' : 'success');
        setResults(entries);
        setGmailSync(null);
        if (mode !== 'text') setQueued((previous) => ({ ...previous, [mode]: [] }));
        setFileError('');
      },
      onError: () => haptic('error'),
    });
  }

  function clearRequestError() {
    if (upload.isError) upload.reset();
  }

  return (
    <>
      <PageHeading title="Import" description="Turn bank alerts and UPI screenshots into ledger entries." />
      <fieldset className="import-modes" disabled={pending}>
        <legend className="sr-only">Import method</legend>
        {modes.map(({ id, label, short, icon: ModeIcon }) => (
          <label className="import-mode" key={id} data-active={mode === id || undefined}>
            {mode === id && <motion.span layoutId="import-mode-pill" className="import-mode-pill" transition={spring} />}
            <input
              className="sr-only"
              type="radio"
              name="method"
              checked={mode === id}
              onChange={() => {
                haptic();
                setMode(id);
                setFileError('');
                clearRequestError();
              }}
            />
            <span>
              <ModeIcon aria-hidden="true" size={17} />
              <span className="import-mode-long">{label}</span>
              <span className="import-mode-short">{short}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <div className="import-layout">
        {mode === 'gmail' ? (
          <div className="import-form card">
            <motion.div className="import-pane" initial={{ opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }} transition={spring}>
              {demoUser ? (
                <>
                  <h2 className="panel-title">Gmail isn’t part of the demo</h2>
                  <p className="gmail-note">
                    With your own account, Ledgerline connects to Gmail read-only, pulls the last 12 months of bank
                    alerts and card statements, and syncs every 3 hours. Try the other tabs here: paste, email files
                    and screenshots all work in the demo.
                  </p>
                </>
              ) : <GmailImport onSynced={(sync) => { setResults([]); setGmailSync(sync); }} />}
            </motion.div>
          </div>
        ) : (
        <form className="import-form card" onSubmit={submit}>
          <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={mode}
            className="import-pane"
            initial={{ opacity: 0, x: 16 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -16, transition: { duration: 0.12 } }}
            transition={spring}
          >
          {mode === 'text' ? (
            <>
              <div className="import-paste-title">
                <h2 className="panel-title"><label htmlFor="import-alert-text">Bank alert text</label></h2>
                <button
                  className="button button-quiet import-sample"
                  type="button"
                  disabled={pending}
                  onClick={() => {
                    haptic();
                    setText(SAMPLE_ALERTS);
                    clearRequestError();
                  }}
                >
                  Try sample alerts
                </button>
              </div>
              <p className="muted" id="import-text-hint">Separate multiple alerts with a line containing only <code>---</code>.</p>
              <textarea
                id="import-alert-text"
                value={text}
                maxLength={50000}
                rows={11}
                spellCheck={false}
                disabled={pending}
                aria-describedby="import-text-hint"
                placeholder="Paste the full text of a bank alert here…"
                onChange={(event) => {
                  setText(event.target.value);
                  clearRequestError();
                }}
              />
            </>
          ) : (
            <UploadField
              key={mode}
              mode={mode}
              files={queued[mode]}
              pending={pending}
              onFiles={(files) => {
                setQueued((previous) => ({ ...previous, [mode]: files }));
                clearRequestError();
              }}
              onError={setFileError}
            />
          )}
          {mode === 'emails' && <EmlSteps />}
          </motion.div>
          </AnimatePresence>
          {fileError && <p className="inline-error" role="alert">{fileError}</p>}
          {upload.error && <p className="inline-error" role="alert">{errorMessage(upload.error)}</p>}
          <div className="import-submit-row">
            <button
              className="button button-primary"
              type="submit"
              disabled={pending || (mode === 'text' ? text.trim().length < 10 : queued[mode].length === 0)}
            >
              {mode === 'text' ? 'Import alerts' : mode === 'emails' ? 'Import emails' : 'Import screenshots'}
              <ArrowRight size={16} aria-hidden="true" />
            </button>
            <span className="import-progress muted" role="status">
              {pending && (
                <>
                  <LoaderCircle size={16} className="import-spinner" aria-hidden="true" />
                  {mode === 'screenshots' ? 'Reading images. This can take a few seconds…' : 'Importing…'}
                </>
              )}
            </span>
          </div>
          <p className="import-privacy muted">Ledgerline stores the extracted transaction details. Raw alerts and images are discarded.</p>
        </form>
        )}
        <ImportReceipt results={results} month={month} gmail={gmailSync} />
      </div>
    </>
  );
}
