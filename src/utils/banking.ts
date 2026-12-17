import { AccountType, BankTx, OwnerId } from '../types';

export type { BankTx };

export interface Aspsp {
  name: string;
  country: string;
  logo?: string;
  maxConsentDays?: number;
}

export interface ImportedBankAccount {
  uid: string;
  iban?: string;
  name?: string;
  currency?: string;
  balance: number | null;
  transactions: BankTx[];
}

export interface BankImportResult {
  aspspName: string;
  ownerId: OwnerId;
  accountType: AccountType;
  validUntil?: string;
  accounts: ImportedBankAccount[];
}

export class BankingApiError extends Error {
  constructor(message: string, public expired = false) {
    super(message);
  }
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new BankingApiError(data.error || `Chyba ${res.status}`, Boolean(data.expired));
  return data as T;
}

export const bankingApi = {
  status: () => request<{ configured: boolean; redirectUrl: string }>('/api/banking/status'),
  aspsps: (country: string) =>
    request<{ aspsps: Aspsp[] }>(`/api/banking/aspsps?country=${encodeURIComponent(country)}`).then((r) => r.aspsps),
  startAuth: (body: { aspspName: string; country: string; ownerId: OwnerId; accountType: AccountType; maxConsentDays?: number }) =>
    request<{ url: string }>('/api/banking/auth', { method: 'POST', body: JSON.stringify(body) }),
  importSession: (importId: string) =>
    request<BankImportResult>('/api/banking/import', { method: 'POST', body: JSON.stringify({ importId }) }),
  syncAccount: (uid: string, dateFrom?: string) =>
    request<{ balance: number | null; transactions: BankTx[]; syncedAt: string }>(
      `/api/banking/accounts/${encodeURIComponent(uid)}/sync`,
      { method: 'POST', body: JSON.stringify({ dateFrom }) }
    ),
  disconnect: (uid: string) => request<{ ok: boolean }>(`/api/banking/accounts/${encodeURIComponent(uid)}`, { method: 'DELETE' }),
};

export interface Trading212Connection {
  id: string;
  env: 'live' | 'demo';
}

export interface Trading212SyncResult {
  accountId: number;
  currency: string;
  totalValue: number;
  cash: number;
  invested: number;
  unrealizedProfitLoss: number;
  transactions: BankTx[];
  syncedAt: string;
}

export const trading212Api = {
  status: () => request<{ connections: Trading212Connection[] }>('/api/trading212/status').then((r) => r.connections),
  sync: (connectionId: string, since?: string) =>
    request<Trading212SyncResult>(`/api/trading212/${encodeURIComponent(connectionId)}/sync`, {
      method: 'POST',
      body: JSON.stringify({ since }),
    }),
};

export interface SyncRunStatus {
  running: boolean;
  lastRunAt?: string;
  lastReason?: 'manual' | 'nightly' | 'catch-up';
  added: number;
  errors: string[];
  nextRunAt?: string;
  schedule?: string;
}

export const serverSyncApi = {
  status: () => request<SyncRunStatus>('/api/sync/status'),
  run: (accountId?: string) =>
    request<SyncRunStatus>('/api/sync/run', { method: 'POST', body: JSON.stringify({ accountId }) }),
};

export function formatSyncTime(iso?: string): string {
  if (!iso) return 'nikdy';
  const diffMin = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (diffMin < 1) return 'práve teraz';
  if (diffMin < 60) return `pred ${diffMin} min`;
  const diffH = Math.round(diffMin / 60);
  if (diffH < 24) return `pred ${diffH} h`;
  return new Date(iso).toLocaleDateString('sk-SK');
}

export function maskIban(iban?: string): string {
  if (!iban) return '•••• ----';
  const clean = iban.replace(/\s/g, '');
  return `${clean.slice(0, 2)}•• •••• ${clean.slice(-4)}`;
}
