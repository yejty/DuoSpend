import { BankAccount, IncomeTag, OwnerId, PartnerProfile, SavingsItem, Transaction, TransactionRule } from '../types';

// ---------- kľúč protistrany a pravidlá ----------

const normIban = (iban: string) => iban.replace(/\s/g, '').toUpperCase();
const normText = (text: string) =>
  text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

/** Kľúč, podľa ktorého sa spoznajú ďalšie platby od tej istej protistrany */
export function txMatchKey(tx: Transaction): string {
  const iban = tx.details?.counterpartyIban;
  if (iban && /^[A-Z]{2}\d{2}/i.test(iban.replace(/\s/g, ''))) return `iban:${normIban(iban)}`;
  return `desc:${normText(tx.details?.counterpartyName || tx.description)}`;
}

export function txMatchLabel(tx: Transaction): string {
  return tx.details?.counterpartyName || tx.description;
}

/** Pravidlo pre druh príjmu platí pre sumy v rozsahu ½× až 2× referenčnej sumy */
const INCOME_AMOUNT_FACTOR = 2;

/** Ako veľmi sa suma platby líši od referenčnej sumy pravidla (0 = rovnaká) */
export function incomeAmountDistance(refAmount: number, amount: number): number {
  const a = Math.abs(amount);
  const r = Math.abs(refAmount);
  if (a <= 0 || r <= 0) return Infinity;
  return Math.abs(Math.log(a / r));
}

export function isSimilarIncomeAmount(refAmount: number, amount: number): boolean {
  return incomeAmountDistance(refAmount, amount) <= Math.log(INCOME_AMOUNT_FACTOR);
}

export function ruleMatches(rule: TransactionRule, tx: Transaction): boolean {
  if (rule.direction !== tx.type) return false;
  if (rule.incomeAmount !== undefined && !isSimilarIncomeAmount(rule.incomeAmount, tx.amount)) return false;
  if (rule.matchKey === txMatchKey(tx)) return true;
  // pravidlo podľa názvu platí aj pre pohyby, kde banka neskôr pošle aj IBAN
  return rule.matchKey === `desc:${normText(tx.details?.counterpartyName || tx.description)}`;
}

/**
 * Aplikuje pravidlá na transakciu (pri importe z banky a pri vytvorení pravidla).
 * Pri pravidlách druhu príjmu so sumou vyhrá to, ktorého suma je platbe najbližšie –
 * výplata (~1500 €) a stravné (~100 €) od jedného zamestnávateľa sa tak neprepíšu.
 */
export function applyRules(tx: Transaction, rules: TransactionRule[]): Transaction {
  let out = tx;
  let bestIncome: TransactionRule | undefined;
  for (const rule of rules) {
    if (!ruleMatches(rule, out)) continue;
    if (rule.incomeAmount !== undefined) {
      if (!bestIncome || incomeAmountDistance(rule.incomeAmount, tx.amount) < incomeAmountDistance(bestIncome.incomeAmount!, tx.amount)) {
        bestIncome = rule;
      }
      continue;
    }
    out = {
      ...out,
      ...(rule.category ? { category: rule.category } : {}),
      ...(rule.incomeTag ? { incomeTag: rule.incomeTag } : {}),
      ...(rule.internalTransfer !== undefined ? { internalTransfer: rule.internalTransfer } : {}),
    };
  }
  if (bestIncome?.incomeTag) out = { ...out, incomeTag: bestIncome.incomeTag };
  return out;
}

const median = (values: number[]) => {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};

/**
 * Zapamätá druh príjmu pre protistranu a sumu podobnú `tx`.
 * - pravidlá iného druhu s podobnou sumou nahradí (posledné rozhodnutie vyhráva),
 * - pravidlá iného druhu s odlišnou sumou ponechá (výplata vs. stravné),
 * - staré pravidlá bez sumy prevedie na pravidlá so sumou podľa doterajších platieb.
 */
export function rememberIncomeTag(
  rules: TransactionRule[],
  tx: Transaction,
  incomeTag: IncomeTag,
  transactions: Transaction[],
  now = new Date()
): TransactionRule[] {
  const matchKey = txMatchKey(tx);
  const sameParty = (r: TransactionRule) => r.matchKey === matchKey && r.direction === tx.type;
  const stamp = now.getTime();
  let seq = 0;
  const out: TransactionRule[] = [];

  for (const r of rules) {
    if (!sameParty(r)) {
      out.push(r);
      continue;
    }
    if (r.incomeAmount !== undefined) {
      // iný druh pri podobnej sume by sa bil s novým pravidlom → nahradí ho nové
      if (r.incomeTag !== incomeTag && isSimilarIncomeAmount(r.incomeAmount, tx.amount)) continue;
      if (r.incomeTag === incomeTag) continue; // nahradí ho nové pravidlo nižšie
      out.push(r);
      continue;
    }
    if (!r.incomeTag) {
      out.push(r);
      continue;
    }
    // staré pravidlo bez sumy: druh príjmu presunieme do pravidla so sumou
    const { incomeTag: legacyTag, ...base } = r;
    if (base.category || base.internalTransfer !== undefined) out.push(base);
    if (legacyTag === incomeTag) continue;
    const amounts = transactions
      .filter(
        (t) =>
          t.id !== tx.id &&
          t.type === tx.type &&
          txMatchKey(t) === matchKey &&
          t.incomeTag === legacyTag &&
          !isSimilarIncomeAmount(tx.amount, t.amount)
      )
      .map((t) => t.amount);
    if (amounts.length) {
      out.push({
        id: `rule-${stamp}-${seq++}`,
        matchKey,
        label: r.label,
        direction: r.direction,
        createdAt: r.createdAt,
        incomeTag: legacyTag,
        incomeAmount: median(amounts),
      });
    }
  }

  out.push({
    id: `rule-${stamp}-${seq++}`,
    matchKey,
    label: txMatchLabel(tx),
    direction: tx.type,
    createdAt: now.toISOString(),
    incomeTag,
    incomeAmount: Math.abs(tx.amount),
  });
  return out;
}

// ---------- výplata ----------

const SALARY_RE = /\b(mzda|mzdy|vyplata|plat|salary|wage|payroll)\b/;
const MEAL_RE = /(stravn|stravovan|meal|edenred|pluxee|sodexo|up slovensko|gastro)/;

/** Automatický odhad druhu príjmu podľa textu (ak ho používateľ neoznačil) */
export function guessIncomeTag(tx: Transaction): IncomeTag {
  if (tx.type !== 'income') return 'none';
  const text = normText(`${tx.description} ${tx.note || ''} ${tx.details?.remittance || ''}`);
  if (MEAL_RE.test(text)) return 'meal';
  if (SALARY_RE.test(text)) return 'salary';
  return 'none';
}

export function effectiveIncomeTag(tx: Transaction): IncomeTag {
  if (tx.type !== 'income') return 'none';
  return tx.incomeTag ?? guessIncomeTag(tx);
}

/**
 * Stravný príspevok niekedy príde predčasne – posledný pracovný deň predchádzajúceho
 * mesiaca (napr. 30.10. namiesto 1.11., keď 31.10. je víkend/sviatok).
 * Ak príde v posledných EARLY_MEAL_DAYS dňoch mesiaca, patrí do nasledujúceho mesiaca.
 */
const EARLY_MEAL_DAYS = 4;

/** Mesiac (YYYY-MM), do ktorého sa príjem ráta v mesačnom prehľade */
export function incomeMonthOf(tx: Transaction): string {
  const month = tx.date.slice(0, 7);
  if (effectiveIncomeTag(tx) !== 'meal') return month;
  const [y, m, d] = tx.date.slice(0, 10).split('-').map(Number);
  const lastDay = new Date(y, m, 0).getDate();
  return d > lastDay - EARLY_MEAL_DAYS ? shiftMonth(month, 1) : month;
}

export const INCOME_TAG_LABELS: Record<IncomeTag, string> = {
  salary: 'Výplata',
  meal: 'Stravný príspevok',
  none: 'Iný príjem',
};

// ---------- prevody medzi vlastnými účtami ----------

/**
 * Nájde prevody medzi vlastnými účtami páru:
 * 1. ručné označenie (internalTransfer true/false) má vždy prednosť,
 * 2. IBAN protistrany je jeden z našich účtov,
 * 3. výdavok na jednom účte a príjem rovnakej sumy na inom našom účte do 4 dní.
 */
export function detectInternalTransfers(transactions: Transaction[], accounts: BankAccount[]): Set<string> {
  const result = new Set<string>();
  const ownIbans = new Set(accounts.map((a) => a.iban && normIban(a.iban)).filter(Boolean) as string[]);
  const ownAccountIds = new Set(accounts.map((a) => a.id));

  const candidates: Transaction[] = [];
  for (const tx of transactions) {
    if (tx.internalTransfer === true) {
      result.add(tx.id);
      continue;
    }
    if (tx.internalTransfer === false) continue;
    const cp = tx.details?.counterpartyIban;
    // ďalej ide aj do párovania, aby sa skryla aj druhá strana prevodu
    if (cp && ownIbans.has(normIban(cp))) result.add(tx.id);
    if (ownAccountIds.has(tx.accountId) && tx.paymentMethod !== 'card' && tx.paymentMethod !== 'cash') candidates.push(tx);
  }

  // párovanie výdavok ↔ príjem
  const incomes = candidates.filter((t) => t.type === 'income');
  const used = new Set<string>();
  const dayMs = 86400000;
  const expenses = candidates.filter((t) => t.type === 'expense').sort((a, b) => a.date.localeCompare(b.date));
  for (const exp of expenses) {
    const expTime = new Date(exp.date).getTime();
    let best: Transaction | undefined;
    let bestDiff = Infinity;
    for (const inc of incomes) {
      if (used.has(inc.id) || inc.accountId === exp.accountId) continue;
      if (Math.abs(inc.amount - exp.amount) > 0.005) continue;
      const diff = Math.abs(new Date(inc.date).getTime() - expTime);
      if (diff <= 4 * dayMs && diff < bestDiff) {
        best = inc;
        bestDiff = diff;
      }
    }
    if (best) {
      used.add(best.id);
      result.add(best.id);
      result.add(exp.id);
    }
  }
  return result;
}

// ---------- mesačné sumy cieľov ----------

function monthsUntil(targetMonth: string, from = new Date()): number {
  const [y, m] = targetMonth.split('-').map(Number);
  if (!y || !m) return 0;
  return (y - from.getFullYear()) * 12 + (m - 1 - from.getMonth()) + 1;
}

/**
 * Koľko treba mesačne odložiť na cieľ:
 * 1. ručne zadaná mesačná suma,
 * 2. ročná suma / 12 (napr. ročné poistné),
 * 3. (cieľová suma − nasporené) / počet mesiacov do termínu.
 */
export function goalMonthlyAmount(item: SavingsItem): { amount: number; source: 'monthly' | 'yearly' | 'target' | 'none' } {
  if (item.monthlyContribution && item.monthlyContribution > 0) return { amount: item.monthlyContribution, source: 'monthly' };
  if (item.yearlyTarget && item.yearlyTarget > 0) return { amount: item.yearlyTarget / 12, source: 'yearly' };
  if (item.targetAmount && item.targetDate) {
    const remaining = Math.max(0, item.targetAmount - item.currentAmount);
    const months = Math.max(1, monthsUntil(item.targetDate));
    return { amount: remaining / months, source: 'target' };
  }
  return { amount: 0, source: 'none' };
}

// ---------- mesačný plán pre prehľad ----------

export interface PartnerMonth {
  id: OwnerId;
  name: string;
  salary: number;
  meal: number;
  income: number; // výplata + stravné (alebo ručne zadaný príjem)
  incomeSource: 'transactions' | 'manual' | 'none';
  incomeTxs: Transaction[];
  ratio: number;
  privateExpense: number;
  sharedPaidPrivately: number; // spoločné výdavky zaplatené z vlastného účtu
  shareOfExpenses: number;
  shareOfGoals: number;
  transfer: number;
}

export interface MonthlyPlan {
  month: string;
  sharedExpense: number;
  totalExpense: number;
  sharedExpenseTxs: Transaction[];
  hiddenInternalCount: number;
  goals: { item: SavingsItem; monthly: number; source: string }[];
  goalsTotal: number;
  partners: [PartnerMonth, PartnerMonth];
  totalTransfer: number;
}

export function ownerOfTransaction(tx: Transaction, accounts: BankAccount[]): OwnerId {
  return accounts.find((a) => a.id === tx.accountId)?.ownerId ?? tx.paidByOwnerId;
}

export function calculateMonthlyPlan(
  month: string,
  transactions: Transaction[],
  accounts: BankAccount[],
  partners: PartnerProfile[],
  savings: SavingsItem[],
  manualIncomes: { partner1Income: number; partner2Income: number } | undefined,
  internalIds: Set<string>
): MonthlyPlan {
  const monthTxs = transactions.filter((t) => t.date.startsWith(month));
  const visible = monthTxs.filter((t) => !internalIds.has(t.id));
  // príjmy podľa mesiaca, kam patria (predčasný stravný príspevok sa posúva do ďalšieho mesiaca)
  const visibleIncome = transactions.filter(
    (t) => t.type === 'income' && !internalIds.has(t.id) && incomeMonthOf(t) === month
  );

  const build = (id: 'partner1' | 'partner2'): PartnerMonth => {
    const profile = partners.find((p) => p.id === id);
    const incomeTxs = visibleIncome.filter(
      (t) => ownerOfTransaction(t, accounts) === id && effectiveIncomeTag(t) !== 'none'
    );
    const salary = incomeTxs.filter((t) => effectiveIncomeTag(t) === 'salary').reduce((s, t) => s + t.amount, 0);
    const meal = incomeTxs.filter((t) => effectiveIncomeTag(t) === 'meal').reduce((s, t) => s + t.amount, 0);
    const manual = id === 'partner1' ? manualIncomes?.partner1Income : manualIncomes?.partner2Income;
    let income = salary + meal;
    let incomeSource: PartnerMonth['incomeSource'] = salary > 0 ? 'transactions' : 'none';
    if (salary <= 0) {
      // výplata nenájdená – ručne zadaný príjem (už zahŕňa všetko, preto bez stravného)
      const fallback = manual || profile?.defaultMonthlyIncome || 0;
      if (fallback > 0) {
        income = fallback;
        incomeSource = 'manual';
      }
    }
    const expenses = visible.filter((t) => t.type === 'expense' && t.paidByOwnerId === id);
    return {
      id,
      name: profile?.name || (id === 'partner1' ? 'Partner A' : 'Partner B'),
      salary,
      meal,
      income,
      incomeSource,
      incomeTxs,
      ratio: 0,
      privateExpense: expenses.filter((t) => !t.isShared).reduce((s, t) => s + t.amount, 0),
      sharedPaidPrivately: expenses.filter((t) => t.isShared).reduce((s, t) => s + t.amount, 0),
      shareOfExpenses: 0,
      shareOfGoals: 0,
      transfer: 0,
    };
  };

  const p1 = build('partner1');
  const p2 = build('partner2');
  const incomeTotal = p1.income + p2.income;
  p1.ratio = incomeTotal > 0 ? p1.income / incomeTotal : 0.5;
  p2.ratio = 1 - p1.ratio;

  const expenseTxs = visible.filter((t) => t.type === 'expense');
  const sharedExpenseTxs = expenseTxs.filter((t) => t.isShared);
  const sharedExpense = sharedExpenseTxs.reduce((s, t) => s + t.amount, 0);
  const totalExpense = expenseTxs.reduce((s, t) => s + t.amount, 0);

  const goals = savings
    .filter((s) => s.includeInMonthly)
    .map((item) => {
      const { amount, source } = goalMonthlyAmount(item);
      return { item, monthly: amount, source };
    })
    .filter((g) => g.monthly > 0);
  const goalsTotal = goals.reduce((s, g) => s + g.monthly, 0);

  for (const p of [p1, p2]) {
    p.shareOfExpenses = sharedExpense * p.ratio;
    p.shareOfGoals = goalsTotal * p.ratio;
    p.transfer = Math.max(0, p.shareOfExpenses + p.shareOfGoals - p.sharedPaidPrivately);
  }

  return {
    month,
    sharedExpense,
    totalExpense,
    sharedExpenseTxs,
    hiddenInternalCount: monthTxs.length - visible.length,
    goals,
    goalsTotal,
    partners: [p1, p2],
    totalTransfer: p1.transfer + p2.transfer,
  };
}

export function previousMonth(base = new Date()): string {
  const d = new Date(base.getFullYear(), base.getMonth() - 1, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function formatMonthLabel(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('sk-SK', { month: 'long', year: 'numeric' });
}
