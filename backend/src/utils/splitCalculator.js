/**
 * Pure integer-cents calculations for Splitwise-style expense splitting and debt simplification.
 */

export function toCents(amount) {
  const num = Number(amount);
  if (!Number.isFinite(num)) {
    throw new Error('Invalid monetary amount');
  }
  return Math.round(num * 100);
}

export function fromCents(cents) {
  return Number((cents / 100).toFixed(2));
}

/**
 * Computes exact integer-cent shares for each participant so the sum ALWAYS equals totalCents.
 *
 * @param {number} totalCents - Positive integer total in cents
 * @param {'equal'|'exact'|'percentage'|'shares'} splitType
 * @param {Array<{userId: number, value?: number}>} participants
 * @returns {Array<{userId: number, shareCents: number, rawValue: number|null}>}
 */
export function calculateShares(totalCents, splitType, participants) {
  if (!Number.isInteger(totalCents) || totalCents <= 0) {
    throw new Error('Total amount must be greater than zero');
  }
  if (!Array.isArray(participants) || participants.length === 0) {
    throw new Error('At least one participant is required');
  }

  const seen = new Set();
  for (const p of participants) {
    if (seen.has(p.userId)) {
      throw new Error('Duplicate participant in split');
    }
    seen.add(p.userId);
  }

  if (splitType === 'equal') {
    const n = participants.length;
    const base = Math.floor(totalCents / n);
    let remainder = totalCents - base * n;
    return participants.map((p) => {
      const extra = remainder > 0 ? 1 : 0;
      if (remainder > 0) remainder -= 1;
      return {
        userId: p.userId,
        shareCents: base + extra,
        rawValue: null,
      };
    });
  }

  if (splitType === 'exact') {
    const shares = participants.map((p) => {
      const shareCents = toCents(p.value ?? 0);
      if (shareCents < 0) throw new Error('Exact share cannot be negative');
      return {
        userId: p.userId,
        shareCents,
        rawValue: fromCents(shareCents),
      };
    });
    const sum = shares.reduce((acc, s) => acc + s.shareCents, 0);
    if (sum !== totalCents) {
      throw new Error(
        `Exact split sum (${fromCents(sum)}) must equal total (${fromCents(totalCents)})`
      );
    }
    return shares;
  }

  if (splitType === 'percentage') {
    const pcts = participants.map((p) => {
      const pct = Number(p.value ?? 0);
      if (!Number.isFinite(pct) || pct < 0) {
        throw new Error('Percentage cannot be negative');
      }
      return { userId: p.userId, pct };
    });
    const totalPct = pcts.reduce((acc, p) => acc + p.pct, 0);
    if (Math.abs(totalPct - 100) > 0.01) {
      throw new Error(`Percentages must sum to 100% (currently ${totalPct.toFixed(2)}%)`);
    }
    return allocateByWeights(
      totalCents,
      pcts.map((p) => ({ userId: p.userId, weight: p.pct, rawValue: p.pct }))
    );
  }

  if (splitType === 'shares') {
    const weights = participants.map((p) => {
      const weight = Number(p.value ?? 0);
      if (!Number.isFinite(weight) || weight < 0) {
        throw new Error('Share weight cannot be negative');
      }
      return { userId: p.userId, weight, rawValue: weight };
    });
    const totalWeight = weights.reduce((acc, w) => acc + w.weight, 0);
    if (totalWeight <= 0) {
      throw new Error('Total shares must be greater than zero');
    }
    return allocateByWeights(totalCents, weights);
  }

  throw new Error(`Unsupported split type: ${splitType}`);
}

/**
 * Largest-remainder (Hamilton) allocation so proportional splits sum exactly to totalCents.
 */
function allocateByWeights(totalCents, items) {
  const totalWeight = items.reduce((acc, i) => acc + i.weight, 0);
  const provisional = items.map((item, idx) => {
    const exact = (totalCents * item.weight) / totalWeight;
    const floored = Math.floor(exact);
    return {
      idx,
      userId: item.userId,
      rawValue: item.rawValue,
      shareCents: floored,
      remainder: exact - floored,
    };
  });

  let leftover = totalCents - provisional.reduce((acc, p) => acc + p.shareCents, 0);
  const byRemainder = [...provisional].sort((a, b) => b.remainder - a.remainder);
  for (let i = 0; i < leftover; i += 1) {
    byRemainder[i % byRemainder.length].shareCents += 1;
  }

  return provisional
    .sort((a, b) => a.idx - b.idx)
    .map(({ userId, shareCents, rawValue }) => ({
      userId,
      shareCents,
      rawValue,
    }));
}

/**
 * Computes net balance per user ID from expenses and settlements.
 * Positive net balance = others owe this user.
 * Negative net balance = this user owes others.
 *
 * @param {Array<{paidBy: number, amountCents: number, shares: Array<{userId: number, shareCents: number}>}>} expenses
 * @param {Array<{fromUserId: number, toUserId: number, amountCents: number}>} settlements
 * @returns {Map<number, number>}
 */
export function computeNetBalances(expenses, settlements = []) {
  const balances = new Map();
  const add = (userId, delta) => {
    balances.set(userId, (balances.get(userId) || 0) + delta);
  };

  for (const exp of expenses) {
    add(exp.paidBy, exp.amountCents);
    for (const share of exp.shares) {
      add(share.userId, -share.shareCents);
    }
  }

  // Settlement: fromUserId pays toUserId -> fromUserId's net increases, toUserId's net decreases
  for (const s of settlements) {
    add(s.fromUserId, s.amountCents);
    add(s.toUserId, -s.amountCents);
  }

  return balances;
}

/**
 * Simplifies group debts into minimum cash-flow transfers using greedy matching of largest creditor & debtor.
 *
 * @param {Map<number, number>|Record<string, number>} balancesMap
 * @returns {Array<{fromUserId: number, toUserId: number, amountCents: number}>}
 */
export function simplifyDebts(balancesMap) {
  const entries =
    balancesMap instanceof Map
      ? Array.from(balancesMap.entries())
      : Object.entries(balancesMap).map(([k, v]) => [Number(k), v]);

  const creditors = [];
  const debtors = [];

  for (const [userId, net] of entries) {
    if (net > 0) creditors.push({ userId, amount: net });
    else if (net < 0) debtors.push({ userId, amount: -net });
  }

  creditors.sort((a, b) => b.amount - a.amount);
  debtors.sort((a, b) => b.amount - a.amount);

  const transfers = [];
  let i = 0;
  let j = 0;

  while (i < debtors.length && j < creditors.length) {
    const debtor = debtors[i];
    const creditor = creditors[j];
    const settled = Math.min(debtor.amount, creditor.amount);

    if (settled > 0) {
      transfers.push({
        fromUserId: debtor.userId,
        toUserId: creditor.userId,
        amountCents: settled,
      });
    }

    debtor.amount -= settled;
    creditor.amount -= settled;

    if (debtor.amount === 0) i += 1;
    if (creditor.amount === 0) j += 1;
  }

  return transfers;
}
