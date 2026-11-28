// CT Calculations talks to /api/v1/ct with its own session token (X-CT-Token),
// never the 1Rad staff token, so it works for people without a 1Rad account.
import axios from 'axios';
import { BASE_URL } from '../../api/apiClient';

const TOKEN_KEY = 'ct.session';
const DEVICE_KEY = 'ct.device';

// Storage can be missing or throw (private windows, blocked site data).
function read(key) { try { return window.localStorage.getItem(key); } catch { return null; } }
function write(key, value) {
  try {
    if (value == null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
  } catch { /* the session simply won't survive a reload */ }
}

export const ctSession = {
  get token() { return read(TOKEN_KEY); },
  set token(v) { write(TOKEN_KEY, v); },
  get deviceToken() { return read(DEVICE_KEY); },
  set deviceToken(v) { write(DEVICE_KEY, v); },
};

export const SIGNED_OUT_EVENT = 'ct:signed-out';
export const PERSON_NEEDED_EVENT = 'ct:person-needed';

const http = axios.create({ baseURL: `${BASE_URL}/ct`, timeout: 30000 });

http.interceptors.request.use((config) => {
  const t = ctSession.token;
  if (t) config.headers['X-CT-Token'] = t;
  return config;
});

http.interceptors.response.use(
  (res) => res,
  (err) => {
    const code = err?.response?.data?.errorCode;
    if (code === 'CT_SIGNED_OUT' || code === 'CT_DEVICE_BLOCKED') {
      ctSession.token = null;
      window.dispatchEvent(new CustomEvent(SIGNED_OUT_EVENT, { detail: { code, message: err.response.data.error } }));
    } else if (code === 'CT_PERSON_REQUIRED') {
      window.dispatchEvent(new CustomEvent(PERSON_NEEDED_EVENT));
    }
    return Promise.reject(err);
  },
);

/** The server's own words for what went wrong, or a plain fallback. */
export function errorText(err, fallback = 'Something went wrong. Please try again.') {
  if (!err?.response) return 'No connection to the server. Check the internet and try again.';
  return err.response.data?.error || fallback;
}

const data = (p) => p.then((r) => r.data?.data);

export const ctApi = {
  login: (loginId, password, remember) => data(http.post('/auth/login', { loginId, password, remember, deviceToken: ctSession.deviceToken })),
  setPerson: (body) => data(http.post('/auth/person', body)),
  me: () => data(http.get('/auth/me')),
  people: () => data(http.get('/auth/people')),
  logout: () => data(http.post('/auth/logout')),

  revenue: (date) => data(http.get('/revenue', { params: { date } })),
  addRevenue: (row) => data(http.post('/revenue', row)),
  addRevenueBulk: (date, rows) => data(http.post('/revenue/bulk', { date, rows })),
  updateRevenue: (id, row) => data(http.put(`/revenue/${id}`, row)),
  deleteRevenue: (id) => data(http.delete(`/revenue/${id}`)),
  restoreRevenue: (id) => data(http.post(`/revenue/${id}/restore`)),

  expenses: (date) => data(http.get('/expenses', { params: { date } })),
  addExpense: (row) => data(http.post('/expenses', row)),
  updateExpense: (id, row) => data(http.put(`/expenses/${id}`, row)),
  deleteExpense: (id) => data(http.delete(`/expenses/${id}`)),
  restoreExpense: (id) => data(http.post(`/expenses/${id}/restore`)),

  constants: (month) => data(http.get('/constant-costs', { params: { month } })),
  addConstant: (body) => data(http.post('/constant-costs', body)),
  updateConstant: (id, body) => data(http.put(`/constant-costs/${id}`, body)),
  stopConstant: (id, fromMonth) => data(http.delete(`/constant-costs/${id}`, { params: { fromMonth } })),
  payConstant: (id, body) => data(http.post(`/constant-costs/${id}/pay`, body)),

  revenueReport: (from, to) => data(http.get('/analytics/revenue', { params: { from, to } })),
  profitReport: (from, to) => data(http.get('/analytics/profit', { params: { from, to } })),
  exportUrlParams: (from, to) => ({ from, to }),
  exportExcel: (from, to) => http.get('/export', { params: { from, to }, responseType: 'blob' }),

  studies: () => data(http.get('/studies')),
  addStudy: (body) => data(http.post('/studies', body)),
  updateStudy: (id, body) => data(http.put(`/studies/${id}`, body)),
  suggestions: () => data(http.get('/suggestions')),
  calendar: (month) => data(http.get('/calendar', { params: { month } })),

  activity: (params) => data(http.get('/activity', { params })),
  devices: () => data(http.get('/devices')),
  renameDevice: (id, name) => data(http.put(`/devices/${id}`, { name })),
  blockDevice: (id) => data(http.post(`/devices/${id}/block`)),
  unblockDevice: (id) => data(http.post(`/devices/${id}/unblock`)),

  settings: () => data(http.get('/settings')),
  saveSettings: (body) => data(http.put('/settings', body)),
  changePassword: (current, next) => data(http.post('/settings/password', { current, next })),
};

/** A fresh id made in the browser, so a retried save can't add the same row twice. */
export function newId() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}
