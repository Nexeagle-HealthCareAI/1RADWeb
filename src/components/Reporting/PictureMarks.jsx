import React from 'react';
import { fetchKeyPicture } from '../../hooks/useKeyImages';
import { marksSvg, parseMarks } from '../reportPaper/reportPaper';

/**
 * Mark the finding on a kept picture.
 *
 * The picture is shown large. The doctor picks Arrow, Circle or Line and drags
 * on the picture. Nothing is drawn into the picture itself: the marks are saved
 * beside it and drawn on top, on screen and on paper, so they can be changed
 * until the report is signed.
 */
const C = { ink: '#111827', muted: '#4B5563', line: '#E5E7EB', lineStrong: '#D1D5DB', primary: '#0F52BA', primarySoft: '#EDF3FC', ok: '#166534' };
const TOOLS = [
  { key: 'arrow', icon: <path d="M5 19 19 5M9 5h10v10" /> },
  { key: 'circle', icon: <circle cx="12" cy="12" r="8" /> },
  { key: 'line', icon: <path d="M4 18 20 6M2.5 16l3 4M18.5 4l3 4" /> },
];

export default function PictureMarks({ item, onSave, onClose, t }) {
  const [src, setSrc] = React.useState(null);
  const [size, setSize] = React.useState(null);            // natural width and height
  const [tool, setTool] = React.useState('arrow');
  const [marks, setMarks] = React.useState(() => parseMarks(item.marksJson));
  const [draft, setDraft] = React.useState(null);
  const [caption, setCaption] = React.useState(item.note || '');
  const stage = React.useRef(null);
  const start = React.useRef(null);

  React.useEffect(() => {
    let alive = true; let url = '';
    fetchKeyPicture(item.id, 1200).then((blob) => { if (!alive) return; if (!blob) { setSrc(''); return; } url = URL.createObjectURL(blob); setSrc(url); });
    return () => { alive = false; if (url) URL.revokeObjectURL(url); };
  }, [item.id]);
  React.useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  const at = (e) => { const r = stage.current.getBoundingClientRect(); return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height, ratio: r.height / r.width }; };
  const shape = (a, b) => {
    if (tool === 'circle') return { t: 'circle', cx: a.x, cy: a.y, r: Math.hypot(b.x - a.x, (b.y - a.y) * a.ratio) };
    return { t: tool, x1: a.x, y1: a.y, x2: b.x, y2: b.y };
  };
  const big = (m) => (m.t === 'circle' ? m.r > 0.012 : Math.hypot(m.x2 - m.x1, m.y2 - m.y1) > 0.02);
  const down = (e) => { if (!size) return; e.preventDefault(); stage.current.setPointerCapture?.(e.pointerId); start.current = at(e); setDraft(null); };
  const move = (e) => { if (!start.current) return; setDraft(shape(start.current, at(e))); };
  const up = (e) => {
    if (!start.current) return;
    const m = shape(start.current, at(e)); start.current = null; setDraft(null);
    if (big(m)) setMarks(list => [...list, m].slice(0, 40));
  };
  const last = marks[marks.length - 1];
  const setLabel = (v) => setMarks(list => list.map((m, i) => (i === list.length - 1 ? { ...m, label: v.slice(0, 24) } : m)));
  const save = () => onSave({ marksJson: marks.length ? JSON.stringify(marks.map(m => Object.fromEntries(Object.entries(m).map(([k, v]) => [k, typeof v === 'number' ? Math.round(v * 10000) / 10000 : v])))) : '', note: caption.trim() });

  const btn = { minHeight: 48, padding: '0 16px', borderRadius: 12, border: `1px solid ${C.lineStrong}`, background: 'white', color: C.ink, fontSize: 15, fontWeight: 600, fontFamily: 'inherit', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 8 };
  const overlay = size ? marksSvg(draft ? [...marks, draft] : marks, size.width, size.height) : '';
  return (
    <div data-testid="marks-editor" role="dialog" aria-modal="true" aria-label={t('mk.title')} style={{ position: 'fixed', inset: 0, zIndex: 9400, background: 'rgba(17,24,39,0.6)', display: 'flex', alignItems: 'stretch', justifyContent: 'center', padding: 'min(2vw, 16px)' }}>
      <div style={{ background: 'white', borderRadius: 16, width: 'min(1100px, 100%)', display: 'flex', flexDirection: 'column', overflow: 'hidden', fontFamily: 'inherit' }}>
        <div style={{ padding: '12px 16px', borderBottom: `1px solid ${C.line}`, display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <div style={{ fontSize: 18, fontWeight: 700, color: C.ink, marginRight: 'auto' }}>{t('mk.title')}</div>
          {TOOLS.map(tl => (
            <button key={tl.key} type="button" data-testid={`tool-${tl.key}`} aria-pressed={tool === tl.key} onClick={() => setTool(tl.key)}
              style={{ ...btn, border: `2px solid ${tool === tl.key ? C.primary : C.lineStrong}`, background: tool === tl.key ? C.primarySoft : 'white', color: tool === tl.key ? C.primary : C.ink }}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{tl.icon}</svg>
              {t(`mk.${tl.key}`)}
            </button>
          ))}
          <button type="button" data-testid="marks-undo" disabled={!marks.length} onClick={() => setMarks(list => list.slice(0, -1))} style={{ ...btn, opacity: marks.length ? 1 : 0.5 }}>{t('mk.undo')}</button>
          <button type="button" data-testid="marks-clear" disabled={!marks.length} onClick={() => setMarks([])} style={{ ...btn, opacity: marks.length ? 1 : 0.5 }}>{t('mk.clear')}</button>
        </div>
        <div style={{ flex: 1, minHeight: 0, background: '#000', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 8 }}>
          {src === null && <span style={{ color: '#9CA3AF' }}>…</span>}
          {src === '' && <span style={{ color: '#E5E7EB', fontSize: 16 }}>{t('mk.unreadable')}</span>}
          {src && (
            <div ref={stage} data-testid="marks-stage" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => { start.current = null; setDraft(null); }}
              style={{ position: 'relative', maxWidth: '100%', maxHeight: '100%', aspectRatio: size ? `${size.width} / ${size.height}` : 'auto', height: size ? '100%' : 'auto', touchAction: 'none', cursor: 'crosshair', userSelect: 'none' }}>
              <img src={src} alt="" draggable={false} onLoad={e => setSize({ width: e.currentTarget.naturalWidth, height: e.currentTarget.naturalHeight })} style={{ display: 'block', width: '100%', height: '100%', objectFit: 'contain', pointerEvents: 'none' }} />
              <div data-testid="marks-layer" data-count={marks.length} style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }} dangerouslySetInnerHTML={{ __html: overlay.replace('<svg ', '<svg style="position:absolute;inset:0;width:100%;height:100%" ') }} />
            </div>
          )}
        </div>
        <div style={{ padding: '12px 16px', borderTop: `1px solid ${C.line}`, display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <div style={{ fontSize: 14, color: C.muted, flex: '1 1 220px', minWidth: 0 }}>{marks.length ? t('mk.count', { n: marks.length }) : t(`mk.hint.${tool}`)}</div>
          {last && last.t === 'line' && (
            <input data-testid="marks-label" value={last.label || ''} onChange={e => setLabel(e.target.value)} placeholder={t('mk.label')} maxLength={24}
              style={{ flex: '0 1 170px', minHeight: 48, padding: '0 12px', borderRadius: 12, border: `1px solid ${C.lineStrong}`, fontSize: 15, fontFamily: 'inherit' }} />
          )}
          <input data-testid="marks-caption" value={caption} onChange={e => setCaption(e.target.value)} placeholder={t('pic.caption')} maxLength={200}
            style={{ flex: '2 1 260px', minHeight: 48, padding: '0 12px', borderRadius: 12, border: `1px solid ${C.lineStrong}`, fontSize: 15, fontFamily: 'inherit' }} />
          <button type="button" data-testid="marks-cancel" onClick={onClose} style={btn}>{t('mk.cancel')}</button>
          <button type="button" data-testid="marks-save" onClick={save} style={{ ...btn, border: 0, background: C.ok, color: 'white', fontWeight: 700 }}>{t('mk.save')}</button>
        </div>
      </div>
    </div>
  );
}
