import { describe, expect, it } from 'vitest';
import {
  calculateShares,
  computeNetBalances,
  simplifyDebts,
} from '../src/utils/splitCalculator.js';

describe('splitCalculator', () => {
  it('splits equal amounts without losing pennies', () => {
    const shares = calculateShares(1000, 'equal', [
      { userId: 1 },
      { userId: 2 },
      { userId: 3 },
    ]);
    expect(shares.map((s) => s.shareCents)).toEqual([334, 333, 333]);
    expect(shares.reduce((a, b) => a + b.shareCents, 0)).toBe(1000);
  });

  it('validates exact splits must match total', () => {
    expect(() =>
      calculateShares(5000, 'exact', [
        { userId: 1, value: 30 },
        { userId: 2, value: 15 },
      ])
    ).toThrow(/must equal total/i);

    const ok = calculateShares(5000, 'exact', [
      { userId: 1, value: 30 },
      { userId: 2, value: 20 },
    ]);
    expect(ok.map((s) => s.shareCents)).toEqual([3000, 2000]);
  });

  it('allocates percentage and share splits accurately', () => {
    const pct = calculateShares(1000, 'percentage', [
      { userId: 1, value: 33.33 },
      { userId: 2, value: 33.33 },
      { userId: 3, value: 33.34 },
    ]);
    expect(pct.reduce((a, b) => a + b.shareCents, 0)).toBe(1000);

    const weighted = calculateShares(10000, 'shares', [
      { userId: 1, value: 1 },
      { userId: 2, value: 3 },
    ]);
    expect(weighted.map((s) => s.shareCents)).toEqual([2500, 7500]);
  });

  it('computes net balances and simplifies debts to minimal transactions', () => {
    const expenses = [
      {
        paidBy: 1,
        amountCents: 3000,
        shares: [
          { userId: 1, shareCents: 1000 },
          { userId: 2, shareCents: 1000 },
          { userId: 3, shareCents: 1000 },
        ],
      },
      {
        paidBy: 2,
        amountCents: 2000,
        shares: [
          { userId: 2, shareCents: 1000 },
          { userId: 3, shareCents: 1000 },
        ],
      },
    ];
    // Net: User 1 = +2000, User 2 = 0, User 3 = -2000
    const balances = computeNetBalances(expenses, []);
    expect(balances.get(1)).toBe(2000);
    expect(balances.get(2)).toBe(0);
    expect(balances.get(3)).toBe(-2000);

    const simplified = simplifyDebts(balances);
    expect(simplified).toEqual([{ fromUserId: 3, toUserId: 1, amountCents: 2000 }]);

    // After settlement, all debts disappear
    const afterSettle = computeNetBalances(expenses, [
      { fromUserId: 3, toUserId: 1, amountCents: 2000 },
    ]);
    expect(simplifyDebts(afterSettle)).toEqual([]);
  });
});
