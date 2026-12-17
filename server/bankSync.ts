/**
 * Synchronizácia bánk na serveri – tlačidlo „Synchronizovať“ aj automatická nočná synchronizácia.
 *
 * - Beží aj bez otvorenej apky. Výsledok zapíše do app-state.json so zvýšenou revíziou,
 *   otvorené prehliadače si ho stiahnu pri najbližšom dotaze (do 15 s).
 * - Banky dovoľujú bez prítomnosti používateľa najviac ~4 načítania účtu za deň (PSD2),
 *   preto automaticky iba raz denne.
 * - Čas: AUTO_SYNC_TIME (predvolene 00:00), časové pásmo AUTO_SYNC_TZ (predvolene Europe/Bratislava).
 *   AUTO_SYNC_TIME=off automatickú synchronizáciu vypne.
 */
import fs from 'fs';
import path from 'path';
import type { Express, Request, Response } from 'express';
import type { BankAccount, BankTx, Transaction, TransactionRule } from '../src/types';
import { mergeBankTransactions } from '../src/utils/bankMerge';
import { readKey, writeKey } from './dataStore';
import { describeBankingError, fetchAccountData, isKnownAccount } from './enableBanking';
import { syncTrading212 } from './trading212';

const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(process.cwd(), '.data'));
const STATUS_FILE = path.join(DATA_DIR, 'sync-status.json');
const DAY_MS = 86400000;

type Reason = 'manual' | 'nightly' | 'catch-up';

interface SyncStatus {
  running: boolean;
  lastRunAt?: string;
  lastReason?: Reason;
  /** deň poslednej automatickej synchronizácie (YYYY-MM-DD v AUTO_SYNC_TZ) */
  lastAutoDay?: string;
  added: number;
  errors: string[];
}

function loadStatus(): SyncStatus {
  try {
    const s = JSON.parse(fs.readFileSync(STATUS_FILE, 'utf8'));
    return { running: false, added: s.added ?? 0, errors: s.errors ?? [], lastRunAt: s.lastRunAt, lastReason: s.lastReason, lastAutoDay: s.lastAutoDay };
  } catch {
    return { running: false, added: 0, errors: [] };
  }
}

let status: SyncStatus = loadStatus();

function saveStatus() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
    const { running: _r, ...rest } = status;
    fs.writeFileSync(STATUS_FILE, JSON.stringify(rest), { mode: 0o600 });
  } catch (e: any) {
    console.error('sync-status.json sa nedá zapísať:', e?.message);
  }
}

const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

type Fetched =
  | { kind: 'bank'; account: BankAccount; balance: number | null; transactions: BankTx[] }
  | { kind: 't212'; account: BankAccount; result: Awaited<ReturnType<typeof syncTrading212>> };

let current: Promise<SyncStatus> | null = null;

/** Synchronizuje všetky pripojené účty (alebo jeden). Súbežné volania počkajú na prebiehajúcu synchronizáciu. */
export function runSync(reason: Reason, accountId?: string): Promise<SyncStatus> {
  if (current) return current;
  current = doSync(reason, accountId).finally(() => {
    current = null;
  });
  return current;
}

async function doSync(reason: Reason, accountId?: string): Promise<SyncStatus> {
  status = { ...status, running: true };
  const errors: string[] = [];
  const fetched: Fetched[] = [];

  const accounts = readKey<BankAccount>('accounts').filter(
    (a) => (a.enableBankingUid || a.trading212Connection) && (!accountId || a.id === accountId)
  );
  const txsAtStart = readKey<Transaction>('transactions');

  // 1. Načítanie z bánk (pomalé, asynchrónne)
  for (const acc of accounts) {
    try {
      if (acc.trading212Connection) {
        const since = acc.lastSyncedAt ? isoDay(new Date(acc.lastSyncedAt).getTime() - 5 * DAY_MS) : undefined;
        fetched.push({ kind: 't212', account: acc, result: await syncTrading212(acc.trading212Connection, since) });
        continue;
      }
      const uid = acc.enableBankingUid!;
      if (!isKnownAccount(uid)) throw new Error('Účet nie je pripojený na tomto serveri – pripojte banku znova.');
      // Staršie pohyby bez podrobností z banky → načítame 90 dní a doplníme ich
      const needsBackfill = txsAtStart.some((t) => t.accountId === acc.id && t.externalId && !t.details);
      const from = needsBackfill || !acc.lastSyncedAt
        ? isoDay(Date.now() - 89 * DAY_MS)
        : isoDay(new Date(acc.lastSyncedAt).getTime() - 5 * DAY_MS);
      const data = await fetchAccountData(uid, from);
      fetched.push({ kind: 'bank', account: acc, balance: data.balance, transactions: data.transactions as BankTx[] });
    } catch (err: any) {
      const msg = acc.trading212Connection ? err?.message || 'chyba Trading 212' : describeBankingError(err);
      errors.push(`${acc.name}: ${msg}`);
    }
  }

  // 2. Zlúčenie a zápis – synchronne nad najnovšími dátami, aby sme neprepísali zmeny z prehliadača
  let added = 0;
  if (fetched.length) {
    const rules = readKey<TransactionRule>('rules');
    let transactions = readKey<Transaction>('transactions');
    let accountsNow = readKey<BankAccount>('accounts');
    const syncedAt = new Date().toISOString();

    for (const f of fetched) {
      const acc = accountsNow.find((a) => a.id === f.account.id);
      if (!acc) continue; // účet medzitým zmazaný
      const bankTxs = f.kind === 'bank' ? f.transactions : f.result.transactions;
      const merged = mergeBankTransactions(transactions, acc, bankTxs, rules);
      transactions = merged.transactions;
      added += merged.added;
      const patch: Partial<BankAccount> =
        f.kind === 'bank'
          ? { balance: f.balance ?? acc.balance, lastSyncedAt: syncedAt, enableBankingConnected: true }
          : {
              balance: f.result.totalValue,
              trading212AccountId: f.result.accountId,
              trading212Cash: f.result.cash,
              trading212Invested: f.result.invested,
              trading212UnrealizedPL: f.result.unrealizedProfitLoss,
              lastSyncedAt: syncedAt,
            };
      accountsNow = accountsNow.map((a) => (a.id === acc.id ? { ...a, ...patch } : a));
    }

    if (transactions !== readKey<Transaction>('transactions')) writeKey('transactions', transactions);
    writeKey('accounts', accountsNow);
  }

  status = {
    ...status,
    running: false,
    lastRunAt: new Date().toISOString(),
    lastReason: reason,
    added,
    errors,
  };
  saveStatus();
  console.log(`Synchronizácia bánk (${reason}): ${accounts.length} účtov, ${added} nových pohybov${errors.length ? `, chyby: ${errors.join(' | ')}` : ''}`);
  return status;
}

// ---------- plánovač ----------

function scheduleConfig() {
  const raw = (process.env.AUTO_SYNC_TIME || '00:00').trim().toLowerCase();
  const tz = process.env.AUTO_SYNC_TZ || 'Europe/Bratislava';
  if (raw === 'off' || raw === 'false' || raw === '0') return { enabled: false as const, tz };
  const m = /^(\d{1,2}):(\d{2})$/.exec(raw);
  const hour = m ? Math.min(23, Number(m[1])) : 0;
  const minute = m ? Math.min(59, Number(m[2])) : 0;
  return { enabled: true as const, hour, minute, tz };
}

function zonedNow(tz: string) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(new Date())
      .map((p) => [p.type, p.value])
  );
  return { day: `${parts.year}-${parts.month}-${parts.day}`, minutes: Number(parts.hour) * 60 + Number(parts.minute) };
}

function nextRunAt(): string | undefined {
  const cfg = scheduleConfig();
  if (!cfg.enabled) return undefined;
  // Odhad: o koľko minút je ďalší termín v danom pásme
  const now = zonedNow(cfg.tz);
  const target = cfg.hour * 60 + cfg.minute;
  let diff = target - now.minutes;
  if (diff <= 0 || status.lastAutoDay === now.day) diff += 24 * 60;
  const ms = Date.now() + diff * 60000;
  return new Date(ms - (ms % 60000)).toISOString();
}

async function autoRun(reason: Reason) {
  const cfg = scheduleConfig();
  status.lastAutoDay = zonedNow(cfg.tz).day;
  saveStatus();
  await runSync(reason).catch((e) => console.error('Automatická synchronizácia zlyhala:', e?.message));
}

export function startSyncScheduler() {
  const cfg = scheduleConfig();
  if (!cfg.enabled) {
    console.log('Automatická synchronizácia bánk je vypnutá (AUTO_SYNC_TIME=off).');
    return;
  }
  const target = cfg.hour * 60 + cfg.minute;
  console.log(`Automatická synchronizácia bánk: denne o ${String(cfg.hour).padStart(2, '0')}:${String(cfg.minute).padStart(2, '0')} (${cfg.tz}).`);

  // Každú minútu: ak je čas a dnes ešte neprebehla, spusti
  setInterval(() => {
    const now = zonedNow(cfg.tz);
    if (now.minutes >= target && now.minutes < target + 60 && status.lastAutoDay !== now.day) void autoRun('nightly');
  }, 60000).unref();

  // Server bol v noci vypnutý → dobehni zmeškanú synchronizáciu 2 min po štarte
  setTimeout(() => {
    const last = status.lastRunAt ? new Date(status.lastRunAt).getTime() : 0;
    const now = zonedNow(cfg.tz);
    if (Date.now() - last > 20 * 3600000 && now.minutes >= target && status.lastAutoDay !== now.day) void autoRun('catch-up');
  }, 120000).unref();
}

// ---------- API ----------

function publicStatus() {
  const cfg = scheduleConfig();
  const { lastAutoDay: _d, ...rest } = status;
  return {
    ...rest,
    running: Boolean(current),
    nextRunAt: nextRunAt(),
    schedule: cfg.enabled ? `denne o ${String(cfg.hour).padStart(2, '0')}:${String(cfg.minute).padStart(2, '0')}` : 'vypnutá',
  };
}

export function registerSyncRoutes(app: Express) {
  app.get('/api/sync/status', (_req: Request, res: Response) => {
    res.set('Cache-Control', 'no-store');
    res.json(publicStatus());
  });

  app.post('/api/sync/run', async (req: Request, res: Response) => {
    const accountId = typeof req.body?.accountId === 'string' ? req.body.accountId : undefined;
    try {
      await runSync('manual', accountId);
      res.json(publicStatus());
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Synchronizácia zlyhala.' });
    }
  });
}
