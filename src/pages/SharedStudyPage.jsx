import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import apiClient from '../api/apiClient';
import { marksSvg } from '../components/reportPaper/reportPaper';
import AdvancedDicomViewer from '../components/AdvancedDicomViewer';
import { sanitizeReportHtml } from '../utils/sanitizeHtml';

/**
 * What the other person sees when they open a share link (/share/:token).
 * No login: the link's secret is the key, with an optional 4-digit code.
 *
 * Built phone-first to the "What the other person sees" designs: who sent it,
 * the signed report with the impression first, then the pictures, which open
 * full screen (upright or sideways). The older 24-hour links open here too and
 * simply show the pictures.
 */
const FONT = "'Inter', system-ui, 'Segoe UI', sans-serif";
const titleCase = (n) => String(n || '').replace(/\^+/g, ' ').trim().toLowerCase().replace(/\b\w/g, ch => ch.toUpperCase());
const MOD_NAME = { CT: 'CT', MR: 'MRI', MRI: 'MRI', US: 'Ultrasound', USG: 'Ultrasound', CR: 'X-ray', DX: 'X-ray', XR: 'X-ray', MG: 'Mammogram' };
const modName = (m) => { const k = String(m || '').toUpperCase().split(/[\\/, ]+/).find(x => MOD_NAME[x]); return k ? MOD_NAME[k] : ''; };
const asUtc = (v) => (typeof v === 'string' && !/[zZ]|[+-]\d\d:?\d\d$/.test(v) ? `${v}Z` : v);
const dayOf = (iso, withTime) => {
  if (!iso) return '';
  const d = new Date(asUtc(iso));
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', ...(withTime ? { hour: 'numeric', minute: '2-digit' } : { year: 'numeric' }) });
};

function buildSeries(assets) {
  const built = [];
  for (const asset of assets || []) {
    if (asset.extractionStatus === 'Extracted' && Array.isArray(asset.series)) {
      asset.series.forEach((s) => {
        const files = (s.slices || []).map((slice, i) => ({
          name: `${slice.sopInstanceUID || 'slice'}_${i}.dcm`, size: 0, type: 'application/dicom',
          dicomUrl: slice.url, frameUrl: slice.frameUrl, sopInstanceUID: slice.sopInstanceUID, instanceNumber: slice.instanceNumber,
        }));
        if (files.length) built.push({ name: s.seriesDescription || `Set ${built.length + 1}`, modality: s.modality, files, thumbnailUrl: s.thumbnailUrl });
      });
    } else if (asset.extractionStatus === 'NotApplicable' && asset.blobUrl) {
      const ft = (asset.fileType || '').toLowerCase();
      if (ft === 'dcm' || ft === 'dicom') built.push({ name: asset.fileName || 'Picture', modality: '', files: [{ name: asset.fileName || 'image.dcm', size: 0, type: 'application/dicom', dicomUrl: asset.blobUrl }] });
    }
  }
  return built;
}

async function fetchShared(token, code) {
  try {
    // This page shows its own plain messages, so the app's automatic error pop-up stays off.
    const res = await apiClient.get(`/Study/shared/${token}/manifest`, { suppressErrorToast: true, ...(code ? { headers: { 'X-Share-Pin': code } } : {}) });
    const d = res?.data?.data;
    const built = buildSeries(d?.assets);
    // The older links are pictures only: with none, there is nothing to show.
    if (!d || (built.length === 0 && !d.report && !d.history)) return { state: 'error' };
    return { state: 'ready', data: d, series: built };
  } catch (e) {
    const c = e?.response?.data?.code;
    const status = e?.response?.status;
    if (c === 'SHARE_PIN_REQUIRED') return { state: 'pin' };
    if (c === 'SHARE_PIN_WRONG') { const left = e.response.data.triesLeft; return { state: 'pin', note: left > 0 ? `That code is not right. ${left} ${left === 1 ? 'try' : 'tries'} left.` : 'That code is not right.' }; }
    if (c === 'SHARE_PIN_LOCKED' || status === 423) return { state: 'locked' };
    if (c === 'SHARE_EXPIRED' || status === 410) return { state: 'expired' };
    if (c === 'SHARE_INVALID' || status === 404) return { state: 'invalid' };
    return { state: 'error' };
  }
}

// Findings travel as simple HTML paragraphs; here they are typed as plain text.
const esc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const textToHtml = (t) => String(t || '').split(/\n{2,}/).map(p => p.trim()).filter(Boolean).map(p => `<p>${esc(p).replace(/\n/g, '<br>')}</p>`).join('');
const htmlToText = (h) => String(h || '').replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|h\d|li|tr)>/gi, '\n\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/\n{3,}/g, '\n\n').trim();

/**
 * The outside doctor writes and signs here. The draft saves by itself; signing
 * is a separate, deliberate step with their name and registration number.
 * Decision (Dec 2026): the signed report is issued directly.
 */
function OutsideWriter({ token, code, defaultName, centreName, onSigned, onEnded }) {
  const [loaded, setLoaded] = useState(false);
  const [findings, setFindings] = useState('');
  const [impression, setImpression] = useState('');
  const [advice, setAdvice] = useState('');
  const [saved, setSaved] = useState(''); // '', 'saving', time text, or 'failed'
  const [signing, setSigning] = useState(false);
  const [name, setName] = useState(defaultName);
  const [creds, setCreds] = useState('');
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [ended, setEnded] = useState(false);
  const dirty = useRef(false);
  const opts = { suppressErrorToast: true, ...(code ? { headers: { 'X-Share-Pin': code } } : {}) };

  useEffect(() => {
    let live = true;
    apiClient.get(`/Study/shared/${token}/report`, { suppressErrorToast: true, ...(code ? { headers: { 'X-Share-Pin': code } } : {}) })
      .then((res) => { if (!live) return; const d = res?.data?.data || {}; setFindings(htmlToText(d.findings)); setImpression(d.impression || ''); setAdvice(d.advice || ''); setLoaded(true); })
      .catch(() => { if (live) setLoaded(true); });
    return () => { live = false; };
  }, [token, code]);

  const save = async () => {
    setSaved('saving');
    try {
      await apiClient.put(`/Study/shared/${token}/report`, { findings: textToHtml(findings), impression, advice }, opts);
      dirty.current = false;
      setSaved(new Date().toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }));
      return true;
    } catch (e) {
      // The centre stopped the link, or its time ran out: say so, instead of blaming the connection.
      const st = e?.response?.status, c = e?.response?.data?.code;
      if (st === 410 || st === 404 || c === 'SHARE_EXPIRED' || c === 'SHARE_INVALID') {
        setSaved('failed'); setEnded(true);
        setNote('This link has ended, so nothing more can be saved. Your words are still on this screen: copy them, and ask the centre for a new link.');
        if (onEnded) onEnded();
        return false;
      }
      setSaved('failed'); setNote(e?.response?.data?.error || 'Could not save. Check your connection; your words are still here.');
      return false;
    }
  };
  // Save a moment after the typing stops.
  useEffect(() => {
    if (!loaded || !dirty.current || ended) return undefined;
    const id = setTimeout(() => { save(); }, 1500);
    return () => clearTimeout(id);
  }, [findings, impression, advice, loaded]); // eslint-disable-line react-hooks/exhaustive-deps
  const edit = (set) => (e) => { dirty.current = true; if (!ended) setNote(''); set(e.target.value); };

  const hasText = findings.trim() || impression.trim();
  const sign = async () => {
    if (busy) return;
    setBusy(true); setNote('');
    try {
      if (!(await save())) return;
      await apiClient.post(`/Study/shared/${token}/report/sign`, { signerName: name.trim(), credentials: creds.trim() }, opts);
      onSigned();
    } catch (e) {
      setNote(e?.response?.data?.error || 'Could not sign just now. Please try again.');
    } finally { setBusy(false); }
  };

  const area = { width: '100%', boxSizing: 'border-box', border: '1px solid #D1D5DB', borderRadius: 12, padding: '10px 12px', fontFamily: 'inherit', fontSize: 16, lineHeight: 1.5, resize: 'vertical', background: 'white' };
  const label = { fontSize: 13, fontWeight: 700, color: '#374151', display: 'block', margin: '10px 0 4px' };
  return (
    <section data-testid="outside-writer" style={{ background: 'white', border: '2px solid #FDBA74', borderRadius: 14, padding: 14 }}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
        <h2 style={{ margin: 0, fontSize: 18, flex: 1 }}>Write the report</h2>
        <span role="status" data-testid="outside-saved" style={{ fontSize: 13, color: saved === 'failed' ? '#B91C1C' : '#166534', fontWeight: 600 }}>
          {saved === 'saving' ? 'Saving…' : saved === 'failed' ? 'Not saved' : saved ? `Saved ${saved}` : ''}
        </span>
      </div>
      <label style={label} htmlFor="ow-findings">Findings</label>
      <textarea id="ow-findings" rows={9} value={findings} onChange={edit(setFindings)} disabled={!loaded} placeholder="What you see, part by part. Leave an empty line between paragraphs." style={area} />
      <label style={label} htmlFor="ow-impression">Impression</label>
      <textarea id="ow-impression" rows={3} value={impression} onChange={edit(setImpression)} disabled={!loaded} placeholder="The answer for the referring doctor" style={{ ...area, border: '1.5px solid #0F52BA', fontWeight: 600 }} />
      <label style={label} htmlFor="ow-advice">Advice (optional)</label>
      <textarea id="ow-advice" rows={2} value={advice} onChange={edit(setAdvice)} disabled={!loaded} style={area} />

      {!signing ? (
        <button type="button" data-testid="outside-sign-open" disabled={!hasText || ended} onClick={() => setSigning(true)}
          style={{ marginTop: 12, width: '100%', minHeight: 52, borderRadius: 12, border: 'none', background: '#166534', color: 'white', fontSize: 17, fontWeight: 700, fontFamily: 'inherit', opacity: hasText ? 1 : 0.5 }}>Sign and send to {centreName}</button>
      ) : (
        <div style={{ marginTop: 12, background: '#F0FDF4', border: '1px solid #86EFAC', borderRadius: 12, padding: 12 }}>
          <div style={{ fontSize: 15, fontWeight: 700 }}>Sign this report</div>
          <div style={{ fontSize: 13, color: '#4B5563', margin: '2px 0 8px' }}>Once signed it is issued under your name and cannot be changed from this link.</div>
          <input aria-label="Your name" placeholder="Your name, as it should print" value={name} onChange={e => setName(e.target.value)} style={{ ...area, height: 48, padding: '0 12px', marginBottom: 8 }} />
          <input aria-label="Qualification and registration number" placeholder="Qualification and registration number" value={creds} onChange={e => setCreds(e.target.value)} style={{ ...area, height: 48, padding: '0 12px' }} />
          <label style={{ display: 'flex', gap: 10, alignItems: 'flex-start', fontSize: 15, margin: '10px 0', cursor: 'pointer' }}>
            <input type="checkbox" checked={agree} onChange={e => setAgree(e.target.checked)} style={{ width: 20, height: 20, marginTop: 1 }} />I have looked at the pictures, and this is my report.
          </label>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" onClick={() => setSigning(false)} disabled={busy} style={{ flex: 1, minHeight: 50, borderRadius: 12, border: '1px solid #D1D5DB', background: 'white', fontSize: 16, fontWeight: 600, fontFamily: 'inherit' }}>Not yet</button>
            <button type="button" data-testid="outside-sign" onClick={sign} disabled={busy || !agree || name.trim().length < 3 || creds.trim().length < 2}
              style={{ flex: 2, minHeight: 50, borderRadius: 12, border: 'none', background: '#166534', color: 'white', fontSize: 16, fontWeight: 700, fontFamily: 'inherit', opacity: busy || !agree || name.trim().length < 3 || creds.trim().length < 2 ? 0.5 : 1 }}>{busy ? 'Signing…' : 'Sign and send'}</button>
          </div>
        </div>
      )}
      {note && <div role="alert" style={{ marginTop: 8, color: '#B91C1C', fontSize: 14, fontWeight: 600 }}>{note}</div>}
    </section>
  );
}

function Message({ title, text, children }) {
  return (
    <div style={{ minHeight: '100dvh', background: '#F6F7FB', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 24, fontFamily: FONT, color: '#111827', boxSizing: 'border-box' }}>
      <div style={{ width: '100%', maxWidth: 420, boxSizing: 'border-box', background: 'white', border: '1px solid #E5E7EB', borderRadius: 18, padding: '28px 22px', textAlign: 'center' }}>
        <h1 style={{ fontSize: 20, fontWeight: 700, margin: '0 0 8px' }}>{title}</h1>
        <p style={{ color: '#4B5563', fontSize: 15, lineHeight: 1.55, margin: 0 }}>{text}</p>
        {children}
      </div>
      <div style={{ color: '#6B7280', fontSize: 12, marginTop: 16 }}>Shared through NexEagle 1Rad</div>
    </div>
  );
}

// The pictures printed in the signed report, with the doctor's marks and captions.
function SharedReportPicture({ token, code, picture, n }) {
  const [src, setSrc] = useState(null);
  const [size, setSize] = useState(null);
  useEffect(() => {
    let alive = true; let url = '';
    apiClient.get(`/Study/shared/${token}/report-pictures/${picture.id}`, { params: { size: 1000 }, responseType: 'blob', suppressErrorToast: true, ...(code ? { headers: { 'X-Share-Pin': code } } : {}) })
      .then((res) => { if (!alive || !res?.data?.size) return; url = URL.createObjectURL(res.data); setSrc(url); })
      .catch(() => { if (alive) setSrc(''); });
    return () => { alive = false; if (url) URL.revokeObjectURL(url); };
  }, [token, code, picture.id]);
  if (src === '') return null;
  return (
    <figure data-testid="shared-report-picture" style={{ margin: 0, flex: '1 1 240px', maxWidth: 420, minWidth: 0 }}>
      <div style={{ background: '#000', borderRadius: 10, overflow: 'hidden', display: 'flex', justifyContent: 'center', minHeight: 120 }}>
        {src && (
          <span style={{ position: 'relative', display: 'block', width: '100%' }}>
            <img src={src} alt={picture.caption || `Picture ${n}`} onLoad={e => setSize({ width: e.currentTarget.naturalWidth, height: e.currentTarget.naturalHeight })} style={{ display: 'block', width: '100%', height: 'auto' }} />
            {size && picture.marksJson && <span data-testid="shared-picture-marks" style={{ position: 'absolute', inset: 0 }} dangerouslySetInnerHTML={{ __html: marksSvg(picture.marksJson, size.width, size.height).replace('<svg ', '<svg style="position:absolute;inset:0;width:100%;height:100%" ') }} />}
          </span>
        )}
      </div>
      <figcaption style={{ fontSize: 14, marginTop: 6, lineHeight: 1.4 }}><b>Picture {n}</b>{picture.caption ? ` · ${picture.caption}` : ''}</figcaption>
    </figure>
  );
}
function SharedReportPictures({ token, code, pictures }) {
  if (!Array.isArray(pictures) || !pictures.length) return null;
  return (
    <div data-testid="shared-report-pictures" style={{ marginTop: 12, borderTop: '1px solid #F3F4F6', paddingTop: 10 }}>
      <h3 style={{ fontSize: 15, margin: '0 0 8px' }}>Pictures</h3>
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
        {pictures.map((p, i) => <SharedReportPicture key={p.id} token={token} code={code} picture={p} n={i + 1} />)}
      </div>
    </div>
  );
}

export default function SharedStudyPage() {
  const { token } = useParams();
  const [state, setState] = useState('loading'); // loading | pin | ready | expired | invalid | locked | error
  const [data, setData] = useState(null);
  const [series, setSeries] = useState([]);
  const [active, setActive] = useState(0);
  const [pin, setPin] = useState('');
  const [pinNote, setPinNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [full, setFull] = useState(false);
  const [tool, setTool] = useState('StackScrollTool');
  const [cine, setCine] = useState(false);
  const [slice, setSlice] = useState(1);
  const [showAll, setShowAll] = useState(false);

  // Ask the server; turn its answer into what the page should show.
  const apply = useCallback((r) => {
    setBusy(false);
    if (r.data) { setData(r.data); setSeries(r.series); }
    if (r.state === 'pin') { setPin(''); setPinNote(r.note || ''); }
    setState(r.state);
  }, []);
  const [code, setCode] = useState(''); // the code that opened the link; sent again with every save
  const submitPin = () => { if (pin.length !== 4 || busy) return; const tried = pin; setBusy(true); fetchShared(token, tried).then((r) => { if (r.state === 'ready') setCode(tried); apply(r); }); };
  const reload = () => fetchShared(token, code).then(apply);
  useEffect(() => {
    let live = true;
    fetchShared(token, '').then((r) => { if (live) apply(r); });
    return () => { live = false; };
  }, [token, apply]);

  // Leaving full screen with the phone's Back button, and with Escape.
  useEffect(() => {
    if (!full) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') setFull(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [full]);
  // The page itself fills the screen. (The browser's own full-screen mode is
  // not used: the picture engine reacts to it and would cover these controls.)
  const openFull = () => setFull(true);
  const closeFull = () => { setFull(false); setCine(false); };

  if (state === 'loading') return <Message title="Opening…" text="Getting the study ready." />;
  if (state === 'expired') return <Message title="This link has ended" text="Share links stop working after the time the centre chose. Please ask the centre to send a new one." />;
  if (state === 'invalid') return <Message title="This link does not open" text="It may have been stopped by the centre, or part of it is missing. Please ask the centre to share the study again." />;
  if (state === 'locked') return <Message title="Too many wrong codes" text="For safety this link is now closed. Please ask the centre for a new link." />;
  if (state === 'error') return <Message title="The study could not be opened" text="Please check your connection and try again, or ask the centre for a new link." />;
  if (state === 'pin') {
    return (
      <Message title="Enter the 4-digit code" text="The centre sent the code in a separate message.">
        <form onSubmit={(e) => { e.preventDefault(); submitPin(); }} style={{ marginTop: 16, display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 10 }}>
          <input aria-label="4-digit code" inputMode="numeric" autoComplete="one-time-code" autoFocus maxLength={4} value={pin}
            onChange={e => setPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
            style={{ width: '100%', minWidth: 0, boxSizing: 'border-box', height: 60, borderRadius: 14, border: '2px solid #BCD2F2', textAlign: 'center', fontSize: 30, letterSpacing: 12, paddingLeft: 12, fontWeight: 700, fontFamily: 'inherit' }} />
          {pinNote && <div role="alert" style={{ color: '#B91C1C', fontSize: 14, fontWeight: 600 }}>{pinNote}</div>}
          <button type="submit" disabled={pin.length !== 4 || busy} style={{ width: '100%', boxSizing: 'border-box', minHeight: 52, borderRadius: 12, border: 'none', background: '#0F52BA', color: 'white', fontSize: 17, fontWeight: 700, fontFamily: 'inherit', opacity: pin.length !== 4 || busy ? 0.5 : 1 }}>{busy ? 'Checking…' : 'Open'}</button>
        </form>
      </Message>
    );
  }

  // ── Ready ────────────────────────────────────────────────────────────────
  const share = data.share;
  const report = data.report;
  const current = series[active];
  const total = current?.files?.length || 0;
  const patient = titleCase(data.patientName) || 'Shared study';
  const scan = [modName(data.modality), titleCase(data.studyDescription)].filter(Boolean).join(' ');
  const impressionLines = String(report?.impression || '').split(/\n+/).map(x => x.replace(/^\s*\d+[.)]\s*/, '').trim()).filter(Boolean);
  const foot = share
    ? [share.recipientName ? `Private link for ${share.recipientName}` : 'Private link', share.expiresAt ? `works until ${dayOf(share.expiresAt)}` : '', 'no app or account needed'].filter(Boolean).join(' · ')
    : 'Private link · works for 24 hours · no app or account needed';

  const viewer = current ? (
    <AdvancedDicomViewer
      key={`shared-${active}-${full ? 'f' : 'n'}`}
      files={current.files}
      seriesName={current.name}
      modality={current.modality || undefined}
      autoMpr={false}
      allowMpr={false}
      enableFullscreen={false}
      showMetadata={false}
      showWindowingPresets={false}
      showMeasurements={false}
      activeTool={tool}
      isCine={cine}
      onSliceChange={(i) => setSlice(i + 1)}
      placeholderUrl={current.thumbnailUrl}
      compact
      bare
    />
  ) : null;
  // One slider moves through the pictures (the viewer's own small controls are left out here).
  const goTo = (n) => window.dispatchEvent(new CustomEvent('dicom-viewer:command', { detail: { goto: n - 1 } }));
  const slider = total > 1 && (
    <input type="range" className="shared-slider" aria-label="Picture" min={1} max={total} value={Math.min(slice, total)}
      onChange={e => { const n = Number(e.target.value); setSlice(n); goTo(n); }}
      style={{ width: '100%', height: 36, accentColor: '#818CF8', margin: 0 }} />
  );
  const chips = (dark, vertical) => series.length > 1 && (
    <div className="shared-chips" style={{ display: 'flex', flexDirection: vertical ? 'column' : 'row', gap: 6, overflow: 'auto', padding: vertical ? 0 : '8px 10px', WebkitOverflowScrolling: 'touch' }}>
      {series.map((s, i) => (
        <button key={i} type="button" aria-pressed={active === i} onClick={() => { setActive(i); setSlice(1); }}
          style={{ flex: 'none', minHeight: 40, padding: '0 12px', borderRadius: vertical ? 12 : 999, fontSize: 13, fontFamily: 'inherit', cursor: 'pointer', whiteSpace: 'nowrap', maxWidth: vertical ? '100%' : 180, overflow: 'hidden', textOverflow: 'ellipsis',
            border: active === i ? '1px solid #A5B4FC' : `1px solid ${dark ? '#374151' : '#D1D5DB'}`, background: active === i ? (dark ? '#0B3F91' : '#EDF3FC') : 'transparent', color: active === i ? (dark ? '#FFFFFF' : '#0F52BA') : (dark ? '#E5E7EB' : '#374151'), fontWeight: active === i ? 600 : 400 }}>
          {titleCase(s.name)}
        </button>
      ))}
    </div>
  );

  if (full && current) {
    const tbtn = (on) => ({ flex: 1, minHeight: 52, border: on ? 0 : '1px solid #374151', borderRadius: 12, background: on ? '#0F52BA' : 'transparent', color: on ? '#FFFFFF' : '#E5E7EB', fontSize: 13, fontWeight: 600, fontFamily: 'inherit', cursor: 'pointer' });
    return (
      <div data-testid="shared-full" className="shared-full" style={{ position: 'fixed', inset: 0, background: '#000', color: '#E5E7EB', fontFamily: FONT, display: 'flex', flexDirection: 'column', overflow: 'hidden', paddingTop: 'env(safe-area-inset-top)', paddingBottom: 'env(safe-area-inset-bottom)', paddingLeft: 'env(safe-area-inset-left)', paddingRight: 'env(safe-area-inset-right)', boxSizing: 'border-box' }}>
        <style>{`
          @media (orientation: landscape) and (max-height: 520px) {
            .shared-full { flex-direction: row !important; }
            .shared-full .sf-top { flex-direction: column; flex-wrap: nowrap !important; width: 104px; height: auto !important; padding: 8px !important; align-items: stretch !important; border-right: 1px solid #1F2937; }
            .shared-full .sf-top .sf-where { display: none; }
            .shared-full .sf-bottom { width: 104px; border-left: 1px solid #1F2937; border-top: 0 !important; }
            .shared-full .sf-bottom .sf-tools { flex-direction: column; height: 100%; }
            .shared-full .sf-hint { position: absolute; left: 116px; right: 116px; bottom: 0; background: transparent !important; z-index: 5; }
            .shared-full .sf-hint [role=status] { display: none; }
            .shared-full .sf-sets { flex: 0 1 auto !important; }
            .shared-full .sf-sets .shared-chips { flex-direction: column !important; padding: 0 !important; }
            .shared-full .sf-sets .shared-chips button { max-width: 100% !important; }
          }
        `}</style>
        <div className="sf-top" style={{ flex: 'none', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px 10px', padding: '8px 10px', background: 'rgba(11,15,25,.96)' }}>
          <button type="button" onClick={closeFull} aria-label="Leave full screen" style={{ flex: 'none', minWidth: 44, height: 44, borderRadius: 12, border: 0, background: '#1F2937', color: '#F9FAFB', fontSize: 14, fontWeight: 600, fontFamily: 'inherit', cursor: 'pointer', padding: '0 12px' }}>Close</button>
          <div className="sf-where" style={{ flex: '1 1 0', minWidth: 0 }}>
            <div style={{ fontSize: 14, fontWeight: 700, color: '#F9FAFB', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{patient}{scan ? ` · ${scan}` : ''}</div>
            <div style={{ fontSize: 12, color: '#9CA3AF', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{titleCase(current.name)} · picture {Math.min(slice, total)} of {total}</div>
          </div>
          {series.length > 1 && <div className="sf-sets" style={{ flex: '1 0 100%', minWidth: 0, overflow: 'hidden' }}>{chips(true, false)}</div>}
        </div>
        <div style={{ flex: 1, minHeight: 0, minWidth: 0, position: 'relative' }}><div style={{ position: 'absolute', inset: 0 }}>{viewer}</div></div>
        <div className="sf-hint" style={{ flex: 'none', padding: '2px 14px 0', background: '#000' }}>
          {slider}
          <div role="status" style={{ textAlign: 'center', fontSize: 12, color: '#9CA3AF', paddingBottom: 4 }}>Slide the bar to move through the pictures · pinch to go closer</div>
        </div>
        <div className="sf-bottom" style={{ flex: 'none', background: 'rgba(11,15,25,.96)', borderTop: '1px solid #1F2937', padding: 8 }}>
          <div className="sf-tools" role="toolbar" aria-label="Picture tools" style={{ display: 'flex', gap: 6 }}>
            <button type="button" aria-pressed={tool === 'StackScrollTool'} onClick={() => setTool('StackScrollTool')} style={tbtn(tool === 'StackScrollTool')}>Move</button>
            <button type="button" aria-pressed={tool === 'WindowLevelTool'} onClick={() => setTool('WindowLevelTool')} style={tbtn(tool === 'WindowLevelTool')}>Brightness</button>
            <button type="button" aria-pressed={cine} disabled={total < 2} onClick={() => setCine(c => !c)} style={tbtn(cine)}>{cine ? 'Stop' : 'Play'}</button>
            {report && <button type="button" onClick={closeFull} style={tbtn(false)}>Report</button>}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div data-testid="shared-page" style={{ minHeight: '100dvh', background: '#F6F7FB', fontFamily: FONT, color: '#111827', display: 'flex', flexDirection: 'column' }}>
      <header style={{ background: '#0B3F91', color: 'white', padding: 'calc(14px + env(safe-area-inset-top)) 16px 14px' }}>
        <div style={{ maxWidth: 860, margin: '0 auto' }}>
          <div style={{ fontSize: 13, color: '#BCD2F2' }}>{[data.centreName, report?.signerName ? `reported by ${report.signerName}` : ''].filter(Boolean).join(' · ') || 'Shared study'}</div>
          <div style={{ fontSize: 19, fontWeight: 700, marginTop: 2 }}>{patient}</div>
          <div style={{ fontSize: 14, color: '#DCE8F9' }}>{[scan, dayOf(data.studyDate)].filter(Boolean).join(' · ')}</div>
        </div>
      </header>

      <div style={{ flex: 1, width: '100%', maxWidth: 860, margin: '0 auto', padding: 12, boxSizing: 'border-box', display: 'flex', flexDirection: 'column', gap: 10 }}>
        {share?.purpose === 'OUTSIDE' && (
          <section data-testid="shared-history" style={{ background: 'white', border: '1px solid #FED7AA', borderRadius: 14, padding: 14 }}>
            <div style={{ fontSize: 12, fontWeight: 700, color: '#9A3412' }}>YOU ARE ASKED TO REPORT THIS STUDY{data.referredBy ? ` · REFERRED BY ${String(data.referredBy).toUpperCase()}` : ''}</div>
            <h2 style={{ margin: '6px 0 4px', fontSize: 15 }}>History</h2>
            <p style={{ margin: 0, fontSize: 15, lineHeight: 1.5, whiteSpace: 'pre-wrap' }}>{(data.history || '').trim() || 'Nothing was written for this visit.'}</p>
            <p style={{ margin: '10px 0 0', fontSize: 13, color: '#6B7280' }}>{share.canWrite ? 'Look at the pictures, then write and sign the report at the bottom of this page.' : 'Thank you. Your signed report is with the centre.'}</p>
          </section>
        )}

        {report ? (
          <section data-testid="shared-report" style={{ background: 'white', border: '1px solid #E5E7EB', borderRadius: 14, padding: 14 }}>
            <div style={{ fontSize: 12, fontWeight: 700, color: '#166534' }}>✓ REPORT · SIGNED{report.signedAt ? ` ${dayOf(report.signedAt, true).toUpperCase()}` : ''}</div>
            <h2 style={{ margin: '6px 0 4px', fontSize: 15 }}>Impression</h2>
            {impressionLines.length > 1
              ? <ol style={{ margin: 0, paddingLeft: 20, fontSize: 15, lineHeight: 1.45 }}>{impressionLines.map((l, i) => <li key={i}>{l}</li>)}</ol>
              : <p style={{ margin: 0, fontSize: 15, lineHeight: 1.45 }}>{impressionLines[0] || 'See the full report.'}</p>}
            {showAll && (
              <div className="shared-report-body" style={{ marginTop: 12, borderTop: '1px solid #F3F4F6', paddingTop: 10, fontSize: 15, lineHeight: 1.55, overflowWrap: 'anywhere' }}>
                {report.findingsHtml ? <div dangerouslySetInnerHTML={{ __html: sanitizeReportHtml(report.findingsHtml) }} /> : <p style={{ color: '#6B7280' }}>The full findings are on the printed report from the centre.</p>}
                {String(report.advice || '').trim() && <><h3 style={{ fontSize: 15, margin: '10px 0 2px' }}>Advice</h3><p style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{report.advice}</p></>}
                <p style={{ margin: '12px 0 0', fontSize: 14, color: '#374151' }}>{[report.signerName, report.signerCredentials].filter(Boolean).join(', ')}</p>
              </div>
            )}
            <SharedReportPictures token={token} code={code} pictures={data.reportPictures} />
            <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
              <button type="button" onClick={() => setShowAll(v => !v)} style={{ flex: 1, minHeight: 46, borderRadius: 10, border: 0, background: '#0F52BA', color: '#FFFFFF', fontSize: 15, fontWeight: 600, fontFamily: 'inherit', cursor: 'pointer' }}>{showAll ? 'Show less' : 'Read full report'}</button>
              <button type="button" onClick={() => { setShowAll(true); setTimeout(() => window.print(), 150); }} style={{ flex: 1, minHeight: 46, borderRadius: 10, border: '1px solid #D1D5DB', background: '#FFFFFF', fontSize: 15, fontWeight: 600, fontFamily: 'inherit', cursor: 'pointer' }}>Save as PDF</button>
            </div>
          </section>
        ) : share?.includeReport ? (
          <section style={{ background: 'white', border: '1px solid #E5E7EB', borderRadius: 14, padding: 14, fontSize: 15, color: '#4B5563' }}>The report is not signed yet. It will show here once the doctor signs it.</section>
        ) : null}

        {current && (
          <section aria-label="Pictures" className="shared-pictures" style={{ flex: 'none', background: '#0B0F19', borderRadius: 14, overflow: 'hidden', display: 'flex', flexDirection: 'column', color: '#E5E7EB' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, padding: '8px 12px', fontSize: 13 }}>
              <span style={{ fontWeight: 600, color: '#F9FAFB', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{titleCase(current.name)} · picture {Math.min(slice, total)} of {total}</span>
              <button type="button" data-testid="shared-fullbtn" onClick={openFull} style={{ flex: 'none', display: 'flex', alignItems: 'center', gap: 6, minHeight: 36, padding: '0 12px', borderRadius: 999, border: 0, background: '#F9FAFB', color: '#111827', fontSize: 13, fontWeight: 700, fontFamily: 'inherit', cursor: 'pointer' }}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></svg>Full screen
              </button>
            </div>
            {/* A fixed share of the screen: the picture engine needs a real height to draw into. */}
            <div data-testid="shared-stage" style={{ flex: 'none', height: 'min(62dvh, 560px)', minHeight: 260, position: 'relative', background: '#000' }}><div style={{ position: 'absolute', inset: 0 }}>{viewer}</div></div>
            {slider && <div style={{ padding: '4px 12px 0' }}>{slider}</div>}
            {chips(true, false)}
          </section>
        )}
      </div>

      {share?.purpose === 'OUTSIDE' && share.canWrite && (
        <div style={{ width: '100%', maxWidth: 860, margin: '0 auto', padding: '0 12px 12px', boxSizing: 'border-box' }}>
          <OutsideWriter token={token} code={code} defaultName={share.recipientName || ''} centreName={data.centreName || 'the centre'} onSigned={reload} />
        </div>
      )}

      <footer className="shared-foot" style={{ background: 'white', borderTop: '1px solid #E5E7EB', padding: '10px 12px calc(12px + env(safe-area-inset-bottom))', textAlign: 'center', fontSize: 12, color: '#6B7280' }}>{foot}</footer>
      <style>{`@media print { .shared-pictures, .shared-foot, [data-testid="shared-fullbtn"], [data-testid="shared-report"] button { display: none !important; } body { background: white; } }`}</style>
    </div>
  );
}
