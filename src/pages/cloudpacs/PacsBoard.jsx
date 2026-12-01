import React, { useMemo, useState } from 'react';
import { C, FONT } from '../../components/saral/tokens';

/**
 * Cloud PACS board — the table of studies, built to the "4 · Cloud PACS board"
 * design. One row per study; scan type has its own coloured tag and filter so
 * a mixed day of CT, X-ray, ultrasound and MRI reads at a glance.
 *
 * Two shapes, by package:
 *   visits + pictures → groups are All / With a visit / Patient only / No patient yet
 *   Cloud PACS only   → the doctor's work list: To report / Being written / Signed / No patient yet,
 *                       with a "next study to report" banner
 *
 * Presentational: StudiesPage owns loading, uploads and the dialogs.
 */

const MOD = {
  CT: { name: 'CT', ink: '#1E3A8A', bg: '#DBEAFE' },
  XR: { name: 'X-ray', ink: '#065F46', bg: '#D1FAE5' },
  US: { name: 'Ultrasound', ink: '#7C2D12', bg: '#FFEDD5' },
  MR: { name: 'MRI', ink: '#581C87', bg: '#F3E8FF' },
  MG: { name: 'Mammo', ink: '#9D174D', bg: '#FCE7F3' },
  PT: { name: 'PET', ink: '#92400E', bg: '#FEF3C7' },
  OT: { name: 'Other', ink: '#374151', bg: '#F3F4F6' },
};
const MOD_ALIAS = { CR: 'XR', DX: 'XR', 'X-RAY': 'XR', XRAY: 'XR', DR: 'XR', RF: 'XR', USG: 'US', ULTRASOUND: 'US', MRI: 'MR', NM: 'PT', PET: 'PT', MAMMOGRAPHY: 'MG' };
/** A study can carry several types ("CT\\SR"); the first real one names it. */
function modKey(raw) {
  const first = String(raw || '').toUpperCase().split(/[\\/, ]+/).map(s => s.trim()).filter(Boolean)
    .map(s => MOD_ALIAS[s] || s).find(s => MOD[s] && s !== 'OT');
  return first || 'OT';
}

const isReady = (s) => String(s.status || '').toLowerCase() === 'ready';
const isFailed = (s) => String(s.status || '').toLowerCase() === 'failed';
const noPatient = (s) => !s.appointmentId && !s.patientId;
const stageOf = (s) => (s.reportStatus === 'Finalized' ? 'signed' : s.reportStatus === 'Draft' ? 'writing' : 'toreport');
const whenOf = (s) => asUtc(s.createdAt || s.studyDate);

const KEEP_UPPER = /^(PA|AP|LT|RT|KUB|CT|MR|MRI|HRCT|PNS|TMJ|LS|IV|USG|NCCT|CECT)$/;
// Scanner names come as "FAMILY^GIVEN" in capitals; show them the way people write them.
const titleCase = (n) => String(n || '').replace(/\^+/g, ' ').trim().split(/\s+/)
  .map(w => (KEEP_UPPER.test(w.toUpperCase()) ? w.toUpperCase() : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())).join(' ');
// The server sends UTC without a zone mark.
const asUtc = (v) => (typeof v === 'string' && !/[zZ]|[+-]\d\d:?\d\d$/.test(v) ? `${v}Z` : v);
const istDay = (x) => x.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const fmtArrived = (d) => {
  if (!d) return '—';
  const dt = new Date(asUtc(d));
  if (Number.isNaN(dt.getTime())) return '—';
  if (istDay(dt) === istDay(new Date())) return `Today ${dt.toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit' })}`;
  return dt.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' });
};
/** Uploaded today: the time it arrived. Otherwise the day the scan was done (as the scanner wrote it). */
const fmtWhen = (s) => {
  const arrived = fmtArrived(s.createdAt);
  if (arrived.startsWith('Today') || !s.studyDate) return arrived;
  const d = new Date(String(s.studyDate).slice(0, 10) + 'T00:00:00');
  return Number.isNaN(d.getTime()) ? arrived : d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
};
const fmtBytes = (b) => {
  const n = Number(b || 0);
  if (n <= 0) return '—';
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(n >= 100 * 1024 ** 3 ? 0 : 1)} GB`;
};

const chip = (ink, bg) => ({ display: 'inline-block', fontSize: 12, fontWeight: 700, borderRadius: 999, padding: '3px 9px', color: ink, background: bg, whiteSpace: 'nowrap' });
const GREEN = ['#166534', '#DCFCE7'], BLUE = ['#3730A3', '#EEF2FF'], ORANGE = ['#9A3412', '#FFEDD5'], AMBER = ['#92400E', '#FEF3C7'], RED = ['#B91C1C', '#FEE2E2'];

const PAGE = 25;

export default function PacsBoard({
  pacsOnly, studies, total, loading, error, storage, uploads,
  q, setQ, period, setPeriod, range, setRange,
  onUpload, onDropFiles, onRefresh,
  onOpenViewer, onOpenReport, onShare, onAssign, onExport, onRetry, onDelete,
}) {
  const [group, setGroup] = useState('all');
  const [mod, setMod] = useState('ALL');
  const [sort, setSort] = useState({ by: 'when', dir: 'desc' });
  const [page, setPage] = useState(1);
  const [menuFor, setMenuFor] = useState(null);
  const [dragOver, setDragOver] = useState(false);

  // ── Groups ───────────────────────────────────────────────────────────────
  const groups = useMemo(() => {
    const n = (f) => studies.filter(f).length;
    return pacsOnly
      ? [
        { id: 'toreport', label: 'To report', color: '#C2410C', test: (s) => !noPatient(s) && stageOf(s) === 'toreport' },
        { id: 'writing', label: 'Being written', color: '#92400E', test: (s) => stageOf(s) === 'writing' },
        { id: 'signed', label: 'Signed', color: '#166534', test: (s) => stageOf(s) === 'signed' },
        { id: 'none', label: 'No patient yet', color: '#C2410C', test: noPatient },
        { id: 'all', label: 'All studies', color: C.ink, test: () => true },
      ].map(g => ({ ...g, count: n(g.test) }))
      : [
        { id: 'all', label: 'All studies', color: C.ink, test: () => true },
        { id: 'visit', label: 'With a visit', color: '#166534', test: (s) => !!s.appointmentId },
        { id: 'patient', label: 'Patient only', color: '#3730A3', test: (s) => !s.appointmentId && !!s.patientId },
        { id: 'none', label: 'No patient yet', color: '#C2410C', test: noPatient },
      ].map(g => ({ ...g, count: n(g.test) }));
  }, [studies, pacsOnly]);
  const activeGroup = groups.find(g => g.id === group) || groups[0];

  const inGroup = useMemo(() => studies.filter(activeGroup.test), [studies, activeGroup]);
  const mods = useMemo(() => {
    const counts = {};
    for (const s of inGroup) { const k = modKey(s.modality); counts[k] = (counts[k] || 0) + 1; }
    return Object.keys(MOD).filter(k => counts[k]).map(k => ({ k, n: counts[k] }));
  }, [inGroup]);
  const activeMod = mod !== 'ALL' && !mods.some(m => m.k === mod) ? 'ALL' : mod;

  const rows = useMemo(() => {
    const list = inGroup.filter(s => activeMod === 'ALL' || modKey(s.modality) === activeMod);
    const val = (s) => sort.by === 'name' ? String(s.patientName || '').toLowerCase()
      : sort.by === 'type' ? MOD[modKey(s.modality)].name
        : sort.by === 'part' ? String(s.studyDescription || '').toLowerCase()
          : sort.by === 'size' ? Number(s.sizeBytes || 0)
            : new Date(whenOf(s) || 0).getTime();
    const sign = sort.dir === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => { const x = val(a), y = val(b); return (x < y ? -1 : x > y ? 1 : 0) * sign; });
  }, [inGroup, activeMod, sort]);
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  const safePage = Math.min(page, pages);
  const shown = rows.slice((safePage - 1) * PAGE, safePage * PAGE);

  // The one study to report next (Cloud PACS only): the oldest ready one with no report.
  const next = useMemo(() => pacsOnly
    ? studies.filter(s => isReady(s) && !noPatient(s) && stageOf(s) === 'toreport')
      .sort((a, b) => new Date(asUtc(a.createdAt) || 0) - new Date(asUtc(b.createdAt) || 0))[0] || null
    : null, [studies, pacsOnly]);

  const noneCount = studies.filter(noPatient).length;
  const patientOnlyCount = pacsOnly ? 0 : studies.filter(s => !s.appointmentId && !!s.patientId).length;

  const th = (col, label, extra) => (
    <th scope="col" style={{ padding: '10px 8px', fontWeight: 700, fontSize: 13, textAlign: 'left', whiteSpace: 'nowrap', ...extra }}>
      <button type="button" onClick={() => { setSort(s => s.by === col ? { by: col, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { by: col, dir: col === 'when' || col === 'size' ? 'desc' : 'asc' }); setPage(1); }}
        style={{ border: 'none', background: 'transparent', padding: 0, font: 'inherit', color: sort.by === col ? C.primary : C.muted, cursor: 'pointer' }}
        aria-label={`Sort by ${label}`}>
        {label}{sort.by === col ? (sort.dir === 'asc' ? ' ▴' : ' ▾') : ''}
      </button>
    </th>
  );

  const stand = (s) => {
    if (isFailed(s)) return { text: 'Could not be read', tone: RED };
    if (noPatient(s)) return { text: 'No patient yet', tone: ORANGE };
    if (pacsOnly) {
      const st = stageOf(s);
      return st === 'signed' ? { text: 'Signed', tone: GREEN } : st === 'writing' ? { text: 'Being written', tone: AMBER } : { text: 'To report', tone: ORANGE };
    }
    if (s.appointmentId) return { text: s.reportStatus === 'Finalized' ? 'With a visit · signed' : 'With a visit', tone: GREEN };
    return { text: 'Patient only, no visit', tone: BLUE };
  };

  const actionsFor = (s) => {
    if (isFailed(s)) return { main: { label: 'Try again', run: () => onRetry(s), solid: true }, second: null };
    if (noPatient(s)) return { main: { label: 'Choose patient', run: () => onAssign(s, 'patient'), solid: true }, second: { label: 'Open', run: () => onOpenViewer(s), needsReady: true } };
    if (pacsOnly) {
      const st = stageOf(s);
      return {
        main: { label: st === 'signed' ? 'See report' : st === 'writing' ? 'Continue' : 'Write report', run: () => onOpenReport(s), solid: st !== 'signed', needsReady: true },
        second: { label: 'Share', run: () => onShare(s), needsReady: true },
      };
    }
    return {
      main: { label: 'Open', run: () => onOpenViewer(s), needsReady: true },
      second: s.appointmentId ? { label: 'Share', run: () => onShare(s), needsReady: true } : { label: 'Link to a visit', run: () => onAssign(s, 'appointment') },
    };
  };

  const periodBtn = (id, label) => (
    <button key={id} type="button" aria-pressed={period === id} onClick={() => { setPeriod(id); setPage(1); }}
      style={{ minHeight: 38, padding: '0 12px', border: 'none', borderRadius: 7, fontSize: 14, fontFamily: 'inherit', cursor: 'pointer', background: period === id ? '#1E1B4B' : 'transparent', color: period === id ? 'white' : C.muted, fontWeight: period === id ? 700 : 500 }}>
      {label}
    </button>
  );

  const pct = storage?.quota ? Math.min(100, Math.round((storage.used / storage.quota) * 100)) : null;

  return (
    <div data-testid="pacs-board" style={{ fontFamily: FONT, color: C.ink, background: '#F6F7FB', minHeight: '100%', padding: '20px 24px 24px', boxSizing: 'border-box', position: 'relative' }}
      onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
      onDragLeave={(e) => { if (e.currentTarget === e.target) setDragOver(false); }}
      onDrop={(e) => { e.preventDefault(); setDragOver(false); onDropFiles(e.dataTransfer.files); }}
      onClick={() => menuFor && setMenuFor(null)}>

      {dragOver && (
        <div style={{ position: 'absolute', inset: 8, zIndex: 30, border: `3px dashed ${C.primary}`, background: 'rgba(238,242,255,0.92)', borderRadius: 18, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 22, fontWeight: 800, color: C.primary, pointerEvents: 'none' }}>
          Drop the pictures here to upload
        </div>
      )}

      {/* Title, space used, upload */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap' }}>
        <div>
          <h1 style={{ margin: 0, fontSize: 24, fontWeight: 800 }}>Cloud PACS</h1>
          <div style={{ fontSize: 14, color: C.muted, marginTop: 4 }}>
            {pacsOnly ? 'Your work list. Studies arrive here, and you report them from here.' : 'Every picture your centre holds. Pictures linked to a visit also show on the Reports page.'}
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
          <div style={{ minWidth: 190 }} data-testid="pacs-space">
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, color: C.muted, gap: 12 }}>
              <span>Space used</span>
              <span><b style={{ color: C.ink }}>{fmtBytes(storage?.used)}</b>{storage?.quota ? ` of ${fmtBytes(storage.quota)}` : ''}</span>
            </div>
            {pct != null && (
              <div aria-hidden="true" style={{ height: 8, borderRadius: 4, background: C.line, marginTop: 4, overflow: 'hidden' }}>
                <div style={{ width: `${pct}%`, height: 8, background: pct > 90 ? C.danger : C.primary }} />
              </div>
            )}
          </div>
          <button type="button" onClick={onUpload}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 8, border: 'none', background: C.primary, color: 'white', fontWeight: 800, fontSize: 16, borderRadius: 12, padding: '13px 22px', cursor: 'pointer', fontFamily: 'inherit' }}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12" /></svg>
            Upload pictures
          </button>
        </div>
      </div>

      {/* Uploads in progress */}
      {uploads.length > 0 && (
        <div style={{ display: 'grid', gap: 8, marginTop: 14 }}>
          {uploads.map(u => {
            const p = Math.round((u.pct || 0) * 100);
            return (
              <div key={u.key} style={{ background: 'white', border: `1px solid ${C.line}`, borderRadius: 12, padding: '10px 14px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, fontSize: 14 }}>
                  <span style={{ fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{u.name} <span style={{ color: C.muted, fontWeight: 500 }}>· {fmtBytes(u.size)}</span></span>
                  <span style={{ flex: 'none', fontWeight: 700, color: u.error ? C.danger : u.stage === 'done' ? C.ok : C.muted }}>
                    {u.error ? `Did not upload: ${u.error}` : u.stage === 'done' ? 'Uploaded' : `Uploading… ${p}%`}
                  </span>
                </div>
                <div aria-hidden="true" style={{ height: 6, borderRadius: 3, background: C.line, marginTop: 6, overflow: 'hidden' }}>
                  <div style={{ width: `${u.error ? 100 : p}%`, height: 6, background: u.error ? C.danger : u.stage === 'done' ? C.ok : C.primary }} />
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Cloud PACS only: the next study to report */}
      {next && (
        <div data-testid="pacs-next" style={{ marginTop: 16, background: '#1E1B4B', color: 'white', borderRadius: 14, padding: '14px 18px', display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
          <div style={{ flex: '1 1 240px', minWidth: 0 }}>
            <div style={{ fontSize: 13, color: '#C7D2FE' }}>Next study to report</div>
            <div style={{ fontSize: 18, fontWeight: 800 }}>
              {titleCase(next.patientName) || 'Unknown patient'} · {MOD[modKey(next.modality)].name}{next.studyDescription ? ` ${titleCase(next.studyDescription)}` : ''}
              <span style={{ fontSize: 14, fontWeight: 600, color: '#FDBA74' }}> · arrived {fmtArrived(next.createdAt)}</span>
            </div>
          </div>
          <button type="button" onClick={() => onOpenReport(next)}
            style={{ border: 'none', background: 'white', color: '#1E1B4B', fontSize: 16, fontWeight: 800, borderRadius: 12, padding: '14px 22px', cursor: 'pointer', fontFamily: 'inherit' }}>
            Start this report
          </button>
        </div>
      )}

      {/* Studies that still need a person */}
      {(noneCount > 0 || patientOnlyCount > 0) && activeGroup.id !== 'none' && (
        <div role="status" data-testid="pacs-sort" style={{ marginTop: 16, background: '#FFF7ED', border: '1px solid #FED7AA', borderRadius: 14, padding: '12px 16px', display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', color: C.dueInk }}>
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 8v5M12 16v.5" /></svg>
          <span style={{ flex: '1 1 220px', fontSize: 15, fontWeight: 700 }}>
            {[noneCount > 0 ? `${noneCount} ${noneCount === 1 ? 'study' : 'studies'} came in without a patient` : '',
              patientOnlyCount > 0 ? `${patientOnlyCount} ${patientOnlyCount === 1 ? 'has' : 'have'} a patient but no visit` : ''].filter(Boolean).join(', and ')}.
          </span>
          <button type="button" onClick={() => { setGroup(noneCount > 0 ? 'none' : 'patient'); setMod('ALL'); setPage(1); }}
            style={{ minHeight: 42, padding: '0 16px', borderRadius: 10, border: 'none', background: C.due, color: 'white', fontSize: 15, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}>
            Sort them out
          </button>
        </div>
      )}

      {/* Groups, search, period */}
      <div style={{ display: 'flex', gap: 10, marginTop: 16, alignItems: 'center', flexWrap: 'wrap' }}>
        <div role="tablist" aria-label="Group" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', flex: 1 }}>
          {groups.map(g => (
            <button key={g.id} type="button" role="tab" aria-selected={activeGroup.id === g.id} onClick={() => { setGroup(g.id); setPage(1); }}
              style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 50, padding: '6px 14px', borderRadius: 12, cursor: 'pointer', background: 'white', fontFamily: 'inherit', border: activeGroup.id === g.id ? `2px solid ${C.primary}` : `1px solid ${C.line}` }}>
              <span style={{ fontSize: 20, fontWeight: 800, color: g.color }}>{g.count}</span>
              <span style={{ fontSize: 13, fontWeight: 600, color: '#374151' }}>{g.label}</span>
            </button>
          ))}
        </div>
        <label style={{ flex: '0 1 300px', display: 'flex', alignItems: 'center', gap: 8, background: 'white', border: `1px solid ${C.lineStrong}`, borderRadius: 10, padding: '0 12px', height: 44 }}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={C.muted} strokeWidth="2" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.500-3.500" /></svg>
          <input type="search" aria-label="Search studies" placeholder="Name or patient ID" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }}
            style={{ border: 'none', outline: 'none', fontSize: 14, flex: 1, background: 'transparent', fontFamily: 'inherit', minWidth: 0 }} />
        </label>
        <div role="group" aria-label="When" style={{ display: 'flex', background: 'white', border: `1px solid ${C.lineStrong}`, borderRadius: 10, padding: 3 }}>
          {periodBtn('today', 'Today')}{periodBtn('week', 'This week')}{periodBtn('all', 'All')}{periodBtn('range', 'Dates…')}
        </div>
        {period === 'range' && (
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <input type="date" aria-label="From" value={range.from} max={range.to || undefined} onChange={(e) => setRange(r => ({ ...r, from: e.target.value }))} style={{ height: 44, borderRadius: 10, border: `1px solid ${C.lineStrong}`, padding: '0 8px', fontFamily: 'inherit', fontSize: 14 }} />
            <span style={{ color: C.muted }}>to</span>
            <input type="date" aria-label="To" value={range.to} min={range.from || undefined} onChange={(e) => setRange(r => ({ ...r, to: e.target.value }))} style={{ height: 44, borderRadius: 10, border: `1px solid ${C.lineStrong}`, padding: '0 8px', fontFamily: 'inherit', fontSize: 14 }} />
          </span>
        )}
      </div>

      {/* Scan type */}
      <div role="group" aria-label="Scan type" style={{ display: 'flex', gap: 6, marginTop: 12, flexWrap: 'wrap', alignItems: 'center' }}>
        <span style={{ fontSize: 13, color: C.muted, marginRight: 4 }}>Scan type</span>
        {[{ k: 'ALL', n: inGroup.length }, ...mods].map(m => {
          const on = activeMod === m.k;
          return (
            <button key={m.k} type="button" aria-pressed={on} onClick={() => { setMod(m.k); setPage(1); }}
              style={{ minHeight: 40, padding: '0 14px', borderRadius: 999, fontSize: 14, fontWeight: 700, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', fontFamily: 'inherit', background: on ? '#1E1B4B' : 'white', color: on ? 'white' : '#374151', border: `1px solid ${on ? '#1E1B4B' : C.lineStrong}` }}>
              <span aria-hidden="true" style={{ display: 'inline-block', width: 10, height: 10, borderRadius: 3, marginRight: 6, background: m.k === 'ALL' ? (on ? 'white' : C.ink) : MOD[m.k].ink }} />
              {m.k === 'ALL' ? 'All' : MOD[m.k].name}&nbsp;<span style={{ opacity: 0.7, fontWeight: 500 }}>{m.n}</span>
            </button>
          );
        })}
      </div>

      {error && <div role="alert" style={{ marginTop: 12, background: '#FEF2F2', border: '1px solid #FECACA', color: C.danger, borderRadius: 12, padding: '12px 16px', fontSize: 14, fontWeight: 600 }}>{error}</div>}

      {/* The table */}
      <section aria-label="Studies" style={{ marginTop: 12, background: 'white', border: `1px solid ${C.line}`, borderRadius: 14, overflow: 'visible' }}>
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14, minWidth: 980 }}>
            <thead>
              <tr style={{ background: C.ground, color: C.muted }}>
                <th scope="col" style={{ padding: '10px 8px 10px 16px', fontWeight: 700, fontSize: 13, textAlign: 'left', width: 64 }}>Picture</th>
                {th('name', 'Patient')}
                {th('type', 'Scan type', { width: 110 })}
                {th('part', 'Body part')}
                {th('when', 'When')}
                {th('size', 'Size', { textAlign: 'right' })}
                <th scope="col" style={{ padding: '10px 8px', fontWeight: 700, fontSize: 13, textAlign: 'left' }}>{pacsOnly ? 'Stage' : 'Linked to'}</th>
                <th scope="col" style={{ padding: '10px 16px 10px 8px', fontWeight: 700, fontSize: 13, textAlign: 'right' }}>Action</th>
              </tr>
            </thead>
            <tbody>
              {loading && shown.length === 0 && [...Array(6)].map((_, i) => (
                <tr key={`sk${i}`} style={{ borderTop: `1px solid #F3F4F6` }}><td colSpan={8} style={{ padding: '14px 16px' }}><div style={{ height: 20, borderRadius: 6, background: '#F3F4F6' }} /></td></tr>
              ))}
              {!loading && shown.length === 0 && (
                <tr><td colSpan={8} style={{ padding: '40px 16px', textAlign: 'center', color: C.muted, fontSize: 15 }}>
                  {studies.length === 0 ? 'No studies for this period. Press Upload pictures, or drop a ZIP or DICOM files anywhere on this page.' : 'No studies match this group and scan type.'}
                </td></tr>
              )}
              {shown.map(s => {
                const mk = modKey(s.modality), st = stand(s), a = actionsFor(s);
                const ready = isReady(s), busy = !ready && !isFailed(s);
                const prog = Number(s.progressTotal) > 0 ? Math.max(3, Math.min(100, Number(s.progressPercent) || 0)) : null;
                const btn = (x, solid) => (
                  <button type="button" disabled={x.needsReady && !ready} onClick={(e) => { e.stopPropagation(); x.run(); }}
                    style={{ minHeight: 40, padding: '0 14px', minWidth: solid != null ? 104 : undefined, borderRadius: 9, fontSize: 14, fontWeight: 700, fontFamily: 'inherit', marginLeft: 6,
                      cursor: x.needsReady && !ready ? 'not-allowed' : 'pointer', opacity: x.needsReady && !ready ? 0.5 : 1,
                      background: solid ? C.primary : 'white', color: solid ? 'white' : (solid === false ? C.primary : C.ink), border: `1px solid ${solid ? C.primary : solid === false ? '#C7D2FE' : C.lineStrong}` }}>
                    {x.label}
                  </button>
                );
                return (
                  <tr key={s.imagingStudyId} data-testid="pacs-row" style={{ borderTop: '1px solid #F3F4F6' }}>
                    <td style={{ padding: '8px 8px 8px 16px' }}>
                      {s.thumbnailUrl
                        ? <img src={s.thumbnailUrl} alt="" style={{ width: 48, height: 48, borderRadius: 8, objectFit: 'cover', background: 'black', display: 'block' }} />
                        : <div aria-hidden="true" style={{ width: 48, height: 48, borderRadius: 8, background: '#0B0F19', color: '#9CA3AF', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 12, fontWeight: 800 }}>{mk}</div>}
                    </td>
                    <td style={{ padding: 8, minWidth: 0 }}>
                      <div style={{ fontWeight: 700, fontSize: 15 }}>{titleCase(s.patientName) || 'Unknown patient'}</div>
                      <div style={{ fontSize: 13, color: C.muted }}>{noPatient(s) ? 'Name as written in the pictures' : s.dicomPatientId ? `ID ${s.dicomPatientId}` : 'No patient ID'}</div>
                    </td>
                    <td style={{ padding: 8 }}><span style={{ display: 'inline-block', fontSize: 13, fontWeight: 800, borderRadius: 8, padding: '4px 10px', color: MOD[mk].ink, background: MOD[mk].bg, whiteSpace: 'nowrap' }}>{MOD[mk].name}</span></td>
                    <td style={{ padding: 8 }}>{titleCase(s.studyDescription) || <span style={{ color: C.faint }}>—</span>}</td>
                    <td style={{ padding: 8, color: '#374151', whiteSpace: 'nowrap' }}>{fmtWhen(s)}</td>
                    <td style={{ padding: 8, textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{fmtBytes(s.sizeBytes)}</td>
                    <td style={{ padding: 8 }}>
                      <span style={chip(st.tone[0], st.tone[1])}>{st.text}</span>
                      {busy && (
                        <div style={{ marginTop: 5 }}>
                          <div aria-hidden="true" style={{ height: 5, width: 120, borderRadius: 3, background: C.line, overflow: 'hidden' }}><div style={{ width: `${prog ?? 30}%`, height: 5, background: C.primary }} /></div>
                          <div style={{ fontSize: 12, color: C.muted, marginTop: 2 }}>Getting ready{prog != null ? ` · ${prog}%` : '…'}</div>
                        </div>
                      )}
                      {isFailed(s) && s.extractionError && <div title={s.extractionError} style={{ fontSize: 12, color: C.danger, marginTop: 3, maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s.extractionError}</div>}
                    </td>
                    <td style={{ padding: '8px 16px 8px 8px', textAlign: 'right', whiteSpace: 'nowrap', position: 'relative' }}>
                      {btn(a.main, a.main.solid ? true : false)}
                      {a.second && btn(a.second)}
                      <button type="button" aria-label="More" aria-expanded={menuFor === s.imagingStudyId} onClick={(e) => { e.stopPropagation(); setMenuFor(m => m === s.imagingStudyId ? null : s.imagingStudyId); }}
                        style={{ width: 40, minHeight: 40, marginLeft: 6, borderRadius: 9, border: `1px solid ${C.lineStrong}`, background: 'white', fontSize: 18, color: '#374151', cursor: 'pointer' }}>⋯</button>
                      {menuFor === s.imagingStudyId && (
                        <div role="menu" style={{ position: 'absolute', right: 16, top: 52, zIndex: 20, background: 'white', border: `1px solid ${C.lineStrong}`, borderRadius: 12, boxShadow: '0 12px 32px rgba(17,24,39,0.18)', padding: 6, minWidth: 210, textAlign: 'left' }}>
                          {[
                            ready && { label: 'Open pictures', run: () => onOpenViewer(s) },
                            ready && { label: pacsOnly ? 'Open report' : 'Write or see report', run: () => onOpenReport(s) },
                            ready && { label: 'Share', run: () => onShare(s) },
                            { label: noPatient(s) ? 'Choose patient' : 'Move to another patient', run: () => onAssign(s, 'patient') },
                            !pacsOnly && { label: s.appointmentId ? 'Move to another visit' : 'Link to a visit', run: () => onAssign(s, 'appointment') },
                            { label: 'Download the pictures', run: () => onExport(s) },
                            { label: 'Read the pictures again', run: () => onRetry(s) },
                            !s.appointmentId && { label: 'Delete', run: () => onDelete(s), danger: true },
                          ].filter(Boolean).map(it => (
                            <button key={it.label} type="button" role="menuitem" onClick={() => { setMenuFor(null); it.run(); }}
                              style={{ display: 'block', width: '100%', textAlign: 'left', border: 'none', background: 'transparent', padding: '10px 12px', borderRadius: 8, fontSize: 14, fontWeight: 600, color: it.danger ? C.danger : C.ink, cursor: 'pointer', fontFamily: 'inherit' }}>
                              {it.label}
                            </button>
                          ))}
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div style={{ padding: '10px 16px', fontSize: 13, color: C.muted, borderTop: '1px solid #F3F4F6', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <span data-testid="pacs-foot">
            Showing {shown.length} of {rows.length} {rows.length === 1 ? 'study' : 'studies'}
            {total > studies.length ? `. Only the newest ${studies.length} of ${total} are loaded; search or pick dates to see older ones.` : ''}
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <button type="button" onClick={onRefresh} style={{ minHeight: 36, padding: '0 12px', borderRadius: 8, border: `1px solid ${C.lineStrong}`, background: 'white', fontSize: 13, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}>Refresh</button>
            {pages > 1 && (
              <>
                <button type="button" disabled={safePage <= 1} onClick={() => setPage(safePage - 1)} style={{ minHeight: 36, padding: '0 12px', borderRadius: 8, border: `1px solid ${C.lineStrong}`, background: 'white', fontSize: 13, fontWeight: 700, cursor: safePage <= 1 ? 'not-allowed' : 'pointer', opacity: safePage <= 1 ? 0.5 : 1, fontFamily: 'inherit' }}>Back</button>
                <span>Page {safePage} of {pages}</span>
                <button type="button" disabled={safePage >= pages} onClick={() => setPage(safePage + 1)} style={{ minHeight: 36, padding: '0 12px', borderRadius: 8, border: `1px solid ${C.lineStrong}`, background: 'white', fontSize: 13, fontWeight: 700, cursor: safePage >= pages ? 'not-allowed' : 'pointer', opacity: safePage >= pages ? 0.5 : 1, fontFamily: 'inherit' }}>Next</button>
              </>
            )}
          </span>
        </div>
      </section>
    </div>
  );
}
