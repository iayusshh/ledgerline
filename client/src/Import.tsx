import { useState, type DragEvent, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import {
  ArrowRight, Check, CircleAlert, Copy, FileText, GitMerge, Image,
  Inbox, LoaderCircle, Mail, MailSearch, Upload, X,
} from 'lucide-react';
import type { ImportOutcome, ImportResult } from '@ledgerline/shared';
import { errorMessage, useImport } from './api';
import { dayKey, money } from './format';
import { GmailImport, isGoogleRedirect } from './GmailImport';
import { SAMPLE_ALERTS } from './sample-alerts';
import { PageHeading, useMonth } from './ui';
import './import.css';

const modes = [
  { id: 'text', label: 'Paste alerts', icon: FileText },
  { id: 'emails', label: 'Email files', icon: Mail },
  { id: 'screenshots', label: 'Screenshots', icon: Image },
  { id: 'gmail', label: 'Gmail', icon: MailSearch },
] as const;
type ImportMode = (typeof modes)[number]['id'];
type UploadMode = Exclude<ImportMode, 'text' | 'gmail'>;

const outcomes = {
  created: { label: 'Created', icon: Check },
  merged: { label: 'Merged with existing', icon: GitMerge },
  duplicate: { label: 'Already imported', icon: Copy },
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
    if (!pending) addFiles(Array.from(event.dataTransfer.files));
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
        <Upload size={22} aria-hidden="true" />
        <span>Drop files here or choose files to upload.</span>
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
          {files.map((file) => (
            <li key={fileKey(file)}>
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
            </li>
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
function countLine(results: ImportResult[]) {
  const count = (outcome: ImportOutcome) => results.filter((result) => result.outcome === outcome).length;
  return [
    `${count('created')} new`,
    `${count('merged')} merged`,
    `${count('duplicate')} already imported`,
    `${count('failed')} couldn’t read`,
  ].join(' · ');
}

function ImportReceipt({ results, month, compact }: { results: ImportResult[]; month: string; compact: boolean }) {
  const firstTransaction = results.find((result) => result.transaction)?.transaction;
  const ledgerMonth = firstTransaction ? dayKey(firstTransaction.occurredAt).slice(0, 7) : month;
  const processed = results.filter((result) => result.outcome !== 'failed').length;
  const shown = compact ? results.filter((result) => result.outcome === 'failed') : results;

  return (
    <section className="import-receipt" aria-labelledby="import-receipt-title">
      <h2 className="panel-title" id="import-receipt-title">Import results</h2>
      <p className="sr-only" role="status">
        {results.length > 0 &&
          `Import complete. ${processed} of ${results.length} ${results.length === 1 ? 'item' : 'items'} processed.`}
      </p>
      {results.length === 0 ? (
        <div className="import-receipt-empty">
          <Inbox size={24} aria-hidden="true" />
          <p>New entries, matches, and alerts that need attention will appear here.</p>
        </div>
      ) : (
        <>
          <p className="import-receipt-count">
            {compact ? countLine(results) : `${processed} of ${results.length} processed`}
          </p>
          <ul className="import-results">
            {shown.map(({ name, outcome, message, transaction }, index) => {
              const { label, icon: OutcomeIcon } = outcomes[outcome];
              return (
                <li key={`${index}-${name}`}>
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
                  {message && outcome === 'failed' && <p>{message}</p>}
                </li>
              );
            })}
          </ul>
          {processed > 0 && (
            <Link className="import-ledger-link" to={`/transactions?month=${ledgerMonth}`}>
              View transactions <ArrowRight size={15} aria-hidden="true" />
            </Link>
          )}
        </>
      )}
    </section>
  );
}

export function Import() {
  const [month] = useMonth();
  const [params] = useSearchParams();
  const [mode, setMode] = useState<ImportMode>(() => (isGoogleRedirect(params) ? 'gmail' : 'text'));
  const [text, setText] = useState('');
  const [queued, setQueued] = useState<Record<UploadMode, File[]>>({ emails: [], screenshots: [] });
  const [fileError, setFileError] = useState('');
  const [results, setResults] = useState<ImportResult[]>([]);
  const [fromGmail, setFromGmail] = useState(false);
  const upload = useImport();
  const pending = upload.isPending;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (mode === 'gmail') return;
    const payload = mode === 'text' ? { kind: mode, text: text.trim() } : { kind: mode, files: queued[mode] };
    upload.mutate(payload, {
      onSuccess: (entries) => {
        setResults(entries);
        setFromGmail(false);
        if (mode !== 'text') setQueued((previous) => ({ ...previous, [mode]: [] }));
        setFileError('');
      },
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
        {modes.map(({ id, label, icon: ModeIcon }) => (
          <label className="import-mode" key={id}>
            <input
              className="sr-only"
              type="radio"
              name="method"
              checked={mode === id}
              onChange={() => {
                setMode(id);
                setFileError('');
                clearRequestError();
              }}
            />
            <span><ModeIcon aria-hidden="true" size={17} />{label}</span>
          </label>
        ))}
      </fieldset>
      <div className="import-layout">
        {mode === 'gmail' ? (
          <div className="import-form">
            <GmailImport onSynced={(sync) => { setResults(sync.results); setFromGmail(true); }} />
          </div>
        ) : (
          <form className="import-form" onSubmit={submit}>
            {mode === 'text' ? (
              <>
                <div className="import-paste-title">
                  <h2 className="panel-title"><label htmlFor="import-alert-text">Bank alert text</label></h2>
                  <button
                    className="button button-quiet import-sample"
                    type="button"
                    disabled={pending}
                    onClick={() => {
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
        <ImportReceipt results={results} month={month} compact={fromGmail} />
      </div>
    </>
  );
}
