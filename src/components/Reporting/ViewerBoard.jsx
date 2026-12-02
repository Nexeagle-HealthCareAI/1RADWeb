import React from 'react';
import AdvancedDicomViewer from '../AdvancedDicomViewer';

/**
 * The picture viewer screen, built to the "3 · DICOM viewer" design.
 *
 *   picture sets (left rail) | one large picture | seven named tools along the bottom
 *
 * Everything a doctor uses all day has a plain name and one place: Scroll,
 * Zoom, Bright, Measure, Arrow, Keep, Compare. Every other tool the viewer has
 * (angles, regions, magnifier, flip, rotate, layouts…) is behind More, so
 * nothing is lost. The engine underneath is the same <AdvancedDicomViewer>;
 * this file is only the screen around it.
 */

const T = {
  ink: '#E5E7EB', bright: '#F9FAFB', dim: '#9CA3AF', line: '#1F2937', panel: 'rgba(11,15,25,.94)', soft: '#111827',
  on: '#4F46E5', accent: '#A5B4FC', yellow: '#FACC15', green: '#86EFAC',
};
const FONT = "'Inter', system-ui, sans-serif";

// The seven everyday tools. `id` is the engine's tool name; Keep and Compare are actions.
const MAIN = [
  { key: 'scroll', id: 'StackScrollTool', label: 'Scroll', hint: 'The wheel always scrolls. Drag up and down to scroll too.' },
  { key: 'zoom', id: 'ZoomTool', label: 'Zoom', hint: 'Drag up to go closer, down to go back.' },
  { key: 'bright', id: 'WindowLevelTool', label: 'Bright', hint: 'Drag to make it lighter or darker. On CT, press 1 to 4 for the ready settings.' },
  { key: 'measure', id: 'LengthTool', label: 'Measure', hint: 'Drag across what you want to measure. The size shows on the picture and can go into the report.' },
  { key: 'arrow', id: 'ArrowAnnotateTool', label: 'Arrow', hint: 'Press on the picture to point at something and add a note.' },
  { key: 'keep', label: 'Keep', hint: 'Keeps this picture. Kept pictures print with the report.' },
  { key: 'compare', label: 'Compare', hint: 'Shows a second picture set beside this one. They scroll together.' },
];
const MORE_TOOLS = [
  ['PanTool', 'Move the picture', 'P'], ['BidirectionalTool', 'Length and width', 'B'], ['AngleTool', 'Angle', 'A'], ['CobbAngleTool', 'Spine curve angle', 'C'],
  ['HeightTool', 'Height', 'H'], ['EllipticalROITool', 'Oval area', 'E'], ['CircleROITool', 'Round area', 'O'], ['RectangleROITool', 'Box area', 'R'],
  ['PlanarFreehandROITool', 'Draw an area by hand', 'F'], ['ProbeTool', 'Density at a point', 'U'], ['AdvancedMagnifyTool', 'Magnifying glass', 'M'],
];
const WHEEL = [
  { key: 'measure', label: 'Measure' }, { key: 'zoom', label: 'Zoom' }, { key: 'keep', label: 'Keep' },
  { key: 'arrow', label: 'Arrow' }, { key: 'bright', label: 'Bright' }, { key: 'reset', label: 'Reset' },
];

function icon(key) {
  const p = { width: 22, height: 22, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2.2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true };
  switch (key) {
    case 'scroll': return <svg {...p}><path d="M12 3v18M8 7l4-4 4 4M8 17l4 4 4-4" /></svg>;
    case 'zoom': return <svg {...p}><circle cx="11" cy="11" r="7" /><path d="m20 20-3.500-3.500M11 8v6M8 11h6" /></svg>;
    case 'bright': return <svg {...p}><circle cx="12" cy="12" r="8" /><path d="M12 4v16" /><path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor" stroke="none" /></svg>;
    case 'measure': return <svg {...p}><path d="M3 17 17 3l4 4L7 21z" /><path d="m7 13 2 2M10 10l2 2M13 7l2 2" /></svg>;
    case 'arrow': return <svg {...p}><path d="M5 19 19 5M9 5h10v10" /></svg>;
    case 'keep': return <svg {...p}><path d="m12 3 2.700 5.600 6.100.900-4.400 4.300 1 6.100L12 17l-5.400 2.900 1-6.100L3.200 9.500l6.100-.900z" /></svg>;
    case 'compare': return <svg {...p}><rect x="3" y="5" width="7.500" height="14" rx="1.500" /><rect x="13.500" y="5" width="7.500" height="14" rx="1.500" /></svg>;
    default: return <svg {...p}><circle cx="5" cy="12" r="1.500" fill="currentColor" /><circle cx="12" cy="12" r="1.500" fill="currentColor" /><circle cx="19" cy="12" r="1.500" fill="currentColor" /></svg>;
  }
}

// Ready brightness settings make sense on CT only (they are in Hounsfield units).
function windowSet(modality, studyName) {
  if (String(modality || '').toUpperCase() !== 'CT') return [];
  const s = String(studyName || '').toLowerCase();
  if (/brain|head|skull|orbit|pns|sinus|temporal/.test(s)) return ['Brain', 'Bone', 'Abdomen', 'Lung'];
  if (/chest|thorax|lung|hrct/.test(s)) return ['Lung', 'Mediastinum', 'Bone', 'Abdomen'];
  if (/spine|cervical|lumbar|dorsal/.test(s)) return ['Spine', 'Bone', 'Abdomen', 'Lung'];
  return ['Abdomen', 'Liver', 'Lung', 'Bone'];
}
const WINDOW_WORD = { Abdomen: 'Soft tissue', Mediastinum: 'Chest centre' };

/** "4.1 cm", "4.1 × 3.6 cm", "38°" … from what the engine measured. */
function measurementText(m) {
  const stats = m?.data?.cachedStats ? Object.values(m.data.cachedStats).find(v => v && typeof v === 'object') : null;
  if (!stats) return '';
  const cm = (mm) => (mm >= 10 ? `${(mm / 10).toFixed(1)} cm` : `${Math.round(mm)} mm`);
  if (Number.isFinite(stats.length) && Number.isFinite(stats.width) && stats.width > 0) return `${(stats.length / 10).toFixed(1)} × ${(stats.width / 10).toFixed(1)} cm`;
  if (Number.isFinite(stats.length)) return cm(stats.length);
  if (Number.isFinite(stats.height)) return cm(stats.height);
  if (Number.isFinite(stats.angle)) return `${Math.round(stats.angle)}°`;
  if (Number.isFinite(stats.area)) {
    const area = stats.area >= 100 ? `${(stats.area / 100).toFixed(1)} cm²` : `${Math.round(stats.area)} mm²`;
    return Number.isFinite(stats.mean) ? `${area}, average ${Math.round(stats.mean)}${m.modalityUnit || ''}` : area;
  }
  if (Number.isFinite(stats.value)) return `${Math.round(stats.value)}`;
  return '';
}

export default function ViewerBoard({
  isSyncEnabled, isHistoricalMode, annotationKey = null,
  activeAppointment, activeServiceId, activeServiceMod, studyName = '',
  activeAssetIndex, setActiveAssetIndex, setActiveMetadata,
  activeTool, setActiveTool, cineEnabled, setCineEnabled, currentSlice, setCurrentSlice,
  layoutMode, setLayoutMode, resetTrigger, setResetTrigger, setShowShortcutsHelp,
  keyImages = [], toggleKeyImage, loadingProgress, processingStatus, historicalStudyContext,
  visibleUploadedFiles = [], viewportProps, setViewportProps,
  handleFileChange, handleRestoreCurrentStudy, hydrateZipAsset, loading,
  onMeasurement, onBackToReport, onPutInReport,
}) {
  // The viewer owns the screen: the app's side menu and top bars step aside.
  React.useEffect(() => {
    document.body.classList.add('rp-focus');
    return () => document.body.classList.remove('rp-focus');
  }, []);

  const sets = visibleUploadedFiles;
  const active = sets[activeAssetIndex % Math.max(1, sets.length)] || null;
  const files = Array.isArray(active?.rawFiles) ? active.rawFiles : [];
  const total = files.length;
  const needsLoad = !!active?.needsHydration && !total;

  const [compare, setCompare] = React.useState(false);
  const [compareIdx, setCompareIdx] = React.useState(null);
  const [moreOpen, setMoreOpen] = React.useState(false);
  const [win, setWin] = React.useState(null);
  const [wheel, setWheel] = React.useState(null); // { x, y }
  const [lastM, setLastM] = React.useState(null); // { text, slice, set, sent }
  const [flash, setFlash] = React.useState('');
  const mainRef = React.useRef(null);

  const windows = React.useMemo(() => windowSet(activeServiceMod || activeAppointment?.modality, studyName), [activeServiceMod, activeAppointment?.modality, studyName]);
  const command = (detail) => window.dispatchEvent(new CustomEvent('dicom-viewer:command', { detail }));
  const say = (text) => setFlash(text);
  React.useEffect(() => {
    if (!flash) return undefined;
    const t = window.setTimeout(() => setFlash(''), 2600);
    return () => window.clearTimeout(t);
  }, [flash]);

  const isKept = (f) => !!f && (keyImages.includes(f.name) || (!!f.sopInstanceUID && keyImages.includes(f.sopInstanceUID)));
  const keptHere = isKept(files[currentSlice - 1]);
  // Say so only once the picture really is kept (the page may refuse, e.g. while the study is still being read).
  const keptSeen = React.useRef({ key: '', kept: false });
  React.useEffect(() => {
    const key = `${activeAssetIndex}:${currentSlice}`;
    const was = keptSeen.current;
    keptSeen.current = { key, kept: keptHere };
    if (was.key === key && was.kept !== keptHere) setFlash(keptHere ? 'Kept. It will print with the report.' : 'This picture is no longer kept.');
  }, [keptHere, activeAssetIndex, currentSlice]);
  const keptMarks = React.useMemo(() => files.map((f, i) => (isKept(f) ? i : -1)).filter(i => i >= 0), [files, keyImages]); // eslint-disable-line react-hooks/exhaustive-deps

  const second = compare && sets.length > 1 ? sets[(compareIdx ?? (activeAssetIndex + 1)) % sets.length] : null;
  const mainKey = MAIN.find(t => t.id && t.id === activeTool)?.key || (MORE_TOOLS.some(t => t[0] === activeTool) ? 'more' : 'scroll');

  const run = (key) => {
    setWheel(null); setMoreOpen(false);
    const def = MAIN.find(t => t.key === key);
    if (def?.id) { setActiveTool(def.id); return; }
    if (key === 'keep') { if (total) toggleKeyImage(); return; }
    if (key === 'compare') {
      if (sets.length < 2) { say('This study has one picture set, so there is nothing to put beside it.'); return; }
      setCompare(c => !c); if (layoutMode !== '1x1') setLayoutMode('1x1'); return;
    }
    if (key === 'reset') { setWin(null); setViewportProps({ invert: false, flipHorizontal: false, flipVertical: false, rotation: 0 }); setResetTrigger(v => v + 1); }
  };

  // 1–4 pick a ready brightness setting (CT). Other keys stay with the page's own shortcuts.
  React.useEffect(() => {
    if (!windows.length) return undefined;
    const onKey = (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName || '') || e.target?.isContentEditable) return;
      const i = ['1', '2', '3', '4'].indexOf(e.key);
      if (i >= 0 && windows[i]) { setWin(windows[i]); window.dispatchEvent(new CustomEvent('dicom-viewer:command', { detail: { preset: windows[i] } })); }
      if (e.key === 'Escape') { setWheel(null); setMoreOpen(false); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [windows]);

  // Right-click without dragging opens the quick wheel. A right-drag is left to the engine.
  const rightDown = React.useRef(null);
  const onMouseDown = (e) => { if (e.button === 2) rightDown.current = { x: e.clientX, y: e.clientY }; else if (wheel) setWheel(null); };
  const onContextMenu = (e) => {
    e.preventDefault();
    const d = rightDown.current; rightDown.current = null;
    if (d && Math.hypot(e.clientX - d.x, e.clientY - d.y) > 6) return;
    const box = mainRef.current?.getBoundingClientRect();
    if (!box) return;
    setWheel({ x: Math.max(110, Math.min(box.width - 110, e.clientX - box.left)), y: Math.max(110, Math.min(box.height - 190, e.clientY - box.top)) });
  };

  const seek = (e) => {
    if (!total) return;
    const box = e.currentTarget.getBoundingClientRect();
    const index = Math.round(Math.max(0, Math.min(1, (e.clientX - box.left) / box.width)) * (total - 1));
    command({ goto: index });
  };
  const dragging = React.useRef(false);

  // The set's own name (Plain, Venous…), without the patient's name in front of it.
  const setTitle = (f, i) => {
    const own = f?.seriesDesc || f?.seriesDescription || f?.metadata?.seriesDescription;
    if (own && own !== 'UNNAMED_SERIES') return String(own);
    let n = String(f?.name || `Set ${i + 1}`).replace(/\.(zip|dcm|dicom)$/i, '').replace(/[_-]+/g, ' ').trim();
    const pn = String(f?.patientName || f?.metadata?.patientName || '').replace(/\^+/g, ' ').trim();
    if (pn && n.toLowerCase().startsWith(pn.toLowerCase()) && n.length > pn.length + 1) n = n.slice(pn.length).replace(/^[\s·\-–]+/, '');
    return n || `Set ${i + 1}`;
  };

  // The engine reports a measurement while its numbers are still settling, so
  // read the size a moment later from the same (live) measurement.
  const measureTimer = React.useRef(null);
  React.useEffect(() => () => window.clearTimeout(measureTimer.current), []);
  const handleMeasured = (m) => {
    if (onMeasurement) onMeasurement(m);
    const at = { slice: currentSlice, set: active ? setTitle(active, activeAssetIndex) : '', setKey: active?.name || '' };
    window.clearTimeout(measureTimer.current);
    measureTimer.current = window.setTimeout(() => {
      const text = measurementText(m);
      if (text) setLastM({ text, ...at, sent: false });
    }, 400);
  };
  const putInReport = () => {
    if (!lastM || !onPutInReport) return;
    onPutInReport(lastM.text, { slice: lastM.slice, set: lastM.set });
    setLastM({ ...lastM, sent: true });
  };

  const who = [activeAppointment?.patientAge != null && activeAppointment?.patientAge !== '' ? `${activeAppointment.patientAge}` : '', activeAppointment?.patientGender ? String(activeAppointment.patientGender).charAt(0).toUpperCase() : ''].filter(Boolean).join(' ');
  const name = String(activeAppointment?.patientName || '').replace(/\^+/g, ' ').toLowerCase().replace(/\b\w/g, ch => ch.toUpperCase());
  const hint = flash || (mainKey === 'more' ? `${(MORE_TOOLS.find(t => t[0] === activeTool) || [])[1] || 'Tool'}: drag on the picture. Right-click for the quick wheel.` : MAIN.find(t => t.key === mainKey)?.hint) || '';

  const viewer = (series, idx, isSecond) => {
    const list = Array.isArray(series?.rawFiles) ? series.rawFiles : [];
    return (
      <AdvancedDicomViewer
        key={`${activeServiceId || 'visit'}_${isSecond ? `b${sets.indexOf(series)}` : activeAssetIndex}_${idx}_${resetTrigger}`}
        modality={activeServiceMod || undefined}
        annotationKey={annotationKey}
        files={list}
        placeholderUrl={series?.thumbnailUrl}
        preParsedMetadata={series?.metadata}
        activeTool={activeTool}
        isCine={cineEnabled}
        isSynced={isSyncEnabled || compare}
        keyImages={keyImages}
        onKeyImageToggle={toggleKeyImage}
        onSliceChange={(index) => { if (!isSecond && idx === 0) setCurrentSlice(index + 1); }}
        enableFullscreen
        showMetadata={false}
        showMeasurements
        showWindowingPresets={false}
        enableAdvancedTools
        bare
        commandTarget={!isSecond && idx === 0}
        compact={compare || layoutMode === '2x2'}
        onMeasurement={handleMeasured}
        onMetadata={(md) => { if (!isSecond && idx === 0) setActiveMetadata(md); }}
        invert={viewportProps.invert}
        flipHorizontal={viewportProps.flipHorizontal}
        flipVertical={viewportProps.flipVertical}
        rotation={viewportProps.rotation}
        resetTrigger={resetTrigger}
      />
    );
  };

  const railBtn = { display: 'block', width: '100%', padding: 5, borderRadius: 12, cursor: 'pointer', textAlign: 'left', fontFamily: 'inherit', color: T.ink };
  const menuBtn = (label, onClick, opts = {}) => (
    <button key={label} type="button" role="menuitem" aria-pressed={opts.on} onClick={() => { onClick(); if (!opts.stay) setMoreOpen(false); }}
      style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', textAlign: 'left', minHeight: 40, padding: '0 10px', borderRadius: 10, border: 'none', background: opts.on ? T.on : 'transparent', color: opts.on ? 'white' : T.ink, fontSize: 14, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}>
      <span style={{ flex: 1 }}>{label}</span>{opts.k && <kbd style={{ fontFamily: 'inherit', fontSize: 12, color: opts.on ? '#E0E7FF' : T.dim }}>{opts.k}</kbd>}
    </button>
  );

  return (
    <div data-testid="viewer-board" style={{ flex: 1, minHeight: 0, minWidth: 0, display: 'flex', background: '#05070C', color: T.ink, fontFamily: FONT, position: 'relative' }}>
      <style>{`
        body.rp-focus .sidebar, body.rp-focus .top-nav, body.rp-focus .reporting-header { display: none !important; }
        body.rp-focus .reporting-app-container { margin: 0 !important; width: 100% !important; height: 100vh !important; }
      `}</style>

      {/* Picture sets */}
      <aside aria-label="Picture sets" style={{ flex: 'none', width: 104, background: '#0B0F19', borderRight: `1px solid ${T.line}`, padding: 8, display: 'flex', flexDirection: 'column', gap: 8, overflowY: 'auto' }}>
        <button type="button" onClick={onBackToReport} aria-label="Back to report"
          style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 4, minHeight: 46, borderRadius: 12, border: `1px solid #374151`, background: T.line, color: T.bright, fontSize: 14, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit', flex: 'none' }}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6" /></svg>Report
        </button>
        {sets.map((f, i) => {
          const on = i === activeAssetIndex;
          const n = f.rawFiles?.length || f.sliceCount || f.imageCount || 0;
          return (
            <button key={i} type="button" data-testid="set-tile" aria-pressed={on} title={f.name}
              onClick={() => { setActiveAssetIndex(i); if (f.needsHydration && !(f.rawFiles?.length) && hydrateZipAsset) hydrateZipAsset(i); }}
              style={{ ...railBtn, background: on ? '#1E1B4B' : '#0F1420', border: on ? '2px solid #818CF8' : '1px solid #161B26', flex: 'none' }}>
              <span style={{ display: 'block', position: 'relative', aspectRatio: '1', borderRadius: 8, background: '#000', overflow: 'hidden' }}>
                {f.thumbnailUrl ? <img src={f.thumbnailUrl} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : <span style={{ position: 'absolute', inset: '16% 22%', borderRadius: '48%', background: '#2A303D' }} />}
                {n > 0 && <span style={{ position: 'absolute', right: 4, bottom: 4, fontSize: 11, fontWeight: 700, color: T.bright, background: 'rgba(0,0,0,.7)', borderRadius: 6, padding: '1px 5px' }}>{n}</span>}
              </span>
              <span style={{ display: 'block', fontSize: 12, fontWeight: on ? 700 : 500, marginTop: 4, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: on ? T.bright : '#D1D5DB' }}>{setTitle(f, i)}</span>
            </button>
          );
        })}
        <span style={{ flex: 1 }} />
        <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: 40, borderRadius: 10, border: `1px dashed #374151`, color: '#D1D5DB', fontSize: 12, fontWeight: 600, cursor: 'pointer', textAlign: 'center', flex: 'none' }}>
          Add pictures
          <input type="file" multiple accept=".dcm,.dicom,.zip" onChange={handleFileChange} style={{ display: 'none' }} />
        </label>
        <div role="status" style={{ fontSize: 11, color: loading ? T.yellow : T.green, textAlign: 'center', flex: 'none' }}>
          {loading ? (loadingProgress?.total > 0 ? `Loading ${loadingProgress.current} of ${loadingProgress.total}` : 'Loading…') : sets.length ? 'All pictures ready' : 'No pictures yet'}
        </div>
      </aside>

      {/* The picture */}
      <main ref={mainRef} onMouseDown={onMouseDown} onContextMenu={onContextMenu} style={{ flex: 1, minWidth: 0, position: 'relative', display: 'flex', flexDirection: 'column' }}>
        <div style={{ flex: 1, minHeight: 0, display: 'grid', gap: 2, background: '#05070C',
          gridTemplateColumns: second || layoutMode === '2x2' ? '1fr 1fr' : '1fr', gridTemplateRows: layoutMode === '2x2' && !second ? '1fr 1fr' : '1fr' }}>
          {sets.length === 0 ? (
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 12, color: T.dim, textAlign: 'center', padding: 24 }}>
              <div style={{ fontSize: 20, fontWeight: 700, color: T.ink }}>{loading ? 'Getting the pictures…' : 'No pictures for this study yet'}</div>
              <div style={{ fontSize: 15, maxWidth: 420 }}>{loading ? (processingStatus || 'This can take a moment for a large study.') : 'Upload them in Cloud PACS, or add them here.'}</div>
              {!loading && (
                <label style={{ minHeight: 48, padding: '0 22px', display: 'inline-flex', alignItems: 'center', borderRadius: 12, background: T.on, color: 'white', fontSize: 16, fontWeight: 700, cursor: 'pointer' }}>
                  Add pictures
                  <input type="file" multiple accept=".dcm,.dicom,.zip" onChange={handleFileChange} style={{ display: 'none' }} />
                </label>
              )}
            </div>
          ) : needsLoad ? (
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 12, color: T.dim }}>
              <div style={{ fontSize: 16 }}>{loading ? (processingStatus || 'Opening this picture set…') : 'This picture set is not opened yet.'}</div>
              {!loading && <button type="button" onClick={() => hydrateZipAsset(activeAssetIndex)} style={{ minHeight: 48, padding: '0 22px', borderRadius: 12, border: 'none', background: T.on, color: 'white', fontSize: 16, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}>Open it</button>}
            </div>
          ) : second ? (
            <>
              <div style={{ position: 'relative', background: '#000', overflow: 'hidden', minHeight: 0 }}>{viewer(active, 0, false)}</div>
              <div style={{ position: 'relative', background: '#000', overflow: 'hidden', minHeight: 0 }}>
                {viewer(second, 1, true)}
                <div style={{ position: 'absolute', left: 10, top: 10, zIndex: 12, display: 'flex', alignItems: 'center', gap: 8, background: T.panel, border: `1px solid #374151`, borderRadius: 12, padding: '4px 8px' }}>
                  <span style={{ fontSize: 13, color: T.dim }}>Beside:</span>
                  <select aria-label="Picture set shown beside" value={sets.indexOf(second)} onChange={e => setCompareIdx(Number(e.target.value))}
                    style={{ height: 34, borderRadius: 8, border: '1px solid #374151', background: T.soft, color: T.bright, fontSize: 13, fontFamily: 'inherit' }}>
                    {sets.map((f, i) => <option key={i} value={i}>{setTitle(f, i)}</option>)}
                  </select>
                </div>
              </div>
            </>
          ) : (
            [...Array(layoutMode === '2x2' ? 4 : 1)].map((_, idx) => {
              const series = layoutMode === '2x2' ? sets[(activeAssetIndex + idx) % sets.length] : active;
              return <div key={idx} style={{ position: 'relative', background: '#000', overflow: 'hidden', minHeight: 0 }}>{viewer(series, idx, false)}</div>;
            })
          )}
        </div>

        {/* Who and where */}
        {sets.length > 0 && (
          <div data-testid="viewer-where" style={{ position: 'absolute', left: 12, top: 12, zIndex: 12, background: T.panel, border: `1px solid ${T.line}`, borderRadius: 12, padding: '6px 12px', pointerEvents: 'none', maxWidth: '38%' }}>
            <div style={{ fontSize: 15, fontWeight: 700, color: T.bright, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{name || 'Patient'} {who && <span style={{ fontWeight: 500, color: T.dim }}>· {who}</span>}</div>
            <div style={{ fontSize: 13, color: '#D1D5DB', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {[studyName, active ? setTitle(active, activeAssetIndex) : '', total ? `picture ${Math.min(currentSlice, total)} of ${total}` : ''].filter(Boolean).join(' · ')}
            </div>
          </div>
        )}

        {/* An older study is on screen */}
        {isHistoricalMode && (
          <div role="status" style={{ position: 'absolute', left: '50%', top: 60, transform: 'translateX(-50%)', zIndex: 14, background: '#9A3412', color: 'white', borderRadius: 999, padding: '6px 8px 6px 16px', display: 'flex', alignItems: 'center', gap: 12, fontSize: 14, fontWeight: 600 }}>
            Older study{historicalStudyContext?.dateTime || historicalStudyContext?.appointmentDate ? ` · ${new Date(historicalStudyContext.dateTime || historicalStudyContext.appointmentDate).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}` : ''}
            <button type="button" onClick={handleRestoreCurrentStudy} style={{ minHeight: 36, padding: '0 14px', borderRadius: 999, border: 'none', background: 'white', color: '#9A3412', fontSize: 14, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}>Back to today's</button>
          </div>
        )}

        {/* Ready brightness settings (CT) */}
        {windows.length > 0 && total > 0 && (
          <div role="group" aria-label="Show best for" style={{ position: 'absolute', left: '50%', ...(second || layoutMode === '2x2' ? { bottom: 118 } : { top: 12 }), transform: 'translateX(-50%)', zIndex: 12, display: 'flex', gap: 2, background: T.panel, border: `1px solid ${T.line}`, borderRadius: 999, padding: 3 }}>
            {windows.map((w, i) => (
              <button key={w} type="button" aria-pressed={win === w} onClick={() => { setWin(w); command({ preset: w }); }}
                style={{ minHeight: 36, padding: '0 14px', borderRadius: 999, fontSize: 13, fontWeight: 600, cursor: 'pointer', border: 0, fontFamily: 'inherit', background: win === w ? T.bright : 'transparent', color: win === w ? '#111827' : T.ink }}>
                {WINDOW_WORD[w] || w} <span style={{ opacity: 0.6, fontWeight: 500 }}>{i + 1}</span>
              </button>
            ))}
          </div>
        )}

        {/* The last measurement, and the way into the report */}
        {lastM && (
          <div data-testid="measure-card" style={{ position: 'absolute', right: 12, top: 60, zIndex: 13, background: T.panel, border: `1px solid #374151`, borderRadius: 14, padding: '10px 12px', minWidth: 190 }}>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
              <span style={{ fontSize: 20, fontWeight: 700, color: T.yellow }}>{lastM.text}</span>
              <span style={{ fontSize: 12, color: T.dim }}>picture {lastM.slice}</span>
              <button type="button" aria-label="Close" onClick={() => setLastM(null)} style={{ marginLeft: 'auto', border: 'none', background: 'transparent', color: T.dim, fontSize: 18, cursor: 'pointer', lineHeight: 1 }}>×</button>
            </div>
            {lastM.sent ? (
              <div style={{ fontSize: 13, fontWeight: 600, color: T.green, marginTop: 6 }}>✓ In the report</div>
            ) : onPutInReport ? (
              <button type="button" onClick={putInReport} style={{ marginTop: 8, width: '100%', minHeight: 38, borderRadius: 10, border: 'none', background: T.on, color: 'white', fontSize: 14, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}>Put in the report</button>
            ) : null}
          </div>
        )}

        {/* Quick wheel (right-click) */}
        {wheel && (
          <div role="menu" aria-label="Quick wheel" data-testid="quick-wheel" style={{ position: 'absolute', left: wheel.x - 100, top: wheel.y - 100, width: 200, height: 200, zIndex: 30 }}>
            <div style={{ position: 'absolute', inset: 0, borderRadius: '50%', background: 'rgba(11,15,25,.9)', border: '1px solid #374151' }} />
            {WHEEL.map((w, i) => {
              const a = (-90 + i * 60) * Math.PI / 180;
              return (
                <button key={w.key} type="button" role="menuitem" onMouseDown={e => e.stopPropagation()} onClick={() => run(w.key)}
                  style={{ position: 'absolute', left: 100 + Math.cos(a) * 66 - 31, top: 100 + Math.sin(a) * 66 - 21, width: 62, height: 42, borderRadius: 12, border: '1px solid #374151', background: w.key === mainKey ? T.on : T.soft, color: T.bright, fontSize: 12, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}>
                  {w.label}
                </button>
              );
            })}
          </div>
        )}

        {/* Tools, scrubber and the line that says what the tool does */}
        <div style={{ flex: 'none', background: '#0B0F19', borderTop: `1px solid ${T.line}`, padding: '8px 12px 6px', display: 'flex', flexDirection: 'column', gap: 6, position: 'relative', zIndex: 15 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
            <div role="toolbar" aria-label="Tools" style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
              {MAIN.map(t => {
                const on = t.id ? mainKey === t.key : t.key === 'keep' ? keptHere : t.key === 'compare' ? !!second : false;
                return (
                  <button key={t.key} type="button" data-tool={t.key} aria-pressed={on} onClick={() => run(t.key)}
                    style={{ minWidth: 66, minHeight: 58, border: 0, borderRadius: 14, fontSize: 12, fontWeight: 600, cursor: 'pointer', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 4, fontFamily: 'inherit',
                      background: on ? (t.key === 'keep' ? '#166534' : T.on) : 'transparent', color: on ? 'white' : T.ink }}>
                    {icon(t.key)}{t.key === 'keep' && keptHere ? 'Kept' : t.label}
                  </button>
                );
              })}
              <span aria-hidden="true" style={{ width: 1, background: T.line, margin: '6px 4px' }} />
              <div style={{ position: 'relative' }}>
                <button type="button" aria-haspopup="menu" aria-expanded={moreOpen} data-tool="more" onClick={() => setMoreOpen(o => !o)}
                  style={{ minWidth: 66, minHeight: 58, border: 0, borderRadius: 14, fontSize: 12, fontWeight: 600, cursor: 'pointer', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 4, fontFamily: 'inherit', background: mainKey === 'more' || moreOpen ? T.on : 'transparent', color: mainKey === 'more' || moreOpen ? 'white' : T.ink }}>
                  {icon('more')}More
                </button>
                {moreOpen && (
                  <div role="menu" aria-label="More tools" data-testid="more-tools" style={{ position: 'absolute', left: 0, bottom: 66, width: 470, maxWidth: '80vw', background: '#0F1420', border: '1px solid #374151', borderRadius: 16, boxShadow: '0 20px 50px rgba(0,0,0,.6)', padding: 10, display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '2px 10px' }}>
                    <div style={{ gridColumn: '1 / -1', fontSize: 12, fontWeight: 600, color: T.dim, padding: '2px 10px' }}>MEASURE AND MARK</div>
                    {MORE_TOOLS.map(([id, label, k]) => menuBtn(label, () => setActiveTool(id), { on: activeTool === id, k }))}
                    <div style={{ gridColumn: '1 / -1', fontSize: 12, fontWeight: 600, color: T.dim, padding: '8px 10px 2px' }}>THE PICTURE</div>
                    {menuBtn('Black and white swapped', () => setViewportProps(p => ({ ...p, invert: !p.invert })), { on: viewportProps.invert, k: 'I', stay: true })}
                    {menuBtn('Turn a quarter', () => setViewportProps(p => ({ ...p, rotation: (p.rotation + 90) % 360 })), { k: 'T', stay: true })}
                    {menuBtn('Mirror left and right', () => setViewportProps(p => ({ ...p, flipHorizontal: !p.flipHorizontal })), { on: viewportProps.flipHorizontal, k: 'X', stay: true })}
                    {menuBtn('Mirror top and bottom', () => setViewportProps(p => ({ ...p, flipVertical: !p.flipVertical })), { on: viewportProps.flipVertical, k: 'Y', stay: true })}
                    {menuBtn('Four picture sets at once', () => { setCompare(false); setLayoutMode(layoutMode === '2x2' ? '1x1' : '2x2'); }, { on: layoutMode === '2x2' })}
                    {menuBtn('Put everything back', () => run('reset'))}
                    {menuBtn('Keyboard shortcuts', () => setShowShortcutsHelp && setShowShortcutsHelp(true))}
                  </div>
                )}
              </div>
            </div>

            <div style={{ flex: '1 1 320px', minWidth: 0, display: 'flex', alignItems: 'center', gap: 10 }}>
              <button type="button" aria-label={cineEnabled ? 'Stop' : 'Play'} aria-pressed={!!cineEnabled} disabled={total < 2} onClick={() => setCineEnabled(!cineEnabled)}
                style={{ flex: 'none', width: 44, height: 44, borderRadius: '50%', border: 0, background: cineEnabled ? T.on : T.line, color: T.bright, cursor: total < 2 ? 'not-allowed' : 'pointer', opacity: total < 2 ? 0.5 : 1, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                {cineEnabled
                  ? <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="5" y="4" width="5" height="16" rx="1" /><rect x="14" y="4" width="5" height="16" rx="1" /></svg>
                  : <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 4v16l13-8z" /></svg>}
              </button>
              <div data-testid="scrubber" role="slider" aria-label="Picture" aria-valuemin={1} aria-valuemax={Math.max(1, total)} aria-valuenow={Math.min(currentSlice, Math.max(1, total))} tabIndex={0}
                onMouseDown={(e) => { if (e.button !== 0) return; dragging.current = true; seek(e); }}
                onMouseMove={(e) => { if (dragging.current) seek(e); }}
                onMouseUp={() => { dragging.current = false; }} onMouseLeave={() => { dragging.current = false; }}
                onKeyDown={(e) => { if (e.key === 'ArrowRight') command({ goto: currentSlice }); if (e.key === 'ArrowLeft') command({ goto: currentSlice - 2 }); }}
                style={{ flex: 1, minWidth: 80, height: 30, position: 'relative', cursor: total > 1 ? 'pointer' : 'default' }}>
                <div style={{ position: 'absolute', left: 0, right: 0, top: 11, height: 8, borderRadius: 4, background: T.line }} />
                <div style={{ position: 'absolute', left: 0, top: 11, height: 8, borderRadius: 4, background: '#6366F1', width: `${total > 1 ? ((Math.min(currentSlice, total) - 1) / (total - 1)) * 100 : 0}%` }} />
                {total > 1 && keptMarks.map(i => <div key={`k${i}`} style={{ position: 'absolute', left: `${(i / (total - 1)) * 100}%`, top: 5, width: 4, height: 20, marginLeft: -2, borderRadius: 2, background: T.green }} />)}
                {total > 1 && lastM && lastM.setKey === (active?.name || '') && <div style={{ position: 'absolute', left: `${((lastM.slice - 1) / (total - 1)) * 100}%`, top: 5, width: 4, height: 20, marginLeft: -2, borderRadius: 2, background: T.yellow }} />}
                {total > 1 && <div style={{ position: 'absolute', left: `${((Math.min(currentSlice, total) - 1) / (total - 1)) * 100}%`, top: 3, width: 24, height: 24, marginLeft: -12, borderRadius: '50%', background: T.bright, border: '3px solid #6366F1', boxSizing: 'border-box' }} />}
              </div>
              <span data-testid="viewer-count" style={{ flex: 'none', fontSize: 14, fontWeight: 600, color: T.bright, fontVariantNumeric: 'tabular-nums' }}>{total ? `${Math.min(currentSlice, total)} / ${total}` : '—'}</span>
              <span style={{ flex: 'none', fontSize: 12, color: T.dim }}>Yellow: measured · Green: kept</span>
            </div>
          </div>
          <div role="status" data-testid="viewer-hint" style={{ fontSize: 13, color: flash ? T.green : '#D1D5DB', minHeight: 18 }}>{hint}</div>
        </div>
      </main>
    </div>
  );
}
