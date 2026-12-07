import { useCallback, useEffect, useState } from 'react';
import apiClient from '../../api/apiClient';
import { t } from '../../i18n';
import { findDuplicateCandidates } from '../../db/repos/patientsRepo';
import { digits, bareName, lineFrom, patientBody, visitBody, rupees, testFor, needsLook } from './newVisitRules';
import { shareOffIn, notesWithoutShareOff } from '../../utils/shareOff';
import './frontDesk.css';

// Bookings a doctor (or a person who brings patients) sent from their own board.
// Nothing reaches the day's list until the desk accepts it here.
//   Accept               books it as sent, in one press, when nothing needs a decision.
//   Change, then accept  opens the New visit sheet already filled in.
//   Say no               asks for a reason; the sender is told.

export default function BookingsToCheck({ open, onClose, onChange, onBooked, onCount, serviceRegistry = [], referrers = [], doctors = [], today }) {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [tab, setTab] = useState('waiting');
  const [no, setNo] = useState(null);            // { id, reason }
  const [busy, setBusy] = useState('');
  const [said, setSaid] = useState({});          // request id -> a line shown on its card

  const load = useCallback(async () => {
    try {
      const res = await apiClient.get('/referrers/booking-requests', { params: { includeDecided: true }, suppressErrorToast: true });
      const list = Array.isArray(res?.data) ? res.data : [];
      setRows(list); setError('');
      onCount?.(list.filter((r) => r.status === 'PENDING').length);
    } catch (e) {
      setError(!e?.response ? t('bc.e.noServer') : t('bc.e.load'));
    } finally { setLoading(false); }
  }, [onCount]);
  useEffect(() => { if (!open) return undefined; const first = setTimeout(load, 0); return () => clearTimeout(first); }, [open, load]);
  useEffect(() => {
    if (!open) return undefined;
    const key = (e) => { if (e.key === 'Escape' && !busy) onClose(); };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [open, busy, onClose]);

  if (!open) return null;

  const accept = async (req) => {
    if (busy) return;
    setBusy(req.id); setSaid((s) => ({ ...s, [req.id]: '' }));
    try {
      const row = testFor(req, serviceRegistry);
      const ref = referrers.find((r) => (r.referrerId || r.id) === req.referrerId) || null;
      const person = ref?.isDoctor === false;
      const mobile = digits(req.mobile).slice(-10);
      const f = {
        mobile, name: String(req.patientName).trim(), age: digits(req.age).slice(0, 3), unit: 'Y',
        sex: ['Male', 'Female', 'Other'].includes(req.gender) ? req.gender : 'Female',
        lines: [lineFrom(row)], sender: req.referrerName ? (person ? 'person' : 'doctor') : 'self',
        senderName: req.referrerName || '', senderMobile: digits(req.referrerContact).slice(-10), slipDoctor: person ? ref.supportedByDoctor : '',
        date: req.preferredDate && req.preferredDate >= today ? req.preferredDate : today,
        village: '', block: '', district: '', address: '', source: '', priority: 'ROUTINE', doctor: doctors[0],
        notes: req.notes || '', requestId: req.id,
      };
      // Someone already on the books with this number or name: the desk decides, not the computer.
      const known = await findDuplicateCandidates({ name: f.name, mobile, limit: 20 }).catch(() => []);
      const same = known.filter((p) => (mobile && digits(p.mobile) === mobile) || bareName(p.fullName || p.name) === bareName(f.name));
      if (same.length) { setSaid((s) => ({ ...s, [req.id]: t('bc.cameBefore', { name: same[0].fullName || same[0].name }) })); return; }

      const made = await apiClient.post('/patients', patientBody(f, req.referrerId || null), { headers: { 'Idempotency-Key': `bc-p-${req.id}` }, suppressErrorToast: true });
      const patientId = made.data?.patientId;
      if (!patientId) throw new Error('no patient id');
      const res = await apiClient.post('/appointments', visitBody(f, patientId, ref), { headers: { 'Idempotency-Key': `bc-v-${req.id}` }, suppressErrorToast: true });
      onBooked?.({ appointmentId: res?.data?.appointmentId, arrived: false, wantedArrive: false, patientName: f.name, mobile, services: [], requestId: req.id, date: f.date, keepOpen: true });
      await load();
    } catch (e) {
      setSaid((s) => ({ ...s, [req.id]: e?.response?.data?.message || e?.response?.data?.error || (!e?.response ? t('bc.e.noServer') : t('bc.e.accept')) }));
    } finally { setBusy(''); }
  };

  const sayNo = async () => {
    if (!no || busy) return;
    setBusy(no.id);
    try {
      await apiClient.post(`/referrers/booking-requests/${no.id}/decline`, { reason: no.reason.trim() || null }, { suppressErrorToast: true });
      setNo(null); await load();
    } catch (e) {
      setSaid((s) => ({ ...s, [no.id]: e?.response?.data?.message || e?.response?.data?.error || t('bc.e.no') }));
    } finally { setBusy(''); }
  };

  const waiting = rows.filter((r) => r.status === 'PENDING');
  const decided = rows.filter((r) => r.status !== 'PENDING');
  const list = tab === 'waiting' ? waiting : decided;
  const when = (iso) => (iso ? new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true }) : '');
  const dayWord = (d) => (!d || d === today ? t('bc.forToday') : t('bc.forDay', { day: d.split('-').reverse().join('/') }));

  return (
    <div className="fd-veil" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <div className="fd fd-sheet" role="dialog" aria-modal="true" aria-labelledby="bc-title" data-testid="bc">
        <div className="fd-top">
          <h1 id="bc-title">{t('bc.title')}</h1>
          <button type="button" className="fd-link fd-quiet fd-new" onClick={onClose} data-testid="bc-close">{t('fd.closePanel')}</button>
        </div>
        <p className="fd-foot bc-lead">{t('bc.lead')}</p>
        <div className="fd-stages" role="group" aria-label={t('bc.title')}>
          <button type="button" aria-pressed={tab === 'waiting'} className={tab === 'waiting' ? 'is-on' : ''} onClick={() => setTab('waiting')} data-testid="bc-tab-waiting">{t('bc.waiting')} <i>{waiting.length}</i></button>
          <button type="button" aria-pressed={tab === 'decided'} className={tab === 'decided' ? 'is-on' : ''} onClick={() => setTab('decided')} data-testid="bc-tab-decided">{t('bc.decided')} <i>{decided.length}</i></button>
        </div>
        {error && <p className="fd-note" role="alert">{error}</p>}
        {loading ? <p className="fd-empty">{t('fd.loading')}</p>
          : !list.length ? <p className="fd-empty" data-testid="bc-empty">{tab === 'waiting' ? t('bc.none') : t('bc.noneDecided')}</p>
          : (
            <div className="bc-list">
              {list.map((r) => {
                const row = testFor(r, serviceRegistry);
                const why = r.status === 'PENDING' ? needsLook(r, serviceRegistry, referrers, doctors, today) : '';
                const test = [r.serviceName || r.modality, row ? rupees(row.amount) : ''].filter(Boolean).join(' ');
                const off = shareOffIn(r.notes);
                const plain = notesWithoutShareOff(r.notes);
                return (
                  <article className="bc-card" key={r.id} data-testid="bc-card">
                    <div className="bc-what">
                      <div className="bc-from">{t('bc.from', { name: r.referrerName || t('bc.someone') })}{r.createdAt ? `, ${when(r.createdAt)}` : ''}</div>
                      <div className="bc-name">{[r.patientName, r.age, r.gender ? String(r.gender).toLowerCase() : ''].filter(Boolean).join(', ')}</div>
                      <div>{[r.mobile || t('bc.noMobile'), test || t('bc.noTest'), dayWord(r.preferredDate)].join('. ')}.</div>
                      {row && Number(row.referralCutValue) > 0 && r.referrerName && <div className="fd-quiet fd-small">{t('bc.share', { amount: rupees(row.referralCutValue), name: r.referrerName })}</div>}
                      {off > 0 && <div className="bc-off" data-testid="bc-off">{t('bc.off', { name: r.referrerName || t('bc.someone'), amount: rupees(off) })}{row ? ` ${t('bc.offPays', { amount: rupees(Math.max(0, Number(row.amount) - off)) })}` : ''}</div>}
                      {plain && <div className="fd-quiet fd-small">{t('bc.note', { text: plain })}</div>}
                      {r.status === 'DECLINED' && <div className="fd-bad fd-small">{t('bc.saidNo')}{r.declineReason ? `: ${r.declineReason}` : ''}</div>}
                      {r.status === 'SCHEDULED' && <div className="fd-paid fd-small">{t('bc.accepted')}</div>}
                      {why && !said[r.id] && <div className="bc-why" data-testid="bc-why">{t(why)}</div>}
                      {said[r.id] && <div className="bc-why" role="alert" data-testid="bc-said">{said[r.id]}</div>}
                    </div>
                    {r.status === 'PENDING' && (no?.id === r.id ? (
                      <div className="bc-no">
                        <label className="fd-small" htmlFor={`bc-no-${r.id}`}>{t('bc.whyNo')}</label>
                        <input id={`bc-no-${r.id}`} className="fd-in" value={no.reason} onChange={(e) => setNo({ ...no, reason: e.target.value.slice(0, 200) })} data-testid="bc-no-reason" />
                        <div className="bc-acts">
                          <button type="button" className="fd-btn fd-btn-bad" disabled={!!busy || no.reason.trim().length < 3} onClick={sayNo} data-testid="bc-no-yes">{t('bc.sayNo')}</button>
                          <button type="button" className="fd-link fd-quiet" onClick={() => setNo(null)}>{t('bc.keep')}</button>
                        </div>
                      </div>
                    ) : (
                      <div className="bc-acts">
                        {!why && !said[r.id] && <button type="button" className="fd-btn fd-btn-go" disabled={!!busy} onClick={() => accept(r)} data-testid="bc-accept">{busy === r.id ? t('bc.accepting') : t('bc.accept')}</button>}
                        <button type="button" className={`fd-btn ${why || said[r.id] ? 'fd-btn-act' : 'fd-btn-line'}`} disabled={!!busy} onClick={() => onChange(r)} data-testid="bc-change">{why || said[r.id] ? t('bc.checkAccept') : t('bc.changeAccept')}</button>
                        <button type="button" className="fd-link fd-bad" disabled={!!busy} onClick={() => setNo({ id: r.id, reason: '' })} data-testid="bc-no">{t('bc.sayNo')}</button>
                      </div>
                    ))}
                  </article>
                );
              })}
            </div>
          )}
      </div>
    </div>
  );
}
