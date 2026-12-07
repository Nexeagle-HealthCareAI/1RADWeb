import { describe, it, expect } from 'vitest';
import { shareOffIn, withShareOff, notesWithoutShareOff } from './shareOff';

describe("a sender's discount carried in the note", () => {
  it('is written once and read back', () => {
    const n = withShareOff('Pain on the right side', 100);
    expect(n).toBe("Pain on the right side\nDiscount from sender's share: ₹100");
    expect(shareOffIn(n)).toBe(100);
    expect(shareOffIn(withShareOff(n, 250))).toBe(250);
    expect(withShareOff(n, 250).match(/Discount from/g).length).toBe(1);
    expect(notesWithoutShareOff(n)).toBe('Pain on the right side');
    expect(withShareOff('', 0)).toBe('');
  });
  it('reads nothing from an ordinary note', () => {
    expect(shareOffIn('Give discount if possible')).toBe(0);
    expect(shareOffIn(null)).toBe(0);
    expect(shareOffIn("Discount from sender's share: ₹1,200")).toBe(1200);
  });
});
