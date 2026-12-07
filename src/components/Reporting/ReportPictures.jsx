import React from 'react';
import { fetchKeyPicture, MAX_REPORT_PICTURES } from '../../hooks/useKeyImages';
import { marksSvg } from '../reportPaper/reportPaper';
import PictureMarks from './PictureMarks';

/**
 * Pictures for the report.
 *
 * The pictures the doctor kept in the viewer, each with a caption and a
 * switch for whether it prints. Changes are saved as they are made.
 */
const C = { ink: '#111827', muted: '#4B5563', line: '#E5E7EB', lineStrong: '#D1D5DB', primary: '#0F52BA', primarySoft: '#EDF3FC', ok: '#166534', okSoft: '#DCFCE7', due: '#9A3412' };

function Thumb({ id, small = false, marksJson = null }) {
  const [src, setSrc] = React.useState(null);   // null = loading, '' = could not be read
  const [size, setSize] = React.useState(null);
  React.useEffect(() => {
    let alive = true; let url = '';
    fetchKeyPicture(id, 400).then((blob) => {
      if (!alive) return;
      if (!blob) { setSrc(''); return; }
      url = URL.createObjectURL(blob); setSrc(url);
    });
    return () => { alive = false; if (url) URL.revokeObjectURL(url); };
  }, [id]);
  return (
    <div style={{ width: small ? 52 : 84, height: small ? 40 : 64, flex: 'none', borderRadius: small ? 6 : 8, background: '#000', display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
      {src ? (
        <span style={{ position: 'relative', display: 'block', maxWidth: '100%', maxHeight: '100%', aspectRatio: size ? `${size.width} / ${size.height}` : 'auto', height: size ? '100%' : 'auto' }}>
          <img data-testid="picture-thumb" src={src} alt="" onLoad={e => setSize({ width: e.currentTarget.naturalWidth, height: e.currentTarget.naturalHeight })} style={{ display: 'block', width: '100%', height: '100%', objectFit: 'contain' }} />
          {size && marksJson && <span data-testid="thumb-marks" style={{ position: 'absolute', inset: 0 }} dangerouslySetInnerHTML={{ __html: marksSvg(marksJson, size.width, size.height).replace('<svg ', '<svg style="position:absolute;inset:0;width:100%;height:100%" ') }} />}
        </span>
      )
        : <span style={{ color: '#9CA3AF', fontSize: 11, textAlign: 'center', padding: 4 }}>{src === '' ? '—' : '…'}</span>}
    </div>
  );
}

function Caption({ item, locked, onSave, placeholder }) {
  const [text, setText] = React.useState(item.note || '');
  const saved = React.useRef(item.note || '');
  React.useEffect(() => { if ((item.note || '') !== saved.current) { saved.current = item.note || ''; setText(item.note || ''); } }, [item.note]);
  const commit = () => { const v = text.trim(); if (v === saved.current) return; saved.current = v; onSave(v); };
  return (
    <input data-testid="picture-caption" value={text} disabled={locked} maxLength={200} placeholder={placeholder}
      onChange={e => setText(e.target.value)} onBlur={commit} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }}
      style={{ width: '100%', minHeight: 40, padding: '0 10px', borderRadius: 8, border: `1px solid ${C.lineStrong}`, fontSize: 14, fontFamily: 'inherit', color: C.ink, background: locked ? '#F9FAFB' : 'white', boxSizing: 'border-box' }} />
  );
}

export default function ReportPictures({ items = [], locked = false, onUpdate, onRemove, t, defaultOpen = false, parts = [], captionFor = null }) {
  const [marking, setMarking] = React.useState(null);   // id of the picture open on the mark screen
  // Beside the parts list the strip starts closed, as one line with small pictures, so it never crowds the parts out.
  const [open, setOpen] = React.useState(defaultOpen);
  if (!items.length) return null;
  const printing = items.filter(k => k.inReport);
  const full = printing.length >= MAX_REPORT_PICTURES;
  return (
    <div data-testid="report-pictures" style={{ borderTop: `1px solid ${C.line}`, padding: '10px 10px 12px' }}>
      <button type="button" data-testid="pictures-toggle" aria-expanded={open} onClick={() => setOpen(o => !o)}
        style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', minHeight: 40, padding: 0, border: 0, background: 'none', fontFamily: 'inherit', cursor: 'pointer', textAlign: 'left' }}>
        <span style={{ fontSize: 14, fontWeight: 700, color: C.ink, whiteSpace: 'nowrap' }}>{t('pic.title')}</span>
        <span data-testid="pictures-count" style={{ fontSize: 12.5, color: C.muted, whiteSpace: 'nowrap' }}>{printing.length ? t(printing.length === 1 ? 'pic.willPrint1' : 'pic.willPrintN', { n: printing.length }) : t('pic.noneWillPrint')}</span>
        <span style={{ marginLeft: 'auto', fontSize: 13, fontWeight: 600, color: C.primary }}>{open ? t('pic.close') : t('pic.open')}</span>
      </button>
      {!open && (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 4 }}>
          {items.map(k => <div key={k.id} style={{ opacity: k.inReport ? 1 : 0.45 }}><Thumb id={k.id} small marksJson={k.marksJson} /></div>)}
        </div>
      )}
      {open && <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 8, maxHeight: defaultOpen ? 'none' : '38vh', overflowY: defaultOpen ? 'visible' : 'auto' }}>
        {items.map((k) => {
          const n = k.inReport ? printing.indexOf(k) + 1 : 0;
          return (
            <div key={k.id} data-testid="picture-row" data-in-report={k.inReport ? '1' : '0'} style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
              <Thumb id={k.id} marksJson={k.marksJson} />
              <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
                <Caption item={k} locked={locked} placeholder={t('pic.caption')} onSave={(v) => onUpdate && onUpdate(k.id, { note: v })} />
                {parts.length > 0 && (
                  <select data-testid="picture-part" aria-label={t('pic.part')} value={k.partKey || ''} disabled={locked} onChange={e => onUpdate && onUpdate(k.id, { partKey: e.target.value, ...(!String(k.note || '').trim() && e.target.value && captionFor ? { note: captionFor(e.target.value) } : {}) })}
                    style={{ width: '100%', minHeight: 40, padding: '0 8px', borderRadius: 8, border: `1px solid ${C.lineStrong}`, fontSize: 14, fontFamily: 'inherit', color: k.partKey ? C.ink : C.muted, background: locked ? '#F9FAFB' : 'white' }}>
                    <option value="">{t('pic.partNone')}</option>
                    {parts.map(p => <option key={p.key} value={p.key}>{p.name}</option>)}
                    {k.partKey && !parts.some(p => p.key === k.partKey) && <option value={k.partKey}>{k.partKey}</option>}
                  </select>
                )}
                {!locked && (
                  <button type="button" data-testid="picture-mark" onClick={() => setMarking(k.id)}
                    style={{ minHeight: 40, padding: '0 12px', borderRadius: 8, border: `1.5px solid ${C.primary}`, background: k.marksJson ? 'white' : C.primarySoft, color: C.primary, fontSize: 14, fontWeight: 700, fontFamily: 'inherit', cursor: 'pointer' }}>
                    {k.marksJson ? t('pic.markAgain') : t('pic.mark')}
                  </button>
                )}
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minHeight: 36, fontSize: 13.5, fontWeight: 600, color: k.inReport ? C.ok : C.muted, cursor: locked ? 'default' : 'pointer' }}>
                    <input data-testid="picture-print" type="checkbox" checked={!!k.inReport} disabled={locked || (!k.inReport && full)}
                      onChange={e => onUpdate && onUpdate(k.id, { inReport: e.target.checked })} style={{ width: 20, height: 20 }} />
                    {k.inReport ? t('pic.printsAs', { n }) : (full ? t('pic.full', { n: MAX_REPORT_PICTURES }) : t('pic.print'))}
                  </label>
                  {!locked && (
                    <button type="button" data-testid="picture-remove" onClick={() => onRemove && onRemove(k.id)}
                      style={{ marginLeft: 'auto', minHeight: 36, padding: '0 10px', borderRadius: 8, border: `1px solid ${C.lineStrong}`, background: 'white', color: C.due, fontSize: 13, fontWeight: 600, fontFamily: 'inherit', cursor: 'pointer' }}>
                      {t('pic.remove')}
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>}
      {marking && items.some(k => k.id === marking) && (
        <PictureMarks item={items.find(k => k.id === marking)} t={t} onClose={() => setMarking(null)}
          onSave={(patch) => { if (onUpdate) onUpdate(marking, patch); setMarking(null); }} />
      )}
    </div>
  );
}
