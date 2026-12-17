import React, { useState } from 'react';
import {
  Search,
  Share2,
  Lock,
  Plus,
  Download,
  Trash2,
  CalendarDays,
  ReceiptText,
  ChevronDown,
  ChevronRight,
  ArrowLeftRight,
  Wallet,
  CreditCard,
} from 'lucide-react';
import { ALL_CATEGORIES, BankAccount, Category, IncomeTag, PartnerProfile, Transaction, TransactionRule } from '../types';
import { formatCurrency } from '../utils/calculations';
import { getCategoryColor, ownerBadgeStyle } from '../utils/themeColors';
import { effectiveIncomeTag, formatMonthLabel, INCOME_TAG_LABELS, txMatchLabel } from '../utils/transactionRules';

interface TransactionsTabProps {
  transactions: Transaction[];
  internalIds: Set<string>;
  rules: TransactionRule[];
  accounts: BankAccount[];
  partners: PartnerProfile[];
  onToggleShared: (txId: string) => void;
  onClassify: (
    txId: string,
    updates: { category?: Category; incomeTag?: IncomeTag; internalTransfer?: boolean },
    remember: boolean
  ) => void;
  onDeleteRule: (ruleId: string) => void;
  onDeleteTransaction: (txId: string) => void;
  onOpenManualModal: () => void;
}

type TypeFilter = 'all' | 'expense' | 'income' | 'salary';

// Export CSV je zatiaľ skrytý – kód ostáva, stačí prepnúť na true.
const SHOW_CSV_EXPORT = false;

const PAYMENT_LABELS: Record<NonNullable<Transaction['paymentMethod']>, string> = {
  card: 'Karta',
  transfer: 'Bankový prevod',
  cash: 'Hotovosť',
};

function DetailRow({ label, value, mono }: { label: string; value?: string | number; mono?: boolean }) {
  if (value === undefined || value === '') return null;
  return (
    <div className="flex flex-col">
      <dt className="text-[10px] uppercase tracking-wider text-zinc-500">{label}</dt>
      <dd className={`text-zinc-200 break-all ${mono ? 'font-mono text-[11px]' : ''}`}>{value}</dd>
    </div>
  );
}

export const TransactionsTab: React.FC<TransactionsTabProps> = ({
  transactions,
  internalIds,
  rules,
  accounts,
  partners,
  onToggleShared,
  onClassify,
  onDeleteRule,
  onDeleteTransaction,
  onOpenManualModal,
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [selectedAccount, setSelectedAccount] = useState<string>('all');
  const [selectedOwner, setSelectedOwner] = useState<string>('all');
  const [sharedFilter, setSharedFilter] = useState<'all' | 'shared' | 'private'>('all');
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('all');
  const [selectedMonth, setSelectedMonth] = useState<string>('all');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [remember, setRemember] = useState(true);
  const [showRules, setShowRules] = useState(false);

  const p1 = partners.find((p) => p.id === 'partner1') || partners[0];
  const p2 = partners.find((p) => p.id === 'partner2') || partners[1];

  const excludedCount = transactions.filter((t) => internalIds.has(t.id)).length;
  const months = Array.from(new Set(transactions.map((t) => t.date.slice(0, 7)))).sort().reverse();

  const filteredTransactions = transactions
    .filter((tx) => {
      if (selectedMonth !== 'all' && tx.date.slice(0, 7) !== selectedMonth) return false;
      if (searchTerm.trim()) {
        const q = searchTerm.toLowerCase();
        const haystack = [tx.description, tx.note, tx.category, tx.details?.counterpartyName, tx.details?.counterpartyIban, tx.details?.remittance]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      if (selectedCategory !== 'all' && tx.category !== selectedCategory) return false;
      if (selectedAccount !== 'all' && tx.accountId !== selectedAccount) return false;
      if (selectedOwner !== 'all' && tx.paidByOwnerId !== selectedOwner) return false;
      if (sharedFilter === 'shared' && !tx.isShared) return false;
      if (sharedFilter === 'private' && tx.isShared) return false;
      if (typeFilter === 'expense' && tx.type !== 'expense') return false;
      if (typeFilter === 'income' && tx.type !== 'income') return false;
      if (typeFilter === 'salary' && effectiveIncomeTag(tx) === 'none') return false;
      return true;
    })
    .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

  const handleExportCsv = () => {
    const headers = ['Dátum', 'Popis', 'Suma (€)', 'Typ', 'Kategória', 'Zaradenie', 'Uhradil', 'Účet', 'Protistrana IBAN', 'Poznámka'];
    const q = (v: string) => `"${v.replace(/"/g, '""')}"`;
    const rows = filteredTransactions.map((tx) => {
      const acc = accounts.find((a) => a.id === tx.accountId);
      const ownerName = tx.paidByOwnerId === 'partner1' ? p1.name : tx.paidByOwnerId === 'partner2' ? p2.name : 'Spoločný';
      return [
        tx.date,
        q(tx.description),
        tx.amount.toFixed(2),
        tx.type === 'income' ? INCOME_TAG_LABELS[effectiveIncomeTag(tx)] : 'Výdavok',
        tx.category,
        internalIds.has(tx.id) ? 'Prevod medzi účtami' : tx.isShared ? 'Spoločný' : 'Súkromný',
        ownerName,
        q(acc?.name || 'Banka'),
        q(tx.details?.counterpartyIban || ''),
        q(tx.note || ''),
      ].join(';');
    });

    const csvContent = 'data:text/csv;charset=utf-8,﻿' + [headers.join(';'), ...rows].join('\n');
    const link = document.createElement('a');
    link.setAttribute('href', encodeURI(csvContent));
    link.setAttribute('download', `DuoSpend_Transakcie_${new Date().toISOString().split('T')[0]}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const selectClass = 'w-full bg-zinc-950 border border-zinc-800 rounded-lg px-2.5 py-1.5 text-zinc-200 focus:outline-none';

  return (
    <div className="space-y-4">
      {/* Search and Filters Bar */}
      <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-4 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-zinc-100 flex items-center gap-1.5">
              <ReceiptText className="w-4 h-4 text-zinc-400" />
              <span>Transakcie</span>
            </h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              Zobrazených {filteredTransactions.length} z {transactions.length}. Kliknutím na riadok zobrazíš podrobnosti a môžeš ho označiť.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <div className="relative">
              <CalendarDays className="w-3.5 h-3.5 text-zinc-400 absolute left-2.5 top-2 pointer-events-none" />
              <select
                value={selectedMonth}
                onChange={(e) => setSelectedMonth(e.target.value)}
                aria-label="Mesiac"
                className="bg-zinc-950 border border-zinc-700 rounded-lg pl-8 pr-2.5 py-1.5 text-xs text-zinc-200 focus:outline-none"
              >
                <option value="all">Všetky mesiace</option>
                {months.map((m) => (
                  <option key={m} value={m}>
                    {formatMonthLabel(m)}
                  </option>
                ))}
              </select>
            </div>
            {SHOW_CSV_EXPORT && (
            <button
              onClick={handleExportCsv}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-medium border border-zinc-700 transition"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export CSV</span>
            </button>
            )}
            <button
              onClick={onOpenManualModal}
              className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-zinc-100 hover:bg-zinc-200 text-zinc-950 text-xs font-semibold transition"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Pridať položku</span>
            </button>
          </div>
        </div>

        {/* Filter Controls */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2 pt-2 text-xs">
          <div className="relative lg:col-span-2">
            <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-2.5" />
            <input
              type="text"
              placeholder="Hľadať obchodníka, IBAN, správu..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full bg-zinc-950 border border-zinc-800 rounded-lg pl-8 pr-2.5 py-1.5 text-zinc-200 placeholder-zinc-600 focus:outline-none"
            />
          </div>

          <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value as TypeFilter)} className={selectClass}>
            <option value="all">Výdavky aj príjmy</option>
            <option value="expense">Iba výdavky</option>
            <option value="income">Iba príjmy</option>
            <option value="salary">Iba výplaty a stravné</option>
          </select>

          <select value={sharedFilter} onChange={(e) => setSharedFilter(e.target.value as any)} className={selectClass}>
            <option value="all">Spoločné aj súkromné</option>
            <option value="shared">Iba spoločné</option>
            <option value="private">Iba súkromné</option>
          </select>

          <select value={selectedCategory} onChange={(e) => setSelectedCategory(e.target.value)} className={selectClass}>
            <option value="all">Všetky kategórie</option>
            {ALL_CATEGORIES.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>

          <select value={selectedAccount} onChange={(e) => setSelectedAccount(e.target.value)} className={selectClass}>
            <option value="all">Všetky účty</option>
            {accounts.map((acc) => (
              <option key={acc.id} value={acc.id}>
                {acc.name}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-zinc-300">
          <select value={selectedOwner} onChange={(e) => setSelectedOwner(e.target.value)} className="bg-zinc-950 border border-zinc-800 rounded-lg px-2.5 py-1 text-zinc-200 focus:outline-none">
            <option value="all">Všetci platitelia</option>
            <option value="partner1">{p1.name}</option>
            <option value="partner2">{p2.name}</option>
            <option value="joint">Spoločný účet</option>
          </select>
          {excludedCount > 0 && (
            <span className="text-zinc-500">
              Vynechané z mesačnej analýzy: {excludedCount} (ostávajú v tabuľke)
            </span>
          )}
          {rules.length > 0 && (
            <button onClick={() => setShowRules((v) => !v)} className="text-zinc-400 hover:text-white underline underline-offset-2">
              Zapamätané pravidlá ({rules.length})
            </button>
          )}
        </div>

        {showRules && rules.length > 0 && (
          <ul className="divide-y divide-zinc-800 rounded-lg border border-zinc-800 bg-zinc-950 text-xs">
            {rules.map((r) => (
              <li key={r.id} className="flex items-center justify-between gap-3 px-3 py-2">
                <span className="text-zinc-300">
                  <span className="font-medium text-zinc-100">{r.label}</span>
                  <span className="text-zinc-500"> ({r.direction === 'income' ? 'príjem' : 'výdavok'}) → </span>
                  {[
                    r.incomeTag &&
                      INCOME_TAG_LABELS[r.incomeTag] +
                        (r.incomeAmount !== undefined ? ` (suma okolo ${Math.round(r.incomeAmount)} €)` : ''),
                    r.category,
                    r.internalTransfer === true && 'prevod medzi účtami',
                    r.internalTransfer === false && 'nie je prevod medzi účtami',
                  ]
                    .filter(Boolean)
                    .join(', ')}
                </span>
                <button onClick={() => onDeleteRule(r.id)} className="p-1 text-zinc-500 hover:text-rose-400" title="Zmazať pravidlo">
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Transactions Table */}
      <div className="bg-zinc-900 border border-zinc-800 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-zinc-800 bg-zinc-950/70 text-[11px] font-medium text-zinc-400 uppercase tracking-wider">
                <th className="py-2.5 px-3">Dátum</th>
                <th className="py-2.5 px-3">Popis / Protistrana</th>
                <th className="py-2.5 px-3">Kategória</th>
                <th className="py-2.5 px-3">Účet</th>
                <th className="py-2.5 px-3 text-right">Suma</th>
                <th className="py-2.5 px-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800/60 text-xs text-zinc-200">
              {filteredTransactions.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-zinc-500">
                    Nenašli sa žiadne transakcie.
                  </td>
                </tr>
              ) : (
                filteredTransactions.map((tx) => {
                  const account = accounts.find((a) => a.id === tx.accountId);
                  const ownerObj = tx.paidByOwnerId === 'partner1' ? p1 : tx.paidByOwnerId === 'partner2' ? p2 : null;
                  const catColor = getCategoryColor(tx.category);
                  const isInternal = internalIds.has(tx.id);
                  const incomeTag = effectiveIncomeTag(tx);
                  const isExpanded = expandedId === tx.id;
                  const d = tx.details;

                  return (
                    <React.Fragment key={tx.id}>
                      <tr
                        onClick={() => setExpandedId(isExpanded ? null : tx.id)}
                        className={`cursor-pointer transition ${isExpanded ? 'bg-zinc-800/40' : 'hover:bg-zinc-800/30'} ${isInternal ? 'opacity-60' : ''}`}
                      >
                        <td className="py-2.5 px-3 whitespace-nowrap text-zinc-400 font-mono text-[11px]">
                          <span className="inline-flex items-center gap-1">
                            {isExpanded ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
                            {tx.date}
                          </span>
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-medium text-zinc-100">{tx.description}</span>
                            {tx.paymentMethod && (
                              <span className="px-1.5 rounded text-[10px] bg-neutral-800 text-neutral-400 font-mono">
                                {PAYMENT_LABELS[tx.paymentMethod]}
                              </span>
                            )}
                            {isInternal && (
                              <span className="px-1.5 rounded text-[10px] bg-zinc-800 text-zinc-300 border border-zinc-700 inline-flex items-center gap-1">
                                <ArrowLeftRight className="w-2.5 h-2.5" /> Mimo analýzy
                              </span>
                            )}
                            {incomeTag !== 'none' && !isInternal && (
                              <span
                                className="px-1.5 rounded text-[10px] bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
                                title={tx.incomeTag ? 'Označené' : 'Rozpoznané automaticky'}
                              >
                                {INCOME_TAG_LABELS[incomeTag]}
                                {!tx.incomeTag && ' ?'}
                              </span>
                            )}
                            {tx.warranty?.isWarranty && (
                              <span className="px-1.5 rounded text-[10px] bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 font-mono">
                                Záruka {tx.warranty.warrantyMonths}m
                              </span>
                            )}
                          </div>
                          {d?.counterpartyIban && <div className="text-[11px] text-zinc-500 font-mono mt-0.5">{d.counterpartyIban}</div>}
                          {tx.note && <div className="text-[11px] text-zinc-500 italic mt-0.5 line-clamp-1">{tx.note}</div>}
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                          <span className="flex items-center gap-1.5">
                            <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ backgroundColor: catColor }} />
                            <select
                              value={tx.category}
                              onChange={(e) => onClassify(tx.id, { category: e.target.value as Category }, false)}
                              aria-label="Kategória"
                              className="bg-transparent text-zinc-200 hover:bg-zinc-800 rounded px-1 py-0.5 -ml-1 focus:outline-none focus:bg-zinc-800 cursor-pointer max-w-[190px]"
                            >
                              {ALL_CATEGORIES.map((cat) => (
                                <option key={cat} value={cat} className="bg-zinc-900">
                                  {cat}
                                </option>
                              ))}
                            </select>
                          </span>
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <span
                            className="inline-block px-1.5 py-0.5 rounded text-[11px] border"
                            style={ownerBadgeStyle(tx.paidByOwnerId)}
                            title={ownerObj ? ownerObj.name : 'Spoločný účet'}
                          >
                            {account?.name || (ownerObj ? ownerObj.name : 'Spoločný účet')}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-right whitespace-nowrap font-mono font-bold">
                          <span className={isInternal ? 'text-zinc-400' : tx.type === 'income' ? 'text-emerald-400' : 'text-zinc-100'}>
                            {tx.type === 'income' ? '+' : '-'}
                            {formatCurrency(tx.amount)}
                          </span>
                        </td>
                        <td className="py-2.5 px-2 text-center whitespace-nowrap">
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              if (confirm(`Zmazať transakciu „${tx.description}“ (${formatCurrency(tx.amount)})?`)) onDeleteTransaction(tx.id);
                            }}
                            className="p-1 text-zinc-600 hover:text-rose-400 transition"
                            title="Zmazať"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>

                      {isExpanded && (
                        <tr className="bg-zinc-950/60">
                          <td colSpan={6} className="px-4 py-4">
                            <div className="grid gap-5 lg:grid-cols-2">
                              {/* Podrobnosti z banky */}
                              <div>
                                <h4 className="text-xs font-semibold text-zinc-300 mb-2 flex items-center gap-1.5">
                                  {tx.paymentMethod === 'card' ? <CreditCard className="w-3.5 h-3.5" /> : <Wallet className="w-3.5 h-3.5" />}
                                  Podrobnosti platby
                                </h4>
                                {d ? (
                                  <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs">
                                    <DetailRow label={tx.type === 'income' ? 'Platiteľ' : 'Príjemca'} value={d.counterpartyName} />
                                    <DetailRow label="IBAN protistrany" value={d.counterpartyIban} mono />
                                    <DetailRow label="Spôsob" value={tx.paymentMethod && PAYMENT_LABELS[tx.paymentMethod]} />
                                    <DetailRow label="Typ v banke" value={d.bankTxCode} />
                                    <DetailRow label="Dátum zaúčtovania" value={d.bookingDate} mono />
                                    <DetailRow label="Dátum valuty" value={d.valueDate} mono />
                                    <DetailRow label="Dátum transakcie" value={d.transactionDate} mono />
                                    <DetailRow label="Referencia" value={d.reference} mono />
                                    <DetailRow label="MCC obchodníka" value={d.merchantCategoryCode} mono />
                                    <DetailRow label="Pôvodná suma" value={d.originalAmount} mono />
                                    <DetailRow label="Zostatok po pohybe" value={d.balanceAfter !== undefined ? formatCurrency(d.balanceAfter) : undefined} mono />
                                    <DetailRow label="Vlastný účet" value={d.ownIban} mono />
                                    <div className="col-span-2">
                                      <DetailRow label="Správa pre príjemcu / symboly" value={d.remittance} />
                                    </div>
                                    <div className="col-span-2">
                                      <DetailRow label="Poznámka banky" value={d.bankNote} />
                                    </div>
                                  </dl>
                                ) : (
                                  <p className="text-xs text-zinc-500">
                                    {tx.externalId
                                      ? 'Podrobnosti z banky sa doplnia pri najbližšej synchronizácii účtu (Pridať → Pripojiť banku → Synchronizovať).'
                                      : 'Ručne pridaná položka – bez podrobností z banky.'}
                                    {tx.note && <span className="block mt-1 text-zinc-400">Poznámka: {tx.note}</span>}
                                  </p>
                                )}
                              </div>

                              {/* Označenie */}
                              <div className="space-y-3 text-xs">
                                <h4 className="font-semibold text-zinc-300">Označenie</h4>

                                <label className="flex items-start gap-2 text-zinc-400 cursor-pointer select-none">
                                  <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} className="mt-0.5 accent-sky-500" />
                                  <span>
                                    Zapamätať pre všetky platby od <span className="text-zinc-200 font-medium">„{txMatchLabel(tx)}“</span> (aj budúce)
                                  </span>
                                </label>

                                {tx.type === 'income' && (
                                  <div>
                                    <div className="text-zinc-500 mb-1">Druh príjmu (do pomeru sa ráta výplata a stravné)</div>
                                    <div className="flex flex-wrap gap-1.5">
                                      {(['salary', 'meal', 'none'] as IncomeTag[]).map((tag) => (
                                        <button
                                          key={tag}
                                          onClick={() => onClassify(tx.id, { incomeTag: tag }, remember)}
                                          className={`px-2.5 py-1 rounded-md border transition ${
                                            incomeTag === tag
                                              ? 'bg-emerald-500/20 text-emerald-200 border-emerald-500/50'
                                              : 'bg-zinc-900 text-zinc-300 border-zinc-700 hover:border-zinc-500'
                                          }`}
                                        >
                                          {INCOME_TAG_LABELS[tag]}
                                        </button>
                                      ))}
                                    </div>
                                    {!tx.incomeTag && incomeTag !== 'none' && (
                                      <div className="text-zinc-500 mt-1">Rozpoznané automaticky z textu – potvrď kliknutím.</div>
                                    )}
                                  </div>
                                )}

                                <div>
                                  <div className="text-zinc-500 mb-1">Kategória</div>
                                  <select
                                    value={tx.category}
                                    onChange={(e) => onClassify(tx.id, { category: e.target.value as Category }, remember)}
                                    className="bg-zinc-900 border border-zinc-700 rounded-md px-2 py-1 text-zinc-200 focus:outline-none"
                                  >
                                    {ALL_CATEGORIES.map((cat) => (
                                      <option key={cat} value={cat}>
                                        {cat}
                                      </option>
                                    ))}
                                  </select>
                                </div>

                                {tx.type === 'expense' && (
                                  <div>
                                    <div className="text-zinc-500 mb-1">Spoločný alebo súkromný výdavok</div>
                                    <div className="flex flex-wrap gap-1.5">
                                      {[true, false].map((shared) => (
                                        <button
                                          key={String(shared)}
                                          onClick={() => {
                                            if (tx.isShared !== shared) onToggleShared(tx.id);
                                          }}
                                          className={`px-2.5 py-1 rounded-md border transition inline-flex items-center gap-1 ${
                                            tx.isShared === shared
                                              ? 'bg-sky-500/20 text-sky-200 border-sky-500/50'
                                              : 'bg-zinc-900 text-zinc-300 border-zinc-700 hover:border-zinc-500'
                                          }`}
                                        >
                                          {shared ? <Share2 className="w-3 h-3" /> : <Lock className="w-3 h-3" />}
                                          {shared ? 'Spoločné' : 'Súkromné'}
                                        </button>
                                      ))}
                                    </div>
                                  </div>
                                )}

                                <div>
                                  <div className="text-zinc-500 mb-1">Vynechať z mesačnej analýzy (napr. prevod medzi vlastnými účtami)</div>
                                  <div className="flex flex-wrap gap-1.5">
                                    <button
                                      onClick={() => onClassify(tx.id, { internalTransfer: true }, remember)}
                                      className={`px-2.5 py-1 rounded-md border transition ${
                                        isInternal ? 'bg-sky-500/20 text-sky-200 border-sky-500/50' : 'bg-zinc-900 text-zinc-300 border-zinc-700 hover:border-zinc-500'
                                      }`}
                                    >
                                      Áno, vynechať
                                    </button>
                                    <button
                                      onClick={() => onClassify(tx.id, { internalTransfer: false }, remember)}
                                      className={`px-2.5 py-1 rounded-md border transition ${
                                        !isInternal ? 'bg-zinc-700/60 text-zinc-100 border-zinc-500' : 'bg-zinc-900 text-zinc-300 border-zinc-700 hover:border-zinc-500'
                                      }`}
                                    >
                                      Nie
                                    </button>
                                  </div>
                                  {isInternal && tx.internalTransfer === undefined && (
                                    <div className="text-zinc-500 mt-1">Rozpoznané automaticky ako prevod medzi vašimi účtami (rovnaká suma odišla z jedného a prišla na iný). Transakcia ostáva v tabuľke, len sa nezaráta do mesačnej analýzy.</div>
                                  )}
                                </div>
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
