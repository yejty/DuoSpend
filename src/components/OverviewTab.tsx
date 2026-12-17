import React, { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Info } from 'lucide-react';
import { BankAccount, MonthlyIncomeRecord, PartnerProfile, SavingsItem, Transaction } from '../types';
import { formatCurrency } from '../utils/calculations';
import { calculateMonthlyPlan, formatMonthLabel, INCOME_TAG_LABELS, effectiveIncomeTag, PartnerMonth, previousMonth, shiftMonth } from '../utils/transactionRules';
import type { TabId } from './Header';

interface OverviewTabProps {
  transactions: Transaction[];
  internalIds: Set<string>;
  accounts: BankAccount[];
  partners: PartnerProfile[];
  monthlyIncomes: MonthlyIncomeRecord[];
  savings: SavingsItem[];
  onOpenIncomeModal: () => void;
  onNavigateTab: (tab: TabId) => void;
}

const PARTNER_STYLE = {
  partner1: { text: 'text-violet-300', strong: 'text-violet-100', border: 'border-violet-500/30', dot: 'bg-violet-400', bar: 'bg-violet-500' },
  partner2: { text: 'text-amber-300', strong: 'text-amber-100', border: 'border-amber-500/30', dot: 'bg-amber-400', bar: 'bg-amber-500' },
} as const;

const pct = (r: number) => `${(r * 100).toFixed(1)} %`;

function Line({ label, value, muted, strong }: { label: React.ReactNode; value: string; muted?: boolean; strong?: boolean }) {
  return (
    <div className={`flex items-baseline justify-between gap-3 ${muted ? 'text-zinc-500' : 'text-zinc-300'} ${strong ? 'font-semibold text-zinc-100' : ''}`}>
      <span>{label}</span>
      <span className="font-mono whitespace-nowrap">{value}</span>
    </div>
  );
}

export const OverviewTab: React.FC<OverviewTabProps> = ({
  transactions,
  internalIds,
  accounts,
  partners,
  monthlyIncomes,
  savings,
  onOpenIncomeModal,
  onNavigateTab,
}) => {
  const [month, setMonth] = useState(previousMonth());
  const currentMonth = new Date().toISOString().slice(0, 7);

  const plan = useMemo(
    () =>
      calculateMonthlyPlan(
        month,
        transactions,
        accounts,
        partners,
        savings,
        monthlyIncomes.find((r) => r.month === month),
        internalIds
      ),
    [month, transactions, accounts, partners, savings, monthlyIncomes, internalIds]
  );

  const [p1, p2] = plan.partners;
  const missingSalary = plan.partners.filter((p) => p.incomeSource !== 'transactions');

  const PartnerTransfer = ({ p }: { p: PartnerMonth }) => {
    const st = PARTNER_STYLE[p.id as 'partner1' | 'partner2'];
    return (
      <div className={`p-4 rounded-xl bg-zinc-950 border ${st.border} space-y-3`}>
        <div className="flex items-center justify-between">
          <span className={`flex items-center gap-2 text-sm font-semibold ${st.text}`}>
            <span className={`w-2.5 h-2.5 rounded-full ${st.dot}`} />
            {p.name}
          </span>
          <span className={`text-xs font-mono px-2 py-0.5 rounded-md border ${st.border} ${st.text}`}>{pct(p.ratio)}</span>
        </div>
        <div className={`text-3xl font-bold font-mono ${st.strong}`}>{formatCurrency(p.transfer)}</div>
        <div className="space-y-1 text-xs">
          <Line label="podiel na spoločných výdavkoch" value={formatCurrency(p.shareOfExpenses)} />
          <Line label="podiel na odkladaní (ciele)" value={`+ ${formatCurrency(p.shareOfGoals)}`} />
          {p.sharedPaidPrivately > 0 && (
            <Line label="spoločné výdavky zaplatené zo svojho účtu" value={`− ${formatCurrency(p.sharedPaidPrivately)}`} />
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-6">
      {/* Výber mesiaca */}
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-zinc-100 capitalize">{formatMonthLabel(month)}</h2>
          <p className="text-xs text-zinc-500">
            {month === previousMonth() ? 'Predošlý mesiac – podklad pre prevod na spoločný účet' : month === currentMonth ? 'Aktuálny mesiac (ešte neuzavretý)' : 'Vybraný mesiac'}
          </p>
        </div>
        <div className="flex items-center gap-1">
          <button onClick={() => setMonth((m) => shiftMonth(m, -1))} className="p-2 rounded-lg hover:bg-zinc-800 text-zinc-300" aria-label="Predošlý mesiac">
            <ChevronLeft className="w-4 h-4" />
          </button>
          {month !== previousMonth() && (
            <button onClick={() => setMonth(previousMonth())} className="px-2.5 py-1 rounded-lg text-xs text-zinc-300 hover:bg-zinc-800">
              Predošlý mesiac
            </button>
          )}
          <button
            onClick={() => setMonth((m) => shiftMonth(m, 1))}
            disabled={month >= currentMonth}
            className="p-2 rounded-lg hover:bg-zinc-800 text-zinc-300 disabled:opacity-30 disabled:hover:bg-transparent"
            aria-label="Nasledujúci mesiac"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* 1. Výsledok: prevod na spoločný účet */}
      <section className="bg-zinc-900 border border-zinc-800 rounded-xl p-5 sm:p-6">
        <div className="flex flex-wrap items-baseline justify-between gap-2 pb-4 border-b border-zinc-800">
          <h3 className="text-base font-semibold text-zinc-100">Prevod na spoločný účet</h3>
          <span className="text-xs text-zinc-400 font-mono">
            ({formatCurrency(plan.sharedExpense)} výdavky + {formatCurrency(plan.goalsTotal)} odkladanie) × pomer výplat
          </span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-5">
          <PartnerTransfer p={p1} />
          <PartnerTransfer p={p2} />
        </div>
        <div className="mt-4 text-xs text-zinc-500 flex items-start gap-1.5">
          <Info className="w-3.5 h-3.5 mt-0.5 flex-shrink-0" />
          <span>
            Spolu {formatCurrency(plan.totalTransfer)}. Prevody medzi vašimi vlastnými účtami sa nerátajú ako výdavky ani príjmy
            {plan.hiddenInternalCount > 0 && ` (tento mesiac ${plan.hiddenInternalCount} pohybov skrytých)`}.
          </span>
        </div>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* 2. Výplaty a pomer */}
        <section className="bg-zinc-900 border border-zinc-800 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-zinc-100">Výplata za mesiac</h3>
            <button onClick={() => onNavigateTab('transactions')} className="text-xs text-zinc-400 hover:text-white underline underline-offset-2">
              Označiť výplatu
            </button>
          </div>

          {/* pomerový pruh */}
          <div className="h-2 rounded-full overflow-hidden flex bg-zinc-800">
            <div className={PARTNER_STYLE.partner1.bar} style={{ width: `${p1.ratio * 100}%` }} />
            <div className={PARTNER_STYLE.partner2.bar} style={{ width: `${p2.ratio * 100}%` }} />
          </div>

          {plan.partners.map((p) => {
            const st = PARTNER_STYLE[p.id as 'partner1' | 'partner2'];
            return (
              <div key={p.id} className="space-y-1 text-xs">
                <div className="flex items-baseline justify-between">
                  <span className={`font-medium ${st.text}`}>{p.name}</span>
                  <span className="font-mono text-zinc-100 text-sm">
                    {formatCurrency(p.income)} <span className="text-zinc-500 text-xs">• {pct(p.ratio)}</span>
                  </span>
                </div>
                {p.incomeSource === 'transactions' ? (
                  <>
                    {p.salary > 0 && <Line muted label="výplata" value={formatCurrency(p.salary)} />}
                    {p.meal > 0 && <Line muted label="stravný príspevok" value={formatCurrency(p.meal)} />}
                    {p.incomeTxs.map((t) => (
                      <div key={t.id} className="flex justify-between gap-2 text-[11px] text-zinc-600">
                        <span className="truncate">
                          {t.date.slice(8, 10)}.{t.date.slice(5, 7)}. {t.description}
                          {!t.incomeTag && ` (${INCOME_TAG_LABELS[effectiveIncomeTag(t)].toLowerCase()}?)`}
                        </span>
                        <span className="font-mono">{formatCurrency(t.amount)}</span>
                      </div>
                    ))}
                  </>
                ) : p.incomeSource === 'manual' ? (
                  <div className="text-[11px] text-amber-300/80">Výplata v transakciách nenájdená – použitý ručne zadaný príjem.</div>
                ) : (
                  <>
                    <div className="text-[11px] text-amber-300/80">Výplata nenájdená.</div>
                    {p.meal > 0 && <Line muted label="stravný príspevok" value={formatCurrency(p.meal)} />}
                  </>
                )}
              </div>
            );
          })}

          {missingSalary.length > 0 && (
            <p className="text-[11px] text-zinc-500 border-t border-zinc-800 pt-3">
              V Transakciách klikni na platbu výplaty a označ ju ako „Výplata“ – ďalšie mesiace sa rozpozná sama. Alebo{' '}
              <button onClick={onOpenIncomeModal} className="underline underline-offset-2 hover:text-white">
                zadaj príjem ručne
              </button>
              .
            </p>
          )}
        </section>

        {/* 3. Výdavky */}
        <section className="bg-zinc-900 border border-zinc-800 rounded-xl p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-zinc-100">Výdavky za mesiac</h3>
            <button onClick={() => onNavigateTab('analytics')} className="text-xs text-zinc-400 hover:text-white underline underline-offset-2">
              Analýza
            </button>
          </div>
          <div>
            <div className="text-xs text-sky-400">Spoločné výdavky</div>
            <div className="text-2xl font-bold font-mono text-sky-100">{formatCurrency(plan.sharedExpense)}</div>
            <div className="text-[11px] text-zinc-500">{plan.sharedExpenseTxs.length} platieb</div>
          </div>
          <div className="space-y-1 text-xs border-t border-zinc-800 pt-3">
            <Line muted label={`súkromné – ${p1.name}`} value={formatCurrency(p1.privateExpense)} />
            <Line muted label={`súkromné – ${p2.name}`} value={formatCurrency(p2.privateExpense)} />
            <Line label="všetky výdavky spolu" value={formatCurrency(plan.totalExpense)} />
          </div>
          <p className="text-[11px] text-zinc-500">
            Do prevodu sa rátajú iba spoločné výdavky. Či je platba spoločná alebo súkromná, prepneš v Transakciách.
          </p>
        </section>

        {/* 4. Odkladanie z cieľov */}
        <section className="bg-zinc-900 border border-zinc-800 rounded-xl p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-zinc-100">Mesačné odkladanie</h3>
            <button onClick={() => onNavigateTab('savings')} className="text-xs text-zinc-400 hover:text-white underline underline-offset-2">
              Upraviť ciele
            </button>
          </div>
          <div className="text-2xl font-bold font-mono text-emerald-200">{formatCurrency(plan.goalsTotal)}</div>
          {plan.goals.length === 0 ? (
            <p className="text-[11px] text-zinc-500">
              Zatiaľ nič. V záložke Sporenie pridaj životné poistenie, poistenie nehnuteľnosti a domácnosti, dovolenku či vlastný cieľ a zapni
              „Započítať do mesačných nákladov“.
            </p>
          ) : (
            <div className="space-y-1 text-xs">
              {plan.goals.map((g) => (
                <Line key={g.item.id} label={g.item.name} value={formatCurrency(g.monthly)} />
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
