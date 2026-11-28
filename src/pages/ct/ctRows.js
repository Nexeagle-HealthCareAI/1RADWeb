// Turning server rows into what the sheet and forms edit (text boxes hold strings),
// and back. Shared by the day sheet, the phone form and the expense sheet.
import { newId } from './ctApi';
import { toNumber } from './ctFormat';

const str = (v) => (v == null ? '' : String(v));

export function revenueToDraft(r) {
  return {
    id: r.id,
    patientName: r.patientName || '',
    age: str(r.age),
    gender: r.gender || '',
    study: r.study || '',
    history: r.history || '',
    referredBy: r.referredBy || '',
    film: r.filmDelivered === false ? 'N' : 'Y',
    amount: r.amount ? str(r.amount) : '',
    less: r.less ? str(r.less) : '',
    incentive: r.incentive ? str(r.incentive) : '',
    paymentMode: r.paymentMode || '',
    rowVersion: r.rowVersion,
    createdByName: r.createdByName,
    createdAt: r.createdAt,
    updatedByName: r.updatedByName,
  };
}

export function blankRevenue(prev) {
  // Paid-by and film carry over from the row just typed: most patients pay the same way.
  return {
    id: newId(), patientName: '', age: '', gender: '', study: '', history: '', referredBy: '',
    film: prev?.film || 'Y', amount: '', less: '', incentive: '', paymentMode: prev?.paymentMode || 'CASH',
  };
}

export function revenueFromDraft(d, date) {
  return {
    id: d.id,
    date,
    patientName: d.patientName.trim(),
    age: d.age === '' ? null : Number(d.age),
    gender: d.gender || '',
    study: d.study.trim(),
    history: d.history.trim(),
    referredBy: d.referredBy.trim(),
    filmDelivered: d.film !== 'N',
    amount: toNumber(d.amount),
    less: toNumber(d.less),
    incentive: toNumber(d.incentive),
    paymentMode: d.paymentMode || '',
    rowVersion: d.rowVersion,
  };
}

export function revenueProblem(d) {
  if (!d.patientName.trim()) return 'Type the patient’s name.';
  if (d.age !== '' && (!/^\d{1,3}$/.test(String(d.age).trim()) || Number(d.age) > 130)) return 'Age must be a number from 0 to 130.';
  for (const [k, label] of [['amount', 'Amount'], ['less', 'Less'], ['incentive', 'Incentive']]) {
    const n = toNumber(d[k]);
    if (Number.isNaN(n) || n < 0) return `${label} must be a number.`;
  }
  return null;
}

export const revenueIsEmpty = (d) => !d.patientName.trim() && !d.study.trim() && !String(d.amount).trim();

export function draftNet(d) {
  const a = toNumber(d.amount), l = toNumber(d.less), i = toNumber(d.incentive);
  return [a, l, i].some(Number.isNaN) ? null : a - l - i;
}

/** Paste from Excel: Name, Age, Sex, Study, History, Referred by, Film, Amount, Less, Incentive, Paid by. */
export function revenueFromPasted(cells) {
  const c = (i) => (cells[i] ?? '').trim();
  const sex = c(2).toUpperCase().slice(0, 1);
  const film = c(6).toLowerCase();
  const mode = c(10).toUpperCase();
  return {
    patientName: c(0),
    age: /^\d{1,3}$/.test(c(1)) ? Number(c(1)) : null,
    gender: ['M', 'F', 'O'].includes(sex) ? sex : '',
    study: c(3), history: c(4), referredBy: c(5),
    filmDelivered: !(film === 'no' || film === 'n' || film === '0'),
    amount: toNumber(c(7)) || 0, less: toNumber(c(8)) || 0, incentive: toNumber(c(9)) || 0,
    paymentMode: ['CASH', 'UPI', 'CARD'].includes(mode) ? mode : '',
  };
}

export function sumRevenue(rows) {
  const t = { count: 0, amount: 0, less: 0, incentive: 0, net: 0, films: 0 };
  for (const r of rows) {
    t.count += 1;
    t.amount += Number(r.amount) || 0;
    t.less += Number(r.less) || 0;
    t.incentive += Number(r.incentive) || 0;
    t.films += r.filmDelivered === false ? 0 : 1;
  }
  t.net = t.amount - t.less - t.incentive;
  return t;
}

// ── Expenses ────────────────────────────────────────────────────────────────

export function expenseToDraft(e) {
  return {
    id: e.id, item: e.item || '', category: e.category || '', costType: e.costType || 'VARIABLE',
    paidTo: e.paidTo || '', paymentMode: e.paymentMode || '', amount: e.amount ? str(e.amount) : '', note: e.note || '',
    rowVersion: e.rowVersion, constantCostId: e.constantCostId, createdByName: e.createdByName, createdAt: e.createdAt,
  };
}

export function blankExpense(prev) {
  return { id: newId(), item: '', category: '', costType: 'VARIABLE', paidTo: '', paymentMode: prev?.paymentMode || 'CASH', amount: '', note: '' };
}

export function expenseFromDraft(d, date) {
  return {
    id: d.id, date, item: d.item.trim(), category: d.category.trim(), costType: d.costType || 'VARIABLE',
    paidTo: d.paidTo.trim(), paymentMode: d.paymentMode || '', amount: toNumber(d.amount), note: (d.note || '').trim(), rowVersion: d.rowVersion,
  };
}

export function expenseProblem(d) {
  if (!d.item.trim()) return 'Say what the money was for.';
  const n = toNumber(d.amount);
  if (String(d.amount).trim() === '' || Number.isNaN(n) || n < 0) return 'Type the amount.';
  return null;
}

export const expenseIsEmpty = (d) => !d.item.trim() && !String(d.amount).trim();

export function filterList(list, q, n = 8) {
  const s = q.trim().toLowerCase();
  const starts = [], has = [];
  for (const x of list) {
    const v = String(x).toLowerCase();
    if (!s || v.startsWith(s)) starts.push(x);
    else if (v.includes(s)) has.push(x);
  }
  return [...starts, ...has].slice(0, n);
}
