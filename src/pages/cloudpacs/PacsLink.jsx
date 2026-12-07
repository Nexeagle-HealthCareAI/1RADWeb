import React, { useEffect, useMemo, useState } from 'react';
import apiClient from '../../api/apiClient';
import useEscape from '../../hooks/useEscape';
import { C, FONT } from '../../components/saral/tokens';
import { MOD, modKey, isReady, isFailed, noPatient, stageOf, titleCase, istDay, fmtArrived, fmtBytes } from './studyText';

/**
 * "Whose are they?" — the screen after choosing files, built to the
 * "5 · Upload pictures and say whose they are" design. The same screen serves
 * Link / Move from the board.
 *
 * Pictures upload in the background while the person answers one question:
 *   visits + pictures → pick the patient, then any of that patient's visits, or no visit
 *   Cloud PACS only   → pick the patient (or add a new one from the pictures), or no patient yet
 *
 * `items` are the things to place: { key, studyId, fileName?, size? }. The live
 * study rows and upload progress are looked up by id so the left card fills in
 * as the server reads the pictures.
 */

const PRE_SCAN = new Set(['BOOKED', 'SCHEDULED', 'CONFIRMED', 'ARRIVED', 'CHECKED_IN', 'WAITING', 'IN_PROGRESS', 'SCANNING']);

const listOf = (res) => (Array.isArray(res?.data) ? res.data : (res?.data?.items || res?.data?.data?.items || res?.data?.data || []));
const pick = (o, ...keys) => { for (const k of keys) { if (o?.[k] != null && o[k] !== '') return o[k]; } return null; };
const patientOf = (p) => ({
  id: pick(p, 'patientId', 'PatientId'),
  name: pick(p, 'fullName', 'FullName', 'patientName') || 'Unnamed',
  code: pick(p, 'patientIdentifier', 'PatientIdentifier'),
  age: pick(p, 'age', 'Age'), sex: pick(p, 'gender', 'Gender'), mobile: pick(p, 'mobile', 'Mobile'),
});
const sexLetter = (g) => { const s = String(g || '').trim().toUpperCase(); return s.startsWith('F') ? 'F' : s.startsWith('M') ? 'M' : ''; };
const who = (p) => [titleCase(p.name), [p.age, sexLetter(p.sex)].filter(Boolean).join(' ')].filter(Boolean).join(' · ');

const tagStyle = (ink, bg) => ({ flex: 'none', fontSize: 12, fontWeight: 600, borderRadius: 999, padding: '4px 10px', color: ink, background: bg, whiteSpace: 'nowrap' });
const TAG = { best: ['#166534', '#DCFCE7'], grey: ['#4B5563', '#F3F4F6'], blue: ['#0F52BA', '#EDF3FC'], orange: ['#9A3412', '#FFEDD5'] };

function Choice({ on, onPick, title, sub, tag, tone, children }) {
  return (
    <div style={{ borderRadius: 14, border: on ? `2px solid ${C.primary}` : `1px solid ${C.line}`, background: on ? '#F8FAFF' : 'white' }}>
      <button type="button" role="radio" aria-checked={on} onClick={onPick}
        style={{ display: 'flex', alignItems: 'center', gap: 12, textAlign: 'left', width: '100%', minHeight: 64, padding: on ? '9px 13px' : '10px 14px', border: 'none', background: 'transparent', borderRadius: 14, cursor: 'pointer', fontFamily: 'inherit' }}>
        <span aria-hidden="true" style={{ flex: 'none', width: 22, height: 22, borderRadius: '50%', boxSizing: 'border-box', border: on ? `7px solid ${C.primary}` : '2px solid #9CA3AF', background: 'white' }} />
        <span style={{ flex: 1, minWidth: 0 }}>
          <span style={{ display: 'block', fontSize: 16, fontWeight: 700, color: C.ink }}>{title}</span>
          {sub && <span style={{ display: 'block', fontSize: 14, color: C.muted }}>{sub}</span>}
        </span>
        {tag && <span style={tagStyle(...TAG[tone || 'grey'])}>{tag}</span>}
      </button>
      {on && children}
    </div>
  );
}

export default function PacsLink({ pacsOnly, items, fromUpload, studies, uploads, onAddFiles, onClose, placeStudy, onOpenViewer, onOpenReport }) {
  const [currentKey, setCurrentKey] = useState(items[0]?.key);
  const [placed, setPlaced] = useState({}); // key → sentence saying where it went
  const [patient, setPatient] = useState(null);
  const [searching, setSearching] = useState(true);
  const [term, setTerm] = useState(null); // null until the person types; then the name read from the pictures is used
  const [results, setResults] = useState([]);
  const [choiceRaw, setChoiceRaw] = useState(null); // 'p:<id>' | 'new' | 'none' | 'v:<id>' | 'novisit'
  const [visitsBox, setVisitsBox] = useState(null); // { forId, list }
  const [newPRaw, setNewP] = useState({ name: null, age: '', gender: 'Female', mobile: '' });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  useEscape(onClose, !busy);

  const current = items.find(i => i.key === currentKey) || items[0];
  const study = current ? studies.find(s => s.imagingStudyId === current.studyId) : null;
  const allPlaced = items.length > 0 && items.every(i => placed[i.key]);
  const readName = study?.patientName ? titleCase(study.patientName) : '';

  // Until the person types, the search and the new-patient name follow what the pictures say.
  const termV = term ?? readName;
  const newP = { ...newPRaw, name: newPRaw.name ?? readName };
  const visits = patient && visitsBox?.forId === patient.id ? visitsBox.list : null;
  const startOn = (key) => {
    setCurrentKey(key); setPatient(null); setChoiceRaw(null); setProblem(''); setTerm(null); setSearching(true);
    setNewP({ name: null, age: '', gender: 'Female', mobile: '' });
  };

  // Patient search.
  useEffect(() => {
    if (!searching) return undefined;
    const q = termV.trim();
    if (q.length < 2) return undefined;
    let live = true;
    const t = setTimeout(async () => {
      try {
        const res = await apiClient.get('/patients', { params: { search: q } });
        if (live) setResults(listOf(res).map(patientOf).filter(p => p.id).slice(0, 6));
      } catch { if (live) setResults([]); }
    }, 300);
    return () => { live = false; clearTimeout(t); };
  }, [termV, searching]);

  // The chosen patient's visits, newest first.
  useEffect(() => {
    if (!patient || pacsOnly) return undefined;
    let live = true;
    (async () => {
      try {
        const res = await apiClient.get('/appointments', { params: { search: patient.name } });
        const mine = listOf(res).filter(a => String(pick(a, 'patientId', 'PatientId') || '') === String(patient.id))
          .filter(a => !['CANCELLED', 'NO_SHOW'].includes(String(pick(a, 'status', 'Status') || '').toUpperCase()));
        if (live) setVisitsBox({ forId: patient.id, list: mine });
      } catch { if (live) setVisitsBox({ forId: patient.id, list: [] }); }
    })();
    return () => { live = false; };
  }, [patient, pacsOnly]);

  const visitRows = useMemo(() => {
    if (!visits) return [];
    const today = istDay(new Date());
    const sk = study ? modKey(study.modality) : null;
    const rows = visits.map(a => {
      const id = pick(a, 'appointmentId', 'AppointmentId');
      const when = new Date(pick(a, 'dateTime', 'DateTime'));
      const day = Number.isNaN(when.getTime()) ? '' : when.toLocaleDateString('en-CA');
      const svcs = (a.services || a.Services || []).map(x => pick(x, 'serviceName', 'ServiceName')).filter(Boolean);
      const test = svcs.length ? svcs.join(', ') : (pick(a, 'service', 'Service') || 'Visit');
      const mods = [pick(a, 'modality', 'Modality'), ...(a.services || a.Services || []).map(x => pick(x, 'modality', 'Modality'))].filter(Boolean).map(modKey);
      const pics = studies.filter(s => s.appointmentId === id && s.imagingStudyId !== study?.imagingStudyId).length;
      const status = String(pick(a, 'status', 'Status') || '').toUpperCase();
      const token = pick(a, 'dailyTokenNumber', 'DailyTokenNumber', 'tokenNo');
      return {
        id, status, day, test, pics, isToday: day === today,
        title: `${day === today ? 'Today' : Number.isNaN(when.getTime()) ? 'Visit' : when.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })} · ${test}`,
        sub: [token ? `Token ${token}` : '', pics ? `already has ${pics} ${pics === 1 ? 'study' : 'studies'}` : 'no pictures yet',
          ['REPORTED', 'DELIVERED'].includes(status) ? 'report given' : ''].filter(Boolean).join(' · '),
        fits: !!sk && mods.includes(sk),
        score: (day === today ? 4 : 0) + (sk && mods.includes(sk) ? 2 : 0) + (pics ? 0 : 1),
      };
    });
    const best = rows.filter(r => r.score >= 6 || (r.isToday && rows.filter(x => x.isToday).length === 1)).sort((a, b) => b.score - a.score)[0];
    return rows.map(r => ({ ...r, best: best?.id === r.id })).sort((a, b) => (b.best - a.best) || (b.day > a.day ? 1 : b.day < a.day ? -1 : 0));
  }, [visits, studies, study]);

  const choosePatient = (p) => { setPatient(p); setSearching(false); setProblem(''); setChoiceRaw(pacsOnly ? `p:${p.id}` : null); };
  const shownResults = termV.trim().length < 2 ? [] : results;
  // With visits, the obvious one is chosen until the person picks another.
  const bestVisit = !pacsOnly && patient && !searching ? visitRows.find(r => r.best) : null;
  const choice = choiceRaw ?? (bestVisit ? `v:${bestVisit.id}` : null);
  const setChoice = setChoiceRaw;

  const pickedVisit = choice?.startsWith('v:') ? visitRows.find(r => `v:${r.id}` === choice) : null;
  const stepTwoOpen = !pacsOnly && !!patient;

  let cta = '', note = '';
  if (pacsOnly) {
    if (choice === 'none') { cta = 'Keep without a patient'; note = 'You can choose the patient at any time.'; }
    else if (choice === 'new') { cta = 'Add the patient and save'; note = 'The study joins your list, ready to report.'; }
    else if (choice) { cta = 'Save under this patient'; note = 'The study joins your list, ready to report.'; }
  } else if (!patient) {
    if (choice === 'none') { cta = 'Keep in Cloud PACS only'; note = 'Nothing is sent to Reports. You can choose the patient at any time.'; }
  } else if (choice === 'novisit') { cta = 'Keep with this patient only'; note = 'Nothing is sent to Reports.'; }
  else if (pickedVisit) {
    cta = 'Link to this visit';
    note = pickedVisit.pics ? `These will be added beside the ${pickedVisit.pics === 1 ? 'study' : `${pickedVisit.pics} studies`} already there.` : 'The doctor will see it on the Reports page straight away.';
  }

  const goNext = (key, sentence) => {
    const nextPlaced = { ...placed, [key]: sentence };
    setPlaced(nextPlaced);
    const nxt = items.find(i => !nextPlaced[i.key]);
    if (nxt) startOn(nxt.key);
  };

  const save = async () => {
    if (!current || !cta || busy) return;
    setBusy(true); setProblem('');
    try {
      if (choice === 'none') { goNext(current.key, 'Kept in Cloud PACS with no patient yet.'); return; }
      if (choice === 'new') {
        const name = newP.name.trim(), age = String(newP.age).trim();
        if (!name || !age) { setProblem('Write the name and the age to add this patient.'); return; }
        const { data } = await apiClient.post('/patients', { fullName: name, mobile: newP.mobile.replace(/\D/g, ''), age, gender: newP.gender, village: '', district: '', address: '', sourceOfInfo: '' });
        const pid = data?.patientId || data?.data?.patientId;
        if (!pid) throw new Error('The patient could not be added.');
        await placeStudy(current.studyId, { PatientId: pid });
        goNext(current.key, `Saved under ${titleCase(name)}, a new patient.`);
        return;
      }
      if (pickedVisit) {
        await placeStudy(current.studyId, { AppointmentId: pickedVisit.id });
        let moved = false;
        if (PRE_SCAN.has(pickedVisit.status)) {
          // The server links the pictures but leaves the visit where it was; move it on so the doctor sees it.
          try { await apiClient.patch(`/appointments/${pickedVisit.id}/status`, '"SCANNED"', { headers: { 'Content-Type': 'application/json' } }); moved = true; } catch { /* linked all the same */ }
        }
        goNext(current.key, `Linked to ${titleCase(patient.name)}'s visit (${pickedVisit.test}).${moved ? ' The visit is now waiting for its report.' : ''}`);
        return;
      }
      const pid = choice === 'novisit' ? patient.id : choice?.startsWith('p:') ? choice.slice(2) : null;
      if (pid) {
        await placeStudy(current.studyId, { PatientId: pid });
        goNext(current.key, `Saved under ${titleCase(patient?.name || '')}${pacsOnly ? '' : ', with no visit'}.`);
      }
    } catch (e) {
      setProblem(e?.response?.data?.error || e?.message || 'That did not save. Please try again.');
    } finally { setBusy(false); }
  };

  // ── Left card ────────────────────────────────────────────────────────────
  const card = (it) => {
    const s = studies.find(x => x.imagingStudyId === it.studyId);
    const u = uploads.find(x => x.key === it.key);
    const on = it.key === current?.key && !allPlaced;
    const mk = s ? modKey(s.modality) : null;
    const pct = u ? Math.round((u.pct || 0) * 100) : null;
    const uploading = u && !u.error && u.stage !== 'done';
    const reading = !uploading && s && !isReady(s) && !isFailed(s);
    return (
      <button key={it.key} type="button" onClick={() => !placed[it.key] && it.key !== current?.key && startOn(it.key)} aria-current={on ? 'true' : undefined}
        style={{ textAlign: 'left', background: 'white', border: on ? `2px solid ${C.primary}` : `1px solid ${C.line}`, borderRadius: 16, padding: on ? 17 : 18, cursor: placed[it.key] ? 'default' : 'pointer', fontFamily: 'inherit', color: C.ink, width: '100%' }}>
        <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
          <div aria-hidden="true" style={{ width: 72, height: 72, borderRadius: 12, background: '#0B0F19', color: '#9CA3AF', flex: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 14, fontWeight: 800 }}>{mk || '…'}</div>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 13, color: C.muted }}>{s?.patientName ? 'Read from the pictures' : 'Reading the pictures…'}</div>
            <div style={{ fontSize: 17, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s?.patientName ? String(s.patientName).replace(/\^+/g, ' ').toUpperCase() : (it.fileName || 'New study')}</div>
            <div style={{ fontSize: 14, color: '#374151' }}>{[mk ? MOD[mk].name : '', s?.studyDescription ? titleCase(s.studyDescription) : '', fmtBytes(s?.sizeBytes || it.size) !== '—' ? fmtBytes(s?.sizeBytes || it.size) : ''].filter(Boolean).join(' · ') || ' '}</div>
            {s?.createdAt && <div style={{ fontSize: 13, color: C.muted }}>Arrived {fmtArrived(s.createdAt)}</div>}
          </div>
        </div>
        {placed[it.key] ? (
          <div style={{ marginTop: 12, fontSize: 14, fontWeight: 600, color: C.ok }}>✓ {placed[it.key]}</div>
        ) : u?.error ? (
          <div style={{ marginTop: 12, fontSize: 14, fontWeight: 600, color: C.danger }}>Did not upload: {u.error}</div>
        ) : (uploading || reading) ? (
          <>
            <div aria-hidden="true" style={{ height: 8, borderRadius: 4, background: C.line, marginTop: 14, overflow: 'hidden' }}>
              <div style={{ width: `${uploading ? pct : Math.max(5, Number(s?.progressPercent) || 30)}%`, height: 8, background: C.primary }} />
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 13, color: C.muted, marginTop: 4 }}>
              <span>{uploading ? `Uploading… ${pct}%` : 'Getting the pictures ready…'}</span><span>You can carry on while it finishes</span>
            </div>
          </>
        ) : s && isFailed(s) ? (
          <div style={{ marginTop: 12, fontSize: 14, fontWeight: 600, color: C.danger }}>These files could not be read as pictures.</div>
        ) : null}
      </button>
    );
  };

  // ── Right column wording ─────────────────────────────────────────────────
  const withVisit = studies.filter(s => !!s.appointmentId).length;
  const patientOnly = studies.filter(s => !s.appointmentId && !!s.patientId).length;
  const withPatient = studies.filter(s => !noPatient(s)).length;
  const reported = studies.filter(s => stageOf(s) === 'signed').length;
  const none = studies.filter(noPatient).length;

  let nextText;
  if (choice === 'none') nextText = 'The study stays in Cloud PACS under the name written in the pictures. You can still view it, report it and share it, and choose the patient later.';
  else if (pacsOnly) nextText = choice ? 'There are no visits in your package, so the study goes straight to your To report list in Cloud PACS. Open it to view the pictures and write the report. You can move it to another patient later.' : 'Choose whose pictures these are. The study then joins your To report list.';
  else if (choice === 'novisit') nextText = 'The pictures stay in Cloud PACS under Patient only. They do not show on the Reports page. You can view them, share them, and link them to a visit at any time.';
  else if (pickedVisit) nextText = PRE_SCAN.has(pickedVisit.status)
    ? 'The visit moves to Waiting for report and shows on the Reports page, so the doctor can open it straight away. You can move the pictures to another visit later from Cloud PACS.'
    : 'The pictures join this visit and show with it on the Reports page. The visit keeps its present stage. You can move the pictures to another visit later from Cloud PACS.';
  else nextText = patient ? 'Choose one of this patient\'s visits, or keep the pictures with the patient only.' : 'Find the patient first. You then choose which of their visits these pictures belong to.';

  const stepDot = (n, state, label) => (
    <li aria-current={state === 'now' ? 'step' : undefined} style={{ display: 'flex', alignItems: 'center', gap: 8, color: state === 'done' ? C.ok : state === 'now' ? C.primary : C.muted, fontWeight: state === 'now' ? 700 : 600 }}>
      <span style={{ width: 26, height: 26, borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 13, background: state === 'done' ? C.okSoft : state === 'now' ? C.primary : '#F3F4F6', color: state === 'now' ? 'white' : 'inherit' }}>{state === 'done' ? '✓' : n}</span>{label}
    </li>
  );
  const bar = <li aria-hidden="true" style={{ width: 28, height: 2, background: C.lineStrong }} />;
  const input = { height: 44, borderRadius: 10, border: `1px solid ${C.lineStrong}`, padding: '0 12px', fontSize: 15, fontFamily: 'inherit', boxSizing: 'border-box', minWidth: 0 };
  const lastStudy = items.length === 1 ? studies.find(s => s.imagingStudyId === items[0].studyId) : null;

  return (
    <div data-testid="pacs-link" role="dialog" aria-label="Upload pictures" style={{ position: 'fixed', inset: 0, zIndex: 12000, background: '#F6F7FB', fontFamily: FONT, color: C.ink, display: 'flex', flexDirection: 'column', overflow: 'auto' }}>
      <header style={{ background: 'white', borderBottom: `1px solid ${C.line}`, display: 'flex', alignItems: 'center', gap: 16, padding: '10px 24px', flexWrap: 'wrap' }}>
        <button type="button" onClick={onClose} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 15, fontWeight: 600, minHeight: 44, padding: '0 12px', borderRadius: 10, border: `1px solid ${C.lineStrong}`, background: 'white', color: '#374151', cursor: 'pointer', fontFamily: 'inherit' }}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6" /></svg>Cloud PACS
        </button>
        <h1 style={{ margin: 0, fontSize: 20, fontWeight: 700, flex: 1 }}>{fromUpload ? 'Upload pictures' : 'Whose pictures are these?'}</h1>
        <ol aria-label="Steps" style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', alignItems: 'center', gap: 10, fontSize: 14, flexWrap: 'wrap' }}>
          {stepDot(1, 'done', fromUpload ? 'Choose files' : 'Choose study')}{bar}
          {stepDot(2, allPlaced ? 'done' : 'now', 'Whose are they?')}{bar}
          {stepDot(3, allPlaced ? 'now' : 'todo', 'Done')}
        </ol>
      </header>

      <div style={{ display: 'flex', gap: 16, padding: '20px 24px 24px', alignItems: 'stretch', flexWrap: 'wrap', flex: 1 }}>

        <section aria-label="What was uploaded" style={{ flex: '1 1 320px', maxWidth: 380, display: 'flex', flexDirection: 'column', gap: 12 }}>
          {items.map(card)}
          {fromUpload && (
            <>
              <button type="button" onClick={onAddFiles} style={{ minHeight: 110, border: '2px dashed #A5B4FC', background: '#F8FAFF', borderRadius: 16, color: C.primary, fontSize: 15, fontWeight: 600, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 6, cursor: 'pointer', fontFamily: 'inherit' }}>
                <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12" /></svg>
                Add more files
              </button>
              <div style={{ fontSize: 13, color: C.faint, lineHeight: 1.5 }}>A ZIP of a study, or DICOM files. Each file you choose becomes one study.</div>
            </>
          )}
        </section>

        <section aria-label="Whose are they" style={{ flex: '999 1 520px', minWidth: 0, background: 'white', border: `1px solid ${C.line}`, borderRadius: 16, padding: 20, display: 'flex', flexDirection: 'column', gap: 14 }}>
          {allPlaced ? (
            <div data-testid="link-done" style={{ margin: 'auto', textAlign: 'center', maxWidth: 460 }}>
              <div aria-hidden="true" style={{ width: 64, height: 64, borderRadius: '50%', background: C.okSoft, color: C.ok, fontSize: 30, display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 14px' }}>✓</div>
              <h2 style={{ margin: '0 0 6px', fontSize: 22 }}>Done</h2>
              <div style={{ fontSize: 15, color: C.muted, lineHeight: 1.5 }}>{items.length === 1 ? placed[items[0].key] : `All ${items.length} studies are in their place.`}</div>
              <div style={{ display: 'flex', gap: 10, justifyContent: 'center', marginTop: 18, flexWrap: 'wrap' }}>
                <button type="button" onClick={onClose} style={{ minHeight: 50, padding: '0 24px', borderRadius: 12, border: 'none', background: C.primary, color: 'white', fontSize: 16, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}>Back to Cloud PACS</button>
                {lastStudy && isReady(lastStudy) && (
                  <button type="button" onClick={() => (pacsOnly ? onOpenReport(lastStudy) : onOpenViewer(lastStudy))} style={{ minHeight: 50, padding: '0 20px', borderRadius: 12, border: `1px solid ${C.lineStrong}`, background: 'white', fontSize: 16, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}>{pacsOnly ? 'Write the report now' : 'Open the pictures'}</button>
                )}
              </div>
            </div>
          ) : (
            <>
              {patient && !searching ? (
                <div role="status" data-testid="link-patient" style={{ background: C.primarySoft || '#EDF3FC', border: '1px solid #BCD2F2', borderRadius: 12, padding: '12px 14px', display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                  <div style={{ flex: 1, minWidth: 220 }}>
                    <div style={{ fontSize: 15, fontWeight: 700, color: '#0B3F91' }}>Patient: {who(patient)}</div>
                    <div style={{ fontSize: 13, color: C.primary }}>{[patient.code ? `ID ${patient.code}` : '', patient.mobile || ''].filter(Boolean).join(' · ') || 'From your patient list'}</div>
                  </div>
                  <button type="button" onClick={() => { setSearching(true); setPatient(null); setChoice(null); }} style={{ minHeight: 40, padding: '0 12px', borderRadius: 10, border: '1px solid #A5B4FC', background: 'white', color: C.primary, fontSize: 14, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}>Not this person, search</button>
                </div>
              ) : (
                <>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 10, height: 48, border: `1px solid ${C.lineStrong}`, borderRadius: 12, padding: '0 14px' }}>
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={C.faint} strokeWidth="2" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
                    <input type="search" aria-label="Find a patient" value={termV} onChange={(e) => setTerm(e.target.value)} autoFocus
                      style={{ border: 0, outline: 'none', fontSize: 16, flex: 1, background: 'transparent', fontFamily: 'inherit', minWidth: 0 }} />
                    <span style={{ fontSize: 13, color: C.faint }}>name, mobile or patient ID</span>
                  </label>
                  <div>
                    <h2 style={{ margin: '0 0 8px', fontSize: 16 }}>Whose pictures are these?</h2>
                    <div role="radiogroup" aria-label="Patient" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                      {shownResults.map((p, i) => (
                        <Choice key={p.id} on={pacsOnly ? choice === `p:${p.id}` : false} onPick={() => (pacsOnly ? (setPatient(p), setChoice(`p:${p.id}`)) : choosePatient(p))}
                          title={who(p)} sub={[p.code ? `ID ${p.code}` : '', p.mobile || '', 'already in your list'].filter(Boolean).join(' · ')}
                          tag={i === 0 && readName && titleCase(p.name).toLowerCase() === readName.toLowerCase() ? 'Same name' : null} tone="best" />
                      ))}
                      {termV.trim().length >= 2 && shownResults.length === 0 && <div style={{ fontSize: 14, color: C.muted, padding: '4px 2px' }}>No patient in your list matches “{termV.trim()}”.</div>}
                      {pacsOnly && (
                        <Choice on={choice === 'new'} onPick={() => setChoice('new')} title="New patient from these pictures" sub="The name is filled in from the pictures. You can correct it." tag="New" tone="blue">
                          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', padding: '0 14px 14px 48px' }}>
                            <input aria-label="Name" placeholder="Name" value={newP.name} onChange={(e) => setNewP(v => ({ ...v, name: e.target.value }))} style={{ ...input, flex: '2 1 200px' }} />
                            <input aria-label="Age" placeholder="Age" inputMode="numeric" value={newP.age} onChange={(e) => setNewP(v => ({ ...v, age: e.target.value.replace(/[^\d]/g, '').slice(0, 3) }))} style={{ ...input, width: 80 }} />
                            <select aria-label="Sex" value={newP.gender} onChange={(e) => setNewP(v => ({ ...v, gender: e.target.value }))} style={{ ...input, width: 120 }}>
                              <option>Female</option><option>Male</option><option>Other</option>
                            </select>
                            <input aria-label="Mobile" placeholder="Mobile (if known)" inputMode="tel" value={newP.mobile} onChange={(e) => setNewP(v => ({ ...v, mobile: e.target.value }))} style={{ ...input, flex: '1 1 160px' }} />
                          </div>
                        </Choice>
                      )}
                      {(fromUpload || (study && noPatient(study))) && (
                        <Choice on={choice === 'none'} onPick={() => setChoice('none')} title="No patient yet" sub="Keep the pictures under the name written in them" tag="Decide later" tone="orange" />
                      )}
                    </div>
                  </div>
                </>
              )}

              {stepTwoOpen && !searching && (
                <div>
                  <h2 style={{ margin: '0 0 8px', fontSize: 16 }}>Which visit are these pictures for?</h2>
                  <div role="radiogroup" aria-label="Visit" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {visits == null && <div style={{ fontSize: 14, color: C.muted }}>Looking for this patient's visits…</div>}
                    {visitRows.map(r => (
                      <Choice key={r.id} on={choice === `v:${r.id}`} onPick={() => setChoice(`v:${r.id}`)} title={r.title} sub={r.sub}
                        tag={r.best ? 'Best match' : r.pics ? 'Has pictures' : null} tone={r.best ? 'best' : 'grey'} />
                    ))}
                    {visits != null && visitRows.length === 0 && <div style={{ fontSize: 14, color: C.muted }}>This patient has no visit yet. Book one at the Front desk and link the pictures afterwards, or keep them with the patient for now.</div>}
                    {visits != null && <Choice on={choice === 'novisit'} onPick={() => setChoice('novisit')} title="No visit" sub="Keep the pictures with this patient only" tag="Cloud PACS only" tone="orange" />}
                  </div>
                </div>
              )}

              {problem && <div role="alert" style={{ background: C.dangerSoft, color: C.danger, borderRadius: 10, padding: '10px 14px', fontSize: 14, fontWeight: 600 }}>{problem}</div>}

              <div style={{ marginTop: 'auto', display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                <div style={{ flex: 1, minWidth: 220, fontSize: 14, color: C.muted }}>{note || 'Choose one answer above.'}</div>
                <button type="button" data-testid="link-save" disabled={!cta || busy} onClick={save}
                  style={{ minHeight: 50, padding: '0 24px', borderRadius: 12, border: 0, background: C.primary, color: 'white', fontSize: 16, fontWeight: 700, cursor: !cta || busy ? 'not-allowed' : 'pointer', opacity: !cta || busy ? 0.5 : 1, fontFamily: 'inherit' }}>
                  {busy ? 'Saving…' : cta || 'Save'}
                </button>
              </div>
            </>
          )}
        </section>

        <aside aria-label="What happens next" style={{ flex: '1 1 300px', maxWidth: 360, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ background: 'white', border: `1px solid ${C.line}`, borderRadius: 16, padding: 18 }}>
            <h2 style={{ margin: '0 0 10px', fontSize: 16 }}>What happens next</h2>
            <div style={{ fontSize: 14, color: '#374151', lineHeight: 1.5 }}>{allPlaced ? 'Nothing more to do here.' : nextText}</div>
            {!allPlaced && (pickedVisit || (pacsOnly && choice && choice !== 'none')) && (
              <div style={{ marginTop: 10, border: `1px solid ${C.line}`, borderRadius: 12, padding: '10px 12px', display: 'flex', alignItems: 'center', gap: 10 }}>
                <span style={{ flex: 1, minWidth: 0 }}>
                  <span style={{ display: 'block', fontSize: 15, fontWeight: 600 }}>{choice === 'new' ? (titleCase(newP.name) || 'New patient') : titleCase(patient?.name || '')}</span>
                  <span style={{ display: 'block', fontSize: 13, color: C.muted }}>{pickedVisit ? pickedVisit.test : [study ? MOD[modKey(study.modality)].name : '', study?.studyDescription ? titleCase(study.studyDescription) : ''].filter(Boolean).join(' ')}</span>
                </span>
                <span style={{ fontSize: 12, fontWeight: 600, color: C.primary, border: '1px solid #BCD2F2', borderRadius: 6, padding: '2px 6px' }}>{pacsOnly ? 'To report' : 'Uploaded'}</span>
              </div>
            )}
          </div>
          <div style={{ background: 'white', border: `1px solid ${C.line}`, borderRadius: 16, padding: 18 }}>
            <h2 style={{ margin: '0 0 8px', fontSize: 16 }}>In Cloud PACS now</h2>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 14 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}><span>{pacsOnly ? 'With a patient' : 'Linked to a visit'}</span><b>{pacsOnly ? withPatient : withVisit}</b></div>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}><span>{pacsOnly ? 'Reported' : 'Patient only, no visit'}</span><b>{pacsOnly ? reported : patientOnly}</b></div>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, color: C.dueInk }}><span>Without a patient</span><b>{none}</b></div>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
