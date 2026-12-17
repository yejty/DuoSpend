/**
 * Trading 212 Public API (beta, v0) – iba čítanie stavu účtu, dividend a úrokov.
 *
 * Bezpečnostné predpoklady:
 * - API kľúč a secret sú len v .env na serveri (TRADING212_API_KEY / TRADING212_API_SECRET),
 *   do prehliadača sa nikdy neposielajú. Prehliadač pozná iba ID pripojenia ("1", "2").
 * - Kľúč v aplikácii Trading 212 vytvárajte iba s právami na čítanie (account, history:*)
 *   a s povolenou IP adresou servera. Kto má secret, vidí celý investičný účet.
 * - Server nemá prihlasovanie – prístup chráni sieť (domáca Wi-Fi / Tailscale), rovnako ako pri bankách.
 *
 * Vklady, výbery a nákupy/predaje akcií sa NEimportujú ako transakcie: sú to presuny medzi vlastnými
 * účtami (vklad už je v banke ako výdavok), ich import by zdvojil výdavky v analytike.
 */
import type { Express, Request, Response } from 'express';

const HOSTS = { live: 'https://live.trading212.com', demo: 'https://demo.trading212.com' } as const;
const SUMMARY_MIN_INTERVAL_MS = 5_500; // limit Trading 212: 1 požiadavka / 5 s na účet
const MAX_PAGES = 10; // história: limit 20 požiadaviek / min, 50 položiek na stranu

interface Connection {
  id: string;
  env: keyof typeof HOSTS;
  authHeader: string;
}

/** Pripojenia z .env: TRADING212_API_KEY (+ _SECRET, _ENV) a voliteľne TRADING212_2_API_KEY pre druhého partnera. */
function getConnections(): Connection[] {
  const result: Connection[] = [];
  for (const [id, prefix] of [
    ['1', 'TRADING212_'],
    ['2', 'TRADING212_2_'],
  ] as const) {
    const key = process.env[`${prefix}API_KEY`]?.trim();
    const secret = process.env[`${prefix}API_SECRET`]?.trim();
    if (!key || !secret) continue;
    const env = process.env[`${prefix}ENV`]?.trim().toLowerCase() === 'demo' ? 'demo' : 'live';
    result.push({ id, env, authHeader: `Basic ${Buffer.from(`${key}:${secret}`).toString('base64')}` });
  }
  return result;
}

class Trading212Error extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

function friendlyError(status: number, path: string): string {
  if (status === 401)
    return 'Trading 212 odmietol kľúč (401). Skontrolujte API kľúč a secret v .env a či je v Trading 212 povolená verejná IP adresa servera.';
  if (status === 403) {
    const scope = path.includes('/history/dividends')
      ? 'history:dividends'
      : path.includes('/history/transactions')
      ? 'history:transactions'
      : 'account';
    return `Kľúču chýba povolenie „${scope}“ (403). Vytvorte v Trading 212 nový kľúč s týmto právom na čítanie.`;
  }
  if (status === 429) return 'Trading 212 obmedzil počet požiadaviek. Skúste synchronizáciu o minútu.';
  if (status === 408) return 'Trading 212 neodpovedal včas. Skúste to znova.';
  return `Trading 212 API chyba ${status}.`;
}

async function t212Fetch<T>(conn: Connection, apiPath: string): Promise<T> {
  // apiPath je vždy naša cesta alebo nextPagePath z odpovede – povolíme len relatívne /api/v0/ cesty
  if (!apiPath.startsWith('/api/v0/')) throw new Trading212Error(502, 'Neočakávaná stránkovacia cesta z Trading 212.');
  const res = await fetch(`${HOSTS[conn.env]}${apiPath}`, {
    headers: { Authorization: conn.authHeader, Accept: 'application/json' },
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Trading212Error(res.status, friendlyError(res.status, apiPath));
  return (await res.json()) as T;
}

// ---------- typy odpovedí (podľa docs.trading212.com) ----------

interface AccountSummary {
  id: number;
  currency: string;
  totalValue: number;
  cash?: { availableToTrade?: number; inPies?: number; reservedForOrders?: number };
  investments?: { currentValue?: number; totalCost?: number; unrealizedProfitLoss?: number; realizedProfitLoss?: number };
}

interface Page<T> {
  items: T[];
  nextPagePath: string | null;
}

interface HistoryTransaction {
  amount: number;
  currency: string;
  dateTime: string;
  reference: string;
  type: 'WITHDRAW' | 'DEPOSIT' | 'FEE' | 'TRANSFER' | 'INTEREST_ON_FREE_CASH' | 'LENDING_INTEREST' | string;
}

interface Dividend {
  amount: number;
  currency: string;
  paidOn: string;
  reference: string;
  ticker: string;
  quantity?: number;
  instrument?: { name?: string; ticker?: string };
}

// ---------- logika ----------

const lastSummaryAt = new Map<string, number>();
const summaryCache = new Map<string, AccountSummary>();

async function getSummary(conn: Connection): Promise<AccountSummary> {
  const last = lastSummaryAt.get(conn.id) ?? 0;
  const cached = summaryCache.get(conn.id);
  if (cached && Date.now() - last < SUMMARY_MIN_INTERVAL_MS) return cached;
  const summary = await t212Fetch<AccountSummary>(conn, '/api/v0/equity/account/summary');
  lastSummaryAt.set(conn.id, Date.now());
  summaryCache.set(conn.id, summary);
  return summary;
}

/** Načíta stránky histórie (od najnovších) až po dátum `since`. */
async function fetchHistory<T>(conn: Connection, firstPath: string, dateOf: (item: T) => string, since: string): Promise<T[]> {
  const out: T[] = [];
  let next: string | null = firstPath;
  for (let page = 0; next && page < MAX_PAGES; page++) {
    const res: Page<T> = await t212Fetch<Page<T>>(conn, next);
    const items = res.items || [];
    out.push(...items.filter((i) => dateOf(i).slice(0, 10) >= since));
    // Stránky idú od najnovších – keď stránka siahla pred `since`, ďalšie sú už staršie
    if (items.length === 0 || items.some((i) => dateOf(i).slice(0, 10) < since)) break;
    if (res.nextPagePath === next) break;
    next = res.nextPagePath;
  }
  return out;
}

function round2(n: number) {
  return Math.round(n * 100) / 100;
}

function currencyNote(currency: string) {
  return currency && currency !== 'EUR' ? `Suma v ${currency}` : undefined;
}

async function syncConnection(conn: Connection, since: string) {
  const summary = await getSummary(conn);
  const [txs, dividends] = await Promise.all([
    fetchHistory<HistoryTransaction>(conn, '/api/v0/equity/history/transactions?limit=50', (t) => t.dateTime || '', since),
    fetchHistory<Dividend>(conn, '/api/v0/equity/history/dividends?limit=50', (d) => d.paidOn || '', since),
  ]);

  const transactions = [
    ...dividends
      .filter((d) => Number.isFinite(d.amount) && d.amount !== 0)
      .map((d) => ({
        externalId: `t212-div-${d.reference}`,
        date: d.paidOn.slice(0, 10),
        description: `Dividenda ${d.instrument?.name || d.ticker}`.slice(0, 140),
        amount: round2(Math.abs(d.amount)),
        type: (d.amount >= 0 ? 'income' : 'expense') as 'income' | 'expense',
        category: 'Iné',
        note: [d.quantity ? `${d.quantity} ks` : undefined, currencyNote(d.currency)].filter(Boolean).join(' • ') || undefined,
      })),
    ...txs
      .filter((t) => ['INTEREST_ON_FREE_CASH', 'LENDING_INTEREST', 'FEE'].includes(t.type) && Number.isFinite(t.amount) && t.amount !== 0)
      .map((t) => ({
        externalId: `t212-tx-${t.reference}`,
        date: t.dateTime.slice(0, 10),
        description:
          t.type === 'FEE' ? 'Trading 212 poplatok' : t.type === 'LENDING_INTEREST' ? 'Trading 212 úrok z požičiavania akcií' : 'Trading 212 úrok z hotovosti',
        amount: round2(Math.abs(t.amount)),
        type: (t.type === 'FEE' || t.amount < 0 ? 'expense' : 'income') as 'income' | 'expense',
        category: 'Iné',
        note: currencyNote(t.currency),
      })),
  ];

  const unique = [...new Map(transactions.map((t) => [t.externalId, t])).values()];
  const cash = summary.cash || {};
  return {
    accountId: summary.id,
    currency: summary.currency,
    totalValue: round2(summary.totalValue ?? 0),
    cash: round2((cash.availableToTrade ?? 0) + (cash.reservedForOrders ?? 0)),
    invested: round2(summary.investments?.currentValue ?? 0),
    unrealizedProfitLoss: round2(summary.investments?.unrealizedProfitLoss ?? 0),
    transactions: unique,
    syncedAt: new Date().toISOString(),
  };
}

function isoDateDaysAgo(days: number) {
  return new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
}

function sendError(res: Response, err: any) {
  const status = err instanceof Trading212Error ? err.status : 500;
  console.error('Trading 212 error:', err?.message);
  const message = err instanceof Trading212Error ? err.message : 'Spojenie s Trading 212 zlyhalo.';
  res.status(status === 401 || status === 403 ? 502 : status >= 400 && status < 600 ? status : 500).json({ error: message });
}

// Jednoduchý zámok, aby súbežné synchronizácie neprekročili limity Trading 212
const inFlight = new Map<string, Promise<unknown>>();

/** Synchronizácia jedného pripojenia so zámkom (použije ju aj serverová synchronizácia) */
export async function syncTrading212(connectionId: string, since?: string) {
  const conn = getConnections().find((c) => c.id === connectionId);
  if (!conn) throw new Trading212Error(404, 'Toto pripojenie Trading 212 nie je nastavené v .env na serveri.');
  const from = since && /^\d{4}-\d{2}-\d{2}$/.test(since) ? since : isoDateDaysAgo(365);
  const previous = inFlight.get(conn.id);
  if (previous) await previous.catch(() => undefined);
  const job = syncConnection(conn, from);
  inFlight.set(conn.id, job);
  return job.finally(() => {
    if (inFlight.get(conn.id) === job) inFlight.delete(conn.id);
  });
}

export function registerTrading212Routes(app: Express) {
  app.get('/api/trading212/status', (_req, res) => {
    res.json({ connections: getConnections().map((c) => ({ id: c.id, env: c.env })) });
  });

  app.post('/api/trading212/:connectionId/sync', async (req: Request, res: Response) => {
    const conn = getConnections().find((c) => c.id === req.params.connectionId);
    if (!conn) return res.status(404).json({ error: 'Toto pripojenie Trading 212 nie je nastavené v .env na serveri.' });
    const rawSince = String(req.body?.since || '');
    const since = /^\d{4}-\d{2}-\d{2}$/.test(rawSince) ? rawSince : isoDateDaysAgo(365);
    try {
      const previous = inFlight.get(conn.id);
      if (previous) await previous.catch(() => undefined);
      const job = syncConnection(conn, since);
      inFlight.set(conn.id, job);
      const data = await job.finally(() => {
        if (inFlight.get(conn.id) === job) inFlight.delete(conn.id);
      });
      res.json(data);
    } catch (err) {
      sendError(res, err);
    }
  });
}
