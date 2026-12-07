import React, { useEffect, useState } from 'react';
import {
  RULER, fitFromMeasured, isFitActive, loadPrinterFit, savePrinterFit,
  rulerSheetHtml, printDocumentHtml, printHtmlInFrame, ensurePaperFonts, describeFit,
} from './reportPaper';

/**
 * Printer check — "Does the paper match the screen?" (design board 8).
 *
 * Three steps in a row: print the ruler page, measure three marks, save.
 * The result is kept on this computer only, because it describes the printer
 * attached here, and is applied every time a report is printed from it.
 */
const FONT = "Inter, system-ui, 'Helvetica Neue', Arial, sans-serif";
const sq = { width: 48, height: 48, borderRadius: 12, border: '1px solid #D1D5DB', background: '#FFFFFF', fontSize: 22, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit', flex: 'none' };
const card = { background: '#FFFFFF', border: '1px solid #E5E7EB', borderRadius: 16, padding: 18, display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 };
const num = (on, done) => ({ width: 36, height: 36, borderRadius: '50%', background: done ? '#166534' : on ? '#0F52BA' : '#E5E7EB', color: done || on ? '#FFFFFF' : '#374151', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 17, fontWeight: 700, flex: 'none' });
const Arrow = () => (
  <div aria-hidden="true" className="pc-arrow" style={{ flex: '0 0 40px', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#9CA3AF' }}>
    <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
  </div>
);
const PrinterIcon = () => (
  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 9V3h12v6" /><rect x="3" y="9" width="18" height="8" rx="2" /><path d="M7 14h10v7H7z" /></svg>
);

function Measure({ id, letter, label, should, value, onChange, min, max }) {
  const set = (v) => onChange(Math.max(min, Math.min(max, Math.round(v * 10) / 10)));
  return (
    <div style={{ background: '#F6F7FB', borderRadius: 12, padding: '10px 12px' }}>
      <label htmlFor={id} style={{ display: 'block', fontSize: 15, color: '#374151' }}><b>{letter}</b> · {label}</label>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 6, flexWrap: 'wrap' }}>
        <button type="button" aria-label={`${letter} less`} style={sq} onClick={() => set(value - 0.5)}>−</button>
        <input id={id} inputMode="decimal" value={String(value)} onChange={(e) => { const v = parseFloat(e.target.value); if (!Number.isNaN(v)) onChange(v); else if (e.target.value === '') onChange(0); }} onBlur={() => set(value || should)}
          style={{ width: 84, height: 48, borderRadius: 12, border: '1px solid #9CA3AF', textAlign: 'center', fontSize: 22, fontWeight: 700, boxSizing: 'border-box', fontFamily: 'inherit' }} />
        <span style={{ fontSize: 16 }}>mm</span>
        <button type="button" aria-label={`${letter} more`} style={sq} onClick={() => set(value + 0.5)}>+</button>
        <span style={{ fontSize: 14, color: '#4B5563' }}>should be {should}</span>
      </div>
    </div>
  );
}

export default function PrinterCheck({ onClose, css = '' }) {
  const [fit, setFit] = useState(loadPrinterFit);
  const [meas, setMeas] = useState(() => ({ top: fit.measured?.top ?? RULER.top, left: fit.measured?.left ?? RULER.left, bar: fit.measured?.bar ?? RULER.bar }));
  const [printedAt, setPrintedAt] = useState(null);
  const [note, setNote] = useState('');
  const active = isFitActive(fit);
  const draft = fitFromMeasured(meas);
  const draftWords = describeFit(draft);

  useEffect(() => { ensurePaperFonts(); }, []);
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose?.(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const printRuler = (corrected) => {
    printHtmlInFrame(printDocumentHtml({ sheets: [rulerSheetHtml({ corrected })], css, title: 'Printer check', fit: corrected ? loadPrinterFit() : null }));
    if (!corrected) setPrintedAt(new Date());
  };
  const save = () => {
    if (isFitActive(draft)) { savePrinterFit(draft); setNote('Saved on this computer. Print the ruler page again: A, B and C should now measure 50, 50 and 100 mm.'); }
    else { savePrinterFit(null); setNote('This printer already prints in the right place. No correction is needed.'); }
    setFit(loadPrinterFit());
  };
  const forget = () => { savePrinterFit(null); setFit(loadPrinterFit()); setMeas({ top: RULER.top, left: RULER.left, bar: RULER.bar }); setNote('The correction is removed.'); };

  return (
    <div data-testid="printer-check" role="dialog" aria-label="Printer check" style={{ position: 'fixed', inset: 0, zIndex: 10050, background: '#F6F7FB', fontFamily: FONT, color: '#111827', display: 'flex', flexDirection: 'column', overflow: 'auto' }}>
      <style>{`@media (max-width: 1100px) { [data-testid="printer-check"] .pc-arrow { flex-basis: 100% !important; height: 28px; transform: rotate(90deg); } }`}</style>
      <header style={{ background: '#FFFFFF', borderBottom: '1px solid #E5E7EB', display: 'flex', alignItems: 'center', gap: 16, padding: '10px 24px', flexWrap: 'wrap' }}>
        <button type="button" onClick={onClose} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 15, fontWeight: 600, minHeight: 44, padding: '0 12px', borderRadius: 10, border: '1px solid #D1D5DB', background: '#FFFFFF', color: '#374151', cursor: 'pointer', fontFamily: 'inherit' }}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6" /></svg>Back
        </button>
        <div style={{ flex: 1, minWidth: 240 }}>
          <h1 style={{ margin: 0, fontSize: 20, fontWeight: 700 }}>Does the paper match the screen?</h1>
          <div style={{ fontSize: 14, color: '#4B5563' }}>Many printers pull the page a few millimetres off, or print it a little smaller. Do this once on each computer that prints reports.</div>
        </div>
        <span data-testid="pc-state" style={{ fontSize: 14, fontWeight: 700, color: active ? '#166534' : '#9A3412', background: active ? '#DCFCE7' : '#FFEDD5', borderRadius: 999, padding: '6px 14px' }}>
          {active ? 'This computer: corrected' : 'This computer: not checked yet'}
        </span>
      </header>

      <div style={{ display: 'flex', padding: '20px 24px 12px', alignItems: 'stretch', flexWrap: 'wrap', flex: 1, rowGap: 8 }}>
        <section aria-label="Step 1" style={{ ...card, flex: '1 1 300px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}><span aria-hidden="true" style={num(!printedAt, !!printedAt)}>1</span><h2 style={{ margin: 0, fontSize: 18 }}>Print the ruler page</h2></div>
          <p style={{ margin: 0, fontSize: 15, lineHeight: 1.5, color: '#374151' }}>Put plain A4 paper in the printer. The page has three marks, named A, B and C.</p>
          <button type="button" onClick={() => printRuler(false)} style={{ minHeight: 56, borderRadius: 14, border: 0, background: '#0F52BA', color: '#FFFFFF', fontSize: 17, fontWeight: 700, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10, fontFamily: 'inherit' }}><PrinterIcon />Print the ruler page</button>
          <div style={{ background: '#F6F7FB', borderRadius: 12, padding: '12px 14px', fontSize: 15, lineHeight: 1.5 }}>
            <div style={{ fontWeight: 700, marginBottom: 4 }}>In the print window, keep these</div>
            <div>Paper size: <b>A4</b></div>
            <div>Scale: <b>100</b> (or Default)</div>
            <div>“Fit to page”: <b>off</b></div>
          </div>
          {printedAt && <div style={{ marginTop: 'auto', fontSize: 14, color: '#166534', fontWeight: 600 }}>Sent to the printer at {printedAt.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}</div>}
        </section>
        <Arrow />
        <section aria-label="Step 2" style={{ ...card, flex: '1.5 1 440px', border: '2px solid #0F52BA' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}><span aria-hidden="true" style={num(true, false)}>2</span><h2 style={{ margin: 0, fontSize: 18 }}>Measure the three marks with a ruler</h2></div>
          <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'flex-start' }}>
            <div role="img" aria-label="The ruler page: line A across the top, line B down the left, bar C in the middle" style={{ flex: '0 0 190px', height: 268, background: '#FFFFFF', border: '1px solid #9CA3AF', boxShadow: '0 6px 16px rgba(17,24,39,.12)', position: 'relative' }}>
              <div style={{ position: 'absolute', left: 50, right: 10, top: 45, borderTop: '2px solid #111827' }} />
              <div style={{ position: 'absolute', left: 96, top: 2, height: 41, borderLeft: '2px dashed #C2410C' }} />
              <div style={{ position: 'absolute', left: 104, top: 14, fontSize: 15, fontWeight: 700, color: '#C2410C' }}>A</div>
              <div style={{ position: 'absolute', left: 45, top: 58, bottom: 36, borderLeft: '2px solid #111827' }} />
              <div style={{ position: 'absolute', left: 2, width: 41, top: 120, borderTop: '2px dashed #C2410C' }} />
              <div style={{ position: 'absolute', left: 16, top: 98, fontSize: 15, fontWeight: 700, color: '#C2410C' }}>B</div>
              <div style={{ position: 'absolute', left: 62, width: 90, top: 170, borderTop: '2px solid #111827' }} />
              <div style={{ position: 'absolute', left: 62, top: 164, height: 14, borderLeft: '2px solid #111827' }} />
              <div style={{ position: 'absolute', left: 150, top: 164, height: 14, borderLeft: '2px solid #111827' }} />
              <div style={{ position: 'absolute', left: 100, top: 180, fontSize: 15, fontWeight: 700, color: '#C2410C' }}>C</div>
            </div>
            <div style={{ flex: '1 1 220px', display: 'flex', flexDirection: 'column', gap: 10 }}>
              <Measure id="pc-a" letter="A" label="from the top edge of the paper down to the line" should={RULER.top} value={meas.top} min={30} max={70} onChange={(v) => setMeas(x => ({ ...x, top: v }))} />
              <Measure id="pc-b" letter="B" label="from the left edge of the paper across to the line" should={RULER.left} value={meas.left} min={30} max={70} onChange={(v) => setMeas(x => ({ ...x, left: v }))} />
              <Measure id="pc-c" letter="C" label="the length of the bar, end mark to end mark" should={RULER.bar} value={meas.bar} min={90} max={110} onChange={(v) => setMeas(x => ({ ...x, bar: v }))} />
            </div>
          </div>
        </section>
        <Arrow />
        <section aria-label="Step 3" style={{ ...card, flex: '1 1 300px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}><span aria-hidden="true" style={num(false, active)}>3</span><h2 style={{ margin: 0, fontSize: 18 }}>Save, then print once more to check</h2></div>
          <div data-testid="pc-means" style={{ background: draftWords ? '#FFF7ED' : '#F0FDF4', border: `1px solid ${draftWords ? '#FDBA74' : '#86EFAC'}`, borderRadius: 12, padding: '12px 14px', fontSize: 15, lineHeight: 1.5, color: draftWords ? '#7C2D12' : '#14532D' }}>
            <div style={{ fontWeight: 700, marginBottom: 4 }}>What your numbers mean</div>
            {draftWords ? <>This printer prints <b>{draftWords}</b>. 1Rad will allow for that on every report.</> : 'This printer prints in the right place. No correction is needed.'}
          </div>
          <button type="button" onClick={save} style={{ minHeight: 56, borderRadius: 14, border: 0, background: '#166534', color: '#FFFFFF', fontSize: 17, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}>Save for this computer</button>
          <button type="button" onClick={() => printRuler(true)} disabled={!active} style={{ minHeight: 48, borderRadius: 12, border: '1px solid #D1D5DB', background: '#FFFFFF', fontSize: 16, fontWeight: 600, cursor: active ? 'pointer' : 'default', color: '#111827', opacity: active ? 1 : 0.5, fontFamily: 'inherit' }}>Print the ruler page again</button>
          <p role="status" style={{ margin: 0, fontSize: 15, lineHeight: 1.5, color: note ? '#166534' : '#374151', fontWeight: note ? 600 : 400 }}>{note || <>On the new page A, B and C should measure <b>50</b>, <b>50</b> and <b>100 mm</b>. If they do, you are done.</>}</p>
        </section>
      </div>

      <footer style={{ margin: '0 24px 24px', background: '#FFFFFF', border: '1px solid #E5E7EB', borderRadius: 14, padding: '12px 16px', display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
        <div style={{ flex: 1, minWidth: 260, fontSize: 15, color: '#374151', lineHeight: 1.45 }}>The correction is kept on this computer only, because it belongs to the printer here. A new printer, or a new computer, needs the check again.</div>
        {active && <button type="button" onClick={forget} style={{ minHeight: 44, padding: '0 16px', borderRadius: 10, border: '1px solid #D1D5DB', background: '#FFFFFF', fontSize: 15, fontWeight: 600, cursor: 'pointer', color: '#9A3412', fontFamily: 'inherit' }}>Remove the correction</button>}
      </footer>
    </div>
  );
}
