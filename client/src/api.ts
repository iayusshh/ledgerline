import { keepPreviousData, QueryClient, useMutation, useQuery } from '@tanstack/react-query';
import { useSyncExternalStore } from 'react';
import {
  type AccountKind, type AccountsOverview, AUTO_SYNC_MS, type Category, type Direction, type GmailStatus, type GmailSync, type ImportResult,
  type Mode, type MonthSummary, type Profile, type ProfileAccount, type RecurringItem, type TransactionDTO, type TransactionList, type Trends, type UserDTO,
} from '@ledgerline/shared';

const apiBase = (import.meta.env.VITE_API_URL || 'http://localhost:4000').replace(/\/+$/, '');
const tokenKey = 'ledgerline-token';

type Session = { token: string; user: UserDTO };
type FieldError = { path: string; message: string };

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public details: FieldError[],
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      retry: (count, error) => count < 1 && (!(error instanceof ApiError) || error.status >= 500),
    },
  },
});

function readToken() {
  try { return localStorage.getItem(tokenKey); }
  catch { return null; }
}

let token = readToken();
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function changeToken(next: string | null) {
  if (token === next) return;
  token = next;
  queryClient.clear();
  listeners.forEach((listener) => listener());
}

window.addEventListener('storage', (event) => {
  if (event.key === tokenKey || event.key === null) changeToken(readToken());
});

export function useSessionToken() {
  return useSyncExternalStore(subscribe, () => token);
}

export function setSession(session: Session | null) {
  try {
    if (session) localStorage.setItem(tokenKey, session.token);
    else localStorage.removeItem(tokenKey);
  } catch { /* The session can still run in memory. */ }

  changeToken(session?.token ?? null);
  if (session) queryClient.setQueryData(['me'], session.user);
}

export function errorMessage(error: unknown) {
  if (error instanceof ApiError) {
    return error.details.find((detail) => detail.path === '')?.message ??
      error.details[0]?.message ?? error.message;
  }
  return 'Could not reach Ledgerline. Check your connection and try again.';
}

type ApiOptions = Omit<RequestInit, 'body'> & {
  body?: object;
  download?: boolean;
  public?: boolean;
};

async function api<T>(path: string, options: ApiOptions = {}): Promise<T> {
  const { body, download, public: publicCall, ...init } = options;
  const headers = new Headers(init.headers);
  const requestToken = publicCall ? null : token;
  if (requestToken) headers.set('Authorization', `Bearer ${requestToken}`);
  if (body && !(body instanceof FormData)) headers.set('Content-Type', 'application/json');

  const response = await fetch(`${apiBase}/api${path}`, {
    ...init,
    headers,
    body: body instanceof FormData ? body : JSON.stringify(body),
  });

  if (response.status === 401 && !publicCall && requestToken === token) setSession(null);
  if (!response.ok) {
    const payload: { error?: string; details?: FieldError[] } | null = await response.json().catch(() => null);
    throw new ApiError(response.status, payload?.error ?? `Request failed (${response.status})`, payload?.details ?? []);
  }
  if (download) return await response.blob() as T;
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

export function useMe() {
  const sessionToken = useSessionToken();
  return useQuery({
    queryKey: ['me'],
    enabled: Boolean(sessionToken),
    queryFn: async ({ signal }) => (await api<{ user: UserDTO }>('/auth/me', { signal })).user,
  });
}

/** A fresh demo account with six months of sample data (docs/research-demo.md). */
export function useStartDemo() {
  return useMutation({ mutationFn: () => api<Session>('/auth/demo', { method: 'POST', public: true }) });
}

/** Signing out of a demo deletes it; if that call fails, the server's cleanup removes it. Doesn't wait: api()
 * reads the token before its first await, so clearing the session right after still sends it. */
export function signOut(demo: boolean) {
  if (demo) api<void>('/auth/demo', { method: 'DELETE' }).catch(() => undefined);
  setSession(null);
}

export function useAuthenticate() {
  return useMutation({
    mutationFn: ({ name, email, password }: { name?: string; email: string; password: string }) =>
      api<Session>(name === undefined ? '/auth/login' : '/auth/register', {
        method: 'POST',
        public: true,
        body: name === undefined ? { email, password } : { name, email, password },
      }),
  });
}

type TransactionFilters = {
  month?: string; // none = all time
  category?: Category;
  mode?: Mode;
  direction?: Direction;
  q?: string;
  review?: boolean;
};

export function useTransactions({ month, category, mode, direction, q, review }: TransactionFilters) {
  const params = new URLSearchParams();
  if (month) params.set('month', month);
  if (category) params.set('category', category);
  if (mode) params.set('mode', mode);
  if (direction) params.set('direction', direction);
  if (q?.trim()) params.set('q', q.trim());
  if (review) params.set('review', 'true');
  return useQuery({
    queryKey: ['transactions', params.toString()],
    queryFn: ({ signal }) => api<TransactionList>(`/transactions?${params}`, { signal }),
  });
}

export function useSummary(month: string) {
  return useQuery({
    queryKey: ['summary', month],
    queryFn: ({ signal }) => api<MonthSummary>(`/summary?${new URLSearchParams({ month })}`, { signal }),
  });
}

export function useTrends(category?: Category) {
  return useQuery({
    queryKey: ['trends', category ?? null],
    queryFn: ({ signal }) => api<Trends>(`/trends?${new URLSearchParams(category ? { category } : {})}`, { signal }),
    placeholderData: keepPreviousData, // the bars stay up and animate to the next category
  });
}

export function useRecurring() {
  return useQuery({
    queryKey: ['recurring'],
    queryFn: async ({ signal }) => (await api<{ recurring: RecurringItem[] }>('/recurring', { signal })).recurring,
  });
}

export function useAccounts() {
  return useQuery({
    queryKey: ['accounts'],
    queryFn: ({ signal }) => api<AccountsOverview>('/accounts', { signal }),
  });
}

export function useProfile() {
  return useQuery({
    queryKey: ['profile'],
    queryFn: ({ signal }) => api<Profile>('/profile', { signal }),
  });
}

export type ProfileAccountInput = { id?: string; kind: AccountKind; bank: string; last4: string; balance: number | null }; // balance in ₹

export function useSaveProfileAccounts() {
  return useMutation({
    mutationFn: (accounts: ProfileAccountInput[]) =>
      api<{ accounts: ProfileAccount[] }>('/profile/accounts', { method: 'PUT', body: { accounts } }),
    onSuccess: () => Promise.all([
      queryClient.invalidateQueries({ queryKey: ['profile'] }),
      queryClient.invalidateQueries({ queryKey: ['accounts'] }),
    ]),
  });
}

export function invalidateLedger() {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: ['accounts'] }),
    queryClient.invalidateQueries({ queryKey: ['transactions'] }),
    queryClient.invalidateQueries({ queryKey: ['summary'] }),
    queryClient.invalidateQueries({ queryKey: ['recurring'] }),
    queryClient.invalidateQueries({ queryKey: ['trends'] }),
  ]);
}

type TransactionEdit = {
  amount?: number;
  merchant?: string;
  category?: Category;
  occurredAt?: string;
  note?: string;
  share?: number | null; // rupees; null clears a split
  applyToMerchant?: boolean;
};
type TransactionCreate = TransactionEdit & {
  amount: number;
  merchant: string;
  occurredAt: string;
  direction: Direction;
  mode?: Mode;
};

export function useSaveTransaction() {
  return useMutation({
    mutationFn: (entry: { id: string; body: TransactionEdit } | { id?: undefined; body: TransactionCreate }) =>
      api<{ transaction: TransactionDTO }>(entry.id ? `/transactions/${entry.id}` : '/transactions', {
        method: entry.id ? 'PATCH' : 'POST',
        body: entry.body,
      }),
    onSuccess: invalidateLedger,
  });
}

export function useDeleteTransaction() {
  return useMutation({
    mutationFn: (id: string) => api<void>(`/transactions/${id}`, { method: 'DELETE' }),
    onSuccess: invalidateLedger,
  });
}

export function exportTransactions(month?: string) {
  return api<Blob>(`/transactions/export.csv?${new URLSearchParams(month ? { month } : {})}`, { download: true });
}

type ImportInput = { kind: 'text'; text: string } | { kind: 'emails' | 'screenshots'; files: File[] };

export function useImport() {
  return useMutation({
    mutationFn: async (input: ImportInput) => {
      if (input.kind === 'text') {
        const { results } = await api<{ results: ImportResult[] }>('/imports/text', {
          method: 'POST', body: { text: input.text },
        });
        return results;
      }
      const body = new FormData();
      for (const file of input.files) body.append('files', file);
      return (await api<{ results: ImportResult[] }>(`/imports/${input.kind}`, { method: 'POST', body })).results;
    },
    onSuccess: invalidateLedger,
  });
}

const gmailKey = ['gmail'];
const refreshGmail = () => queryClient.invalidateQueries({ queryKey: gmailKey });

export function useGmail() {
  return useQuery({
    queryKey: gmailKey,
    queryFn: ({ signal }) => api<GmailStatus>('/gmail', { signal }),
    refetchInterval: (query) => (query.state.data?.sync?.running ? 1000 : false), // progress while syncing
  });
}

// Once per app load and sign-in: start a Gmail sync if the last one is older than AUTO_SYNC_MS, then refresh
// the ledger when it ends. Silent on purpose: the Gmail tab shows the progress and any sync error from the cache.
// The server timer covers always-on hosts; this covers one that slept through it.
let autoSyncedFor: string | null = null;
export async function autoSyncGmail() {
  const session = token;
  if (!session || autoSyncedFor === session) return; // also StrictMode's second effect run
  autoSyncedFor = session;
  const fetchStatus = () => queryClient.fetchQuery({ queryKey: gmailKey, queryFn: () => api<GmailStatus>('/gmail') });
  try {
    const status = await fetchStatus();
    const last = status.lastSyncedAt ? Date.parse(status.lastSyncedAt) : 0;
    if (!status.connected || status.sync?.running || Date.now() - last < AUTO_SYNC_MS) return;
    const sync = await api<GmailSync>('/gmail/sync', { method: 'POST' });
    queryClient.setQueryData<GmailStatus>(gmailKey, (current) => current && { ...current, sync });
    for (let running = sync.running; running && token === session;) {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      running = Boolean((await fetchStatus()).sync?.running);
    }
    if (token === session) void invalidateLedger();
  } catch { /* the Gmail tab shows what went wrong */ }
}

// Leaves the app for Google's consent screen, which redirects back to /import?code=…&state=….
export function useConnectGmail() {
  return useMutation({
    mutationFn: async () => {
      const { url } = await api<{ url: string }>('/gmail/connect', { method: 'POST' });
      window.location.assign(url);
    },
  });
}

// A plain call, not a mutation: it runs from a mount effect, and StrictMode's remount drops the
// result of a mutation started there (the observer unsubscribes from it).
export async function finishGmailConnect(body: { code: string; state: string }) {
  queryClient.setQueryData(gmailKey, await api<GmailStatus>('/gmail/callback', { method: 'POST', body }));
}

export function useSyncGmail() {
  return useMutation({
    mutationFn: () => api<GmailSync>('/gmail/sync', { method: 'POST' }),
    // The sync runs on the server; putting it in the status starts the progress polling above.
    onSuccess: (sync) => queryClient.setQueryData<GmailStatus>(gmailKey, (status) => status && { ...status, sync }),
    onError: refreshGmail,
  });
}

export function useDisconnectGmail() {
  return useMutation({
    mutationFn: () => api<void>('/gmail', { method: 'DELETE' }),
    onSuccess: refreshGmail,
  });
}

const invalidateBudgets = () => queryClient.invalidateQueries({ queryKey: ['summary'] });

export function useSaveBudget() {
  return useMutation({
    mutationFn: (body: { category: Category; limit: number }) =>
      api<{ budget: { category: Category; limitPaise: number } }>('/budgets', { method: 'PUT', body }),
    onSuccess: invalidateBudgets,
  });
}

export function useDeleteBudget() {
  return useMutation({
    mutationFn: (category: Category) => api<void>(`/budgets/${encodeURIComponent(category)}`, { method: 'DELETE' }),
    onSuccess: invalidateBudgets,
  });
}
