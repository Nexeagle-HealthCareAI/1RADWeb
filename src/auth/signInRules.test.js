import { describe, it, expect } from 'vitest';
import { idProblem, cleanId, mobileDigits } from './signInRules';

describe('sign-in entry rules', () => {
  it('accepts a full email and a 10-digit mobile', () => {
    expect(idProblem('desk@centre.com')).toBeNull();
    expect(idProblem('  Desk.One@centre.co.in ')).toBeNull();
    expect(idProblem('9876500001')).toBeNull();
    expect(idProblem('98765 00001')).toBeNull();
    expect(idProblem('+91 98765-00001')).toBeNull();
    expect(idProblem('09876500001')).toBeNull();
  });
  it('says what is wrong with an email', () => {
    for (const v of ['desk@', 'desk@centre', '@centre.com', 'desk centre.com', 'desk@centre.c', 'abc']) expect(idProblem(v)).toEqual(['lg.v.email']);
  });
  it('counts the digits of a mobile', () => {
    expect(idProblem('987650000')).toEqual(['lg.v.mobileLen', { n: 9 }]);
    expect(idProblem('98765000011')).toEqual(['lg.v.mobileLen', { n: 11 }]);
    expect(idProblem('1234567890')).toEqual(['lg.v.mobileStart']);
    expect(idProblem('   ')).toEqual(['lg.v.idEmpty']);
    expect(idProblem('')).toEqual(['lg.v.idEmpty']);
  });
  it('a code by SMS needs a mobile, not an email', () => {
    expect(idProblem('desk@centre.com', true)).toEqual(['lg.v.smsNeedsMobile']);
    expect(idProblem('9876500001', true)).toBeNull();
  });
  it('sends a mobile as 10 digits and an email trimmed', () => {
    expect(cleanId('+91 98765 00001')).toBe('9876500001');
    expect(cleanId(' desk@centre.com ')).toBe('desk@centre.com');
    expect(mobileDigits('098765-00001')).toBe('9876500001');
  });
});
