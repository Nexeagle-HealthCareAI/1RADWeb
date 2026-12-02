/** Words, names and dates for Cloud PACS studies, shared by the board and the link screen. */
import { t } from '../../i18n';

export const MOD = {
  CT: { name: 'CT', ink: '#1E3A8A', bg: '#DBEAFE' },
  XR: { name: 'X-ray', ink: '#065F46', bg: '#D1FAE5' },
  US: { name: 'Ultrasound', ink: '#7C2D12', bg: '#FFEDD5' },
  MR: { name: 'MRI', ink: '#581C87', bg: '#F3E8FF' },
  MG: { name: 'Mammo', ink: '#9D174D', bg: '#FCE7F3' },
  PT: { name: 'PET', ink: '#92400E', bg: '#FEF3C7' },
  OT: { name: 'Other', ink: '#374151', bg: '#F3F4F6' },
};
/** The scan type's name in the reader's language (CT, MRI and PET stay as they are). */
export const modLabel = (k) => { const key = `cp.mod.${k}`; const w = t(key); return w && w !== key ? w : (MOD[k]?.name || k); };
export const MOD_ALIAS = { CR: 'XR', DX: 'XR', 'X-RAY': 'XR', XRAY: 'XR', DR: 'XR', RF: 'XR', USG: 'US', ULTRASOUND: 'US', MRI: 'MR', NM: 'PT', PET: 'PT', MAMMOGRAPHY: 'MG' };
/** A study can carry several types ("CT\\SR"); the first real one names it. */
export function modKey(raw) {
  const first = String(raw || '').toUpperCase().split(/[\\/, ]+/).map(s => s.trim()).filter(Boolean)
    .map(s => MOD_ALIAS[s] || s).find(s => MOD[s] && s !== 'OT');
  return first || 'OT';
}

export const isReady = (s) => String(s.status || '').toLowerCase() === 'ready';
export const isFailed = (s) => String(s.status || '').toLowerCase() === 'failed';
export const noPatient = (s) => !s.appointmentId && !s.patientId;
export const stageOf = (s) => (s.reportStatus === 'Finalized' ? 'signed' : s.reportStatus === 'Draft' ? 'writing' : 'toreport');
export const whenOf = (s) => asUtc(s.createdAt || s.studyDate);

export const KEEP_UPPER = /^(PA|AP|LT|RT|KUB|CT|MR|MRI|HRCT|PNS|TMJ|LS|IV|USG|NCCT|CECT)$/;
// Scanner names come as "FAMILY^GIVEN" in capitals; show them the way people write them.
export const titleCase = (n) => String(n || '').replace(/\^+/g, ' ').trim().split(/\s+/)
  .map(w => (KEEP_UPPER.test(w.toUpperCase()) ? w.toUpperCase() : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())).join(' ');
// The server sends UTC without a zone mark.
export const asUtc = (v) => (typeof v === 'string' && !/[zZ]|[+-]\d\d:?\d\d$/.test(v) ? `${v}Z` : v);
export const istDay = (x) => x.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
export const fmtArrived = (d) => {
  if (!d) return '—';
  const dt = new Date(asUtc(d));
  if (Number.isNaN(dt.getTime())) return '—';
  if (istDay(dt) === istDay(new Date())) return `Today ${dt.toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' })}`;
  return dt.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' });
};
/** Uploaded today: the time it arrived. Otherwise the day the scan was done (as the scanner wrote it). */
export const fmtWhen = (s) => {
  const arrived = fmtArrived(s.createdAt);
  if (arrived.startsWith('Today') || !s.studyDate) return arrived;
  const d = new Date(String(s.studyDate).slice(0, 10) + 'T00:00:00');
  return Number.isNaN(d.getTime()) ? arrived : d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
};
export const fmtBytes = (b) => {
  const n = Number(b || 0);
  if (n <= 0) return '—';
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(n >= 100 * 1024 ** 3 ? 0 : 1)} GB`;
};
