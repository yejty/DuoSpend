import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Synchronizácia stavu apky so serverom (/api/data).
 *
 * - Pri štarte načíta dáta zo servera. Ak je server prázdny, nahrá tam aktuálne dáta
 *   z prehliadača (jednorazová migrácia z localStorage).
 * - Zmeny ukladá s malým oneskorením. Každý kľúč má revíziu; ak ho medzitým zmenil partner
 *   na inom zariadení, server vráti 409 a prevezmeme jeho verziu (nič sa potichu neprepíše).
 * - Každých 15 s a pri návrate do okna si stiahne novšie dáta.
 */

export const SYNC_KEYS = ['partners', 'accounts', 'transactions', 'monthlyIncomes', 'savings'] as const;
export type SyncKey = (typeof SYNC_KEYS)[number];
export type SyncStatus = 'loading' | 'ready' | 'error';

export interface SyncBinding {
  value: unknown[];
  set: (value: any) => void;
  normalize?: (value: any) => unknown[];
}

type ServerSnapshot = {
  initialized: boolean;
  data: Partial<Record<SyncKey, { value: unknown[]; rev: number }>>;
};

const SAVE_DELAY_MS = 400;
const RETRY_DELAY_MS = 5000;
const POLL_MS = 15000;

export function useServerSync(bindings: Record<SyncKey, SyncBinding>, onConflict: (message: string) => void) {
  const [status, setStatus] = useState<SyncStatus>('loading');
  const [saveError, setSaveError] = useState<string | null>(null);

  const b = useRef(bindings);
  b.current = bindings;
  const conflictCb = useRef(onConflict);
  conflictCb.current = onConflict;
  const statusRef = useRef(status);
  statusRef.current = status;

  const revs = useRef<Partial<Record<SyncKey, number>>>({});
  const synced = useRef<Partial<Record<SyncKey, string>>>({});
  const inflight = useRef(new Set<SyncKey>());
  const dirtyDuringFlight = useRef(new Set<SyncKey>());
  const timers = useRef<Partial<Record<SyncKey, ReturnType<typeof setTimeout>>>>({});

  const adopt = (key: SyncKey, value: unknown[], rev: number) => {
    const binding = b.current[key];
    const norm = binding.normalize ? binding.normalize(value) : value;
    revs.current[key] = rev;
    synced.current[key] = JSON.stringify(norm);
    binding.set(norm);
  };

  const isDirty = (key: SyncKey) => JSON.stringify(b.current[key].value) !== synced.current[key];

  const schedule = (key: SyncKey, delay: number) => {
    clearTimeout(timers.current[key]);
    timers.current[key] = setTimeout(() => void save(key), delay);
  };

  const save = async (key: SyncKey) => {
    if (inflight.current.has(key)) {
      dirtyDuringFlight.current.add(key);
      return;
    }
    const value = b.current[key].value;
    const json = JSON.stringify(value);
    if (json === synced.current[key]) return;

    inflight.current.add(key);
    dirtyDuringFlight.current.delete(key);
    let conflicted = false;
    try {
      const res = await fetch(`/api/data/${key}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ value, baseRev: revs.current[key] ?? 0 }),
      });
      if (res.status === 409) {
        const cur = await res.json();
        conflicted = true;
        adopt(key, cur.value, cur.rev);
        conflictCb.current('Partner medzitým zmenil dáta na inom zariadení. Načítal som aktuálnu verziu – poslednú úpravu prosím zopakuj.');
      } else if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      } else {
        const { rev } = await res.json();
        revs.current[key] = rev;
        synced.current[key] = json;
        setSaveError(null);
      }
    } catch {
      setSaveError('Zmeny sa nepodarilo uložiť na server. Skúšam to znova…');
      schedule(key, RETRY_DELAY_MS);
    } finally {
      inflight.current.delete(key);
      if (conflicted) dirtyDuringFlight.current.delete(key);
      else if (dirtyDuringFlight.current.has(key)) schedule(key, SAVE_DELAY_MS);
    }
  };

  const load = useCallback(async () => {
    setStatus('loading');
    try {
      const res = await fetch('/api/data', { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      let snap: ServerSnapshot = await res.json();

      if (!snap.initialized) {
        const data: Partial<Record<SyncKey, unknown[]>> = {};
        for (const k of SYNC_KEYS) data[k] = b.current[k].value;
        const imp = await fetch('/api/data/import', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ data }),
        });
        // 409 = iné zariadenie bolo rýchlejšie – vtedy platia dáta zo servera
        if (!imp.ok && imp.status !== 409) throw new Error(`HTTP ${imp.status}`);
        snap = await imp.json();
      }

      for (const k of SYNC_KEYS) {
        const entry = snap.data[k];
        if (entry) adopt(k, entry.value, entry.rev);
        else revs.current[k] = 0; // kľúč na serveri chýba – uloží sa pri prvej synchronizácii
      }
      setStatus('ready');
    } catch {
      setStatus('error');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Ukladanie zmien
  const valuesKey = SYNC_KEYS.map((k) => bindings[k].value);
  useEffect(() => {
    if (status !== 'ready') return;
    for (const k of SYNC_KEYS) if (isDirty(k)) schedule(k, SAVE_DELAY_MS);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, ...valuesKey]);

  // Sťahovanie zmien z iných zariadení
  useEffect(() => {
    if (status !== 'ready') return;
    const refresh = async () => {
      if (statusRef.current !== 'ready' || document.visibilityState === 'hidden') return;
      try {
        const res = await fetch('/api/data', { cache: 'no-store' });
        if (!res.ok) return;
        const snap: ServerSnapshot = await res.json();
        for (const k of SYNC_KEYS) {
          const entry = snap.data[k];
          if (!entry || entry.rev <= (revs.current[k] ?? 0)) continue;
          // Neuložené lokálne zmeny necháme – pri ukladaní dostanú 409 a prevezmú serverovú verziu
          if (inflight.current.has(k) || isDirty(k)) continue;
          adopt(k, entry.value, entry.rev);
        }
      } catch {
        /* server dočasne nedostupný – skúsime nabudúce */
      }
    };
    const onVisible = () => void refresh();
    const id = setInterval(refresh, POLL_MS);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);

  return { status, saveError, reload: load };
}
