import { describe, it, expect } from 'vitest';
import { monthTotals } from './ptUtil';

describe('a partner month by month', () => {
  it('adds up patients, share earned, paid and owed, newest month first', () => {
    const rows = [
      { serviceDate: '2026-11-03T10:00:00', amount: 250, status: 'PAID' },
      { serviceDate: '2026-11-20T10:00:00', amount: 400, status: 'UNPAID' },
      { serviceDate: '2026-12-02T10:00:00', amount: 200, status: 'PENDING' },
      { serviceDate: '2026-12-04T10:00:00', amount: -100, status: 'UNPAID' },
      { serviceDate: '2026-12-05T10:00:00', amount: 300, status: 'CANCELLED' },
      { serviceDate: null, amount: 50, status: 'PAID' },
    ];
    expect(monthTotals(rows)).toEqual([
      { key: '2026-12', patients: 1, earned: 100, paid: 0, owed: 100 },
      { key: '2026-11', patients: 2, earned: 650, paid: 250, owed: 400 },
    ]);
    expect(monthTotals([])).toEqual([]);
  });
});
