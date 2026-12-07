// Rules for the New visit sheet, kept apart from the screen so they can be tested.
import { withDoctorPrefix } from '../../utils/referrerFormat';
import { buildPatientAge } from '../../utils/patientAge';

const lc = (s) => String(s ?? '').trim().toLowerCase();
export const digits = (s) => String(s ?? '').replace(/\D/g, '');
export const bareName = (s) => lc(s).replace(/^(dr\.?|doctor)\s+/i, '').replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();

// Short words people type for a kind of test.
const KIND_WORDS = {
  ULTRASOUND: 'usg ultrasound sono sonography', USG: 'usg ultrasound sono',
  'X-RAY': 'xray x-ray xr', XRAY: 'xray x-ray xr', CT: 'ct', MRI: 'mri mr',
  ECG: 'ecg ekg', ECHO: 'echo', MAMMOGRAPHY: 'mammo mammography', DOPPLER: 'doppler',
};

/** Tests whose kind or name has every typed word, best match first. */
export function findTests(registry, typed, limit = 7) {
  const words = lc(typed).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const out = [];
  for (const row of registry || []) {
    const kind = String(row.modality || '').toUpperCase();
    const name = String(row.serviceName || '');
    if (!name) continue;
    const hay = `${lc(kind)} ${KIND_WORDS[kind] || ''} ${lc(name)}`.split(/[\s,()/-]+/).filter(Boolean);
    let score = 0;
    const all = words.every((w) => {
      if (hay.some((h) => h === w)) { score += 3; return true; }
      if (hay.some((h) => h.startsWith(w))) { score += 2; return true; }
      if (lc(name).includes(w)) { score += 1; return true; }
      return false;
    });
    if (all) out.push({ row, score });
  }
  out.sort((a, b) => b.score - a.score || a.row.serviceName.length - b.row.serviceName.length);
  return out.slice(0, limit).map((o) => o.row);
}

export const lineFrom = (row) => ({
  serviceName: String(row.serviceName || '').trim(),
  modality: String(row.modality || '').trim().toUpperCase(),
  amount: Number(row.amount) || 0,
  referralCutValue: Number(row.referralCutValue) || 0,
});
export const sameLine = (a, b) => lc(a.modality) === lc(b.modality) && lc(a.serviceName) === lc(b.serviceName);
export const totalOf = (lines) => (lines || []).reduce((s, l) => s + (Number(l.amount) || 0), 0);
export const shareOf = (lines) => (lines || []).reduce((s, l) => s + (Number(l.referralCutValue) || 0), 0);

/** The tests booked most often, as price-list rows. */
export function mostBooked(registry, visits, limit = 4) {
  const count = new Map();
  for (const v of visits || []) {
    const lines = Array.isArray(v?.services) && v.services.length ? v.services : [{ serviceName: v?.service, modality: v?.modality }];
    for (const l of lines) {
      const key = `${lc(l?.modality || v?.modality)}|${lc(l?.serviceName)}`;
      if (key.length > 1 && l?.serviceName) count.set(key, (count.get(key) || 0) + 1);
    }
  }
  return (registry || [])
    .map((row) => ({ row, n: count.get(`${lc(row.modality)}|${lc(row.serviceName)}`) || 0 }))
    .filter((x) => x.n > 0)
    .sort((a, b) => b.n - a.n)
    .slice(0, limit)
    .map((x) => x.row);
}

/** People on the senders list of one kind, the ones who sent most first. */
export function sendersOfKind(referrers, visits, wantDoctor, limit = 3) {
  const count = new Map();
  for (const v of visits || []) {
    const k = bareName(v?.referredBy);
    if (k && k !== 'self') count.set(k, (count.get(k) || 0) + 1);
  }
  return (referrers || [])
    .filter((r) => r?.name && bareName(r.name) !== 'self' && (wantDoctor ? r.isDoctor !== false : r.isDoctor === false))
    .map((r) => ({ r, n: count.get(bareName(r.name)) || 0 }))
    .sort((a, b) => b.n - a.n || String(a.r.name).localeCompare(String(b.r.name)))
    .slice(0, limit)
    .map((x) => x.r);
}

export function findSenders(referrers, typed, wantDoctor, limit = 5) {
  const q = bareName(typed);
  if (q.length < 2) return [];
  return (referrers || [])
    .filter((r) => r?.name && (wantDoctor ? r.isDoctor !== false : r.isDoctor === false))
    .filter((r) => bareName(r.name).includes(q) || digits(r.contact).includes(digits(typed) || '~'))
    .slice(0, limit);
}

export const mobileProblem = (mobile) => {
  const d = digits(mobile);
  if (!d) return null;
  if (d.length !== 10) return ['nv.v.mobileLen', { n: d.length }];
  if (!/^[6-9]/.test(d)) return ['nv.v.mobileStart'];
  return null;
};

/** What stops this visit being booked: { field: [key, params] }. */
export function visitProblems(f) {
  const p = {};
  const m = mobileProblem(f.mobile);
  if (m) p.mobile = m;
  if (!String(f.name || '').trim()) p.name = ['nv.v.name'];
  const age = Number(f.age);
  if (String(f.age ?? '').trim() === '') p.age = ['nv.v.age'];
  else if (!Number.isFinite(age) || age < 0 || (f.unit === 'Y' && age > 120)) p.age = ['nv.v.ageBad'];
  if (!(f.lines || []).length) p.tests = ['nv.v.tests'];
  if (f.sender === 'doctor' && !String(f.senderName || '').trim()) p.sender = ['nv.v.doctor'];
  if (f.sender === 'person') {
    if (!String(f.senderName || '').trim()) p.sender = ['nv.v.person'];
    if (!String(f.slipDoctor || '').trim()) p.slip = ['nv.v.slip'];
  }
  if (f.sender !== 'self' && f.senderMobile && digits(f.senderMobile).length !== 10) p.senderMobile = ['nv.v.senderMobile'];
  if (!f.date) p.date = ['nv.v.date'];
  else if (f.today && f.date < f.today) p.date = ['nv.v.datePast'];
  if (!f.doctor) p.doctor = ['nv.v.reportDoctor'];
  return p;
}

export function patientBody(f, referrerId) {
  return {
    fullName: String(f.name).trim(),
    mobile: digits(f.mobile),
    age: buildPatientAge(String(f.age), f.unit) || '0',
    gender: f.sex,
    village: f.village || '', block: f.block || '', district: f.district || '', address: f.address || '',
    sourceOfInfo: f.source || '',
    referrerId: referrerId || null,
  };
}

/** The same body the old form sends to POST /appointments. */
export function visitBody(f, patientId, picked, now = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  const lines = f.lines;
  const first = lines[0] || { serviceName: '', modality: '', amount: 0, referralCutValue: 0 };
  const self = f.sender === 'self';
  const isDoctor = f.sender !== 'person';
  const name = self ? 'Self' : String(f.senderName).trim();
  return {
    patientId,
    service: first.serviceName, modality: first.modality, amount: first.amount, referralCutValue: first.referralCutValue,
    services: lines,
    dateTime: `${f.date}T${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`,
    type: 'scheduled',
    doctor: f.doctor,
    referredBy: withDoctorPrefix(name, isDoctor),
    referredContact: self ? '' : (digits(f.senderMobile) || picked?.contact || ''),
    referredAddress: self ? '' : (picked?.address || ''),
    referrerIsDoctor: isDoctor,
    referrerSupportedByDoctor: isDoctor ? '' : String(f.slipDoctor || '').trim(),
    referrerSupportedSpecialty: isDoctor ? '' : (picked?.supportedSpecialty || ''),
    referrerSupportedDegree: isDoctor ? '' : (picked?.supportedDegree || ''),
    referrerEmail: isDoctor && !self ? (picked?.email || '') : '',
    referrerSpecialty: isDoctor && !self ? (picked?.specialty || '') : '',
    referrerDegree: isDoctor && !self ? (picked?.degree || '') : '',
    notes: f.notes || '',
    priority: f.priority || 'ROUTINE',
    bookingRequestId: f.requestId || undefined,
  };
}

/** A visit already on the list for this person, day and test. */
export function sameVisitToday(visits, f) {
  const want = new Set(f.lines.map((l) => `${lc(l.modality)}|${lc(l.serviceName)}`));
  const ageNo = (s) => (String(s ?? '').match(/\d+/) || [''])[0];
  return (visits || []).find((a) => {
    if (lc(a.status) === 'cancelled') return false;
    if (String(a.dateTime || '').split('T')[0] !== f.date) return false;
    if (lc(a.patientName) !== lc(f.name) || ageNo(a.patientAge) !== ageNo(f.age) || lc(a.patientGender).charAt(0) !== lc(f.sex).charAt(0)) return false;
    const lines = Array.isArray(a.services) && a.services.length ? a.services : [{ serviceName: a.service, modality: a.modality }];
    return lines.some((l) => want.has(`${lc(l.modality || a.modality)}|${lc(l.serviceName)}`));
  }) || null;
}

export const addDays = (ymd, n) => {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return dt.toISOString().slice(0, 10);
};
export const rupees = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;

// ── Bookings sent from a sender's own board ──

/** The price-list row a request names, or null when it names none or more than one. */
export function testFor(req, registry) {
  const name = lc(req?.serviceName);
  if (!name) return null;
  const kind = lc(req?.modality);
  const same = (registry || []).filter((r) => lc(r.serviceName) === name);
  const exact = kind ? same.filter((r) => lc(r.modality) === kind) : same;
  const pick = exact.length ? exact : same;
  return pick.length === 1 ? pick[0] : null;
}

/** Why a request cannot be accepted in one press: a key, or '' when it can. */
export function needsLook(req, registry, referrers, doctors, today) {
  if (!testFor(req, registry)) return 'bc.why.test';
  if (!String(req.patientName || '').trim() || !digits(req.age)) return 'bc.why.patient';
  const m = digits(req.mobile);
  if (m && m.length !== 10) return 'bc.why.mobile';
  if (req.preferredDate && req.preferredDate < today) return 'bc.why.date';
  if (!doctors?.length) return 'bc.why.doctor';
  const ref = (referrers || []).find((r) => (r.referrerId || r.id) === req.referrerId);
  if (ref && ref.isDoctor === false && !String(ref.supportedByDoctor || '').trim()) return 'bc.why.slip';
  return '';
}
