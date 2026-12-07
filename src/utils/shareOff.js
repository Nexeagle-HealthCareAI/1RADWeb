// A discount a sender offers from their own share, carried in the booking's note.
// The line is always written in English so every screen can read it back, whatever
// language the person is using.
const LINE = /Discount from sender's share:\s*(?:₹|Rs\.?\s*)?([\d,]+)/i;

/** The rupees a sender asked to give from their share, or 0. */
export function shareOffIn(notes) {
  const m = LINE.exec(String(notes || ''));
  if (!m) return 0;
  const n = Number(m[1].replace(/,/g, ''));
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
}
/** The note with the discount line set to this amount (0 removes it). */
export function withShareOff(notes, amount) {
  const rest = String(notes || '').split('\n').filter((l) => !LINE.test(l)).join('\n').trim();
  const n = Math.round(Number(amount) || 0);
  return n > 0 ? [rest, `Discount from sender's share: ₹${n}`].filter(Boolean).join('\n') : rest;
}
/** The note as a person wrote it, without the discount line. */
export const notesWithoutShareOff = (notes) => withShareOff(notes, 0);
