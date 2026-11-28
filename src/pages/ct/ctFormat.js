// Small helpers shared by the CT pages: money, dates (India clock) and ranges.

const inrFmt = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
const inrFmt2 = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** ₹27,000 · −₹1,807 (whole rupees unless paise matter). */
export function rupees(v, { paise = false } = {}) {
  const n = Number(v) || 0;
  const abs = Math.abs(n);
  const body = paise ? inrFmt2.format(abs) : inrFmt.format(Math.round(abs));
  return `${n < 0 ? '−' : ''}₹${body}`;
}

/** Today's date on the India clock as yyyy-mm-dd, whatever the device's time zone. */
export function todayIst() {
  const now = new Date(Date.now() + (5.5 * 60 + new Date().getTimezoneOffset()) * 60000);
  return toIso(now);
}

export function toIso(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** yyyy-mm-dd → a local Date at midnight (no time-zone shift). */
export function fromIso(s) {
  const [y, m, d] = String(s).split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

export function addDays(iso, n) {
  const d = fromIso(iso);
  d.setDate(d.getDate() + n);
  return toIso(d);
}

export function monthKey(iso) { return String(iso).slice(0, 7); }

export function addMonths(key, n) {
  const [y, m] = key.split('-').map(Number);
  const d = new Date(y, m - 1 + n, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function daysInMonth(key) {
  const [y, m] = key.split('-').map(Number);
  return new Date(y, m, 0).getDate();
}

export function monthLabel(key) {
  return fromIso(`${key}-01`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
}

export function dayLabel(iso, style = 'long') {
  const opts = style === 'long'
    ? { weekday: 'long', day: 'numeric', month: 'long' }
    : style === 'short' ? { weekday: 'short', day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short' };
  return fromIso(iso).toLocaleDateString('en-GB', opts);
}

/** "19:42" in India time from a UTC timestamp. */
export function timeIst(utc) {
  const d = new Date(utc);
  return d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' });
}

export function dateIst(utc) {
  return new Date(utc).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });
}

/** The From–To dates for a period button. "all" leaves From empty (the server starts at the first entry). */
export function periodRange(period, { month, from, to } = {}) {
  const today = todayIst();
  switch (period) {
    case 'today': return { from: today, to: today };
    case 'yesterday': { const y = addDays(today, -1); return { from: y, to: y }; }
    case 'month': {
      const key = month || monthKey(today);
      const last = `${key}-${String(daysInMonth(key)).padStart(2, '0')}`;
      return { from: `${key}-01`, to: last > today ? today : last };
    }
    case 'all': return { from: undefined, to: today };
    case 'custom': return { from: from || addDays(today, -13), to: to || today };
    default: return { from: today, to: today };
  }
}

export function initials(name) {
  return String(name || '?').replace(/^dr\.?\s+/i, '').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';
}

/** A stable soft colour per person, so the same name always looks the same. */
const AVATARS = [
  ['#DBEAFE', '#1E3A8A'], ['#FCE7F6', '#851651'], ['#FEF0C7', '#93370D'], ['#DCFAE6', '#085D3A'],
  ['#EDE9FE', '#4C1D95'], ['#E0F2FE', '#0B4A6F'], ['#FFE4E8', '#89123E'], ['#F2F4F7', '#344054'],
];
export function avatarColours(name) {
  let h = 0;
  for (const ch of String(name || '')) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  const [bg, fg] = AVATARS[h % AVATARS.length];
  return { background: bg, color: fg };
}

/** "12" / "1,200" / "₹1,200" → 1200; blanks → 0. */
export function toNumber(v) {
  if (v === '' || v == null) return 0;
  const n = Number(String(v).replace(/[₹,\s]/g, ''));
  return Number.isFinite(n) ? n : NaN;
}

/** "1 patient", "3 patients". */
export function plural(n, one, many = `${one}s`) { return `${n} ${n === 1 ? one : many}`; }
