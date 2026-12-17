/**
 * Enable Banking (PSD2 AIS) integrácia – iba čítanie zostatkov a pohybov.
 *
 * Bezpečnostné predpoklady:
 * - Privátny kľúč aplikácie a session ID zostávajú výhradne na serveri, do prehliadača sa neposielajú.
 * - Session ID sa ukladajú lokálne do .data/banking.json (gitignored). Kto má prístup k serveru,
 *   môže čítať pohyby na pripojených účtoch – server preto nevystavujte verejne bez autentifikácie.
 * - OAuth `state` je náhodný, jednorazový a expiruje po 15 min (ochrana proti CSRF na callbacku).
 */
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { Express, Request, Response } from 'express';

const API_BASE = 'https://api.enablebanking.com';
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(process.cwd(), '.data'));
const STORE_FILE = path.join(DATA_DIR, 'banking.json');
const STATE_TTL_MS = 15 * 60 * 1000;

type OwnerId = 'partner1' | 'partner2' | 'joint';
type AccountType = 'shared' | 'private';

interface StoredAccount {
  uid: string;
  iban?: string;
  name?: string;
  currency?: string;
}

interface StoredSession {
  sessionId: string;
  aspspName: string;
  country: string;
  validUntil?: string;
  ownerId: OwnerId;
  accountType: AccountType;
  accounts: StoredAccount[];
  createdAt: string;
}

interface PendingAuth {
  aspspName: string;
  country: string;
  ownerId: OwnerId;
  accountType: AccountType;
  createdAt: number;
}

interface Store {
  sessions: Record<string, StoredSession>;
  pending: Record<string, PendingAuth>;
  imports: Record<string, { sessionId: string; createdAt: number }>;
}

// ---------- konfigurácia ----------

function getConfig() {
  const appId = process.env.ENABLE_BANKING_APP_ID?.trim();
  let privateKey = process.env.ENABLE_BANKING_PRIVATE_KEY?.replace(/\\n/g, '\n');
  const keyPath = process.env.ENABLE_BANKING_PRIVATE_KEY_PATH?.trim();
  if (!privateKey && keyPath) {
    try {
      privateKey = fs.readFileSync(path.resolve(keyPath), 'utf8');
    } catch {
      privateKey = undefined;
    }
  }
  const port = process.env.PORT || '3000';
  const appUrl = process.env.APP_URL && !process.env.APP_URL.startsWith('MY_') ? process.env.APP_URL : `http://localhost:${port}`;
  const redirectUrl = process.env.ENABLE_BANKING_REDIRECT_URL || `${appUrl.replace(/\/$/, '')}/api/banking/callback`;
  return { appId, privateKey, redirectUrl, configured: Boolean(appId && privateKey) };
}

// ---------- úložisko ----------

function loadStore(): Store {
  try {
    const parsed = JSON.parse(fs.readFileSync(STORE_FILE, 'utf8'));
    return { sessions: parsed.sessions || {}, pending: parsed.pending || {}, imports: parsed.imports || {} };
  } catch {
    return { sessions: {}, pending: {}, imports: {} };
  }
}

function saveStore(store: Store) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(STORE_FILE, JSON.stringify(store, null, 2), { encoding: 'utf8', mode: 0o600 });
}

function pruneStore(store: Store) {
  const now = Date.now();
  for (const [k, v] of Object.entries(store.pending)) if (now - v.createdAt > STATE_TTL_MS) delete store.pending[k];
  for (const [k, v] of Object.entries(store.imports)) if (now - v.createdAt > STATE_TTL_MS) delete store.imports[k];
}

// ---------- API klient ----------

function base64url(input: Buffer | string) {
  return Buffer.from(input).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function createJwt(appId: string, privateKey: string) {
  const now = Math.floor(Date.now() / 1000);
  const header = base64url(JSON.stringify({ typ: 'JWT', alg: 'RS256', kid: appId }));
  const payload = base64url(
    JSON.stringify({ iss: 'enablebanking.com', aud: 'api.enablebanking.com', iat: now, exp: now + 3600 })
  );
  const signature = crypto.sign('RSA-SHA256', Buffer.from(`${header}.${payload}`), privateKey);
  return `${header}.${payload}.${base64url(signature)}`;
}

class EnableBankingError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

async function ebFetch<T = any>(method: string, apiPath: string, body?: unknown): Promise<T> {
  const { appId, privateKey, configured } = getConfig();
  if (!configured) throw new EnableBankingError(503, 'Enable Banking nie je nakonfigurovaný (chýba ENABLE_BANKING_APP_ID alebo privátny kľúč).');
  const res = await fetch(`${API_BASE}${apiPath}`, {
    method,
    headers: {
      Authorization: `Bearer ${createJwt(appId!, privateKey!)}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  const json = text ? JSON.parse(text) : {};
  if (!res.ok) {
    const msg = json?.message || json?.error || `Enable Banking API chyba ${res.status}`;
    throw new EnableBankingError(res.status, typeof msg === 'string' ? msg : JSON.stringify(msg));
  }
  return json as T;
}

// ---------- mapovanie dát ----------

const CATEGORY_RULES: [RegExp, string][] = [
  [/lidl|kaufland|billa|tesco|coop|fresh|terno|yeme|potrav|dm drogerie|teta/i, 'Potraviny a domácnosť'],
  [/n[aá]jom|hypot|rent|správa bytu|spr[aá]vca/i, 'Bývanie a nájom'],
  [/zse|spp|vodár|elektr|plyn|o2|orange|telekom|4ka|swan|internet/i, 'Energie a účty'],
  [/restaur|bistro|pizza|caf[eé]|kaviar|bolt food|wolt|foodora|mcdonald|kfc|burger/i, 'Reštaurácie a kaviarne'],
  [/slovnaft|omv|shell|benzin|čerpac|bolt|uber|zssk|regiojet|imhd|dpb|parking|park/i, 'Doprava a pohonné hmoty'],
  [/netflix|spotify|hbo|disney|youtube|apple\.com|google|steam|kino|cinema/i, 'Zábava a predplatné'],
  [/lekáre|lekar|pharm|dr\.max|benu|fitness|gym|sport/i, 'Zdravie a šport'],
  [/booking|airbnb|ryanair|wizz|hotel|letenk/i, 'Cestovanie a dovolenka'],
  [/zoo|pet|škôlk|skolk|hrač/i, 'Deti a domáci miláčikovia'],
  [/alza|amazon|zalando|ikea|datart|nay|about you|shein|temu/i, 'Nákupy a osobná radosť'],
];

function guessCategory(text: string, isIncome: boolean): string {
  if (isIncome && /mzda|plat|výplat|salary|wage/i.test(text)) return 'Príjem a mzda';
  for (const [re, cat] of CATEGORY_RULES) if (re.test(text)) return cat;
  return isIncome ? 'Príjem a mzda' : 'Iné';
}

function pickBalance(balances: any[]): number | null {
  if (!Array.isArray(balances) || balances.length === 0) return null;
  const order = ['ITAV', 'CLAV', 'XPCD', 'ITBD', 'CLBD', 'OPAV'];
  const sorted = [...balances].sort((a, b) => {
    const ia = order.indexOf(a.balance_type);
    const ib = order.indexOf(b.balance_type);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
  });
  const amount = parseFloat(sorted[0]?.balance_amount?.amount);
  return Number.isFinite(amount) ? amount : null;
}

function mapTransaction(tx: any) {
  const isIncome = tx.credit_debit_indicator === 'CRDT';
  const counterparty = isIncome ? tx.debtor?.name : tx.creditor?.name;
  const remittance = Array.isArray(tx.remittance_information) ? tx.remittance_information.join(' ') : '';
  const description = (counterparty || remittance || tx.note || 'Bankový pohyb').toString().trim().slice(0, 140);
  const amount = Math.abs(parseFloat(tx.transaction_amount?.amount ?? '0'));
  const date = tx.booking_date || tx.value_date || tx.transaction_date || new Date().toISOString().slice(0, 10);
  const externalId =
    tx.entry_reference ||
    tx.transaction_id ||
    crypto.createHash('sha256').update(`${date}|${amount}|${tx.credit_debit_indicator}|${description}|${remittance}`).digest('hex').slice(0, 24);

  const counterpartyAccount = isIncome ? tx.debtor_account : tx.creditor_account;
  const ownAccount = isIncome ? tx.creditor_account : tx.debtor_account;
  const btc = tx.bank_transaction_code;
  const bankTxCode = [btc?.description, btc?.code, btc?.sub_code].filter(Boolean).join(' • ') || undefined;
  const mcc = tx.merchant_category_code ? String(tx.merchant_category_code) : undefined;
  const balanceAfter = parseFloat(tx.balance_after_transaction?.balance_amount?.amount);
  const instructed = tx.exchange_rate?.instructed_amount;
  const str = (v: unknown, max = 200) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined);

  // Platba kartou: banka pošle MCC obchodníka alebo kód transakcie s kartou
  const isCard = Boolean(mcc) || /card|karta|kart|pos|atm|bankomat/i.test(`${bankTxCode || ''} ${remittance}`);

  return {
    externalId: String(externalId),
    date,
    description,
    amount,
    type: isIncome ? 'income' : 'expense',
    category: guessCategory(`${description} ${remittance}`, isIncome),
    note: remittance && remittance !== description ? remittance.slice(0, 200) : undefined,
    paymentMethod: isCard ? 'card' : 'transfer',
    details: {
      counterpartyName: str(counterparty, 140),
      counterpartyIban: str(counterpartyAccount?.iban, 40) || str(counterpartyAccount?.other?.identification, 40),
      ownIban: str(ownAccount?.iban, 40),
      remittance: str(remittance, 300),
      bankTxCode: str(bankTxCode, 120),
      merchantCategoryCode: mcc,
      bookingDate: str(tx.booking_date, 10),
      valueDate: str(tx.value_date, 10),
      transactionDate: str(tx.transaction_date, 10),
      reference: str(tx.reference_number, 80) || str(tx.entry_reference, 80),
      balanceAfter: Number.isFinite(balanceAfter) ? balanceAfter : undefined,
      originalAmount: instructed?.amount && instructed?.currency ? `${instructed.amount} ${instructed.currency}` : undefined,
      bankNote: str(tx.note, 200),
    },
  };
}

export async function fetchAccountData(uid: string, dateFrom: string) {
  const balancesRes = await ebFetch<{ balances: any[] }>('GET', `/accounts/${encodeURIComponent(uid)}/balances`);
  const transactions: any[] = [];
  let continuationKey: string | undefined;
  for (let page = 0; page < 20; page++) {
    const qs = new URLSearchParams({ date_from: dateFrom });
    if (continuationKey) qs.set('continuation_key', continuationKey);
    const res = await ebFetch<{ transactions: any[]; continuation_key?: string }>(
      'GET',
      `/accounts/${encodeURIComponent(uid)}/transactions?${qs.toString()}`
    );
    transactions.push(...(res.transactions || []));
    continuationKey = res.continuation_key || undefined;
    if (!continuationKey) break;
  }
  return {
    balance: pickBalance(balancesRes.balances),
    transactions: transactions.filter((t) => t.status !== 'PDNG').map(mapTransaction),
  };
}

function isoDateDaysAgo(days: number) {
  return new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
}

/** Je účet pripojený cez uloženú session na tomto serveri? */
export function isKnownAccount(uid: string): boolean {
  return Object.values(loadStore().sessions).some((s) => s.accounts.some((a) => a.uid === uid));
}

/** Zrozumiteľná chyba pre používateľa (vypršaný súhlas a pod.) */
export function describeBankingError(err: any): string {
  const status = err instanceof EnableBankingError ? err.status : 500;
  if (status === 401 || status === 403 || /expired|revoked|invalid session/i.test(err?.message || '')) {
    return 'Súhlas s bankou vypršal – pripojte banku znova.';
  }
  return err?.message || 'Chyba Enable Banking.';
}

function sendError(res: Response, err: any) {
  const status = err instanceof EnableBankingError ? err.status : 500;
  const expired = status === 401 || status === 403 || /expired|revoked|invalid session/i.test(err?.message || '');
  console.error('Enable Banking error:', err?.message);
  res.status(expired ? 410 : status >= 400 && status < 600 ? status : 500).json({
    error: expired ? 'Súhlas s bankou vypršal alebo bol zrušený. Pripojte banku znova.' : err?.message || 'Chyba Enable Banking.',
    expired,
  });
}

const OWNER_IDS: OwnerId[] = ['partner1', 'partner2', 'joint'];

// ---------- routes ----------

export function registerEnableBankingRoutes(app: Express) {
  app.get('/api/banking/status', (_req, res) => {
    const { configured, redirectUrl } = getConfig();
    res.json({ configured, redirectUrl });
  });

  app.get('/api/banking/aspsps', async (req: Request, res: Response) => {
    try {
      const country = String(req.query.country || 'SK').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 2);
      const data = await ebFetch<{ aspsps: any[] }>('GET', `/aspsps?country=${country}&psu_type=personal`);
      res.json({
        aspsps: (data.aspsps || []).map((a) => ({
          name: a.name,
          country: a.country,
          logo: a.logo,
          maxConsentDays: a.maximum_consent_validity ? Math.floor(a.maximum_consent_validity / 86400) : undefined,
        })),
      });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.post('/api/banking/auth', async (req: Request, res: Response) => {
    try {
      const { aspspName, country, ownerId, accountType, maxConsentDays } = req.body || {};
      if (typeof aspspName !== 'string' || typeof country !== 'string' || !OWNER_IDS.includes(ownerId)) {
        return res.status(400).json({ error: 'Neplatná požiadavka.' });
      }
      const type: AccountType = accountType === 'private' ? 'private' : 'shared';
      const { redirectUrl } = getConfig();
      const days = Math.min(Number(maxConsentDays) || 90, 180);
      const state = crypto.randomBytes(24).toString('hex');

      const data = await ebFetch<{ url: string }>('POST', '/auth', {
        // hodinová rezerva, aby sme neprekročili maximálnu platnosť súhlasu banky
        access: { valid_until: new Date(Date.now() + days * 86400000 - 3600000).toISOString() },
        aspsp: { name: aspspName, country },
        state,
        redirect_url: redirectUrl,
        psu_type: 'personal',
      });

      const store = loadStore();
      pruneStore(store);
      store.pending[state] = { aspspName, country, ownerId, accountType: type, createdAt: Date.now() };
      saveStore(store);

      res.json({ url: data.url });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.get('/api/banking/callback', async (req: Request, res: Response) => {
    const { code, state, error, error_description } = req.query as Record<string, string | undefined>;
    const store = loadStore();
    pruneStore(store);
    const pending = state ? store.pending[state] : undefined;
    if (state) delete store.pending[state];

    if (error || !code || !pending) {
      saveStore(store);
      const reason = error ? String(error_description || error) : !pending ? 'Neplatný alebo expirovaný stav autorizácie.' : 'Chýba autorizačný kód.';
      return res.redirect(`/?banking_error=${encodeURIComponent(reason.slice(0, 200))}`);
    }

    try {
      const session = await ebFetch<any>('POST', '/sessions', { code });
      const accounts: StoredAccount[] = (session.accounts || []).map((a: any) =>
        typeof a === 'string'
          ? { uid: a }
          : { uid: a.uid, iban: a.account_id?.iban, name: a.name || a.product || a.details, currency: a.currency }
      );
      store.sessions[session.session_id] = {
        sessionId: session.session_id,
        aspspName: pending.aspspName,
        country: pending.country,
        validUntil: session.access?.valid_until,
        ownerId: pending.ownerId,
        accountType: pending.accountType,
        accounts,
        createdAt: new Date().toISOString(),
      };
      const importId = crypto.randomBytes(16).toString('hex');
      store.imports[importId] = { sessionId: session.session_id, createdAt: Date.now() };
      saveStore(store);
      res.redirect(`/?banking_import=${importId}`);
    } catch (err: any) {
      saveStore(store);
      console.error('Enable Banking callback error:', err?.message);
      res.redirect(`/?banking_error=${encodeURIComponent('Nepodarilo sa vytvoriť spojenie s bankou.')}`);
    }
  });

  // Jednorazové načítanie novo pripojených účtov po návrate z banky
  app.post('/api/banking/import', async (req: Request, res: Response) => {
    try {
      const importId = String(req.body?.importId || '');
      const store = loadStore();
      pruneStore(store);
      const entry = store.imports[importId];
      if (!entry) return res.status(404).json({ error: 'Import už bol spracovaný alebo vypršal.' });
      delete store.imports[importId];
      saveStore(store);

      const session = store.sessions[entry.sessionId];
      if (!session) return res.status(404).json({ error: 'Spojenie neexistuje.' });

      const dateFrom = isoDateDaysAgo(90);
      const accounts = [];
      for (const acc of session.accounts) {
        const data = await fetchAccountData(acc.uid, dateFrom);
        accounts.push({ ...acc, ...data });
      }
      res.json({
        aspspName: session.aspspName,
        ownerId: session.ownerId,
        accountType: session.accountType,
        validUntil: session.validUntil,
        accounts,
      });
    } catch (err) {
      sendError(res, err);
    }
  });

  app.post('/api/banking/accounts/:uid/sync', async (req: Request, res: Response) => {
    try {
      const uid = req.params.uid;
      const store = loadStore();
      const known = Object.values(store.sessions).some((s) => s.accounts.some((a) => a.uid === uid));
      if (!known) return res.status(404).json({ error: 'Účet nie je pripojený cez Enable Banking.' });
      const rawFrom = String(req.body?.dateFrom || '');
      const dateFrom = /^\d{4}-\d{2}-\d{2}$/.test(rawFrom) ? rawFrom : isoDateDaysAgo(30);
      const data = await fetchAccountData(uid, dateFrom);
      res.json({ ...data, syncedAt: new Date().toISOString() });
    } catch (err) {
      sendError(res, err);
    }
  });

  // Odpojenie: zruší session v Enable Banking, ak už nepokrýva žiadny iný používaný účet
  app.delete('/api/banking/accounts/:uid', async (req: Request, res: Response) => {
    try {
      const uid = req.params.uid;
      const store = loadStore();
      const session = Object.values(store.sessions).find((s) => s.accounts.some((a) => a.uid === uid));
      if (!session) return res.json({ ok: true });
      session.accounts = session.accounts.filter((a) => a.uid !== uid);
      if (session.accounts.length === 0) {
        delete store.sessions[session.sessionId];
        await ebFetch('DELETE', `/sessions/${encodeURIComponent(session.sessionId)}`).catch(() => undefined);
      }
      saveStore(store);
      res.json({ ok: true });
    } catch (err) {
      sendError(res, err);
    }
  });
}
