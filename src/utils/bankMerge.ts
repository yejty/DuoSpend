import { BankAccount, BankTx, Category, Transaction, TransactionRule } from '../types';
import { applyRules } from './transactionRules';

/**
 * Zlúči pohyby z banky do zoznamu transakcií jedného účtu.
 * Používa ho prehliadač (prvé pripojenie banky) aj server (tlačidlo Synchronizovať, nočná synchronizácia).
 *
 * - Pohyby, ktoré už poznáme (rovnaké externalId), sa NEPREPISUJÚ: ostane kategória, výplata,
 *   spoločné/súkromné aj interný prevod. Iba sa im doplnia chýbajúce podrobnosti z banky.
 * - Nové pohyby dostanú zapamätané pravidlá (kategória, výplata, interný prevod).
 */
export function mergeBankTransactions(
  prev: Transaction[],
  account: Pick<BankAccount, 'id' | 'ownerId' | 'accountType'>,
  bankTxs: BankTx[],
  rules: TransactionRule[]
): { transactions: Transaction[]; added: number } {
  const byExternal = new Map(bankTxs.map((t) => [t.externalId, t]));
  const known = new Set<string>();
  let changed = false;

  const updated = prev.map((t) => {
    if (t.accountId !== account.id || !t.externalId) return t;
    known.add(t.externalId);
    const incoming = byExternal.get(t.externalId);
    if (!incoming?.details || t.details) return t;
    changed = true;
    return { ...t, details: incoming.details, paymentMethod: incoming.paymentMethod ?? t.paymentMethod };
  });

  const stamp = Date.now();
  const isSharedAccount = account.accountType === 'shared';
  const fresh: Transaction[] = bankTxs
    .filter((t) => !known.has(t.externalId))
    .map((t, idx) =>
      applyRules(
        {
          id: `tx-eb-${stamp}-${account.id}-${idx}`,
          accountId: account.id,
          date: t.date,
          description: t.description,
          amount: t.amount,
          type: t.type,
          category: t.category as Category,
          isShared: t.type === 'expense' && isSharedAccount,
          paidByOwnerId: account.ownerId,
          paymentMethod: t.paymentMethod ?? 'transfer',
          note: t.note,
          externalId: t.externalId,
          details: t.details,
        },
        rules
      )
    );

  if (!fresh.length && !changed) return { transactions: prev, added: 0 };
  return { transactions: [...fresh, ...updated], added: fresh.length };
}
