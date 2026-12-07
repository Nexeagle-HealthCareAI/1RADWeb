// ── What counts as a proper entry ────────────────────────────────────────────────────────
// The server matches the email or the 10-digit mobile exactly, so a typing slip never signs in.
// These checks say what is wrong beside the box, before anything is sent.
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
/** "+91 98765 00001", "098765-00001" → "9876500001". Anything else comes back as its digits. */
export const mobileDigits = (v) => {
  let d = String(v || '').replace(/\D/g, '');
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  else if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  return d;
};
export const looksLikeEmail = (v) => /[a-z@]/i.test(v);
/** Null when the entry is fine, otherwise the words to show: [key, values]. smsOnly: a code needs a mobile. */
export const idProblem = (value, smsOnly = false) => {
  const v = String(value || '').trim();
  if (!v) return ['lg.v.idEmpty'];
  if (looksLikeEmail(v)) {
    if (smsOnly) return ['lg.v.smsNeedsMobile'];
    return EMAIL_RE.test(v) ? null : ['lg.v.email'];
  }
  const d = mobileDigits(v);
  if (d.length !== 10) return ['lg.v.mobileLen', { n: d.length }];
  if (!/^[6-9]/.test(d)) return ['lg.v.mobileStart'];
  return null;
};
/** What is sent to the server: a mobile as its 10 digits, an email trimmed. */
export const cleanId = (value) => { const v = String(value || '').trim(); return looksLikeEmail(v) ? v : mobileDigits(v); };
