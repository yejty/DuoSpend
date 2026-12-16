/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef } from 'react';
import { BankAccount, Category, MonthlyIncomeRecord, OwnerId, PartnerProfile, SavingsItem, Transaction } from './types';
import { Header, TabId } from './components/Header';
import { OverviewTab } from './components/OverviewTab';
import { AccountsTab } from './components/AccountsTab';
import { AnalyticsTab } from './components/AnalyticsTab';
import { TrendsTab } from './components/TrendsTab';
import { SavingsTab } from './components/SavingsTab';
import { TransactionsTab } from './components/TransactionsTab';
import { PdfImportModal } from './components/PdfImportModal';
import { ReceiptScanModal } from './components/ReceiptScanModal';
import { AddTransactionModal } from './components/AddTransactionModal';
import { MonthlyIncomeModal } from './components/MonthlyIncomeModal';
import { AdvisorChatDrawer } from './components/AdvisorChatDrawer';
import { CoupleSettingsModal } from './components/CoupleSettingsModal';
import { EnableBankingModal } from './components/EnableBankingModal';
import { WarrantyArchiveModal } from './components/WarrantyArchiveModal';
import { bankingApi, BankImportResult, BankTx, maskIban, trading212Api, Trading212SyncResult } from './utils/banking';
import { useServerSync } from './utils/serverSync';

const STORAGE_KEY_AI_ENABLED = 'duospend_ai_enabled';

// Staré kľúče z čias ukážkových dát v prehliadači – už sa nepoužívajú, len sa zmažú
const LEGACY_STORAGE_KEYS = [
  'duospend_sk_accounts_v2',
  'duospend_sk_transactions_v2',
  'duospend_sk_partners_v2',
  'duospend_sk_incomes_v2',
  'duospend_sk_savings_v1',
];
try {
  LEGACY_STORAGE_KEYS.forEach((k) => localStorage.removeItem(k));
} catch {
  /* ignore */
}

// Prázdny štart: všetky dáta prídu zo servera (napĺňa ich Enable Banking)
const EMPTY_PARTNERS: PartnerProfile[] = [
  { id: 'partner1', name: 'Partner A', avatarColor: '#8b5cf6', defaultMonthlyIncome: 0 },
  { id: 'partner2', name: 'Partner B', avatarColor: '#f59e0b', defaultMonthlyIncome: 0 },
];
const isUnconfiguredCouple = (list: PartnerProfile[]) =>
  list.length > 0 && list.every((p) => EMPTY_PARTNERS.some((e) => e.id === p.id && e.name === p.name));

const normalizePartners = (list: PartnerProfile[]): PartnerProfile[] =>
  list.map((p) => ({ ...p, avatarColor: p.id === 'partner1' ? '#8b5cf6' : '#f59e0b' }));

const normalizeAccounts = (list: BankAccount[]): BankAccount[] =>
  list.map((a) => {
    let color = a.color;
    if (a.ownerId === 'joint') color = '#0284c7';
    if (a.ownerId === 'partner1') color = '#8b5cf6';
    if (a.ownerId === 'partner2') color = '#f59e0b';
    return { ...a, color };
  });

export default function App() {
  const [activeTab, setActiveTab] = useState<TabId>('overview');

  // Modals
  const [isPdfModalOpen, setIsPdfModalOpen] = useState(false);
  const [isReceiptModalOpen, setIsReceiptModalOpen] = useState(false);
  const [isManualModalOpen, setIsManualModalOpen] = useState(false);
  const [isIncomeModalOpen, setIsIncomeModalOpen] = useState(false);
  const [isChatDrawerOpen, setIsChatDrawerOpen] = useState(false);
  const [isSettingsModalOpen, setIsSettingsModalOpen] = useState(false);
  const [isEnableBankingModalOpen, setIsEnableBankingModalOpen] = useState(false);
  const [isWarrantyModalOpen, setIsWarrantyModalOpen] = useState(false);
  // AI funkcie (Gemini) – predvolene vypnuté, aby sa bez súhlasu nič neodosielalo
  const [aiEnabled, setAiEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem(STORAGE_KEY_AI_ENABLED) === 'true';
    } catch {
      return false;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_AI_ENABLED, String(aiEnabled));
    } catch {
      /* ignore */
    }
    if (!aiEnabled) {
      setIsPdfModalOpen(false);
      setIsReceiptModalOpen(false);
      setIsChatDrawerOpen(false);
    }
  }, [aiEnabled]);
  const [bankingNotice, setBankingNotice] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);

  // Spoločné dáta páru – zdroj pravdy je server (/api/data)
  const [partners, setPartners] = useState<PartnerProfile[]>(EMPTY_PARTNERS);
  const [accounts, setAccounts] = useState<BankAccount[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [monthlyIncomes, setMonthlyIncomes] = useState<MonthlyIncomeRecord[]>([]);
  const [savings, setSavings] = useState<SavingsItem[]>([]);

  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const sync = useServerSync(
    {
      partners: { value: partners, set: setPartners, normalize: normalizePartners },
      accounts: { value: accounts, set: setAccounts, normalize: normalizeAccounts },
      transactions: { value: transactions, set: setTransactions },
      monthlyIncomes: { value: monthlyIncomes, set: setMonthlyIncomes },
      savings: { value: savings, set: setSavings },
    },
    setSyncNotice
  );

  // Account Management
  const handleToggleAccountType = (accountId: string) => {
    setAccounts((prev) =>
      prev.map((acc) => {
        if (acc.id === accountId) {
          const newType = acc.accountType === 'shared' ? 'private' : 'shared';
          return { ...acc, accountType: newType };
        }
        return acc;
      })
    );
  };

  const handleUpdateAccountOwner = (accountId: string, newOwnerId: OwnerId) => {
    setAccounts((prev) =>
      prev.map((acc) => {
        if (acc.id === accountId) {
          return { ...acc, ownerId: newOwnerId };
        }
        return acc;
      })
    );
  };

  const handleDeleteAccount = (accountId: string) => {
    if (confirm('Naozaj chcete zmazať tento bankový účet a jeho položky?')) {
      const uid = accounts.find((a) => a.id === accountId)?.enableBankingUid;
      if (uid) bankingApi.disconnect(uid).catch(() => undefined);
      setAccounts((prev) => prev.filter((a) => a.id !== accountId));
      setTransactions((prev) => prev.filter((t) => t.accountId !== accountId));
    }
  };

  const handleAddAccount = (newAccount: Omit<BankAccount, 'id'>) => {
    const id = 'acc-' + Date.now();
    setAccounts((prev) => [...prev, { ...newAccount, id }]);
  };

  // Import Statement Handler
  const handleImportSuccess = (
    accountData: Omit<BankAccount, 'id'> | { id: string },
    newTransactions: Omit<Transaction, 'id' | 'accountId'>[],
    targetAccountId?: string
  ) => {
    let finalAccountId = targetAccountId;

    if (!finalAccountId) {
      finalAccountId = 'acc-' + Date.now();
      const newAcc: BankAccount = {
        ...(accountData as Omit<BankAccount, 'id'>),
        id: finalAccountId,
      };
      setAccounts((prev) => [newAcc, ...prev]);
    }

    const builtTxs: Transaction[] = newTransactions.map((tx, idx) => ({
      ...tx,
      id: `tx-${Date.now()}-${idx}`,
      accountId: finalAccountId!,
    }));

    setTransactions((prev) => [...builtTxs, ...prev]);
    setActiveTab('overview');
  };

  // Transaction Management
  const handleToggleTransactionShared = (txId: string) => {
    setTransactions((prev) =>
      prev.map((tx) => {
        if (tx.id === txId) {
          return { ...tx, isShared: !tx.isShared };
        }
        return tx;
      })
    );
  };

  const handleDeleteTransaction = (txId: string) => {
    setTransactions((prev) => prev.filter((t) => t.id !== txId));
  };

  const handleAddTransaction = (newTx: Omit<Transaction, 'id'>) => {
    const tx: Transaction = {
      ...newTx,
      id: 'tx-' + Date.now(),
    };
    setTransactions((prev) => [tx, ...prev]);
  };

  // Savings Management
  const handleAddSavings = (item: Omit<SavingsItem, 'id' | 'lastUpdated'>) => {
    const newItem: SavingsItem = {
      ...item,
      id: 'sav-' + Date.now(),
      lastUpdated: new Date().toISOString().slice(0, 10),
    };
    setSavings((prev) => [newItem, ...prev]);
  };

  const handleUpdateSavings = (id: string, updates: Partial<SavingsItem>) => {
    setSavings((prev) =>
      prev.map((item) => {
        if (item.id === id) {
          return { ...item, ...updates };
        }
        return item;
      })
    );
  };

  const handleDeleteSavings = (id: string) => {
    setSavings((prev) => prev.filter((item) => item.id !== id));
  };

  // Monthly Income Management
  const handleSaveMonthlyIncome = (record: Omit<MonthlyIncomeRecord, 'id' | 'dateRecorded'>) => {
    setMonthlyIncomes((prev) => {
      const existingIdx = prev.findIndex((r) => r.month === record.month);
      const newRec: MonthlyIncomeRecord = {
        ...record,
        id: existingIdx >= 0 ? prev[existingIdx].id : 'inc-' + Date.now(),
        dateRecorded: new Date().toISOString().split('T')[0],
      };

      if (existingIdx >= 0) {
        const copy = [...prev];
        copy[existingIdx] = newRec;
        return copy;
      }
      return [newRec, ...prev];
    });
  };

  const handleDeleteMonthlyIncome = (id: string) => {
    setMonthlyIncomes((prev) => prev.filter((r) => r.id !== id));
  };

  // Enable Banking – skutočné PSD2 pripojenie (iba čítanie)
  const mergeBankTransactions = (accountId: string, ownerId: OwnerId, isSharedAccount: boolean, bankTxs: BankTx[]) => {
    setTransactions((prev) => {
      const known = new Set(prev.filter((t) => t.accountId === accountId && t.externalId).map((t) => t.externalId));
      const stamp = Date.now();
      const fresh: Transaction[] = bankTxs
        .filter((t) => !known.has(t.externalId))
        .map((t, idx) => ({
          id: `tx-eb-${stamp}-${idx}`,
          accountId,
          date: t.date,
          description: t.description,
          amount: t.amount,
          type: t.type,
          category: t.category as Category,
          isShared: t.type === 'expense' && isSharedAccount,
          paidByOwnerId: ownerId,
          paymentMethod: 'transfer' as const,
          note: t.note,
          externalId: t.externalId,
        }));
      return fresh.length ? [...fresh, ...prev] : prev;
    });
  };

  const applyTrading212Result = (r: Trading212SyncResult) => ({
    balance: r.totalValue,
    trading212AccountId: r.accountId,
    trading212Cash: r.cash,
    trading212Invested: r.invested,
    trading212UnrealizedPL: r.unrealizedProfitLoss,
    lastSyncedAt: r.syncedAt,
  });

  const handleSyncAccount = async (accountId: string) => {
    const acc = accounts.find((a) => a.id === accountId);
    if (acc?.trading212Connection) {
      const from = acc.lastSyncedAt
        ? new Date(new Date(acc.lastSyncedAt).getTime() - 5 * 86400000).toISOString().slice(0, 10)
        : undefined;
      const result = await trading212Api.sync(acc.trading212Connection, from);
      setAccounts((prev) => prev.map((a) => (a.id === accountId ? { ...a, ...applyTrading212Result(result) } : a)));
      mergeBankTransactions(acc.id, acc.ownerId, acc.accountType === 'shared', result.transactions);
      return;
    }
    if (!acc?.enableBankingUid) throw new Error('Tento účet nie je prepojený s bankou.');
    // Načítaj s malým prekryvom, duplicity odfiltruje externalId
    const from = acc.lastSyncedAt
      ? new Date(new Date(acc.lastSyncedAt).getTime() - 5 * 86400000).toISOString().slice(0, 10)
      : undefined;
    const result = await bankingApi.syncAccount(acc.enableBankingUid, from);
    setAccounts((prev) =>
      prev.map((a) =>
        a.id === accountId
          ? { ...a, balance: result.balance ?? a.balance, lastSyncedAt: result.syncedAt, enableBankingConnected: true }
          : a
      )
    );
    mergeBankTransactions(acc.id, acc.ownerId, acc.accountType === 'shared', result.transactions);
  };

  const handleSyncAllAccounts = async () => {
    const connected = accounts.filter((a) => a.enableBankingUid || a.trading212Connection);
    const errors: string[] = [];
    for (const acc of connected) {
      try {
        await handleSyncAccount(acc.id);
      } catch (e: any) {
        errors.push(`${acc.name}: ${e?.message || 'chyba'}`);
      }
    }
    if (errors.length) throw new Error(errors.join(' • '));
  };

  // Trading 212 – prvé pripojenie investičného účtu (kľúče sú v .env na serveri)
  const handleConnectTrading212 = async (connectionId: string, ownerId: OwnerId) => {
    const result = await trading212Api.sync(connectionId);
    const existing = accounts.find((a) => a.trading212Connection === connectionId);
    const owner = partners.find((p) => p.id === ownerId);
    const ownerLabel = ownerId === 'joint' ? 'Spoločný' : owner?.name || '';
    const accountId = existing?.id || `acc-t212-${Date.now()}`;
    if (existing) {
      setAccounts((prev) => prev.map((a) => (a.id === existing.id ? { ...a, ...applyTrading212Result(result) } : a)));
    } else {
      const newAcc: BankAccount = {
        id: accountId,
        name: `Trading 212 • ${ownerLabel}`.trim(),
        institution: 'Trading 212',
        accountNumberMask: `č. ${String(result.accountId).slice(-4)}`,
        ownerId,
        accountType: ownerId === 'joint' ? 'shared' : 'private',
        currency: '€',
        color: ownerId === 'joint' ? '#0284c7' : owner?.avatarColor || '#8b5cf6',
        importedAt: new Date().toISOString().split('T')[0],
        trading212Connection: connectionId,
        ...applyTrading212Result(result),
      };
      setAccounts((prev) => [newAcc, ...prev]);
    }
    mergeBankTransactions(accountId, existing?.ownerId || ownerId, (existing?.accountType || (ownerId === 'joint' ? 'shared' : 'private')) === 'shared', result.transactions);
    return result;
  };

  const handleBankImport = (result: BankImportResult) => {
    const owner = partners.find((p) => p.id === result.ownerId);
    const ownerLabel = result.ownerId === 'joint' ? 'Spoločný' : owner?.name || '';
    result.accounts.forEach((imp, idx) => {
      const existing = accounts.find(
        (a) => a.enableBankingUid === imp.uid || (imp.iban && a.iban?.replace(/\s/g, '') === imp.iban.replace(/\s/g, ''))
      );
      const accountId = existing?.id || `acc-eb-${Date.now()}-${idx}`;
      const base: Partial<BankAccount> = {
        enableBankingUid: imp.uid,
        enableBankingConnected: true,
        lastSyncedAt: new Date().toISOString(),
        consentValidUntil: result.validUntil,
      };
      if (existing) {
        setAccounts((prev) =>
          prev.map((a) => (a.id === existing.id ? { ...a, ...base, balance: imp.balance ?? a.balance } : a))
        );
      } else {
        const newAcc: BankAccount = {
          id: accountId,
          name: imp.name ? `${imp.name} • ${ownerLabel}` : `${result.aspspName} ${ownerLabel}`.trim(),
          institution: result.aspspName,
          accountNumberMask: maskIban(imp.iban),
          iban: imp.iban,
          ownerId: result.ownerId,
          accountType: result.accountType,
          currency: '€',
          balance: imp.balance ?? 0,
          color: result.ownerId === 'joint' ? '#0284c7' : owner?.avatarColor || '#8b5cf6',
          importedAt: new Date().toISOString().split('T')[0],
          ...base,
        };
        setAccounts((prev) => [newAcc, ...prev]);
      }
      mergeBankTransactions(accountId, existing?.ownerId || result.ownerId, (existing?.accountType || result.accountType) === 'shared', imp.transactions);
    });
    return result.accounts.length;
  };

  // Návrat z banky: /?banking_import=... alebo /?banking_error=...
  // Prvé spustenie s prázdnymi dátami: rovno otvoríme nastavenia páru (mená a príjmy)
  const setupPrompted = useRef(false);
  useEffect(() => {
    if (sync.status !== 'ready' || setupPrompted.current) return;
    setupPrompted.current = true;
    if (isUnconfiguredCouple(partners) && accounts.length === 0 && transactions.length === 0) {
      setSyncNotice('Vitajte v DuoSpend! Zadajte mená a mesačné príjmy, potom pripojte banku cez „+ Pridať“ → Pripojiť banku.');
      setIsSettingsModalOpen(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sync.status]);

  const bankReturnHandled = useRef(false);
  useEffect(() => {
    // Počkáme na dáta zo servera, inak by sa import zlúčil so zastaraným stavom
    if (sync.status !== 'ready' || bankReturnHandled.current) return;
    bankReturnHandled.current = true;
    const params = new URLSearchParams(window.location.search);
    const importId = params.get('banking_import');
    const error = params.get('banking_error');
    if (!importId && !error) return;
    window.history.replaceState({}, '', window.location.pathname);
    setIsEnableBankingModalOpen(true);
    setActiveTab('accounts');
    if (error) {
      setBankingNotice({ type: 'error', text: `Pripojenie banky zlyhalo: ${error}` });
      return;
    }
    setBankingNotice({ type: 'info', text: 'Načítavam účty a pohyby z banky…' });
    bankingApi
      .importSession(importId!)
      .then((result) => {
        const n = handleBankImport(result);
        setBankingNotice({ type: 'success', text: `${result.aspspName}: pripojené ${n} ${n === 1 ? 'účet' : n < 5 ? 'účty' : 'účtov'}.` });
      })
      .catch((e) => setBankingNotice({ type: 'error', text: e.message }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sync.status]);

  const warrantiesCount = transactions.filter((t) => t.warranty?.isWarranty).length;

  if (sync.status !== 'ready') {
    return (
      <div className="min-h-screen bg-neutral-950 text-neutral-300 flex items-center justify-center p-6 font-sans">
        {sync.status === 'loading' ? (
          <p className="text-sm text-neutral-400">Načítavam dáta zo servera…</p>
        ) : (
          <div className="max-w-sm text-center space-y-4">
            <p className="text-sm">Nepodarilo sa spojiť so serverom DuoSpend. Skontroluj, či server beží a si v domácej sieti.</p>
            <button
              onClick={() => void sync.reload()}
              className="px-4 py-2 rounded-lg bg-neutral-100 text-neutral-900 text-sm font-medium hover:bg-white"
            >
              Skúsiť znova
            </button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-neutral-950 text-neutral-100 flex flex-col font-sans selection:bg-neutral-800 selection:text-white">
      {/* Header */}
      <Header
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        partners={partners}
        onOpenPdfModal={() => setIsPdfModalOpen(true)}
        onOpenReceiptModal={() => setIsReceiptModalOpen(true)}
        onOpenManualModal={() => setIsManualModalOpen(true)}
        onOpenIncomeModal={() => setIsIncomeModalOpen(true)}
        onOpenChatModal={() => setIsChatDrawerOpen(true)}
        onOpenSettingsModal={() => setIsSettingsModalOpen(true)}
        onOpenEnableBankingModal={() => setIsEnableBankingModalOpen(true)}
        onOpenWarrantyModal={() => setIsWarrantyModalOpen(true)}
        warrantiesCount={warrantiesCount}
        aiEnabled={aiEnabled}
      />

      {/* Main View */}
      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-6">
        {(sync.saveError || syncNotice) && (
          <div
            role="status"
            className={`mb-5 flex items-start justify-between gap-3 rounded-lg border px-4 py-3 text-sm ${
              sync.saveError ? 'border-red-900 bg-red-950/40 text-red-200' : 'border-amber-900 bg-amber-950/40 text-amber-200'
            }`}
          >
            <span>{sync.saveError || syncNotice}</span>
            {!sync.saveError && (
              <button onClick={() => setSyncNotice(null)} className="text-amber-300 hover:text-white" aria-label="Zavrieť">
                ×
              </button>
            )}
          </div>
        )}
        {(activeTab === 'analytics' || activeTab === 'trends') && (
          <div className="inline-flex p-1 mb-5 rounded-lg bg-neutral-900 border border-neutral-800 text-sm">
            {([
              ['analytics', 'Kategórie'],
              ['trends', 'Vývoj v čase'],
            ] as const).map(([id, label]) => (
              <button
                key={id}
                onClick={() => setActiveTab(id)}
                className={`px-3.5 py-1.5 rounded-md transition ${
                  activeTab === id ? 'bg-neutral-800 text-white font-medium' : 'text-neutral-400 hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        )}

        {activeTab === 'overview' && (
          <OverviewTab
            transactions={transactions}
            accounts={accounts}
            partners={partners}
            monthlyIncomes={monthlyIncomes}
            onOpenPdfModal={() => setIsPdfModalOpen(true)}
            onOpenManualModal={() => setIsManualModalOpen(true)}
            onOpenIncomeModal={() => setIsIncomeModalOpen(true)}
            onSelectAccountTab={() => setActiveTab('accounts')}
            onSelectAnalyticsTab={() => setActiveTab('analytics')}
            onToggleShared={handleToggleTransactionShared}
          />
        )}

        {activeTab === 'accounts' && (
          <AccountsTab
            accounts={accounts}
            transactions={transactions}
            partners={partners}
            onToggleAccountType={handleToggleAccountType}
            onUpdateAccountOwner={handleUpdateAccountOwner}
            onDeleteAccount={handleDeleteAccount}
            onAddAccount={handleAddAccount}
            onOpenPdfModal={aiEnabled ? () => setIsPdfModalOpen(true) : undefined}
            onOpenEnableBankingModal={() => setIsEnableBankingModalOpen(true)}
          />
        )}

        {activeTab === 'analytics' && (
          <AnalyticsTab
            transactions={transactions}
            accounts={accounts}
            partners={partners}
            monthlyIncomes={monthlyIncomes}
            savings={savings}
            onNavigateTab={setActiveTab}
          />
        )}

        {activeTab === 'trends' && (
          <TrendsTab
            transactions={transactions}
            accounts={accounts}
            partners={partners}
            monthlyIncomes={monthlyIncomes}
            savings={savings}
            onNavigateTab={setActiveTab}
          />
        )}

        {activeTab === 'savings' && (
          <SavingsTab
            savings={savings}
            partners={partners}
            onAddSavings={handleAddSavings}
            onUpdateSavings={handleUpdateSavings}
            onDeleteSavings={handleDeleteSavings}
          />
        )}

        {activeTab === 'transactions' && (
          <TransactionsTab
            transactions={transactions}
            accounts={accounts}
            partners={partners}
            onToggleShared={handleToggleTransactionShared}
            onDeleteTransaction={handleDeleteTransaction}
            onOpenManualModal={() => setIsManualModalOpen(true)}
          />
        )}
      </main>

      {/* Footer */}
      <footer className="border-t border-neutral-900 py-4 text-xs text-neutral-600">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 flex items-center justify-between gap-2">
          <span>DuoSpend</span>
        </div>
      </footer>

      {/* Modals & Drawers */}
      <PdfImportModal
        isOpen={aiEnabled && isPdfModalOpen}
        onClose={() => setIsPdfModalOpen(false)}
        partners={partners}
        accounts={accounts}
        onImportSuccess={handleImportSuccess}
      />

      <ReceiptScanModal
        isOpen={aiEnabled && isReceiptModalOpen}
        onClose={() => setIsReceiptModalOpen(false)}
        partners={partners}
        accounts={accounts}
        onAddTransaction={handleAddTransaction}
      />

      <AddTransactionModal
        // nový formulár pri každom otvorení – vždy s aktuálnymi dátami zo servera
        key={isManualModalOpen ? 'manual-open' : 'manual-closed'}
        isOpen={isManualModalOpen}
        onClose={() => setIsManualModalOpen(false)}
        accounts={accounts}
        partners={partners}
        onAddTransaction={handleAddTransaction}
      />

      <MonthlyIncomeModal
        isOpen={isIncomeModalOpen}
        onClose={() => setIsIncomeModalOpen(false)}
        partners={partners}
        monthlyIncomes={monthlyIncomes}
        onSaveMonthlyIncome={handleSaveMonthlyIncome}
        onDeleteMonthlyIncome={handleDeleteMonthlyIncome}
      />

      <EnableBankingModal
        isOpen={isEnableBankingModalOpen}
        onClose={() => setIsEnableBankingModalOpen(false)}
        accounts={accounts}
        partners={partners}
        onSyncAccount={handleSyncAccount}
        onSyncAllAccounts={handleSyncAllAccounts}
        onConnectTrading212={handleConnectTrading212}
        notice={bankingNotice}
        onClearNotice={() => setBankingNotice(null)}
      />

      <WarrantyArchiveModal
        isOpen={isWarrantyModalOpen}
        onClose={() => setIsWarrantyModalOpen(false)}
        transactions={transactions}
        onOpenReceiptScanModal={aiEnabled ? () => setIsReceiptModalOpen(true) : undefined}
      />

      <AdvisorChatDrawer
        isOpen={aiEnabled && isChatDrawerOpen}
        onClose={() => setIsChatDrawerOpen(false)}
        transactions={transactions}
        accounts={accounts}
        partners={partners}
        monthlyIncomes={monthlyIncomes}
      />

      <CoupleSettingsModal
        // nový formulár pri každom otvorení – vždy s aktuálnymi dátami zo servera
        key={isSettingsModalOpen ? 'settings-open' : 'settings-closed'}
        isOpen={isSettingsModalOpen}
        onClose={() => setIsSettingsModalOpen(false)}
        partners={partners}
        onSavePartners={setPartners}
        aiEnabled={aiEnabled}
        onToggleAi={setAiEnabled}
      />
    </div>
  );
}
