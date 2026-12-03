import React, { useMemo, useState } from 'react';
import { C, FONT } from '../../components/saral/tokens';
import { t, useLang } from '../../i18n';
import useEscape from '../../hooks/useEscape';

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

import { MOD, modKey, isReady, isFailed, noPatient, stageOf, whenOf, titleCase, asUtc, fmtArrived, fmtWhen, fmtBytes, modLabel } from './studyText';

const chip = (ink, bg) => ({ display: 'inline-block', fontSize: 12, fontWeight: 700, borderRadius: 999, padding: '3px 9px', color: ink, background: bg, whiteSpace: 'nowrap' });
const GREEN = ['#166534', '#DCFCE7'], BLUE = ['#3730A3', '#EEF2FF'], ORANGE = ['#9A3412', '#FFEDD5'], AMBER = ['#92400E', '#FEF3C7'], RED = ['#B91C1C', '#FEE2E2'];

const PAGE = 25;

export default function PacsBoard({
  pacsOnly, phone = false, studies, total, loading, error, storage, uploads,
  q, setQ, period, setPeriod, range, setRange,
  onUpload, onDropFiles, onRefresh,
  onOpenViewer, onOpenReport, onShare, onAssign, onExport, onRetry, onDelete,
}) {
  useLang(); // re-draw when the language changes
  const [group, setGroup] = useState('all');
  const [mod, setMod] = useState('ALL');
  const [sort, setSort] = useState({ by: 'when', dir: 'desc' });
  const [page, setPage] = useState(1);
  const [menuFor, setMenuFor] = useState(null);
  useEscape(() => setMenuFor(null), !!menuFor);
  const [dragOver, setDragOver] = useState(false);

  // ── Groups ───────────────────────────────────────────────────────────────
  const groups = useMemo(() => {
    const n = (f) => studies.filter(f).length;
    return pacsOnly
      ? [
        { id: 'toreport', label: t('cp.g.toreport'), color: '#C2410C', test: (s) => !noPatient(s) && stageOf(s) === 'toreport' },
        { id: 'writing', label: t('cp.g.writing'), color: '#92400E', test: (s) => stageOf(s) === 'writing' },
        { id: 'signed', label: t('cp.g.signed'), color: '#166534', test: (s) => stageOf(s) === 'signed' },
        { id: 'none', label: t('cp.g.none'), color: '#C2410C', test: noPatient },
        { id: 'all', label: t('cp.g.all'), color: C.ink, test: () => true },
      ].map(g => ({ ...g, count: n(g.test) }))
      : [
        { id: 'all', label: t('cp.g.all'), color: C.ink, test: () => true },
        { id: 'visit', label: t('cp.g.visit'), color: '#166534', test: (s) => !!s.appointmentId },
        { id: 'patient', label: t('cp.g.patient'), color: '#3730A3', test: (s) => !s.appointmentId && !!s.patientId },
        { id: 'none', label: t('cp.g.none'), color: '#C2410C', test: noPatient },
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
        aria-label={t('cp.sortBy', { col: label })}>
        {label}{sort.by === col ? (sort.dir === 'asc' ? ' ▴' : ' ▾') : ''}
      </button>
    </th>
  );

  const stand = (s) => {
    if (isFailed(s)) return { text: t('cp.s.failed'), tone: RED };
    if (noPatient(s)) return { text: t('cp.s.none'), tone: ORANGE };
    if (pacsOnly) {
      const st = stageOf(s);
      return st === 'signed' ? { text: t('cp.s.signed'), tone: GREEN } : st === 'writing' ? { text: t('cp.s.writing'), tone: AMBER } : { text: t('cp.s.toreport'), tone: ORANGE };
    }
    if (s.appointmentId) return { text: s.reportStatus === 'Finalized' ? t('cp.s.visitSigned') : t('cp.s.visit'), tone: GREEN };
    return { text: t('cp.s.patient'), tone: BLUE };
  };

  const actionsFor = (s) => {
    if (isFailed(s)) return { main: { label: t('cp.a.retry'), run: () => onRetry(s), solid: true }, second: null };
    if (noPatient(s)) return { main: { label: t('cp.a.choose'), run: () => onAssign(s, 'patient'), solid: true }, second: { label: t('cp.a.open'), run: () => onOpenViewer(s), needsReady: true } };
    if (pacsOnly) {
      const st = stageOf(s);
      return {
        main: { label: st === 'signed' ? t('cp.a.seeReport') : st === 'writing' ? t('cp.a.continue') : t('cp.a.write'), run: () => onOpenReport(s), solid: st !== 'signed', needsReady: true },
        second: { label: t('cp.a.share'), run: () => onShare(s), needsReady: true },
      };
    }
    return {
      main: { label: t('cp.a.open'), run: () => onOpenViewer(s), needsReady: true },
      second: s.appointmentId ? { label: t('cp.a.share'), run: () => onShare(s), needsReady: true } : { label: t('cp.a.link'), run: () => onAssign(s, 'appointment') },
    };
  };

  const menuItems = (s, ready) => [
                            ready && { label: t('cp.m.pictures'), run: () => onOpenViewer(s) },
                            ready && { label: pacsOnly ? t('cp.m.report') : t('cp.m.reportBoth'), run: () => onOpenReport(s) },
                            ready && { label: t('cp.a.share'), run: () => onShare(s) },
                            { label: noPatient(s) ? t('cp.a.choose') : t('cp.m.movePatient'), run: () => onAssign(s, 'patient') },
                            !pacsOnly && { label: s.appointmentId ? t('cp.m.moveVisit') : t('cp.a.link'), run: () => onAssign(s, 'appointment') },
                            { label: t('cp.m.download'), run: () => onExport(s) },
                            { label: t('cp.m.reread'), run: () => onRetry(s) },
                            !s.appointmentId && { label: t('cp.m.delete'), run: () => onDelete(s), danger: true },
                          ].filter(Boolean);

  const periodBtn = (id, label) => (
    <button key={id} type="button" aria-pressed={period === id} onClick={() => { setPeriod(id); setPage(1); }}
      style={{ minHeight: 38, padding: '0 12px', border: 'none', borderRadius: 7, fontSize: 14, fontFamily: 'inherit', cursor: 'pointer', background: period === id ? '#1E1B4B' : 'transparent', color: period === id ? 'white' : C.muted, fontWeight: period === id ? 700 : 500 }}>
      {label}
    </button>
  );

  const pct = storage?.quota ? Math.min(100, Math.round((storage.used / storage.quota) * 100)) : null;

  return (
    <div data-testid="pacs-board" style={{ fontFamily: FONT, color: C.ink, background: '#F6F7FB', minHeight: '100%', padding: phone ? '12px 12px 24px' : '20px 24px 24px', boxSizing: 'border-box', position: 'relative' }}
      onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
      onDragLeave={(e) => { if (e.currentTarget === e.target) setDragOver(false); }}
      onDrop={(e) => { e.preventDefault(); setDragOver(false); onDropFiles(e.dataTransfer.files); }}
      onClick={() => menuFor && setMenuFor(null)}>

      {dragOver && (
        <div style={{ position: 'absolute', inset: 8, zIndex: 30, border: `3px dashed ${C.primary}`, background: 'rgba(238,242,255,0.92)', borderRadius: 18, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 22, fontWeight: 800, color: C.primary, pointerEvents: 'none' }}>
          {t('cp.dropHere')}
        </div>
      )}

      {/* Title, space used, upload */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap' }}>
        <div>
          <h1 style={{ margin: 0, fontSize: phone ? 22 : 24, fontWeight: 800 }}>{t('cp.title')}</h1>
          <div style={{ fontSize: 14, color: C.muted, marginTop: 4 }}>
            {pacsOnly ? t('cp.subPacs') : t('cp.subBoth')}
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
          <div style={{ minWidth: 190 }} data-testid="pacs-space">
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, color: C.muted, gap: 12 }}>
              <span>{t('cp.space')}</span>
              <b style={{ color: C.ink, fontWeight: 600 }}>{storage?.quota ? t('cp.usedOf', { a: fmtBytes(storage.used), b: fmtBytes(storage.quota) }) : fmtBytes(storage?.used)}</b>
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
            {t('cp.upload')}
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
                    {u.error ? `${t('cp.uploadFailed')}: ${u.error}` : u.stage === 'done' ? t('cp.uploaded') : `${t('cp.uploading')} ${p}%`}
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
            <div style={{ fontSize: 13, color: '#C7D2FE' }}>{t('cp.next')}</div>
            <div style={{ fontSize: 18, fontWeight: 800 }}>
              {titleCase(next.patientName) || t('cp.unknownPatient')} · {modLabel(modKey(next.modality))}{next.studyDescription ? ` ${titleCase(next.studyDescription)}` : ''}
              <span style={{ fontSize: 14, fontWeight: 600, color: '#FDBA74' }}> · {t('cp.arrived')} {fmtArrived(next.createdAt)}</span>
            </div>
          </div>
          <button type="button" onClick={() => onOpenReport(next)}
            style={{ border: 'none', background: 'white', color: '#1E1B4B', fontSize: 16, fontWeight: 800, borderRadius: 12, padding: '14px 22px', cursor: 'pointer', fontFamily: 'inherit' }}>
            {t('cp.startThis')}
          </button>
        </div>
      )}

      {/* Studies that still need a person */}
      {(noneCount > 0 || patientOnlyCount > 0) && activeGroup.id !== 'none' && (
        <div role="status" data-testid="pacs-sort" style={{ marginTop: 16, background: '#FFF7ED', border: '1px solid #FED7AA', borderRadius: 14, padding: '12px 16px', display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', color: C.dueInk }}>
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 8v5M12 16v.5" /></svg>
          <span style={{ flex: '1 1 220px', fontSize: 15, fontWeight: 700 }}>
            {[noneCount > 0 ? (noneCount === 1 ? t('cp.noPatientN1') : t('cp.noPatientN', { n: noneCount })) : '',
              patientOnlyCount > 0 ? (patientOnlyCount === 1 ? t('cp.noVisitN1') : t('cp.noVisitN', { n: patientOnlyCount })) : ''].filter(Boolean).join(`, ${t('cp.and')} `)}.
          </span>
          <button type="button" onClick={() => { setGroup(noneCount > 0 ? 'none' : 'patient'); setMod('ALL'); setPage(1); }}
            style={{ minHeight: 42, padding: '0 16px', borderRadius: 10, border: 'none', background: C.due, color: 'white', fontSize: 15, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}>
            {t('cp.sortOut')}
          </button>
        </div>
      )}

      {/* Groups, search, period */}
      <div style={{ display: 'flex', gap: 10, marginTop: 16, alignItems: 'center', flexWrap: 'wrap' }}>
        <div role="tablist" aria-label="Group" style={phone ? { display: 'flex', gap: 8, overflowX: 'auto', flex: '1 1 100%', paddingBottom: 2 } : { display: 'flex', gap: 8, flexWrap: 'wrap', flex: 1 }}>
          {groups.map(g => (
            <button key={g.id} type="button" role="tab" aria-selected={activeGroup.id === g.id} onClick={() => { setGroup(g.id); setPage(1); }}
              style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 50, padding: '6px 14px', borderRadius: 12, cursor: 'pointer', background: 'white', fontFamily: 'inherit', flex: 'none', whiteSpace: 'nowrap', border: activeGroup.id === g.id ? `2px solid ${C.primary}` : `1px solid ${C.line}` }}>
              <span style={{ fontSize: 20, fontWeight: 800, color: g.color }}>{g.count}</span>
              <span style={{ fontSize: 13, fontWeight: 600, color: '#374151' }}>{g.label}</span>
            </button>
          ))}
        </div>
        <label style={{ flex: phone ? '1 1 100%' : '0 1 300px', display: 'flex', alignItems: 'center', gap: 8, background: 'white', border: `1px solid ${C.lineStrong}`, borderRadius: 10, padding: '0 12px', height: 44 }}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={C.muted} strokeWidth="2" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.500-3.500" /></svg>
          <input type="search" aria-label={t('cp.searchLabel')} placeholder={t('cp.search')} value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }}
            style={{ border: 'none', outline: 'none', fontSize: 14, flex: 1, background: 'transparent', fontFamily: 'inherit', minWidth: 0 }} />
        </label>
        <div role="group" aria-label="When" style={{ display: 'flex', background: 'white', border: `1px solid ${C.lineStrong}`, borderRadius: 10, padding: 3 }}>
          {periodBtn('today', t('cp.today'))}{periodBtn('week', t('cp.week'))}{periodBtn('all', t('cp.allTime'))}{periodBtn('range', t('cp.dates'))}
        </div>
        {period === 'range' && (
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <input type="date" aria-label={t('cp.from')} value={range.from} max={range.to || undefined} onChange={(e) => setRange(r => ({ ...r, from: e.target.value }))} style={{ height: 44, borderRadius: 10, border: `1px solid ${C.lineStrong}`, padding: '0 8px', fontFamily: 'inherit', fontSize: 14 }} />
            <span style={{ color: C.muted }}>{t('cp.to')}</span>
            <input type="date" aria-label={t('cp.to')} value={range.to} min={range.from || undefined} onChange={(e) => setRange(r => ({ ...r, to: e.target.value }))} style={{ height: 44, borderRadius: 10, border: `1px solid ${C.lineStrong}`, padding: '0 8px', fontFamily: 'inherit', fontSize: 14 }} />
          </span>
        )}
      </div>

      {/* Scan type */}
      <div role="group" aria-label="Scan type" style={{ display: 'flex', gap: 6, marginTop: 12, flexWrap: 'wrap', alignItems: 'center' }}>
        <span style={{ fontSize: 13, color: C.muted, marginRight: 4 }}>{t('cp.scanType')}</span>
        {[{ k: 'ALL', n: inGroup.length }, ...mods].map(m => {
          const on = activeMod === m.k;
          return (
            <button key={m.k} type="button" aria-pressed={on} onClick={() => { setMod(m.k); setPage(1); }}
              style={{ minHeight: 40, padding: '0 14px', borderRadius: 999, fontSize: 14, fontWeight: 700, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', fontFamily: 'inherit', background: on ? '#1E1B4B' : 'white', color: on ? 'white' : '#374151', border: `1px solid ${on ? '#1E1B4B' : C.lineStrong}` }}>
              <span aria-hidden="true" style={{ display: 'inline-block', width: 10, height: 10, borderRadius: 3, marginRight: 6, background: m.k === 'ALL' ? (on ? 'white' : C.ink) : MOD[m.k].ink }} />
              {m.k === 'ALL' ? t('cp.allTypes') : modLabel(m.k)}&nbsp;<span style={{ opacity: 0.7, fontWeight: 500 }}>{m.n}</span>
            </button>
          );
        })}
      </div>

      {error && <div role="alert" style={{ marginTop: 12, background: '#FEF2F2', border: '1px solid #FECACA', color: C.danger, borderRadius: 12, padding: '12px 16px', fontSize: 14, fontWeight: 600 }}>{error}</div>}

      {/* The table */}
      <section aria-label="Studies" style={{ marginTop: 12, background: 'white', border: `1px solid ${C.line}`, borderRadius: 14, overflow: 'visible' }}>
        {phone ? (
          <div data-testid="pacs-cards" style={{ display: 'grid', gap: 10, padding: 10 }}>
            {loading && shown.length === 0 && [...Array(4)].map((_, i) => <div key={`sk${i}`} style={{ height: 120, borderRadius: 14, background: '#F3F4F6' }} />)}
            {!loading && shown.length === 0 && <div style={{ padding: '32px 12px', textAlign: 'center', color: C.muted, fontSize: 15 }}>{studies.length === 0 ? t('cp.emptyPhone') : t('cp.emptyFilter')}</div>}
            {shown.map(s => {
              const mk = modKey(s.modality), st = stand(s), a = actionsFor(s);
              const ready = isReady(s), busy = !ready && !isFailed(s);
              const prog = Number(s.progressTotal) > 0 ? Math.max(3, Math.min(100, Number(s.progressPercent) || 0)) : null;
              const cb = (x, solid) => (
                <button type="button" disabled={x.needsReady && !ready} onClick={(e) => { e.stopPropagation(); x.run(); }}
                  style={{ flex: 1, minHeight: 46, padding: '0 12px', borderRadius: 10, fontSize: 15, fontWeight: 700, fontFamily: 'inherit', opacity: x.needsReady && !ready ? 0.5 : 1,
                    background: solid ? C.primary : 'white', color: solid ? 'white' : C.primary, border: `1px solid ${solid ? C.primary : '#C7D2FE'}` }}>{x.label}</button>
              );
              return (
                <div key={s.imagingStudyId} data-testid="pacs-row" style={{ border: `1px solid ${C.line}`, borderRadius: 14, padding: 12, background: 'white', display: 'grid', gap: 10, position: 'relative' }}>
                  <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
                    {s.thumbnailUrl
                      ? <img src={s.thumbnailUrl} alt="" style={{ width: 52, height: 52, borderRadius: 10, objectFit: 'cover', background: 'black', flex: 'none' }} />
                      : <div aria-hidden="true" style={{ width: 52, height: 52, borderRadius: 10, background: '#0B0F19', color: '#9CA3AF', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 12, fontWeight: 800, flex: 'none' }}>{mk}</div>}
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ fontWeight: 700, fontSize: 16, overflowWrap: 'anywhere' }}>{titleCase(s.patientName) || t('cp.unknownPatient')}</div>
                      <div style={{ fontSize: 13, color: C.muted }}>{[titleCase(s.studyDescription), fmtWhen(s), fmtBytes(s.sizeBytes) !== '—' ? fmtBytes(s.sizeBytes) : ''].filter(Boolean).join(' · ')}</div>
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                    <span style={{ fontSize: 13, fontWeight: 800, borderRadius: 8, padding: '4px 10px', color: MOD[mk].ink, background: MOD[mk].bg }}>{modLabel(mk)}</span>
                    <span style={chip(st.tone[0], st.tone[1])}>{st.text}</span>
                    {busy && <span style={{ fontSize: 13, color: C.muted }}>{t('cp.gettingReady')}{prog != null ? ` · ${prog}%` : '…'}</span>}
                  </div>
                  <div style={{ display: 'flex', gap: 8 }}>
                    {cb(a.main, !!a.main.solid)}
                    {a.second && cb(a.second, false)}
                    <button type="button" aria-label={t('cp.a.more')} aria-expanded={menuFor === s.imagingStudyId} onClick={(e) => { e.stopPropagation(); setMenuFor(m => m === s.imagingStudyId ? null : s.imagingStudyId); }}
                      style={{ flex: 'none', width: 46, minHeight: 46, borderRadius: 10, border: `1px solid ${C.lineStrong}`, background: 'white', fontSize: 18, color: '#374151' }}>⋯</button>
                  </div>
                  {menuFor === s.imagingStudyId && (
                    <div role="menu" style={{ border: `1px solid ${C.lineStrong}`, borderRadius: 12, padding: 6, background: C.ground }}>
                      {menuItems(s, ready).map(it => (
                        <button key={it.label} type="button" role="menuitem" onClick={() => { setMenuFor(null); it.run(); }}
                          style={{ display: 'block', width: '100%', textAlign: 'left', border: 'none', background: 'transparent', padding: '12px 12px', borderRadius: 8, fontSize: 15, fontWeight: 600, color: it.danger ? C.danger : C.ink, fontFamily: 'inherit' }}>{it.label}</button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14, minWidth: 980 }}>
            <thead>
              <tr style={{ background: C.ground, color: C.muted }}>
                <th scope="col" style={{ padding: '10px 8px 10px 16px', fontWeight: 700, fontSize: 13, textAlign: 'left', width: 64 }}>{t('cp.h.picture')}</th>
                {th('name', t('cp.h.patient'))}
                {th('type', t('cp.h.type'), { width: 110 })}
                {th('part', t('cp.h.part'))}
                {th('when', t('cp.h.when'))}
                {th('size', t('cp.h.size'), { textAlign: 'right' })}
                <th scope="col" style={{ padding: '10px 8px', fontWeight: 700, fontSize: 13, textAlign: 'left' }}>{pacsOnly ? t('cp.h.stage') : t('cp.h.linked')}</th>
                <th scope="col" style={{ padding: '10px 16px 10px 8px', fontWeight: 700, fontSize: 13, textAlign: 'right' }}>{t('cp.h.action')}</th>
              </tr>
            </thead>
            <tbody>
              {loading && shown.length === 0 && [...Array(6)].map((_, i) => (
                <tr key={`sk${i}`} style={{ borderTop: `1px solid #F3F4F6` }}><td colSpan={8} style={{ padding: '14px 16px' }}><div style={{ height: 20, borderRadius: 6, background: '#F3F4F6' }} /></td></tr>
              ))}
              {!loading && shown.length === 0 && (
                <tr><td colSpan={8} style={{ padding: '40px 16px', textAlign: 'center', color: C.muted, fontSize: 15 }}>
                  {studies.length === 0 ? t('cp.emptyAll') : t('cp.emptyFilter')}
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
                      <div style={{ fontWeight: 700, fontSize: 15 }}>{titleCase(s.patientName) || t('cp.unknownPatient')}</div>
                      <div style={{ fontSize: 13, color: C.muted }}>{noPatient(s) ? t('cp.nameFromPictures') : s.dicomPatientId ? t('cp.id', { id: s.dicomPatientId }) : t('cp.noId')}</div>
                    </td>
                    <td style={{ padding: 8 }}><span style={{ display: 'inline-block', fontSize: 13, fontWeight: 800, borderRadius: 8, padding: '4px 10px', color: MOD[mk].ink, background: MOD[mk].bg, whiteSpace: 'nowrap' }}>{modLabel(mk)}</span></td>
                    <td style={{ padding: 8 }}>{titleCase(s.studyDescription) || <span style={{ color: C.faint }}>—</span>}</td>
                    <td style={{ padding: 8, color: '#374151', whiteSpace: 'nowrap' }}>{fmtWhen(s)}</td>
                    <td style={{ padding: 8, textAlign: 'right', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{fmtBytes(s.sizeBytes)}</td>
                    <td style={{ padding: 8 }}>
                      <span style={chip(st.tone[0], st.tone[1])}>{st.text}</span>
                      {busy && (
                        <div style={{ marginTop: 5 }}>
                          <div aria-hidden="true" style={{ height: 5, width: 120, borderRadius: 3, background: C.line, overflow: 'hidden' }}><div style={{ width: `${prog ?? 30}%`, height: 5, background: C.primary }} /></div>
                          <div style={{ fontSize: 12, color: C.muted, marginTop: 2 }}>{t('cp.gettingReady')}{prog != null ? ` · ${prog}%` : '…'}</div>
                        </div>
                      )}
                      {isFailed(s) && s.extractionError && <div title={s.extractionError} style={{ fontSize: 12, color: C.danger, marginTop: 3, maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s.extractionError}</div>}
                    </td>
                    <td style={{ padding: '8px 16px 8px 8px', textAlign: 'right', whiteSpace: 'nowrap', position: 'relative' }}>
                      {btn(a.main, a.main.solid ? true : false)}
                      {a.second && btn(a.second)}
                      <button type="button" aria-label={t('cp.a.more')} aria-expanded={menuFor === s.imagingStudyId} onClick={(e) => { e.stopPropagation(); setMenuFor(m => m === s.imagingStudyId ? null : s.imagingStudyId); }}
                        style={{ width: 40, minHeight: 40, marginLeft: 6, borderRadius: 9, border: `1px solid ${C.lineStrong}`, background: 'white', fontSize: 18, color: '#374151', cursor: 'pointer' }}>⋯</button>
                      {menuFor === s.imagingStudyId && (
                        <div role="menu" style={{ position: 'absolute', right: 16, top: 52, zIndex: 20, background: 'white', border: `1px solid ${C.lineStrong}`, borderRadius: 12, boxShadow: '0 12px 32px rgba(17,24,39,0.18)', padding: 6, minWidth: 210, textAlign: 'left' }}>
                          {menuItems(s, ready).map(it => (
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
        )}
        <div style={{ padding: '10px 16px', fontSize: 13, color: C.muted, borderTop: '1px solid #F3F4F6', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <span data-testid="pacs-foot">
            {rows.length === 1 ? t('cp.showing1', { a: shown.length }) : t('cp.showing', { a: shown.length, b: rows.length })}
            {total > studies.length ? `. ${t('cp.onlyNewest', { a: studies.length, b: total })}` : ''}
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <button type="button" onClick={onRefresh} style={{ minHeight: 36, padding: '0 12px', borderRadius: 8, border: `1px solid ${C.lineStrong}`, background: 'white', fontSize: 13, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}>{t('cp.refresh')}</button>
            {pages > 1 && (
              <>
                <button type="button" disabled={safePage <= 1} onClick={() => setPage(safePage - 1)} style={{ minHeight: 36, padding: '0 12px', borderRadius: 8, border: `1px solid ${C.lineStrong}`, background: 'white', fontSize: 13, fontWeight: 700, cursor: safePage <= 1 ? 'not-allowed' : 'pointer', opacity: safePage <= 1 ? 0.5 : 1, fontFamily: 'inherit' }}>{t('cp.back')}</button>
                <span>{t('cp.page', { a: safePage, b: pages })}</span>
                <button type="button" disabled={safePage >= pages} onClick={() => setPage(safePage + 1)} style={{ minHeight: 36, padding: '0 12px', borderRadius: 8, border: `1px solid ${C.lineStrong}`, background: 'white', fontSize: 13, fontWeight: 700, cursor: safePage >= pages ? 'not-allowed' : 'pointer', opacity: safePage >= pages ? 0.5 : 1, fontFamily: 'inherit' }}>{t('cp.nextPage')}</button>
              </>
            )}
          </span>
        </div>
      </section>
    </div>
  );
}
