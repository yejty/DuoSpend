import React, { useEffect, useRef, useState } from 'react';
import {
  Plus,
  Camera,
  FileUp,
  Building2,
  TrendingUp,
  ShieldCheck,
  Sparkles,
  PenLine,
  RefreshCw,
} from 'lucide-react';
import { PartnerProfile } from '../types';
import { formatSyncTime, SyncRunStatus } from '../utils/banking';

export type TabId = 'overview' | 'accounts' | 'analytics' | 'trends' | 'transactions' | 'savings';

interface HeaderProps {
  activeTab: TabId;
  setActiveTab: (tab: TabId) => void;
  partners: PartnerProfile[];
  onOpenPdfModal: () => void;
  onOpenReceiptModal: () => void;
  onOpenManualModal: () => void;
  onOpenIncomeModal: () => void;
  onOpenChatModal: () => void;
  onOpenSettingsModal: () => void;
  onOpenEnableBankingModal: () => void;
  onOpenWarrantyModal: () => void;
  warrantiesCount?: number;
  aiEnabled: boolean;
  canSync?: boolean;
  syncRunning?: boolean;
  lastSync?: SyncRunStatus | null;
  onSync?: () => void;
}

const TABS: { id: TabId; label: string }[] = [
  { id: 'overview', label: 'Prehľad' },
  { id: 'transactions', label: 'Transakcie' },
  { id: 'accounts', label: 'Účty' },
  { id: 'analytics', label: 'Analýza' },
  { id: 'savings', label: 'Sporenie' },
];

export const Header: React.FC<HeaderProps> = ({
  activeTab,
  setActiveTab,
  partners,
  onOpenPdfModal,
  onOpenReceiptModal,
  onOpenManualModal,
  onOpenIncomeModal,
  onOpenChatModal,
  onOpenSettingsModal,
  onOpenEnableBankingModal,
  onOpenWarrantyModal,
  warrantiesCount = 0,
  aiEnabled,
  canSync = false,
  syncRunning = false,
  lastSync,
  onSync,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const close = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setMenuOpen(false);
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', esc);
    };
  }, [menuOpen]);

  const p1 = partners.find((p) => p.id === 'partner1');
  const p2 = partners.find((p) => p.id === 'partner2');
  const isActive = (id: TabId) => activeTab === id || (id === 'analytics' && activeTab === 'trends');

  const menuItems = [
    { icon: PenLine, label: 'Transakcia', hint: 'hotovosť alebo karta', onClick: onOpenManualModal },
    ...(aiEnabled
      ? [
          { icon: Camera, label: 'Odfotiť bloček', hint: 'AI rozpozná sumu', onClick: onOpenReceiptModal },
          { icon: FileUp, label: 'Import výpisu', hint: 'PDF z banky cez AI', onClick: onOpenPdfModal },
        ]
      : []),
    { icon: Building2, label: 'Pripojiť banku', hint: 'automatické načítanie', onClick: onOpenEnableBankingModal },
    { icon: TrendingUp, label: 'Mesačný príjem', hint: 'pomer príspevkov', onClick: onOpenIncomeModal },
    {
      icon: ShieldCheck,
      label: 'Záruky',
      hint: warrantiesCount > 0 ? `${warrantiesCount} v archíve` : 'archív účteniek',
      onClick: onOpenWarrantyModal,
    },
  ];

  return (
    <header className="sticky top-0 z-30 bg-neutral-950/90 backdrop-blur border-b border-neutral-800/80">
      <div className="max-w-6xl mx-auto px-4 sm:px-6">
        <div className="flex items-center gap-4 h-14">
          <button onClick={() => setActiveTab('overview')} aria-label="DuoSpend – prehľad" className="flex items-center gap-2 flex-shrink-0">
            <img src="/favicon.png" alt="" aria-hidden="true" className="w-7 h-7" />
            <span className="text-sm font-semibold text-white hidden sm:inline">DuoSpend</span>
          </button>

          <nav className="hidden md:flex items-center gap-1 ml-2">
            {TABS.map((t) => (
              <button
                key={t.id}
                onClick={() => setActiveTab(t.id)}
                className={`px-3 py-1.5 rounded-lg text-sm transition ${
                  isActive(t.id) ? 'bg-neutral-800 text-white font-medium' : 'text-neutral-400 hover:text-white'
                }`}
              >
                {t.label}
              </button>
            ))}
          </nav>

          <div className="ml-auto flex items-center gap-2">
            {canSync && onSync && (
              <button
                onClick={onSync}
                disabled={syncRunning}
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-sm text-neutral-300 hover:text-white hover:bg-neutral-800 transition disabled:opacity-70"
                title={[
                  'Načítať nové pohyby zo všetkých pripojených bánk',
                  lastSync?.lastRunAt && `Naposledy: ${formatSyncTime(lastSync.lastRunAt)}${lastSync.lastReason === 'manual' ? '' : ' (automaticky)'}`,
                  lastSync?.schedule && `Automaticky: ${lastSync.schedule}`,
                  lastSync?.errors.length ? `Chyby: ${lastSync.errors.join(' • ')}` : undefined,
                ]
                  .filter(Boolean)
                  .join('\n')}
              >
                <RefreshCw className={`w-4 h-4 ${syncRunning ? 'animate-spin' : ''}`} />
                <span className="hidden lg:inline">{syncRunning ? 'Synchronizujem…' : 'Synchronizovať'}</span>
                {lastSync?.errors.length ? <span className="w-1.5 h-1.5 rounded-full bg-amber-400" aria-label="Posledná synchronizácia mala chyby" /> : null}
              </button>
            )}
            {aiEnabled && (
            <button
              onClick={onOpenChatModal}
              className="p-2 rounded-lg text-neutral-400 hover:text-white hover:bg-neutral-800 transition"
              title="AI finančný poradca"
            >
              <Sparkles className="w-4 h-4" />
            </button>
            )}

            <button
              onClick={onOpenSettingsModal}
              className="flex items-center -space-x-1.5 p-1.5 rounded-lg hover:bg-neutral-800 transition"
              title={`Nastavenia páru: ${p1?.name ?? ''} & ${p2?.name ?? ''}`}
            >
              {[p1, p2].map((p, i) => (
                <span
                  key={i}
                  className="w-6 h-6 rounded-full ring-2 ring-neutral-950 flex items-center justify-center text-[10px] font-bold text-neutral-950"
                  style={{ backgroundColor: p?.avatarColor || (i === 0 ? '#8b5cf6' : '#f59e0b') }}
                >
                  {p?.name?.[0] ?? '?'}
                </span>
              ))}
            </button>

            <div className="relative" ref={menuRef}>
              <button
                onClick={() => setMenuOpen((v) => !v)}
                className="flex items-center gap-1.5 pl-2.5 pr-3 py-1.5 rounded-lg bg-emerald-400 hover:bg-emerald-300 text-neutral-950 text-sm font-semibold transition"
              >
                <Plus className="w-4 h-4" />
                <span>Pridať</span>
              </button>

              {menuOpen && (
                <div className="absolute right-0 mt-2 w-64 rounded-xl border border-neutral-800 bg-neutral-900 shadow-2xl p-1.5">
                  {menuItems.map(({ icon: Icon, label, hint, onClick }) => (
                    <button
                      key={label}
                      onClick={() => {
                        setMenuOpen(false);
                        onClick();
                      }}
                      className="w-full flex items-center gap-3 px-2.5 py-2 rounded-lg text-left hover:bg-neutral-800 transition"
                    >
                      <Icon className="w-4 h-4 text-neutral-400" />
                      <span className="flex-1">
                        <span className="block text-sm text-white">{label}</span>
                        <span className="block text-[11px] text-neutral-500">{hint}</span>
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Mobilná navigácia */}
        <nav className="md:hidden flex gap-1 overflow-x-auto pb-2 -mx-1 px-1">
          {TABS.map((t) => (
            <button
              key={t.id}
              onClick={() => setActiveTab(t.id)}
              className={`px-3 py-1.5 rounded-lg text-sm whitespace-nowrap transition ${
                isActive(t.id) ? 'bg-neutral-800 text-white font-medium' : 'text-neutral-400'
              }`}
            >
              {t.label}
            </button>
          ))}
        </nav>
      </div>
    </header>
  );
};
