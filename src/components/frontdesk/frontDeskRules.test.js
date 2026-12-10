import { describe, it, expect } from 'vitest';
import { stageOf, countStages, billBalance, moneyOf, nextStep, minutesSince, waitText, groupOf, groupRows } from './frontDeskRules';

describe('where a visit is', () => {
  it('groups the server states into six places', () => {
    expect(['scheduled', 'booked', 'future'].map(stageOf)).toEqual(['notArrived', 'notArrived', 'notArrived']);
    expect(['confirmed', 'in_progress'].map(stageOf)).toEqual(['waiting', 'waiting']);
    expect(['scanned', 'completed', 'reporting'].map(stageOf)).toEqual(['testDone', 'testDone', 'testDone']);
    expect([stageOf('REPORTED'), stageOf('delivered'), stageOf('cancelled')]).toEqual(['ready', 'given', 'cancelled']);
  });
  it('counts them', () => {
    expect(countStages([{ status: 'confirmed' }, { status: 'scanned' }, { status: 'confirmed' }])).toMatchObject({ all: 3, waiting: 2, testDone: 1, ready: 0 });
  });
});

describe('money on a visit', () => {
  const app = { appointmentId: 'a1', status: 'confirmed', services: [{ amount: 3000 }, { amount: 400 }] };
  it('reads what is left on the bill', () => {
    expect(billBalance({ totalAmount: 3400, paidAmount: 0 })).toBe(3400);
    expect(billBalance({ totalAmount: 6000, paidAmount: 5000 })).toBe(1000);
    expect(billBalance({ balanceAmount: 250, totalAmount: 1, paidAmount: 0 })).toBe(250);
    expect(billBalance({ status: 'CANCELLED', totalAmount: 500 })).toBe(0);
  });
  it('says due, part paid, paid or no bill yet', () => {
    expect(moneyOf(app, { totalAmount: 3400, paidAmount: 0 })).toMatchObject({ kind: 'due', amount: 3400 });
    expect(moneyOf(app, { totalAmount: 3400, paidAmount: 1000 })).toMatchObject({ kind: 'part', amount: 2400 });
    expect(moneyOf(app, { totalAmount: 3400, paidAmount: 3400 }).kind).toBe('paid');
    expect(moneyOf(app, null, new Set(['a1'])).kind).toBe('paid');
    expect(moneyOf(app, null, new Set())).toMatchObject({ kind: 'noBill', amount: 3400 });
    expect(moneyOf({ ...app, status: 'cancelled' }, { totalAmount: 3400, paidAmount: 0 }).kind).toBe('none');
  });
});

describe('the one next step', () => {
  const due = { kind: 'due', amount: 100 }; const paid = { kind: 'paid', amount: 0 };
  it('arrive, then pay, then give', () => {
    expect(nextStep({ status: 'scheduled' }, { kind: 'noBill' }, true)).toBe('arrive');
    expect(nextStep({ status: 'scheduled' }, { kind: 'noBill' }, false)).toBeNull();
    expect(nextStep({ status: 'future' }, { kind: 'noBill' }, true)).toBeNull();
    expect(nextStep({ status: 'confirmed' }, due, true)).toBe('pay');
    expect(nextStep({ status: 'scanned' }, paid, true)).toBeNull();
    expect(nextStep({ status: 'reported' }, due, true)).toBe('pay');
    expect(nextStep({ status: 'reported' }, paid, true)).toBe('give');
    expect(nextStep({ status: 'delivered' }, due, true)).toBe('pay');
    expect(nextStep({ status: 'delivered' }, paid, true)).toBeNull();
    expect(nextStep({ status: 'cancelled' }, due, true)).toBeNull();
  });
  it('tells the wait in plain words', () => {
    const now = Date.parse('2026-12-07T10:00:00Z');
    expect(waitText(minutesSince('2026-12-07T09:48:00Z', now))).toBe('12 min');
    expect(waitText(minutesSince('2026-12-07T08:20:00Z', now))).toBe('1 h 40 min');
    expect(minutesSince(null, now)).toBeNull();
    // no zone on the time means UTC, as the server sends it
    expect(minutesSince('2026-12-07T09:48:00.4776466', now)).toBe(11);
    expect(minutesSince('2026-12-07T15:18:00+05:30', now)).toBe(12);
  });
});

describe('the list in groups', () => {
  it('puts a visit in the group that says what the desk should do', () => {
    expect(groupOf({ status: 'confirmed' }, 'pay')).toBe('needs');
    expect(groupOf({ status: 'reported' }, 'give')).toBe('needs');
    expect(groupOf({ status: 'scheduled' }, 'arrive')).toBe('coming');
    expect(groupOf({ status: 'scheduled' }, null)).toBe('coming');
    expect(groupOf({ status: 'confirmed' }, null)).toBe('busy');
    expect(groupOf({ status: 'scanned' }, null)).toBe('busy');
    expect(groupOf({ status: 'delivered' }, null)).toBe('done');
    expect(groupOf({ status: 'cancelled' }, null)).toBe('done');
  });
  it('orders each group: urgent first then longest wait; coming by booked time', () => {
    const rows = [
      { appointmentId: 'late', status: 'confirmed', arrivedAt: '2026-12-07T09:10:00Z', priority: 'ROUTINE' },
      { appointmentId: 'early', status: 'confirmed', arrivedAt: '2026-12-07T08:40:00Z', priority: 'ROUTINE' },
      { appointmentId: 'urgent', status: 'reported', arrivedAt: '2026-12-07T09:30:00Z', priority: 'URGENT' },
      { appointmentId: 'stat', status: 'confirmed', arrivedAt: '2026-12-07T09:50:00Z', priority: 'STAT' },
      { appointmentId: 'noon', status: 'scheduled', dateTime: '2026-12-07T12:15:00Z' },
      { appointmentId: 'eleven', status: 'scheduled', dateTime: '2026-12-07T11:00:00Z' },
      { appointmentId: 'with', status: 'confirmed', arrivedAt: '2026-12-07T09:00:00Z' },
      { appointmentId: 'gone', status: 'delivered' },
    ];
    const step = { late: 'pay', early: 'pay', urgent: 'give', stat: 'pay', noon: 'arrive', eleven: 'arrive' };
    const out = groupRows(rows, (a) => step[a.appointmentId] || null);
    expect(out.map((r) => r.app.appointmentId)).toEqual(['stat', 'urgent', 'early', 'late', 'eleven', 'noon', 'with', 'gone']);
    expect(out.map((r) => r.group)).toEqual(['needs', 'needs', 'needs', 'needs', 'coming', 'coming', 'busy', 'done']);
  });
});
