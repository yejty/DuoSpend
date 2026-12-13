/**
 * Serverové úložisko dát apky (účty, transakcie, partneri, príjmy, sporenie).
 *
 * - Jeden JSON súbor v DATA_DIR (app-state.json), zapisovaný atomicky (tmp + rename),
 *   predchádzajúca verzia sa drží ako app-state.json.bak.
 * - Každý kľúč má revíziu. Zápis musí poslať baseRev; ak sa medzitým zmenil
 *   (napr. partner upravil dáta na inom zariadení), server vráti 409 s aktuálnou verziou
 *   a klient ju prevezme – nič sa potichu neprepíše.
 * - Server nemá prihlasovanie: prístup chráni sieť (domáca Wi-Fi / Tailscale) a kontrola
 *   hlavičky Host v server.ts (ochrana proti DNS rebindingu zo škodlivých webov).
 */
import fs from 'fs';
import path from 'path';
import type { Express, Request, Response } from 'express';

const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(process.cwd(), '.data'));
const STATE_FILE = path.join(DATA_DIR, 'app-state.json');

export const DATA_KEYS = ['partners', 'accounts', 'transactions', 'monthlyIncomes', 'savings'] as const;
type DataKey = (typeof DATA_KEYS)[number];

interface Entry {
  value: unknown[];
  rev: number;
  updatedAt: string;
}
interface StateFile {
  version: 1;
  entries: Partial<Record<DataKey, Entry>>;
}

function isDataKey(k: string): k is DataKey {
  return (DATA_KEYS as readonly string[]).includes(k);
}

function load(): StateFile {
  try {
    const parsed = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
    if (parsed && typeof parsed === 'object' && parsed.entries) return parsed as StateFile;
  } catch (e: any) {
    if (e?.code !== 'ENOENT') console.error('app-state.json sa nedá prečítať:', e?.message);
  }
  return { version: 1, entries: {} };
}

let state: StateFile = load();

function persist() {
  fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  const tmp = `${STATE_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state), { mode: 0o600 });
  if (fs.existsSync(STATE_FILE)) fs.copyFileSync(STATE_FILE, `${STATE_FILE}.bak`);
  fs.renameSync(tmp, STATE_FILE);
}

function snapshot() {
  const data: Partial<Record<DataKey, { value: unknown[]; rev: number }>> = {};
  for (const k of DATA_KEYS) {
    const e = state.entries[k];
    if (e) data[k] = { value: e.value, rev: e.rev };
  }
  return { initialized: Object.keys(state.entries).length > 0, data };
}

export function registerDataRoutes(app: Express) {
  app.get('/api/data', (_req: Request, res: Response) => {
    res.set('Cache-Control', 'no-store');
    res.json(snapshot());
  });

  // Prvé naplnenie servera (migrácia z localStorage prehliadača). Len ak je úložisko prázdne.
  app.post('/api/data/import', (req: Request, res: Response) => {
    if (Object.keys(state.entries).length > 0) {
      return res.status(409).json({ error: 'Úložisko už obsahuje dáta.', ...snapshot() });
    }
    const input = req.body?.data;
    if (!input || typeof input !== 'object') return res.status(400).json({ error: 'Chýbajú dáta.' });
    const now = new Date().toISOString();
    const entries: StateFile['entries'] = {};
    for (const k of DATA_KEYS) {
      if (input[k] === undefined) continue;
      if (!Array.isArray(input[k])) return res.status(400).json({ error: `Neplatná hodnota pre ${k}.` });
      entries[k] = { value: input[k], rev: 1, updatedAt: now };
    }
    state = { version: 1, entries };
    persist();
    res.json(snapshot());
  });

  app.put('/api/data/:key', (req: Request, res: Response) => {
    const key = req.params.key;
    if (!isDataKey(key)) return res.status(404).json({ error: 'Neznámy kľúč.' });
    const { value, baseRev } = req.body ?? {};
    if (!Array.isArray(value)) return res.status(400).json({ error: 'Hodnota musí byť pole.' });
    if (typeof baseRev !== 'number') return res.status(400).json({ error: 'Chýba baseRev.' });

    const current = state.entries[key];
    const currentRev = current?.rev ?? 0;
    if (baseRev !== currentRev) {
      return res.status(409).json({ error: 'Dáta sa medzitým zmenili.', value: current?.value ?? [], rev: currentRev });
    }
    const rev = currentRev + 1;
    state.entries[key] = { value, rev, updatedAt: new Date().toISOString() };
    persist();
    res.json({ rev });
  });
}
