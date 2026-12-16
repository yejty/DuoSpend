import React, { useEffect, useMemo, useState } from 'react';
import { Building2, X, RefreshCw, ArrowRight, Search, AlertCircle, CheckCircle2, Info, Lock, TrendingUp } from 'lucide-react';
import { BankAccount, OwnerId, PartnerProfile } from '../types';
import { formatCurrency } from '../utils/calculations';
import { getOwnerConfig } from '../utils/themeColors';
import { Aspsp, bankingApi, formatSyncTime, Trading212Connection, Trading212SyncResult, trading212Api } from '../utils/banking';

interface EnableBankingModalProps {
  isOpen: boolean;
  onClose: () => void;
  accounts: BankAccount[];
  partners: PartnerProfile[];
  onSyncAccount: (accountId: string) => Promise<void>;
  onSyncAllAccounts: () => Promise<void>;
  onConnectTrading212: (connectionId: string, ownerId: OwnerId) => Promise<Trading212SyncResult>;
  notice: { type: 'success' | 'error' | 'info'; text: string } | null;
  onClearNotice: () => void;
}

const COUNTRIES = [
  { code: 'SK', label: 'Slovensko' },
  { code: 'CZ', label: 'Česko' },
  { code: 'AT', label: 'Rakúsko' },
  { code: 'LT', label: 'Litva (Revolut)' },
];

export const EnableBankingModal: React.FC<EnableBankingModalProps> = ({
  isOpen,
  onClose,
  accounts,
  partners,
  onSyncAccount,
  onSyncAllAccounts,
  onConnectTrading212,
  notice,
  onClearNotice,
}) => {
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [redirectUrl, setRedirectUrl] = useState('');
  const [country, setCountry] = useState('SK');
  const [aspsps, setAspsps] = useState<Aspsp[]>([]);
  const [loadingBanks, setLoadingBanks] = useState(false);
  const [query, setQuery] = useState('');
  const [selectedBank, setSelectedBank] = useState<Aspsp | null>(null);
  const [owner, setOwner] = useState<OwnerId>('joint');
  const [busy, setBusy] = useState<string | null>(null); // 'all' | accountId | 'auth'
  const [error, setError] = useState<string | null>(null);
  const [t212Connections, setT212Connections] = useState<Trading212Connection[] | null>(null);
  const [t212Owner, setT212Owner] = useState<OwnerId>('partner1');
  const [t212Success, setT212Success] = useState<string | null>(null);

  const p1 = partners.find((p) => p.id === 'partner1');
  const p2 = partners.find((p) => p.id === 'partner2');
  const connected = accounts.filter((a) => a.enableBankingUid || a.trading212Connection);
  const t212Pending = (t212Connections || []).filter((c) => !accounts.some((a) => a.trading212Connection === c.id));

  useEffect(() => {
    if (!isOpen) return;
    bankingApi
      .status()
      .then((s) => {
        setConfigured(s.configured);
        setRedirectUrl(s.redirectUrl);
      })
      .catch(() => setConfigured(false));
    trading212Api
      .status()
      .then(setT212Connections)
      .catch(() => setT212Connections([]));
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || !configured) return;
    setLoadingBanks(true);
    setSelectedBank(null);
    setError(null);
    bankingApi
      .aspsps(country)
      .then(setAspsps)
      .catch((e) => {
        setAspsps([]);
        setError(e.message);
      })
      .finally(() => setLoadingBanks(false));
  }, [isOpen, configured, country]);

  const filteredBanks = useMemo(
    () => aspsps.filter((b) => b.name.toLowerCase().includes(query.trim().toLowerCase())),
    [aspsps, query]
  );

  if (!isOpen) return null;

  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    setError(null);
    setT212Success(null);
    onClearNotice();
    try {
      await fn();
    } catch (e: any) {
      setError(e?.message || 'Niečo sa pokazilo.');
    } finally {
      setBusy(null);
    }
  };

  const handleConnect = () =>
    run('auth', async () => {
      if (!selectedBank) return;
      const { url } = await bankingApi.startAuth({
        aspspName: selectedBank.name,
        country: selectedBank.country,
        ownerId: owner,
        accountType: owner === 'joint' ? 'shared' : 'private',
        maxConsentDays: selectedBank.maxConsentDays,
      });
      window.location.href = url; // presmerovanie do banky na prihlásenie a súhlas
    });

  const handleConnectT212 = (connectionId: string) =>
    run(`t212-${connectionId}`, async () => {
      const r = await onConnectTrading212(connectionId, t212Owner);
      setT212Success(`Trading 212 pripojený: hodnota ${formatCurrency(r.totalValue)}, ${r.transactions.length} dividend/úrokov za posledný rok.`);
    });

  const ownerOptions: { id: OwnerId; label: string }[] = [
    { id: 'joint', label: 'Spoločný' },
    { id: 'partner1', label: p1?.name || 'Partner 1' },
    { id: 'partner2', label: p2?.name || 'Partner 2' },
  ];

  const banner = error ? { type: 'error' as const, text: error } : t212Success ? { type: 'success' as const, text: t212Success } : notice;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm" onClick={onClose}>
      <div
        className="bg-neutral-900 border border-neutral-800 rounded-2xl max-w-xl w-full shadow-2xl flex flex-col max-h-[90vh]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-neutral-800">
          <div>
            <h3 className="text-base font-semibold text-white">Prepojenie s bankou</h3>
            <p className="text-xs text-neutral-500 mt-0.5">Cez Enable Banking • iba čítanie zostatkov a pohybov</p>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-lg text-neutral-400 hover:text-white hover:bg-neutral-800">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-6">
          {banner && (
            <div
              className={`p-3 rounded-lg text-xs flex items-start gap-2 border ${
                banner.type === 'error'
                  ? 'bg-rose-500/10 border-rose-500/30 text-rose-300'
                  : banner.type === 'success'
                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                  : 'bg-sky-500/10 border-sky-500/30 text-sky-300'
              }`}
            >
              {banner.type === 'error' ? (
                <AlertCircle className="w-4 h-4 flex-shrink-0" />
              ) : banner.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
              ) : (
                <RefreshCw className="w-4 h-4 flex-shrink-0 animate-spin" />
              )}
              <span>{banner.text}</span>
            </div>
          )}

          {/* Pripojené účty */}
          <section className="space-y-2">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-medium text-neutral-400 uppercase tracking-wider">Pripojené účty</h4>
              {connected.length > 0 && (
                <button
                  onClick={() => run('all', onSyncAllAccounts)}
                  disabled={busy !== null}
                  className="text-xs text-sky-400 hover:text-sky-300 flex items-center gap-1.5 disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${busy === 'all' ? 'animate-spin' : ''}`} />
                  Synchronizovať všetko
                </button>
              )}
            </div>

            {connected.length === 0 ? (
              <p className="text-sm text-neutral-500 py-3">Zatiaľ žiadny účet nie je prepojený s bankou.</p>
            ) : (
              <div className="divide-y divide-neutral-800 rounded-xl border border-neutral-800 overflow-hidden">
                {connected.map((acc) => {
                  const ownerConf = getOwnerConfig(acc.ownerId);
                  const expired = acc.consentValidUntil && new Date(acc.consentValidUntil) < new Date();
                  return (
                    <div key={acc.id} className="flex items-center gap-3 px-3.5 py-3 bg-neutral-950">
                      <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ backgroundColor: ownerConf.hex }} />
                      <div className="min-w-0 flex-1">
                        <div className="text-sm text-white truncate">{acc.name}</div>
                        <div className="text-[11px] text-neutral-500">
                          {acc.institution} • {expired ? <span className="text-rose-400">súhlas vypršal</span> : `sync ${formatSyncTime(acc.lastSyncedAt)}`}
                          {acc.trading212Connection && acc.trading212Invested !== undefined && (
                            <>
                              {' '}• investované {formatCurrency(acc.trading212Invested)} • hotovosť {formatCurrency(acc.trading212Cash ?? 0)}
                            </>
                          )}
                        </div>
                      </div>
                      <div className="text-sm font-mono text-white">{formatCurrency(acc.balance)}</div>
                      <button
                        onClick={() => run(acc.id, () => onSyncAccount(acc.id))}
                        disabled={busy !== null}
                        className="p-2 rounded-lg text-neutral-400 hover:text-white hover:bg-neutral-800 disabled:opacity-50"
                        title="Synchronizovať"
                      >
                        <RefreshCw className={`w-4 h-4 ${busy === acc.id || busy === 'all' ? 'animate-spin' : ''}`} />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Trading 212 – investičný účet cez vlastné API (Enable Banking ho nepodporuje) */}
          <section className="space-y-3">
            <h4 className="text-xs font-medium text-neutral-400 uppercase tracking-wider">Trading 212</h4>
            {t212Connections === null ? (
              <p className="text-sm text-neutral-500">Overujem nastavenie…</p>
            ) : t212Connections.length === 0 ? (
              <div className="p-4 rounded-xl bg-neutral-950 border border-neutral-800 text-xs text-neutral-400 space-y-2">
                <div className="flex items-center gap-2 text-neutral-200 font-medium">
                  <Info className="w-4 h-4 text-sky-400" />
                  Trading 212 ešte nie je nastavený na serveri
                </div>
                <ol className="list-decimal list-inside space-y-1 leading-relaxed">
                  <li>V aplikácii Trading 212 vytvorte API kľúč iba s právami na čítanie (account, history) a povoľte verejnú IP servera.</li>
                  <li>
                    Do <code className="text-neutral-200">.env</code> na serveri nastavte <code className="text-neutral-200">TRADING212_API_KEY</code> a{' '}
                    <code className="text-neutral-200">TRADING212_API_SECRET</code> (druhý partner: <code className="text-neutral-200">TRADING212_2_…</code>).
                  </li>
                  <li>Reštartujte server.</li>
                </ol>
              </div>
            ) : t212Pending.length === 0 ? (
              <p className="text-sm text-neutral-500">Všetky nastavené účty Trading 212 sú pripojené (vidíte ich vyššie).</p>
            ) : (
              <div className="space-y-3">
                <div>
                  <div className="text-xs text-neutral-400 mb-1.5">Komu účet patrí</div>
                  <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-neutral-950 border border-neutral-800">
                    {ownerOptions.map((o) => (
                      <button
                        key={o.id}
                        onClick={() => setT212Owner(o.id)}
                        className={`py-1.5 rounded-md text-xs font-medium transition ${
                          t212Owner === o.id ? 'bg-neutral-800 text-white' : 'text-neutral-400 hover:text-neutral-200'
                        }`}
                      >
                        {o.label}
                      </button>
                    ))}
                  </div>
                </div>
                {t212Pending.map((c) => (
                  <div key={c.id} className="flex items-center justify-between gap-3 px-3.5 py-3 rounded-xl bg-neutral-950 border border-neutral-800">
                    <div className="flex items-center gap-2 text-sm text-neutral-200">
                      <TrendingUp className="w-4 h-4 text-emerald-400" />
                      Kľúč {c.id}
                      {c.env === 'demo' && <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300">demo</span>}
                    </div>
                    <button
                      onClick={() => handleConnectT212(c.id)}
                      disabled={busy !== null}
                      className="px-3.5 py-1.5 rounded-lg bg-white hover:bg-neutral-200 text-neutral-950 font-semibold text-xs flex items-center gap-1.5 transition disabled:opacity-40"
                    >
                      {busy === `t212-${c.id}` ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <ArrowRight className="w-3.5 h-3.5" />}
                      Pripojiť
                    </button>
                  </div>
                ))}
                <p className="text-[11px] text-neutral-500 leading-relaxed">
                  Načíta sa hodnota účtu, dividendy, úroky a poplatky. Vklady, výbery a nákupy akcií sa neimportujú, aby sa výdavky nezdvojili s bankou.
                </p>
              </div>
            )}
          </section>

          {/* Pripojiť novú banku */}
          <section className="space-y-3">
            <h4 className="text-xs font-medium text-neutral-400 uppercase tracking-wider">Pripojiť banku</h4>

            {configured === null ? (
              <p className="text-sm text-neutral-500">Overujem nastavenie…</p>
            ) : !configured ? (
              <div className="p-4 rounded-xl bg-neutral-950 border border-neutral-800 text-xs text-neutral-400 space-y-2">
                <div className="flex items-center gap-2 text-neutral-200 font-medium">
                  <Info className="w-4 h-4 text-sky-400" />
                  Enable Banking ešte nie je nastavený na serveri
                </div>
                <ol className="list-decimal list-inside space-y-1 leading-relaxed">
                  <li>V Enable Banking Control Paneli otvorte svoju production aplikáciu.</li>
                  <li>
                    Do povolených redirect URL pridajte <code className="text-neutral-200">{redirectUrl || 'http://localhost:3000/api/banking/callback'}</code>
                  </li>
                  <li>
                    Do súboru <code className="text-neutral-200">.env</code> nastavte <code className="text-neutral-200">ENABLE_BANKING_APP_ID</code> a{' '}
                    <code className="text-neutral-200">ENABLE_BANKING_PRIVATE_KEY_PATH</code> (cesta k .pem kľúču).
                  </li>
                  <li>Reštartujte server.</li>
                </ol>
              </div>
            ) : (
              <>
                <div className="flex gap-2">
                  <select
                    value={country}
                    onChange={(e) => setCountry(e.target.value)}
                    className="bg-neutral-950 border border-neutral-800 rounded-lg px-2.5 py-2 text-sm text-white focus:outline-none focus:border-neutral-600"
                  >
                    {COUNTRIES.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                  <div className="relative flex-1">
                    <Search className="w-4 h-4 text-neutral-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder="Hľadať banku"
                      className="w-full bg-neutral-950 border border-neutral-800 rounded-lg pl-8 pr-3 py-2 text-sm text-white focus:outline-none focus:border-neutral-600"
                    />
                  </div>
                </div>

                <div className="max-h-56 overflow-y-auto rounded-xl border border-neutral-800 divide-y divide-neutral-800">
                  {loadingBanks ? (
                    <div className="p-4 text-sm text-neutral-500">Načítavam banky…</div>
                  ) : filteredBanks.length === 0 ? (
                    <div className="p-4 text-sm text-neutral-500">Žiadna banka nenájdená.</div>
                  ) : (
                    filteredBanks.map((b) => {
                      const active = selectedBank?.name === b.name && selectedBank.country === b.country;
                      return (
                        <button
                          key={`${b.country}-${b.name}`}
                          onClick={() => setSelectedBank(b)}
                          className={`w-full flex items-center gap-3 px-3.5 py-2.5 text-left transition ${
                            active ? 'bg-sky-500/10' : 'bg-neutral-950 hover:bg-neutral-900'
                          }`}
                        >
                          {b.logo ? (
                            <img src={b.logo} alt="" className="w-6 h-6 rounded bg-white object-contain p-0.5" />
                          ) : (
                            <Building2 className="w-5 h-5 text-neutral-500" />
                          )}
                          <span className={`text-sm ${active ? 'text-white font-medium' : 'text-neutral-300'}`}>{b.name}</span>
                          {active && <CheckCircle2 className="w-4 h-4 text-sky-400 ml-auto" />}
                        </button>
                      );
                    })
                  )}
                </div>

                <div>
                  <div className="text-xs text-neutral-400 mb-1.5">Komu účet patrí</div>
                  <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-neutral-950 border border-neutral-800">
                    {ownerOptions.map((o) => (
                      <button
                        key={o.id}
                        onClick={() => setOwner(o.id)}
                        className={`py-1.5 rounded-md text-xs font-medium transition ${
                          owner === o.id ? 'bg-neutral-800 text-white' : 'text-neutral-400 hover:text-neutral-200'
                        }`}
                      >
                        {o.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex items-center justify-between gap-3 pt-1">
                  <span className="text-[11px] text-neutral-500 flex items-center gap-1.5">
                    <Lock className="w-3.5 h-3.5" /> Prihlásite sa priamo v banke
                  </span>
                  <button
                    onClick={handleConnect}
                    disabled={!selectedBank || busy !== null}
                    className="px-4 py-2 rounded-lg bg-white hover:bg-neutral-200 text-neutral-950 font-semibold text-sm flex items-center gap-2 transition disabled:opacity-40"
                  >
                    {busy === 'auth' ? <RefreshCw className="w-4 h-4 animate-spin" /> : <ArrowRight className="w-4 h-4" />}
                    Pokračovať do banky
                  </button>
                </div>
              </>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};
