// Rules for the front desk list, kept apart from the screen so they can be tested.
const lc = (s) => String(s ?? '').trim().toLowerCase();

/** The six places a visit can be, as the desk says them. */
export const STAGES = ['notArrived', 'waiting', 'testDone', 'ready', 'given', 'cancelled'];
export function stageOf(status) {
  switch (lc(status)) {
    case 'scheduled': case 'booked': case 'future': return 'notArrived';
    case 'confirmed': case 'in_progress': return 'waiting';
    case 'scanned': case 'completed': case 'reporting': return 'testDone';
    case 'reported': return 'ready';
    case 'delivered': return 'given';
    case 'cancelled': return 'cancelled';
    default: return 'notArrived';
  }
}
export function countStages(rows) {
  const n = { all: 0, notArrived: 0, waiting: 0, testDone: 0, ready: 0, given: 0, cancelled: 0 };
  for (const r of rows || []) { n.all += 1; n[stageOf(r.status)] += 1; }
  return n;
}

const num = (x) => Number(x) || 0;
/** What is still to pay on a bill, in whole rupees. */
export function billBalance(bill) {
  if (!bill) return null;
  if (lc(bill.status) === 'cancelled') return 0;
  const given = bill.balanceAmount ?? bill.balance;
  const left = given != null ? num(given) : num(bill.totalAmount) - num(bill.paidAmount);
  return Math.max(0, Math.round(left));
}
/** Money for one visit: { kind: 'due'|'paid'|'part'|'noBill'|'none', amount }. */
export function moneyOf(app, bill, paidIds) {
  if (lc(app?.status) === 'cancelled') return { kind: 'none', amount: 0 };
  if (bill) {
    const left = billBalance(bill);
    if (left <= 0) return { kind: 'paid', amount: 0 };
    return { kind: num(bill.paidAmount) > 0 ? 'part' : 'due', amount: left, paid: num(bill.paidAmount) };
  }
  if (paidIds?.has?.(app?.appointmentId)) return { kind: 'paid', amount: 0 };
  const lines = Array.isArray(app?.services) && app.services.length ? app.services : [{ amount: app?.amount }];
  return { kind: 'noBill', amount: Math.round(lines.reduce((s, l) => s + num(l.amount ?? l.Amount), 0)) };
}

/** The one thing to do next for a visit: 'arrive' | 'pay' | 'give' | null. */
export function nextStep(app, money, isToday) {
  const stage = stageOf(app?.status);
  if (stage === 'cancelled' || stage === 'given' && money.kind !== 'due' && money.kind !== 'part') return null;
  if (stage === 'notArrived') return isToday && lc(app.status) !== 'future' ? 'arrive' : null;
  if (money.kind === 'due' || money.kind === 'part') return 'pay';
  if (stage === 'ready') return 'give';
  return null;
}

// The list on today's day is read in four groups, so the desk sees first what needs a person.
export const GROUPS = ['needs', 'coming', 'busy', 'done'];
export function groupOf(app, step) {
  if (step === 'pay' || step === 'give') return 'needs';
  const stage = stageOf(app?.status);
  if (stage === 'notArrived') return 'coming';
  if (stage === 'waiting' || stage === 'testDone' || stage === 'ready') return 'busy';
  return 'done';
}
// A time from the server with no zone is UTC, as in minutesSince.
const timeOf = (iso) => {
  if (!iso) return null;
  const text = String(iso);
  const ms = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(text) ? text : `${text}Z`).getTime();
  return Number.isFinite(ms) ? ms : null;
};
const late = (v) => (v == null ? Number.MAX_SAFE_INTEGER : v);
const urgency = (app) => { const p = lc(app?.priority); return p === 'stat' ? 0 : p === 'urgent' ? 1 : 2; };
const byArrival = (a, b) => late(timeOf(a.arrivedAt)) - late(timeOf(b.arrivedAt));
const byBooked = (a, b) => late(timeOf(a.dateTime)) - late(timeOf(b.dateTime));
/** Rows in group order, each as { app, group }: who needs the desk now (emergency and urgent first, then the longest wait), who is coming, who is with the scanner or doctor, and what is finished. */
export function groupRows(rows, stepOf) {
  const buckets = { needs: [], coming: [], busy: [], done: [] };
  for (const app of rows || []) buckets[groupOf(app, stepOf(app))].push(app);
  buckets.needs.sort((a, b) => urgency(a) - urgency(b) || byArrival(a, b));
  buckets.coming.sort(byBooked);
  buckets.busy.sort(byArrival);
  return GROUPS.flatMap((g) => buckets[g].map((app) => ({ app, group: g })));
}

export function minutesSince(iso, now = Date.now()) {
  if (!iso) return null;
  // The server sends these times in UTC without saying so; a time with no zone is read as UTC.
  const text = String(iso);
  const t = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(text) ? text : `${text}Z`).getTime();
  if (!Number.isFinite(t)) return null;
  const m = Math.floor((now - t) / 60000);
  return m >= 0 && m < 60 * 24 ? m : null;
}
export const waitText = (m) => (m == null ? '' : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`);
export const sexWord = (g) => { const c = lc(g).charAt(0); return c === 'm' ? 'fd.male' : c === 'f' ? 'fd.female' : c ? 'fd.otherSex' : ''; };
export const rupees = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;
export const shiftDay = (ymd, n) => { const [y, m, d] = ymd.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };
