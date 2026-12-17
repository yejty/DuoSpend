export type OwnerId = 'partner1' | 'partner2' | 'joint';

export interface PartnerProfile {
  id: OwnerId;
  name: string;
  avatarColor: string;
  defaultMonthlyIncome: number; // Predvolený mesačný príjem v €
}

export type AccountType = 'shared' | 'private'; // 'shared' = spoločný pár, 'private' = súkromný osobný

export interface BankAccount {
  id: string;
  name: string;
  institution: string;
  accountNumberMask: string;
  iban?: string;
  ownerId: OwnerId;
  accountType: AccountType;
  currency: '€';
  balance: number;
  color: string;
  importedAt?: string;
  statementFileName?: string;
  enableBankingConnected?: boolean;
  lastLiveSync?: string;
  /** UID účtu v Enable Banking – ak je nastavené, účet je skutočne pripojený cez PSD2 */
  enableBankingUid?: string;
  /** ISO čas poslednej úspešnej synchronizácie */
  lastSyncedAt?: string;
  /** Dokedy platí súhlas s bankou (ISO) */
  consentValidUntil?: string;
  /** ID pripojenia Trading 212 na serveri ("1" / "2" podľa .env) – kľúče zostávajú len na serveri */
  trading212Connection?: string;
  /** Číslo účtu v Trading 212 */
  trading212AccountId?: number;
  /** Trading 212: voľná hotovosť a aktuálna hodnota investícií */
  trading212Cash?: number;
  trading212Invested?: number;
  trading212UnrealizedPL?: number;
}

export type Category =
  | 'Potraviny a domácnosť'
  | 'Bývanie a nájom'
  | 'Energie a účty'
  | 'Reštaurácie a kaviarne'
  | 'Doprava a pohonné hmoty'
  | 'Nákupy a osobná radosť'
  | 'Zdravie a šport'
  | 'Zdravie a lekáreň'
  | 'Zábava a predplatné'
  | 'Cestovanie a dovolenka'
  | 'Deti a domáci miláčikovia'
  | 'Príjem a mzda'
  | 'Iné';

export const ALL_CATEGORIES: Category[] = [
  'Potraviny a domácnosť',
  'Bývanie a nájom',
  'Energie a účty',
  'Reštaurácie a kaviarne',
  'Doprava a pohonné hmoty',
  'Nákupy a osobná radosť',
  'Zdravie a šport',
  'Zdravie a lekáreň',
  'Zábava a predplatné',
  'Cestovanie a dovolenka',
  'Deti a domáci miláčikovia',
  'Príjem a mzda',
  'Iné',
];

/** Druh príjmu: do pomeru príspevkov sa ráta iba výplata a stravný príspevok */
export type IncomeTag = 'salary' | 'meal' | 'none';

/** Podrobnosti pohybu z banky (Enable Banking) */
export interface TransactionDetails {
  counterpartyName?: string;
  counterpartyIban?: string;
  /** IBAN vlastného účtu, z ktorého/na ktorý pohyb išiel (ak ho banka posiela) */
  ownIban?: string;
  remittance?: string;
  bankTxCode?: string;
  merchantCategoryCode?: string;
  bookingDate?: string;
  valueDate?: string;
  transactionDate?: string;
  reference?: string;
  balanceAfter?: number;
  originalAmount?: string;
  bankNote?: string;
}

export interface WarrantyInfo {
  isWarranty: boolean;
  productName: string;
  warrantyMonths: number; // e.g. 24
  purchaseDate: string; // YYYY-MM-DD
  expiresAt: string; // YYYY-MM-DD
  serialNumber?: string;
  receiptImageUrl?: string;
  category?: string;
  notes?: string;
}

export interface Transaction {
  id: string;
  accountId: string;
  date: string; // YYYY-MM-DD
  description: string;
  amount: number; // v €
  type: 'expense' | 'income'; // výdavok alebo príjem
  category: Category;
  isShared: boolean; // spoločný výdavok pre pár alebo súkromný
  paidByOwnerId: OwnerId;
  paymentMethod?: 'card' | 'transfer' | 'cash';
  note?: string;
  warranty?: WarrantyInfo;
  /** ID pohybu z banky (Enable Banking) – na odstránenie duplicít pri synchronizácii */
  externalId?: string;
  /** Výplata / stravný príspevok / iný príjem – nastavené ručne alebo pravidlom */
  incomeTag?: IncomeTag;
  /** Ručné označenie: true = prevod medzi vlastnými účtami, false = určite nie je */
  internalTransfer?: boolean;
  details?: TransactionDetails;
}

/** Pohyb tak, ako ho vráti server z banky (Enable Banking / Trading 212) */
export interface BankTx {
  externalId: string;
  date: string;
  description: string;
  amount: number;
  type: 'expense' | 'income';
  category: string;
  note?: string;
  paymentMethod?: 'card' | 'transfer';
  details?: TransactionDetails;
}

/** Pravidlo, ktoré si apka zapamätá po jednorazovom označení platby */
export interface TransactionRule {
  id: string;
  /** Kľúč protistrany: 'iban:SK…' alebo 'desc:nazov' */
  matchKey: string;
  /** Čitateľný popis pre používateľa */
  label: string;
  direction: 'income' | 'expense';
  incomeTag?: IncomeTag;
  /**
   * Referenčná suma pravidla pre druh príjmu. Pravidlo platí iba pre platby s podobnou sumou
   * (½× až 2×), takže výplata a stravné od toho istého zamestnávateľa majú každé svoje pravidlo.
   */
  incomeAmount?: number;
  category?: Category;
  internalTransfer?: boolean;
  createdAt: string;
}

export interface MonthlyIncomeRecord {
  id: string;
  month: string; // YYYY-MM (napr. "2026-10")
  partner1Income: number; // v €
  partner2Income: number; // v €
  dateRecorded: string;
  note?: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
  modelUsed?: string;
}

export interface ReceiptItem {
  name: string;
  quantity?: number;
  price: number;
}

export interface ReceiptAnalysisResult {
  merchant: string;
  date: string;
  totalAmount: number;
  currency: '€';
  taxAmount?: number;
  category: Category;
  suggestedAccountType: AccountType;
  isSharedExpense: boolean;
  splitRationale: string;
  splitPerPerson?: number;
  summary: string;
  items?: ReceiptItem[];
  warrantyDetected?: boolean;
  suggestedWarrantyMonths?: number;
  productName?: string;
}

export type SavingsCategory = 'Rezerva' | 'Investície' | 'Dôchodok' | 'Ciele' | 'Poistenie' | 'Iné';

export interface SavingsItem {
  id: string;
  name: string;
  category: SavingsCategory;
  currentAmount: number;
  targetAmount?: number; // Celková cieľová suma
  monthlyContribution?: number; // Mesačný cieľ (napr. 50 € / mes)
  yearlyTarget?: number; // Ročný cieľ (napr. 600 € / rok)
  currentMonthSaved?: number; // Koľko sa vložilo v aktuálnom mesiaci
  ownerId: OwnerId;
  institutionOrAccount?: string;
  note?: string;
  lastUpdated: string;
  /** Dokedy chceme mať cieľovú sumu (YYYY-MM) – z nej sa dopočíta mesačná suma */
  targetDate?: string;
  /** Zarátať mesačnú sumu do nákladov spoločného účtu (prevod podľa pomeru) */
  includeInMonthly?: boolean;
  /** Odporúčaný cieľ (životné poistenie, poistenie nehnuteľnosti, dovolenka) */
  presetId?: 'life-insurance' | 'property-insurance' | 'vacation';
}

