import { useEffect, useMemo, useRef, useState } from 'react';
import apiClient from '../../api/apiClient';
import { t } from '../../i18n';
import { findDuplicateCandidates } from '../../db/repos/patientsRepo';
import { rankPatientDuplicates } from '../../utils/duplicateMatch';
import { parsePatientAge, formatPatientAge } from '../../utils/patientAge';
import PatientSourceSelect from '../PatientSourceSelect';
import {
  digits, bareName, findTests, lineFrom, sameLine, totalOf, shareOf, mostBooked, sendersOfKind, findSenders,
  visitProblems, patientBody, visitBody, sameVisitToday, addDays, rupees, testFor,
} from './newVisitRules';
import './newVisit.css';

// New visit: one screen, top to bottom, for the person at the front desk.
// It sends exactly what the old three-step form sent, so the server sees no difference.

const KINDS = ['ULTRASOUND', 'X-RAY', 'CT', 'MRI', 'ECG', 'OTHER'];
const blank = (date, doctor) => ({
  mobile: '', name: '', age: '', unit: 'Y', sex: 'Female',
  lines: [], sender: 'self', senderName: '', senderMobile: '', slipDoctor: '',
  date, village: '', block: '', district: '', address: '', source: '',
  priority: 'ROUTINE', doctor: doctor || '', notes: '', requestId: null,
});

function startFrom(request, today, startDate, doctor, registry, referrers) {
  const start = blank(startDate || today, doctor);
  if (!request) return start;
  const row = testFor(request, registry);
  const ref = (referrers || []).find((r) => (r.referrerId || r.id) === request.referrerId);
  const person = ref?.isDoctor === false;
  return {
    ...start,
    name: request.patientName || '', mobile: digits(request.mobile).slice(-10), age: String(request.age || '').replace(/\D/g, ''),
    sex: ['Male', 'Female', 'Other'].includes(request.gender) ? request.gender : 'Female',
    lines: row ? [lineFrom(row)] : [],
    sender: request.referrerName ? (person ? 'person' : 'doctor') : 'self', slipDoctor: person ? (ref.supportedByDoctor || '') : '', senderName: request.referrerName || '', senderMobile: digits(request.referrerContact).slice(-10),
    date: request.preferredDate && request.preferredDate >= today ? request.preferredDate : start.date,
    notes: [!row && request.serviceName ? `Requested: ${request.serviceName}` : '', request.notes].filter(Boolean).join(' — '),
    requestId: request.id,
  };
}

// Shown only while open, so every opening starts from an empty sheet.
export default function NewVisitSheet({ open, ...rest }) {
  if (!open) return null;
  return <Sheet {...rest} />;
}

function Sheet({
  onClose, onBooked, onOldForm,
  doctors = [], referrers: givenReferrers = [], serviceRegistry = [], usage = [], visits = [],
  isOnline = true, today, startDate, request = null,
}) {
  const [f0, setF] = useState(() => startFrom(request, today, startDate, doctors[0], serviceRegistry, givenReferrers));
  const [patient, setPatient] = useState(null);          // someone who came before, once chosen
  const [lookup, setLookup] = useState({ key: '', list: [] });
  const [notThem, setNotThem] = useState('');             // the number and name the desk said "someone else" to
  const [senderId, setSenderId] = useState(request?.referrerId || null);
  const [fetched, setFetched] = useState(null);
  const [testQ, setTestQ] = useState('');
  const [at, setAt] = useState(0);
  const [own, setOwn] = useState(null);                   // a test that is not on the price list
  const [more, setMore] = useState(false);
  const [dayOther, setDayOther] = useState(() => f0.date !== today && f0.date !== addDays(today, 1));
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [leaving, setLeaving] = useState(false);
  const made = useRef({ patientId: null, patientKey: null, visitKey: null });
  const firstBox = useRef(null);
  const testBox = useRef(null);

  // The reporting doctor is the first on the list until someone chooses another.
  const f = useMemo(() => (f0.doctor || !doctors[0] ? f0 : { ...f0, doctor: doctors[0] }), [f0, doctors]);
  const referrers = fetched || givenReferrers;
  const set = (patch) => setF((prev) => ({ ...prev, ...patch }));

  useEffect(() => {
    const focus = setTimeout(() => firstBox.current?.focus(), 30);
    let alive = true;
    apiClient.get('/referrers', { params: { search: '' }, suppressErrorToast: true })
      .then((res) => { if (alive && Array.isArray(res.data)) setFetched(res.data); })
      .catch(() => {});
    return () => { alive = false; clearTimeout(focus); };
  }, []);

  // Someone who came before: looked up on this computer's own copy, by number first.
  const mob = digits(f.mobile);
  const typedName = f.name.trim();
  const lookKey = !patient && (mob.length === 10 || typedName.length >= 3) ? `${mob.length === 10 ? mob : ''}|${typedName.toLowerCase()}` : '';
  useEffect(() => {
    if (!lookKey) return undefined;
    let stop = false;
    const wait = setTimeout(async () => {
      let list = [];
      try {
        const found = await findDuplicateCandidates({ name: typedName, mobile: mob.length === 10 ? mob : '', limit: 60 });
        const byNumber = mob.length === 10 ? found.filter((p) => digits(p.mobile) === mob) : [];
        const byName = typedName.length >= 3
          ? rankPatientDuplicates({ name: typedName, mobile: mob, age: f.age, gender: f.sex }, found).filter((r) => r.tier !== 'family').map((r) => r.patient)
          : [];
        const seen = new Set();
        list = [...byNumber, ...byName].filter((p) => { const id = p.id || p.patientId; if (seen.has(id)) return false; seen.add(id); return true; }).slice(0, 4);
      } catch { list = []; }
      if (!stop) setLookup({ key: lookKey, list });
    }, 250);
    return () => { stop = true; clearTimeout(wait); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lookKey, f.age, f.sex]);
  const matches = lookKey && lookup.key === lookKey ? lookup.list : [];

  const dirty = !!(f.mobile || f.name || f.age || f.lines.length);
  const askClose = () => { if (busy) return; if (dirty) setLeaving(true); else onClose(); };
  useEffect(() => {
    const key = (e) => { if (e.key === 'Escape') { e.preventDefault(); if (leaving) setLeaving(false); else askClose(); } };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });

  const picks = useMemo(() => mostBooked(serviceRegistry, usage.length ? usage : visits, 4), [serviceRegistry, usage, visits]);
  const shownPicks = picks.length ? picks : serviceRegistry.slice(0, 4);
  const found = useMemo(() => findTests(serviceRegistry, testQ).filter((r) => !f.lines.some((l) => sameLine(l, lineFrom(r)))), [serviceRegistry, testQ, f.lines]);
  const wantDoctor = f.sender === 'doctor';
  const often = useMemo(() => (f.sender === 'self' ? [] : sendersOfKind(referrers, usage.length ? usage : visits, wantDoctor, 3)), [referrers, usage, visits, f.sender, wantDoctor]);
  const pickedSender = useMemo(() => referrers.find((r) => (r.referrerId || r.id) === senderId) || null, [referrers, senderId]);
  const senderHits = useMemo(() => (senderId || f.sender === 'self' ? [] : findSenders(referrers, f.senderName, wantDoctor)), [referrers, f.senderName, senderId, f.sender, wantDoctor]);
  const slipHits = useMemo(() => {
    if (f.sender !== 'person') return [];
    const q = bareName(f.slipDoctor);
    const list = referrers.filter((r) => r.isDoctor !== false && r.name);
    if (q.length < 2) return [];
    return list.filter((r) => bareName(r.name).includes(q) && bareName(r.name) !== q).slice(0, 4);
  }, [referrers, f.sender, f.slipDoctor]);

  const problems = visitProblems({ ...f, today });
  const bad = (key) => (tried && problems[key] ? t(problems[key][0], problems[key][1]) : '');
  const total = totalOf(f.lines);
  const share = shareOf(f.lines);

  const choosePatient = (p) => {
    const a = parsePatientAge(p.age);
    setPatient(p);
    set({
      name: p.fullName || p.name || '', mobile: digits(p.mobile).slice(-10), age: String(a.value || ''), unit: a.unit || 'Y',
      sex: p.gender || 'Female', village: p.village || '', block: p.block || '', district: p.district || '',
      address: p.address || '', source: p.sourceOfInfo || '',
    });
    setTimeout(() => testBox.current?.focus(), 30);
  };
  const dropPatient = () => { setPatient(null); setNotThem(`${mob.length === 10 ? mob : ''}|${typedName.toLowerCase()}`); };
  const showMatches = matches.length > 0 && notThem !== lookKey;

  const addLine = (row) => {
    const line = lineFrom(row);
    if (!line.serviceName) return;
    setF((prev) => (prev.lines.some((l) => sameLine(l, line)) ? prev : { ...prev, lines: [...prev.lines, line] }));
    setTestQ(''); setAt(0); setOwn(null);
    testBox.current?.focus();
  };
  const removeLine = (line) => setF((prev) => ({ ...prev, lines: prev.lines.filter((l) => !sameLine(l, line)) }));
  const testKeys = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setAt((i) => Math.min(i + 1, Math.max(found.length - 1, 0))); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setAt((i) => Math.max(i - 1, 0)); }
    else if (e.key === 'Enter') { e.preventDefault(); if (found[at]) addLine(found[at]); }
    else if (e.key === 'Backspace' && !testQ && f.lines.length) removeLine(f.lines[f.lines.length - 1]);
  };

  const chooseSenderKind = (kind) => { set({ sender: kind, senderName: '', senderMobile: '', slipDoctor: '' }); setSenderId(null); };
  const chooseSender = (r) => {
    setSenderId(r.referrerId || r.id);
    set({ senderName: r.name, senderMobile: '', slipDoctor: f.sender === 'person' ? (r.supportedByDoctor || f.slipDoctor || '') : '' });
  };
  const typeSender = (v) => { setSenderId(null); set({ senderName: v }); };
  const newSender = !senderId && f.sender !== 'self' && f.senderName.trim().length >= 2
    && !referrers.some((r) => bareName(r.name) === bareName(f.senderName) && (wantDoctor ? r.isDoctor !== false : r.isDoctor === false));

  const day = dayOther ? 'other' : f.date === today ? 'today' : f.date === addDays(today, 1) ? 'tomorrow' : 'other';
  const setDay = (d) => {
    if (d === 'other') { setDayOther(true); return; }
    setDayOther(false); set({ date: d === 'today' ? today : addDays(today, 1) });
  };
  const canArrive = f.date === today;

  const reason = (err, fallback) => err?.response?.data?.message || err?.response?.data?.error
    || (typeof err?.response?.data === 'string' ? err.response.data : '') || fallback;

  const book = async (arrive) => {
    if (busy) return;
    setTried(true); setError('');
    const stop = visitProblems({ ...f, today });
    if (Object.keys(stop).length) {
      if (stop.doctor || stop.date) setMore(true);
      const first = ['mobile', 'name', 'age', 'tests', 'sender', 'slip', 'senderMobile', 'date', 'doctor'].find((k) => stop[k]);
      setTimeout(() => document.querySelector(`[data-nv="${first}"]`)?.focus(), 20);
      return;
    }
    if (!isOnline) { setError(t('nv.e.offline')); return; }
    const twin = sameVisitToday(visits, f);
    if (twin) { setError(t('nv.e.twin', { token: twin.tokenNo || twin.dailyTokenNumber || twin.displayId || twin.id || '' })); return; }

    setBusy(arrive ? 'here' : 'later');
    try {
      // 1. A sender typed for the first time goes on the senders list.
      let refId = senderId;
      let picked = pickedSender;
      if (f.sender !== 'self' && !refId) {
        const same = referrers.find((r) => bareName(r.name) === bareName(f.senderName) && (wantDoctor ? r.isDoctor !== false : r.isDoctor === false));
        if (same) { refId = same.referrerId || same.id; picked = same; }
        else {
          try {
            const res = await apiClient.post('/referrers', { name: f.senderName.trim(), contact: digits(f.senderMobile), address: '' });
            refId = res.data?.referrerId || res.data?.id || null;
            if (refId) setSenderId(refId);
          } catch { /* the visit still carries the name as typed */ }
        }
      }

      // 2. The patient: new, or the one who came before with anything corrected.
      let patientId = patient ? (patient.id || patient.patientId) : made.current.patientId;
      const body = patientBody(f, f.sender === 'self' ? null : refId);
      if (!patientId) {
        made.current.patientKey = made.current.patientKey || crypto.randomUUID();
        const res = await apiClient.post('/patients', body, { headers: { 'Idempotency-Key': made.current.patientKey } });
        patientId = res.data?.patientId;
        if (!patientId) throw new Error('no patient id');
        made.current.patientId = patientId;
      } else if (patient) {
        apiClient.put(`/patients/${patientId}`, { patientId, ...body, referrerId: body.referrerId || patient.referrerId || null }, { suppressErrorToast: true }).catch(() => {});
      }

      // 3. The visit.
      made.current.visitKey = made.current.visitKey || crypto.randomUUID();
      const res = await apiClient.post('/appointments', visitBody(f, patientId, picked), { headers: { 'Idempotency-Key': made.current.visitKey } });
      const appointmentId = res?.data?.appointmentId;

      // 4. Patient is here: mark arrived, which gives the token and makes the bill.
      let token = null;
      let arrived = false;
      if (arrive && appointmentId) {
        try {
          const st = await apiClient.patch(`/appointments/${appointmentId}/status`, '"confirmed"', { headers: { 'Content-Type': 'application/json' } });
          if (!st.data?.notAllowed) { arrived = true; token = st.data?.dailyTokenNumber ?? null; }
        } catch { /* booked; the desk can press Arrived on the list */ }
      }
      onBooked({
        appointmentId, arrived, wantedArrive: arrive, token, patientName: f.name.trim(), mobile: digits(f.mobile),
        services: f.lines.map((l) => ({ modality: l.modality, serviceName: l.serviceName })), requestId: f.requestId, date: f.date,
      });
    } catch (err) {
      if (!err.response) setError(t('nv.e.noServer'));
      else setError(reason(err, t('nv.e.failed')));
      if (err?.response?.status === 409) made.current.visitKey = null;
    } finally {
      setBusy('');
    }
  };

  const seg = (value, current, onPick, label, testid) => (
    <button type="button" key={value} className={`nv-seg-b${current === value ? ' is-on' : ''}`} aria-pressed={current === value}
      onClick={() => onPick(value)} data-testid={testid}>{label}</button>
  );

  const senderLabel = f.sender === 'self' ? '' : (f.senderName.trim() || (wantDoctor ? t('nv.theDoctor') : t('nv.thePerson')));
  const printed = f.sender === 'self' ? 'Self' : f.sender === 'doctor' ? (f.senderName.trim() || '…') : (f.slipDoctor.trim() || '…');

  return (
    <div className="nv-veil" onMouseDown={(e) => { if (e.target === e.currentTarget) askClose(); }}>
      <div className="nv-sheet" role="dialog" aria-modal="true" aria-labelledby="nv-title" data-testid="nv-sheet">
        <div className="nv-form">
          <div className="nv-top">
            <h2 id="nv-title">{t('nv.title')}</h2>
            <button type="button" className="nv-x" onClick={askClose} data-testid="nv-close">{t('nv.close')}</button>
          </div>
          {f.requestId && <p className="nv-note">{t('nv.fromRequest')}</p>}

          <label className="nv-label" htmlFor="nv-mobile">{t('nv.mobile')} <span className="nv-opt">{t('nv.mobileOpt')}</span></label>
          <input id="nv-mobile" ref={firstBox} data-nv="mobile" data-testid="nv-mobile" className={`nv-in nv-in-mobile${bad('mobile') ? ' is-bad' : ''}`}
            inputMode="numeric" autoComplete="off" maxLength={10} value={f.mobile} disabled={!!patient}
            onChange={(e) => set({ mobile: digits(e.target.value).slice(0, 10) })} />
          {bad('mobile') && <p className="nv-bad" data-testid="nv-mobile-msg">{bad('mobile')}</p>}

          {showMatches && (
            <div className="nv-found" data-testid="nv-found">
              <p className="nv-found-h">{digits(f.mobile).length === 10 ? t('nv.cameBefore') : t('nv.maybeBefore')}</p>
              {matches.map((p) => (
                <div className="nv-found-row" key={p.id || p.patientId}>
                  <span><b>{p.fullName || p.name}</b>, {formatPatientAge(p.age)}, {p.gender}{p.village ? `, ${p.village}` : ''}{digits(f.mobile).length !== 10 && p.mobile ? `, ${p.mobile}` : ''}</span>
                  <button type="button" className="nv-link" onClick={() => choosePatient(p)} data-testid="nv-this">{t('nv.thisIsThem')}</button>
                </div>
              ))}
              <button type="button" className="nv-link nv-link-quiet" onClick={() => setNotThem(lookKey)} data-testid="nv-else">{t('nv.someoneElse')}</button>
            </div>
          )}
          {patient && (
            <p className="nv-found nv-found-one" data-testid="nv-returning">
              <span>{t('nv.returning', { id: patient.patientIdentifier || '' })}</span>
              <button type="button" className="nv-link" onClick={dropPatient} data-testid="nv-notthem">{t('nv.notThem')}</button>
            </p>
          )}

          <div className="nv-row nv-row-who">
            <div>
              <label className="nv-label" htmlFor="nv-name">{t('nv.name')}</label>
              <input id="nv-name" data-nv="name" data-testid="nv-name" className={`nv-in${bad('name') ? ' is-bad' : ''}`} autoComplete="off"
                value={f.name} onChange={(e) => set({ name: e.target.value })} />
              {bad('name') && <p className="nv-bad">{bad('name')}</p>}
            </div>
            <div>
              <label className="nv-label" htmlFor="nv-age">{t('nv.age')}</label>
              <div className="nv-age">
                <input id="nv-age" data-nv="age" data-testid="nv-age" className={`nv-in${bad('age') ? ' is-bad' : ''}`} inputMode="numeric" maxLength={3}
                  value={f.age} onChange={(e) => set({ age: digits(e.target.value).slice(0, 3) })} />
                <select className="nv-in nv-unit" value={f.unit} onChange={(e) => set({ unit: e.target.value })} aria-label={t('nv.ageUnit')} data-testid="nv-unit">
                  <option value="Y">{t('nv.years')}</option><option value="M">{t('nv.months')}</option><option value="D">{t('nv.days')}</option>
                </select>
              </div>
              {bad('age') && <p className="nv-bad">{bad('age')}</p>}
            </div>
            <div>
              <span className="nv-label">{t('nv.sex')}</span>
              <div className="nv-seg">
                {seg('Female', f.sex, (v) => set({ sex: v }), t('nv.female'), 'nv-sex-f')}
                {seg('Male', f.sex, (v) => set({ sex: v }), t('nv.male'), 'nv-sex-m')}
                {seg('Other', f.sex, (v) => set({ sex: v }), t('nv.other'), 'nv-sex-o')}
              </div>
            </div>
          </div>

          <label className="nv-label" htmlFor="nv-test">{t('nv.tests')}</label>
          <div className="nv-combo">
            <input id="nv-test" ref={testBox} data-nv="tests" data-testid="nv-test" className={`nv-in${bad('tests') ? ' is-bad' : ''}`} autoComplete="off"
              placeholder={t('nv.testsHint')} value={testQ} onChange={(e) => { setTestQ(e.target.value); setAt(0); }} onKeyDown={testKeys}
              role="combobox" aria-expanded={!!testQ} aria-controls="nv-test-list" />
            {testQ.trim() && (
              <ul className="nv-list" id="nv-test-list" role="listbox">
                {found.map((r, i) => (
                  <li key={`${r.modality}|${r.serviceName}`} role="option" aria-selected={i === at} className={i === at ? 'is-at' : ''}
                    onMouseEnter={() => setAt(i)} onMouseDown={(e) => { e.preventDefault(); addLine(r); }} data-testid="nv-test-hit">
                    <span>{r.serviceName} <small>{r.modality}</small></span><b>{rupees(r.amount)}</b>
                  </li>
                ))}
                <li className="nv-list-own" onMouseDown={(e) => { e.preventDefault(); setOwn({ serviceName: testQ.trim(), modality: KINDS[0], amount: '' }); setTestQ(''); }} data-testid="nv-own">
                  {found.length ? t('nv.ownAlso', { name: testQ.trim() }) : t('nv.ownNone', { name: testQ.trim() })}
                </li>
              </ul>
            )}
          </div>
          {bad('tests') && <p className="nv-bad" data-testid="nv-tests-msg">{bad('tests')}</p>}
          {own && (
            <div className="nv-own" data-testid="nv-own-row">
              <input className="nv-in" value={own.serviceName} onChange={(e) => setOwn({ ...own, serviceName: e.target.value })} aria-label={t('nv.ownName')} />
              <select className="nv-in" value={own.modality} onChange={(e) => setOwn({ ...own, modality: e.target.value })} aria-label={t('nv.ownKind')}>
                {[...new Set([...serviceRegistry.map((r) => String(r.modality || '').toUpperCase()).filter(Boolean), ...KINDS])].map((k) => <option key={k} value={k}>{k}</option>)}
              </select>
              <input className="nv-in" inputMode="numeric" placeholder={t('nv.ownPrice')} value={own.amount} data-testid="nv-own-price"
                onChange={(e) => setOwn({ ...own, amount: digits(e.target.value).slice(0, 7) })} aria-label={t('nv.ownPrice')} />
              <button type="button" className="nv-btn nv-btn-small" disabled={!own.serviceName.trim() || own.amount === ''} onClick={() => addLine(own)} data-testid="nv-own-add">{t('nv.add')}</button>
              <button type="button" className="nv-link nv-link-quiet" onClick={() => setOwn(null)}>{t('nv.cancel')}</button>
            </div>
          )}
          {!testQ.trim() && !own && shownPicks.length > 0 && (
            <div className="nv-picks">
              <span className="nv-picks-h">{t('nv.often')}</span>
              {shownPicks.map((r) => {
                const on = f.lines.some((l) => sameLine(l, lineFrom(r)));
                return (
                  <button type="button" key={`${r.modality}|${r.serviceName}`} className={`nv-pick${on ? ' is-on' : ''}`} aria-pressed={on}
                    onClick={() => (on ? removeLine(lineFrom(r)) : addLine(r))} data-testid="nv-pick">
                    {r.serviceName} <span>{rupees(r.amount)}</span>
                  </button>
                );
              })}
            </div>
          )}

          <span className="nv-label" id="nv-sent">{t('nv.whoSent')}</span>
          <div className="nv-seg nv-seg-3" role="group" aria-labelledby="nv-sent">
            {seg('self', f.sender, chooseSenderKind, t('nv.self'), 'nv-self')}
            {seg('doctor', f.sender, chooseSenderKind, t('nv.byDoctor'), 'nv-doctor')}
            {seg('person', f.sender, chooseSenderKind, t('nv.byPerson'), 'nv-person')}
          </div>

          {f.sender !== 'self' && (
            <div className="nv-sender">
              <label className="nv-label nv-label-in" htmlFor="nv-sender">{wantDoctor ? t('nv.whichDoctor') : t('nv.whoBrought')}</label>
              <div className="nv-combo">
                <input id="nv-sender" data-nv="sender" data-testid="nv-sender" className={`nv-in${bad('sender') ? ' is-bad' : ''}`} autoComplete="off"
                  value={f.senderName} onChange={(e) => typeSender(e.target.value)} placeholder={wantDoctor ? t('nv.doctorHint') : t('nv.personHint')} />
                {senderHits.length > 0 && (
                  <ul className="nv-list">
                    {senderHits.map((r) => (
                      <li key={r.referrerId || r.id} onMouseDown={(e) => { e.preventDefault(); chooseSender(r); }} data-testid="nv-sender-hit">
                        <span>{r.name}{r.contact ? <small> {r.contact}</small> : null}</span>
                        {!wantDoctor && r.supportedByDoctor ? <small>{t('nv.through', { name: r.supportedByDoctor })}</small> : null}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              {bad('sender') && <p className="nv-bad" data-testid="nv-sender-msg">{bad('sender')}</p>}
              {!f.senderName && often.length > 0 && (
                <div className="nv-picks">
                  {often.map((r) => (
                    <button type="button" key={r.referrerId || r.id} className="nv-pick" onClick={() => chooseSender(r)} data-testid="nv-often">{r.name}</button>
                  ))}
                </div>
              )}
              {newSender && (
                <div className="nv-newsender" data-testid="nv-newsender">
                  <p className="nv-hint">{wantDoctor ? t('nv.newDoctor') : t('nv.newPerson')}</p>
                  <input data-nv="senderMobile" data-testid="nv-sender-mobile" className={`nv-in nv-in-mobile${bad('senderMobile') ? ' is-bad' : ''}`} inputMode="numeric" maxLength={10}
                    placeholder={t('nv.senderMobile')} aria-label={t('nv.senderMobile')} value={f.senderMobile} onChange={(e) => set({ senderMobile: digits(e.target.value).slice(0, 10) })} />
                  {bad('senderMobile') && <p className="nv-bad">{bad('senderMobile')}</p>}
                </div>
              )}

              {f.sender === 'person' && (
                <>
                  <label className="nv-label nv-label-in" htmlFor="nv-slip">{t('nv.whoseSlip')}</label>
                  <div className="nv-combo">
                    <input id="nv-slip" data-nv="slip" data-testid="nv-slip" className={`nv-in${bad('slip') ? ' is-bad' : ''}`} autoComplete="off"
                      value={f.slipDoctor} onChange={(e) => set({ slipDoctor: e.target.value })} placeholder={t('nv.doctorHint')} />
                    {slipHits.length > 0 && (
                      <ul className="nv-list">
                        {slipHits.map((r) => (
                          <li key={r.referrerId || r.id} onMouseDown={(e) => { e.preventDefault(); set({ slipDoctor: r.name }); }}><span>{r.name}</span></li>
                        ))}
                      </ul>
                    )}
                  </div>
                  {bad('slip') ? <p className="nv-bad" data-testid="nv-slip-msg">{bad('slip')}</p>
                    : pickedSender?.supportedByDoctor && bareName(pickedSender.supportedByDoctor) === bareName(f.slipDoctor)
                      ? <p className="nv-hint">{t('nv.slipUsual', { name: pickedSender.name })}</p> : null}
                </>
              )}
            </div>
          )}

          <span className="nv-label" id="nv-day">{t('nv.day')}</span>
          <div className="nv-dayrow">
            <div className="nv-seg nv-seg-day" role="group" aria-labelledby="nv-day">
              {seg('today', day, setDay, t('nv.today'), 'nv-today')}
              {seg('tomorrow', day, setDay, t('nv.tomorrow'), 'nv-tomorrow')}
              {seg('other', day, setDay, t('nv.otherDay'), 'nv-otherday')}
            </div>
            {day === 'other' && (
              <input type="date" data-nv="date" data-testid="nv-date" className={`nv-in nv-date${bad('date') ? ' is-bad' : ''}`} min={today} value={f.date}
                onChange={(e) => set({ date: e.target.value })} aria-label={t('nv.day')} />
            )}
          </div>
          {bad('date') && <p className="nv-bad">{bad('date')}</p>}

          <button type="button" className="nv-link nv-more-b" onClick={() => setMore((m) => !m)} aria-expanded={more} data-testid="nv-more">
            {more ? t('nv.less') : t('nv.more')}
          </button>
          {more && (
            <div className="nv-more" data-testid="nv-more-box">
              <span className="nv-label">{t('nv.hurry')}</span>
              <div className="nv-seg nv-seg-3">
                {seg('ROUTINE', f.priority, (v) => set({ priority: v }), t('nv.normal'), 'nv-routine')}
                {seg('URGENT', f.priority, (v) => set({ priority: v }), t('nv.urgent'), 'nv-urgent')}
                {seg('STAT', f.priority, (v) => set({ priority: v }), t('nv.emergency'), 'nv-stat')}
              </div>
              <div className="nv-row nv-row-2">
                <div>
                  <label className="nv-label" htmlFor="nv-doc">{t('nv.reportDoctor')}</label>
                  <select id="nv-doc" data-nv="doctor" data-testid="nv-doc" className={`nv-in${bad('doctor') ? ' is-bad' : ''}`} value={f.doctor} onChange={(e) => set({ doctor: e.target.value })}>
                    {!f.doctor && <option value="">{t('nv.choose')}</option>}
                    {doctors.map((d) => <option key={d} value={d}>{d}</option>)}
                  </select>
                  {bad('doctor') && <p className="nv-bad">{bad('doctor')}</p>}
                </div>
                <div>
                  <span className="nv-label">{t('nv.heard')}</span>
                  <PatientSourceSelect variant="field" value={f.source} onChange={(v) => set({ source: v })} />
                </div>
              </div>
              <div className="nv-row nv-row-3">
                <div><label className="nv-label" htmlFor="nv-village">{t('nv.village')}</label><input id="nv-village" className="nv-in" value={f.village} onChange={(e) => set({ village: e.target.value })} data-testid="nv-village" /></div>
                <div><label className="nv-label" htmlFor="nv-block">{t('nv.block')}</label><input id="nv-block" className="nv-in" value={f.block} onChange={(e) => set({ block: e.target.value })} /></div>
                <div><label className="nv-label" htmlFor="nv-district">{t('nv.district')}</label><input id="nv-district" className="nv-in" value={f.district} onChange={(e) => set({ district: e.target.value })} /></div>
              </div>
              <label className="nv-label" htmlFor="nv-address">{t('nv.address')}</label>
              <input id="nv-address" className="nv-in" value={f.address} onChange={(e) => set({ address: e.target.value })} />
              <label className="nv-label" htmlFor="nv-notes">{t('nv.note')}</label>
              <textarea id="nv-notes" className="nv-in nv-area" rows={2} value={f.notes} onChange={(e) => set({ notes: e.target.value })} data-testid="nv-notes" />
              {onOldForm && <button type="button" className="nv-link nv-link-quiet nv-old" onClick={onOldForm} data-testid="nv-old">{t('nv.oldForm')}</button>}
            </div>
          )}
        </div>

        <aside className="nv-side" aria-label={t('nv.thisVisit')}>
          <p className="nv-side-h">{t('nv.thisVisit')}</p>
          <p className="nv-side-who" data-testid="nv-who">
            {f.name.trim() ? <b>{f.name.trim()}</b> : <span className="nv-quiet">{t('nv.noName')}</span>}
            {f.age ? `, ${formatPatientAge(`${f.age}${f.unit}`)}` : ''}{f.name.trim() ? `, ${t(f.sex === 'Male' ? 'nv.male' : f.sex === 'Other' ? 'nv.other' : 'nv.female')}` : ''}
          </p>
          {f.lines.length === 0 ? <p className="nv-quiet nv-empty">{t('nv.noTests')}</p> : (
            <ul className="nv-lines" data-testid="nv-lines">
              {f.lines.map((l) => (
                <li key={`${l.modality}|${l.serviceName}`}>
                  <span>{l.serviceName}</span><b>{rupees(l.amount)}</b>
                  <button type="button" className="nv-remove" onClick={() => removeLine(l)} aria-label={t('nv.remove', { name: l.serviceName })} data-testid="nv-remove">{t('nv.removeShort')}</button>
                </li>
              ))}
            </ul>
          )}

          <div className="nv-share" data-testid="nv-share">
            <div><span>{t('nv.share')}</span><b>{f.sender === 'self' || !share ? t('nv.shareNone') : t('nv.shareTo', { amount: rupees(share), name: senderLabel })}</b></div>
            {f.sender === 'person' && <p>{t('nv.shareNotDoctor')}</p>}
            <p>{t('nv.printed', { name: printed })}</p>
          </div>

          <div className="nv-foot">
            <div className="nv-total"><span>{t('nv.total')}</span><b data-testid="nv-total">{rupees(total)}</b></div>
            {f.priority !== 'ROUTINE' && <p className="nv-flag">{f.priority === 'STAT' ? t('nv.emergency') : t('nv.urgent')}</p>}
            {error && <p className="nv-error" role="alert" data-testid="nv-error">{error}</p>}
            {tried && Object.keys(problems).length > 0 && !error && <p className="nv-error" role="alert" data-testid="nv-fix">{t('nv.fix')}</p>}
            {!isOnline && <p className="nv-error" data-testid="nv-offline">{t('nv.e.offline')}</p>}
            {leaving ? (
              <div className="nv-leave" data-testid="nv-leave">
                <p>{t('nv.leaveAsk')}</p>
                <button type="button" className="nv-btn nv-btn-line" onClick={() => setLeaving(false)} data-testid="nv-stay">{t('nv.stay')}</button>
                <button type="button" className="nv-btn nv-btn-bad" onClick={onClose} data-testid="nv-leave-yes">{t('nv.leaveYes')}</button>
              </div>
            ) : (
              <>
                {canArrive && (
                  <button type="button" className="nv-btn nv-btn-go" disabled={!!busy} onClick={() => book(true)} data-testid="nv-here">
                    {busy === 'here' ? t('nv.booking') : t('nv.bookHere')}
                  </button>
                )}
                <button type="button" className={`nv-btn ${canArrive ? 'nv-btn-line' : 'nv-btn-go'}`} disabled={!!busy} onClick={() => book(false)} data-testid="nv-later">
                  {busy === 'later' ? t('nv.booking') : canArrive ? t('nv.bookLater') : t('nv.bookFor', { day: day === 'tomorrow' ? t('nv.tomorrow').toLowerCase() : f.date.split('-').reverse().join('/') })}
                </button>
                {canArrive && <p className="nv-foot-hint">{t('nv.hereHint')}</p>}
              </>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
