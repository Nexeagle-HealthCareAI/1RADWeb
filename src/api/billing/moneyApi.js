import apiClient from '../apiClient';

/**
 * Money (redesign, Nov 2026): the calls the new Bills and Collect screens make.
 * Collecting still goes through POST /finance/payments; a split payment sends
 * `tenders` and the server writes one row per part under one receipt number.
 */

/** One page of bills. status: '' | 'DUE' | 'PAID' | 'CANCELLED'. Dates are IST 'YYYY-MM-DD'. */
export const fetchBills = async ({ search, status, startDate, endDate, cursor, pageSize = 30 } = {}) => {
  const params = { pageSize };
  if (search) params.search = search;
  if (status) params.status = status;
  if (startDate) params.startDate = startDate;
  if (endDate) params.endDate = endDate;
  if (cursor) params.cursor = cursor;
  const res = await apiClient.get('/finance/invoices', { params, suppressErrorToast: true });
  const d = res.data;
  return Array.isArray(d) ? { items: d, nextCursor: null, totalCount: d.length } : d;
};

/** The bill as the list shows it (needed for printing), found by its number. */
export const fetchBillByNumber = async (number) => {
  const { items } = await fetchBills({ search: number, pageSize: 5 });
  return (items || []).find(i => i.displayId === number) || null;
};

/** The bill and its money history: made, payments, refunds, credit notes, approvals. */
export const fetchBillHistory = async (invoiceId) => {
  const res = await apiClient.get(`/finance/invoices/${invoiceId}/history`, { suppressErrorToast: true });
  return res.data;
};

/**
 * Take money: tenders = [{ mode: 'CASH'|'UPI'|'CARD'|'BANK', amount, reference }].
 * centreDiscount is the whole centre discount on the bill (not just the new part).
 */
export const takePayment = async ({ invoiceId, tenders, centreDiscount, referrerDiscount, discountReason, rowVersion }, idempotencyKey) => {
  const body = { invoiceId, amount: 0, tenders, rowVersion };
  if (centreDiscount != null) body.centreDiscount = centreDiscount;
  // A discount from the sender's share. Anything above the share is borne by the centre.
  if (referrerDiscount != null) { body.referrerDiscount = referrerDiscount; body.absorbExcessToCentre = true; }
  if (discountReason) body.discountReason = discountReason;
  const res = await apiClient.post('/finance/payments', body,
    { headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}, suppressErrorToast: true });
  return res.data;
};

/**
 * Ask the owner (Admin approval) for a discount above the asker's limit, or for a
 * correction to a bill that already has money on it. Approving it applies the new
 * discount; on a paid bill the server then issues a credit note.
 */
export const askOwner = async ({ bill, centreDiscount, referrerDiscount, reason, title }) => {
  const res = await apiClient.post('/approvals', {
    type: 'EDIT_PAYMENT',
    invoiceId: bill.invoiceId || bill.id,
    title: title || `${bill.displayId || bill.number || ''} · ${bill.patientName || ''}`.trim(),
    payload: JSON.stringify({
      centreDiscount: Math.max(0, Math.round(Number(centreDiscount) || 0)),
      referrerDiscount: referrerDiscount != null ? Math.max(0, Math.round(Number(referrerDiscount) || 0)) : (Number(bill.referrerDiscount) || 0),
      deduction: Number(bill.institutionalDeduction ?? bill.deduction) || 0,
    }),
    reason,
  }, { suppressErrorToast: true });
  return res.data;
};

/** Money ▸ Cash book: one day's money (lines, totals by mode, its close, the opening float). */
export const fetchCashDay = async (date) => {
  const res = await apiClient.get('/finance/daybook', { params: { from: date, to: date }, suppressErrorToast: true });
  return res.data;
};

/** The last `days` days up to `to`: closed or not, and what moved. */
export const fetchDayStrip = async (to, days = 7) => {
  const res = await apiClient.get('/finance/daybook/days', { params: { to, days }, suppressErrorToast: true });
  return res.data;
};

/** Close a day by counting the drawer note by note. */
export const closeCashDay = async ({ date, noteCounts, differenceReason, note, floatKept, handedTo }) => {
  const res = await apiClient.post('/finance/daybook/close',
    { date, countedCash: 0, note: note || null, noteCounts, differenceReason: differenceReason || null, floatKept, handedTo: handedTo || null },
    { suppressErrorToast: true });
  return res.data;
};

/** Money ▸ Overview for a period of India dates ('YYYY-MM-DD'). */
export const fetchOverview = async (from, to) => {
  const res = await apiClient.get('/finance/overview', { params: { from, to }, suppressErrorToast: true });
  return res.data;
};

/** Money ▸ Overview, the centre at a glance. month = 'YYYY-MM' (default: this month). */
export const fetchGlance = async (month) => {
  const res = await apiClient.get('/finance/glance', { params: month ? { month } : {}, suppressErrorToast: true });
  return res.data;
};

/** Money ▸ Expenses: one page; state 'TOPAY' | 'PAID'. */
export const fetchExpensePage = async ({ state, startDate, endDate, category, pageSize = 100 } = {}) => {
  const params = { pageSize, state };
  if (startDate) params.startDate = startDate;
  if (endDate) params.endDate = endDate;
  if (category) params.category = category;
  const res = await apiClient.get('/finance/expenses', { params, suppressErrorToast: true });
  const d = res.data;
  return Array.isArray(d) ? { items: d, totalCount: d.length } : d;
};

/** Add an expense. status 'Paid' (with paymentMode) or 'Pending' (to pay). */
export const addExpense = async (body, idempotencyKey) => {
  const res = await apiClient.post('/finance/expense', body,
    { headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}, suppressErrorToast: true });
  return res.data;
};

/** Mark a to-pay expense paid now. mode: 'CASH' | 'UPI' | 'BANK'. */
export const payExpense = async (id, mode, reference) => {
  const res = await apiClient.post(`/finance/expenses/${id}/pay`, { mode, reference: reference || null }, { suppressErrorToast: true });
  return res.data;
};

/** Money ▸ Reports: download the CA's month pack (month = 'YYYY-MM'). */
export const downloadMonthPack = async (month) => {
  const res = await apiClient.get('/finance/month-pack', { params: { month }, responseType: 'blob', suppressErrorToast: true });
  return res.data;
};

/** Money ▸ Daily check: does the day (IST 'YYYY-MM-DD') add up? Visits, bills, money, cash book. */
export const fetchDailyCheck = async (date) => {
  const res = await apiClient.get('/finance/daily-check', { params: { date }, suppressErrorToast: true });
  return res.data;
};
