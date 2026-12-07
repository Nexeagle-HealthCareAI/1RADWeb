import { describe, it, expect } from 'vitest';
import { findTests, visitProblems, visitBody, shareOf, sendersOfKind, sameVisitToday, addDays, mostBooked } from './newVisitRules';

const registry = [
  { modality: 'USG', serviceName: 'USG Whole abdomen', amount: 1200, referralCutValue: 200 },
  { modality: 'X-RAY', serviceName: 'Chest PA', amount: 400, referralCutValue: 50 },
  { modality: 'CT', serviceName: 'CT Brain', amount: 3000, referralCutValue: 250 },
  { modality: 'ULTRASOUND', serviceName: 'Pelvis', amount: 1000, referralCutValue: 150 },
];
const base = { mobile: '', name: 'A', age: '30', unit: 'Y', sex: 'Female', lines: [{ serviceName: 'CT Brain', modality: 'CT', amount: 3000, referralCutValue: 250 }], sender: 'self', senderName: '', slipDoctor: '', date: '2026-12-07', today: '2026-12-07', doctor: 'Dr X' };

describe('finding a test by a few letters', () => {
  it('matches short words in any order', () => {
    expect(findTests(registry, 'usg abd')[0].serviceName).toBe('USG Whole abdomen');
    expect(findTests(registry, 'brain ct')[0].serviceName).toBe('CT Brain');
    expect(findTests(registry, 'xray')[0].serviceName).toBe('Chest PA');
    expect(findTests(registry, 'usg').map(r => r.serviceName)).toContain('Pelvis');
    expect(findTests(registry, 'zzz')).toEqual([]);
  });
  it('puts the tests booked most first', () => {
    const visits = [{ services: [{ modality: 'CT', serviceName: 'CT Brain' }] }, { service: 'CT Brain', modality: 'CT' }, { service: 'Chest PA', modality: 'X-RAY' }];
    expect(mostBooked(registry, visits).map(r => r.serviceName)).toEqual(['CT Brain', 'Chest PA']);
  });
});

describe('what stops a booking', () => {
  it('lets a complete walk-in through', () => { expect(visitProblems(base)).toEqual({}); });
  it('asks for name, age and a test', () => {
    expect(Object.keys(visitProblems({ ...base, name: ' ', age: '', lines: [] })).sort()).toEqual(['age', 'name', 'tests']);
  });
  it('checks the mobile number only when one is typed', () => {
    expect(visitProblems({ ...base, mobile: '98765' }).mobile[0]).toBe('nv.v.mobileLen');
    expect(visitProblems({ ...base, mobile: '1234567890' }).mobile[0]).toBe('nv.v.mobileStart');
    expect(visitProblems({ ...base, mobile: '9876500007' }).mobile).toBeUndefined();
  });
  it('needs the slip doctor when someone brought the patient', () => {
    expect(visitProblems({ ...base, sender: 'person', senderName: 'Raju' }).slip[0]).toBe('nv.v.slip');
    expect(visitProblems({ ...base, sender: 'doctor' }).sender[0]).toBe('nv.v.doctor');
    expect(visitProblems({ ...base, date: '2026-12-06' }).date[0]).toBe('nv.v.datePast');
  });
});

describe('the three kinds of sender', () => {
  const now = new Date(2026, 11, 7, 9, 5, 3);
  it('walk-in: Self, no share shown', () => {
    const v = visitBody(base, 'p1', null, now);
    expect(v.referredBy).toBe('Self'); expect(v.referrerIsDoctor).toBe(true); expect(v.dateTime).toBe('2026-12-07T09:05:03'); expect(v.bookingRequestId).toBeUndefined();
  });
  it('a doctor: Dr. is added once, the doctor is the one paid', () => {
    expect(visitBody({ ...base, sender: 'doctor', senderName: 'S. Kumari' }, 'p1', null, now).referredBy).toBe('Dr. S. Kumari');
    const v = visitBody({ ...base, sender: 'doctor', senderName: 'Dr P. Mehta' }, 'p1', { contact: '98', address: 'Road' }, now);
    expect(v.referredBy).toBe('Dr P. Mehta'); expect(v.referredContact).toBe('98'); expect(v.referrerSupportedByDoctor).toBe('');
  });
  it('someone else: they are paid, the slip doctor is carried for the report', () => {
    const v = visitBody({ ...base, sender: 'person', senderName: 'Raju Mandal', slipDoctor: 'Dr A. Rahman' }, 'p1', null, now);
    expect(v.referredBy).toBe('Raju Mandal'); expect(v.referrerIsDoctor).toBe(false); expect(v.referrerSupportedByDoctor).toBe('Dr A. Rahman');
  });
  it('adds up the share and lists the right kind of sender', () => {
    expect(shareOf([{ referralCutValue: 250 }, { referralCutValue: 50 }])).toBe(300);
    const refs = [{ name: 'Dr P. Mehta', isDoctor: true }, { name: 'Raju', isDoctor: false }, { name: 'Dr Z' }];
    const visits = [{ referredBy: 'Dr. Z' }, { referredBy: 'Dr Z' }, { referredBy: 'Dr P. Mehta' }];
    expect(sendersOfKind(refs, visits, true).map(r => r.name)).toEqual(['Dr Z', 'Dr P. Mehta']);
    expect(sendersOfKind(refs, visits, false).map(r => r.name)).toEqual(['Raju']);
  });
});

describe('small helpers', () => {
  it('finds the same person and test on the same day', () => {
    const visits = [{ status: 'confirmed', dateTime: '2026-12-07T10:00:00', patientName: 'a', patientAge: '30Y', patientGender: 'F', services: [{ modality: 'CT', serviceName: 'CT Brain' }] }];
    expect(sameVisitToday(visits, base)).toBeTruthy();
    expect(sameVisitToday([{ ...visits[0], status: 'cancelled' }], base)).toBeNull();
    expect(sameVisitToday(visits, { ...base, date: '2026-12-08' })).toBeNull();
  });
  it('counts days across a month end', () => { expect(addDays('2026-12-31', 1)).toBe('2027-01-01'); });
});
