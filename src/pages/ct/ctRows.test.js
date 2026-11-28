import { describe, expect, it } from 'vitest';
import { plural, rupees, toNumber } from './ctFormat';
import { draftNet, revenueFromDraft, revenueFromPasted, revenueProblem, sumRevenue } from './ctRows';

describe('CT Calculations helpers', () => {
  it('writes rupees the Indian way and shows a minus for a loss', () => {
    expect(rupees(374000)).toBe('₹3,74,000');
    expect(rupees(-1806.67)).toBe('−₹1,807');
    expect(rupees(12466.67, { paise: true })).toBe('₹12,466.67');
  });

  it('reads amounts typed with commas or a rupee sign', () => {
    expect(toNumber('₹1,200')).toBe(1200);
    expect(toNumber('')).toBe(0);
    expect(Number.isNaN(toNumber('abc'))).toBe(true);
  });

  it('works out net as Amount − Less − Incentive', () => {
    expect(draftNet({ amount: '6500', less: '500', incentive: '1200' })).toBe(4800);
    expect(draftNet({ amount: 'x', less: '', incentive: '' })).toBeNull();
  });

  it('sums a day', () => {
    const t = sumRevenue([
      { amount: 2500, less: 0, incentive: 500, filmDelivered: true },
      { amount: 6500, less: 500, incentive: 1200, filmDelivered: false },
    ]);
    expect(t).toMatchObject({ count: 2, amount: 9000, less: 500, incentive: 1700, net: 6800, films: 1 });
  });

  it('needs a name and sensible numbers before saving a row', () => {
    const blank = { patientName: '', age: '', amount: '', less: '', incentive: '' };
    expect(revenueProblem(blank)).toMatch(/name/);
    expect(revenueProblem({ ...blank, patientName: 'A', age: '200' })).toMatch(/Age/);
    expect(revenueProblem({ ...blank, patientName: 'A', less: '-5' })).toMatch(/Less/);
    expect(revenueProblem({ ...blank, patientName: 'A', amount: '2500' })).toBeNull();
  });

  it('turns a draft into what the API takes', () => {
    const body = revenueFromDraft({
      id: 'x', patientName: ' Md Arif ', age: '9', gender: 'M', study: 'HRCT Temporal', history: '', referredBy: 'Dr P. Singh',
      film: 'N', amount: '4,000', less: '', incentive: '800', paymentMode: 'UPI', rowVersion: 'AAA=',
    }, '2026-11-28');
    expect(body).toMatchObject({ date: '2026-11-28', patientName: 'Md Arif', age: 9, filmDelivered: false, amount: 4000, less: 0, incentive: 800, rowVersion: 'AAA=' });
  });

  it('reads a row pasted from Excel', () => {
    const r = revenueFromPasted('Kavita Kumari\t27\tfemale\tNCCT Head\tSeizure\tSelf\tNo\t2,500\t200\t0\tcash'.split('\t'));
    expect(r).toMatchObject({ patientName: 'Kavita Kumari', age: 27, gender: 'F', filmDelivered: false, amount: 2500, less: 200, paymentMode: 'CASH' });
  });

  it('says 1 patient but 2 patients', () => {
    expect(plural(1, 'patient')).toBe('1 patient');
    expect(plural(2, 'entry', 'entries')).toBe('2 entries');
  });
});
