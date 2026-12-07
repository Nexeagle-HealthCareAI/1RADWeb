import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import apiClient from '../api/apiClient';
import { fetchKeyPicture, MAX_REPORT_PICTURES } from '../hooks/useKeyImages';
import { QRCodeCanvas } from 'qrcode.react';
import QRCode from 'qrcode';
import { downloadReportPdf } from '../utils/downloadPdf';
import { getTrackingUrl } from '../utils/trackingUrl';
import { notifyToast } from '../utils/toast';
import { sanitizeReportHtml, sanitizeMarkup } from '../utils/sanitizeHtml';
import {
  normalizePaper, loadPaperAssets, ensurePaperFonts, reportFacts,
  buildReportSheets, printDocumentHtml, effectiveMode, PAPER_MODES, pictureWithMarks,
  fitSheets, loadPrinterFit, isFitActive, describeFit, printHtmlInFrame,
} from './reportPaper/reportPaper';
import PrinterCheck from './reportPaper/PrinterCheck';
import useEscape from '../hooks/useEscape';
import { renderPdfLetterhead } from './reportPaper/pdfLetterhead';

// Editor HTML → page chunks. The editor already paginates (.word-page-inner
// wrappers, or [data-page-break] markers); those boundaries are kept as forced
// breaks and the paper builder re-splits each chunk to the real page size.
function editorChunks(html) {
  if (!html) return [];
  const tmp = document.createElement('div');
  tmp.innerHTML = sanitizeReportHtml(html);
  // "Space before / after" choices are stored as attributes in the editor.
  tmp.querySelectorAll('[data-spacing-before], [data-spacing-after]').forEach(el => {
    const styles = [];
    const b = el.getAttribute('data-spacing-before');
    const a = el.getAttribute('data-spacing-after');
    if (b) styles.push(`margin-top: ${b}`);
    if (a) styles.push(`margin-bottom: ${a}`);
    const ex = el.getAttribute('style') || '';
    el.setAttribute('style', ex + (ex && !ex.trim().endsWith(';') ? '; ' : '') + styles.join('; '));
  });
  // Blank lines typed with Enter serialise as empty <p></p>; keep their height.
  tmp.querySelectorAll('p, h1, h2, h3, h4, h5, h6, li').forEach(el => {
    if (!el.textContent.trim() && el.children.length === 0) el.innerHTML = '<br>';
  });
  const inners = tmp.querySelectorAll('.word-page-inner');
  if (inners.length) return Array.from(inners).map(n => n.innerHTML);
  if (tmp.querySelector('[data-page-break]')) {
    const out = [];
    let cur = document.createElement('div');
    Array.from(tmp.children).forEach(child => {
      if (child.hasAttribute && child.hasAttribute('data-page-break')) { out.push(cur.innerHTML); cur = document.createElement('div'); return; }
      cur.appendChild(child.cloneNode(true));
    });
    out.push(cur.innerHTML);
    return out.filter(p => p && p.trim());
  }
  return [tmp.innerHTML];
}

// Patient info header — renders on page 1 of the preview and inside the
// hidden measurer so pagination can subtract its height from page-1 capacity.
// Premium patient-header card. Mirrored in `generatePageHtml` below so the
// printed report visually matches what the doctor sees on screen.
export const PatientInfoBlock = ({ appointmentId, fullAppointment, savedMetadata, appointmentServiceId = null }) => {
  // Multi-service rollout (batch-4 fix). When the caller supplied an
  // appointmentServiceId, name THIS service line on the header + the
  // "thank you" line so the printed report reflects the report that's
  // actually being printed (e.g. a CT report on a 3-service visit
  // prints "CT Head Plain (CT)" rather than the visit's primary X-ray
  // scalar). Falls back to the parent's scalar Service/Modality when
  // no service id is supplied (single-service / legacy / worklist
  // print-preview callers that don't pick a specific service).
  const _matchedService = appointmentServiceId
    ? (fullAppointment?.services || []).find(s => s.id === appointmentServiceId)
    : null;
  const name      = (fullAppointment?.patientName || '').toUpperCase() || '—';
  const ptid      = fullAppointment?.patientIdentifier || fullAppointment?.ptid || fullAppointment?.id || '—';
  const age       = fullAppointment?.patientAge || fullAppointment?.age || '—';
  const sex       = fullAppointment?.patientGender || fullAppointment?.gender || '—';
  const study     = _matchedService?.serviceName || fullAppointment?.service || fullAppointment?.modality || '—';
  const modality  = _matchedService?.modality    || fullAppointment?.modality || '—'; // used by the thank-you line
  const refByName  = fullAppointment?.referredBy || 'Self';
  const refDegSpec = [fullAppointment?.referrerDegree, fullAppointment?.referrerSpecialty].filter(Boolean).join(', ');
  const repDate   = savedMetadata?.finalizedAt
    ? new Date(savedMetadata.finalizedAt).toLocaleDateString()
    : new Date().toLocaleDateString();

  // QR target — request a signed token from the API so the printed QR works
  // when the patient (anonymous) scans it. We start with the tokenless URL so
  // the QR has something to render immediately, then swap once the token
  // arrives. If the token request fails we keep the bare URL — the public
  // endpoint will reject it and the patient gets a clear "ask for a new QR"
  // message instead of silently bad data.
  const [qrUrl, setQrUrl] = useState(
    appointmentId ? `${window.location.origin}/track/${appointmentId}` : ''
  );
  useEffect(() => {
    let cancelled = false;
    if (!appointmentId) return;
    getTrackingUrl(appointmentId).then(url => {
      if (!cancelled && url) setQrUrl(url);
    });
    return () => { cancelled = true; };
  }, [appointmentId]);

  // Compact patient header + a thank-you note to the prescribing doctor.
  // Two-line header (name + dot-separated meta) keeps page-1 vertical space
  // minimal; the thank-you note sits underneath as a small italic acknowledgement.
  return (
    <>
      <div className="patient-info-block" style={{
        position: 'relative',
        display: 'flex',
        alignItems: 'center',
        gap: '14px',
        background: 'linear-gradient(135deg, #ffffff 0%, #f8fafc 100%)',
        border: '1px solid #e2e8f0',
        borderRadius: '10px',
        padding: '10px 14px 10px 12px',
        marginBottom: '10px',
        boxShadow: '0 1px 3px rgba(15, 23, 42, 0.04)',
        overflow: 'hidden',
        // Premium clinical-doc font stack — Inter for clean modern look,
        // falls back through system fonts that all render well in print.
        fontFamily: '"Inter", "Helvetica Neue", "Segoe UI", -apple-system, BlinkMacSystemFont, sans-serif',
        fontFeatureSettings: '"tnum" 1, "lnum" 1', // tabular + lining numerals for IDs/dates
      }}>
        {/* Left accent bar */}
        <div style={{
          position: 'absolute', top: 0, bottom: 0, left: 0, width: '4px',
          background: 'linear-gradient(180deg, #0f52ba 0%, #1e40af 50%, #0f52ba 100%)',
        }} />

        {/* QR code */}
        <div style={{
          marginLeft: '6px',
          padding: '4px',
          background: 'white',
          border: '1px solid #e2e8f0',
          borderRadius: '6px',
          flexShrink: 0,
        }}>
          {/* level=M (15% error correction) lets the QR pack the ~140-char
              tokenized URL into a sparse-enough matrix to scan reliably at
              this size. level=H (30%) was forcing 53+ modules per side and
              sub-pixel module width at 42px, which phones couldn't read. */}
          <QRCodeCanvas value={qrUrl} size={56} level="M" />
        </div>

        {/* Patient identity + metadata stacked */}
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{
            fontSize: '17px', fontWeight: 800, color: '#0a1628',
            letterSpacing: '-0.2px', lineHeight: 1.2,
            whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
          }}>{name}</div>
          <div style={{
            fontSize: '10.5px', color: '#475569', marginTop: '3px',
            display: 'flex', alignItems: 'center', gap: '7px', flexWrap: 'wrap',
          }}>
            <span>
              <span style={{ color: '#94a3b8', fontWeight: 700 }}>Patient ID:</span> <strong style={{ color: '#0f172a' }}>{ptid}</strong>
            </span>
            <span style={{ color: '#cbd5e1' }}>·</span>
            <span>
              <span style={{ color: '#94a3b8', fontWeight: 700 }}>Age/Sex:</span> <strong style={{ color: '#0f172a' }}>{age} / {sex}</strong>
            </span>
            <span style={{ color: '#cbd5e1' }}>·</span>
            <span>
              <span style={{ color: '#94a3b8', fontWeight: 700 }}>Study:</span> <strong style={{ color: '#0f52ba' }}>{study}</strong>
            </span>
            <span style={{ color: '#cbd5e1' }}>·</span>
            <span style={{ display: 'inline-flex', flexDirection: 'column', gap: '1px' }}>
              <span>
                <span style={{ color: '#94a3b8', fontWeight: 700 }}>Prescribed By:</span>{' '}
                <strong style={{ color: '#0f172a' }}>{refByName}</strong>
              </span>
              {refDegSpec && (
                <span style={{ fontSize: '9.5px', color: '#64748b', fontStyle: 'italic', fontWeight: 500 }}>
                  {refDegSpec}
                </span>
              )}
            </span>
          </div>
        </div>

        {/* Right: report date */}
        <div style={{ textAlign: 'right', flexShrink: 0, paddingLeft: '8px', borderLeft: '1px solid #e2e8f0', minWidth: '70px' }}>
          <div style={{
            fontSize: '8px', fontWeight: 800, color: '#94a3b8',
            letterSpacing: '1.5px', textTransform: 'uppercase',
          }}>Reported</div>
          <div style={{
            fontSize: '12px', fontWeight: 700, color: '#1e293b', marginTop: '2px',
          }}>{repDate}</div>
        </div>
      </div>

      {/* Acknowledgement line — centered, below the header card on page 1 only */}
      <div style={{
        fontFamily: '"Inter", "Helvetica Neue", "Segoe UI", -apple-system, BlinkMacSystemFont, sans-serif',
        fontSize: '10.5px',
        fontStyle: 'italic',
        color: '#475569',
        marginBottom: '14px',
        letterSpacing: '0.1px',
        textAlign: 'center',
      }}>
        Thank you for referring the patient for <strong style={{ color: '#0f52ba', fontStyle: 'normal' }}>{modality}</strong>.
      </div>
    </>
  );
};

const Tick = () => (<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#166534" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flex: 'none' }}><path d="M5 12l5 5 9-10" /></svg>);
const titleName = (v) => String(v || '').toLowerCase().replace(/\b\p{L}/gu, (c) => c.toUpperCase());
const formatAgeSex = (a) => { const age = a?.patientAge || a?.age; const sex = String(a?.patientGender || a?.gender || '').charAt(0).toUpperCase(); return [age, sex].filter(Boolean).join(' '); };

const ReportPreviewModal = ({
  isOpen,
  onClose,
  backLabel = 'Back to the report',
  doctorId,
  appointmentId, // NEW: For direct report fetching
  // Multi-service rollout (batch-4 fix). When supplied, the preview's
  // header names the chosen service line instead of the parent visit's
  // primary scalar. NULL = legacy / single-service / "print preview from
  // worklist" path where the caller can't yet pick a specific service.
  appointmentServiceId = null,
  patientData,
  reportContent,
  // Optional live signature from the reporting page ({ name, credentials,
  // signedAt, status }) — newer than the fetched report right after signing.
  signature = null,
  // A report written straight against a Cloud PACS study (no visit).
  studyId = null,
}) => {
  const [paperBody, setPaperBody] = useState(null);
  const [loadingProtocol, setLoadingProtocol] = useState(false);
  const [savedMetadata, setSavedMetadata] = useState(null);
  const [fullAppointment, setFullAppointment] = useState(patientData); // Start with props, enrich later

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    (async () => {
      setLoadingProtocol(true);
      try {
        if (appointmentId) {
          try {
            const appRes = await apiClient.get(`/appointments/${appointmentId}`);
            const appData = appRes.data?.data || appRes.data;
            if (!cancelled && appData && typeof appData === 'object') setFullAppointment(appData);
            const reportRes = await apiClient.get(`/Reporting/report/${appointmentId}`, {
              params: appointmentServiceId ? { serviceId: appointmentServiceId } : undefined,
            });
            const reportData = reportRes.data?.data || reportRes.data;
            if (!cancelled && reportData && typeof reportData === 'object') setSavedMetadata(reportData);
          } catch (contextErr) {
            console.warn('[ReportPreview] Could not load the visit, using local data:', contextErr.message);
          }
        }
        // The report paper is ONE setting per centre — the id in the route is
        // ignored by the API; /me works for every role.
        const id = doctorId || patientData?.doctorId || patientData?.doctorUserId;
        const res = await apiClient.get(id ? `/Prescription/${id}` : '/Prescription/me');
        // No saved settings, or the server said no: print on the standard design
        // rather than leave the doctor looking at "Preparing…" for ever.
        if (!cancelled) setPaperBody(res.data?.success ? res.data : { success: true, data: null });
      } catch (err) {
        console.warn('[ReportPreview] Paper settings failed to load:', err.message);
        if (!cancelled) setPaperBody((cur) => cur || { success: true, data: null });
      } finally {
        if (!cancelled) setLoadingProtocol(false);
      }
    })();
    return () => { cancelled = true; };
  }, [isOpen, doctorId, appointmentId, appointmentServiceId, patientData]);

  const [sheetScale, setSheetScale] = useState(1);
  const fittedRef = useRef(false);
  const [qrCodeDataUrl, setQrCodeDataUrl] = useState(null);

  // QR → the signed tracking link (works when the patient scans it, no login).
  useEffect(() => {
    if (!isOpen || !appointmentId) return;
    let cancelled = false;
    (async () => {
      try {
        const qrUrl = await getTrackingUrl(appointmentId);
        // Level M: the tokenised URL is long; H made modules too small to scan.
        const dataUrl = await QRCode.toDataURL(qrUrl, { errorCorrectionLevel: 'M', type: 'image/png', width: 220, margin: 1, color: { dark: '#000000', light: '#ffffff' } });
        if (!cancelled) setQrCodeDataUrl(dataUrl);
      } catch (error) {
        console.error('[ReportPreview] QR Code generation failed:', error);
      }
    })();
    return () => { cancelled = true; };
  }, [isOpen, appointmentId]);

  useEffect(() => { if (isOpen) setSheetScale(1); }, [isOpen]);

  // Pictures kept for this report, read fresh each time the page opens and
  // inlined as data URLs like the letterhead, so printing never waits on the network.
  const [pictures, setPictures] = useState([]);
  useEffect(() => {
    if (!isOpen || (!appointmentId && !studyId)) return undefined;
    let cancelled = false;
    (async () => {
      try {
        const params = studyId ? { studyId } : { appointmentId, ...(appointmentServiceId ? { serviceId: appointmentServiceId } : {}) };
        const res = await apiClient.get('/reporting/key-images', { params });
        const wanted = (res?.data?.data || []).filter(k => k.inReport).slice(0, MAX_REPORT_PICTURES);
        const loaded = await Promise.all(wanted.map(async (k) => {
          const blob = await fetchKeyPicture(k.id, 1200);
          if (!blob) return null;
          const src = await new Promise((resolve) => { const fr = new FileReader(); fr.onload = () => resolve(String(fr.result || '')); fr.onerror = () => resolve(''); fr.readAsDataURL(blob); });
          if (!src) return null;
          const size = await new Promise((resolve) => { const im = new Image(); im.onload = () => resolve({ width: im.naturalWidth, height: im.naturalHeight }); im.onerror = () => resolve(null); im.src = src; });
          if (!size) return null;
          const drawn = await pictureWithMarks(src, size.width, size.height, k.marksJson);
          return { id: k.id, ...drawn, caption: k.note || '', marked: drawn.src !== src };
        }));
        if (!cancelled) setPictures(loaded.filter(Boolean));
      } catch { if (!cancelled) setPictures([]); }
    })();
    return () => { cancelled = true; setPictures([]); };
  }, [isOpen, appointmentId, appointmentServiceId, studyId]);

  // Header / footer / logo / letterhead pictures, inlined as data URLs so
  // printing never waits on the network.
  const [assets, setAssets] = useState(null);
  useEffect(() => {
    if (!isOpen || !paperBody) return;
    let cancelled = false;
    (async () => {
      const paper = normalizePaper(paperBody);
      const [a] = await Promise.all([
        loadPaperAssets(paper, { letterheadLoader: renderPdfLetterhead }),
        ensurePaperFonts(),
      ]);
      if (!cancelled) setAssets(a);
    })();
    return () => { cancelled = true; };
  }, [isOpen, paperBody]);

  // ── Build the sheets (screen + print use the SAME html) ───────────────────
  const [docs, setDocs] = useState({ print: null, pdf: null, screen: null });
  const [view, setView] = useState('print');           // 'print' = on the centre's paper, 'pdf' = the PDF copy
  const [checkOpen, setCheckOpen] = useState(false);   // the printer check screen
  useEscape(onClose, !!isOpen && !checkOpen);
  const [fit, setFit] = useState(loadPrinterFit);
  const [page, setPage] = useState(0);
  // Callers rebuild reportContent / signature objects on every render (the
  // reporting page polls); key the build on their CONTENT so pagination runs
  // only when something the paper shows has changed.
  const rcKey = reportContent ? JSON.stringify(reportContent) : '';
  const sigKey = signature ? JSON.stringify(signature) : '';
  useEffect(() => {
    if (!isOpen || !rcKey || !assets) return;
    const paper = normalizePaper(paperBody);
    const rc = JSON.parse(rcKey);
    const sig = sigKey ? JSON.parse(sigKey) : null;
    const { mode: rcMode, text: rcText, data: rcData, impression, advice } = rc;
    let chunks;
    if (rcMode === 'Structured' && rcData) {
      const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      chunks = [Object.entries(rcData).map(([k, v]) => `<h3>${esc(k.replace(/_/g, ' '))}</h3><p style="white-space:pre-wrap">${esc(v)}</p>`).join('')];
    } else {
      chunks = editorChunks(rcText);
    }
    const facts = reportFacts({
      appointment: fullAppointment, serviceId: appointmentServiceId,
      report: savedMetadata || {}, signature: sig,
    });
    const common = { paper, assets, facts, chunks, impression, advice, qr: qrCodeDataUrl, pictures };
    const print = buildReportSheets({ ...common, target: 'print' });
    // PDF copies differ only when LETTERHEAD mode borrows the standard header.
    const pdf = effectiveMode(paper, 'pdf') === print.mode ? print : buildReportSheets({ ...common, target: 'pdf' });
    // On screen only: stripes where the centre's own printed header and footer
    // sit, so the doctor sees why those bands are empty. Never sent to the printer.
    const screen = print.mode === PAPER_MODES.LETTERHEAD && !assets?.letterhead ? buildReportSheets({ ...common, target: 'print', guides: true }) : print;
    setDocs({ print, pdf, screen });
  }, [isOpen, rcKey, sigKey, paperBody, assets, savedMetadata, fullAppointment, appointmentServiceId, qrCodeDataUrl, pictures]);

  // Ctrl/Cmd+P while the preview is open → OUR A4 print, not the browser's
  // native print of the app chrome. Reached through a ref set each render.
  const handlePrintRef = useRef(null);
  useEffect(() => {
    if (!isOpen) return undefined;
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && (e.key === 'p' || e.key === 'P')) {
        e.preventDefault();
        e.stopPropagation();
        try { handlePrintRef.current?.(); } catch { /* print not ready */ }
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [isOpen]);

  // The screen runs the same last check the printed page does: if a sheet's text
  // is taller than its box, that sheet's text is shrunk a little so no line is lost.
  useEffect(() => {
    if (!isOpen || !docs.print) return;
    const el = document.getElementById('printable-report');
    if (el) { try { fitSheets(el); } catch { /* preview only */ } }
  }, [isOpen, docs, view]);

  // Open with the whole sheet in view: the doctor checks the page at a glance
  // and zooms in only to read. Done once per opening; the − and + buttons then rule.
  useEffect(() => {
    if (!isOpen) { fittedRef.current = false; return; }
    if (fittedRef.current || !docs.print) return;
    const box = document.querySelector('[data-testid="printed-page"] .preview-canvas');
    if (!box || !box.clientHeight) return;
    fittedRef.current = true;
    const k = Math.min(1, (box.clientHeight - 32) / 1123, (box.clientWidth - 32) / 794);
    const fitTo = Math.max(0.45, Math.round(k * 100) / 100);
    requestAnimationFrame(() => setSheetScale(fitTo));
  }, [isOpen, docs]);

  if (!isOpen) return null;

  const { isFinalized } = reportContent || {};
  const paper = normalizePaper(paperBody);
  const shown = view === 'pdf' ? (docs.pdf || docs.print) : (docs.screen || docs.print);
  const pageCount = shown?.sheets.length || 0;
  const ready = !!shown;

  // Print: the same sheets in a hidden full-size iframe (all pages come through).
  const handlePrint = () => {
    if (!docs.print) return;
    try {
      // The correction measured for this computer's printer (Report paper ▸ printer check).
      printHtmlInFrame(printDocumentHtml({ sheets: docs.print.sheets, css: docs.print.css, fit: loadPrinterFit() }), docs.print.sheets.length);
    } catch (err) {
      console.error('[ReportPreview] Print failed:', err);
      notifyToast('Could not open printing. Please try again.', 'error');
    }
  };
  handlePrintRef.current = handlePrint;

  const handleDownload = async () => {
    const target = docs.pdf || docs.print;
    if (!target) return;
    try {
      const nm = (fullAppointment?.patientName || 'report').replace(/[^\w-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
      const filename = `${nm || 'report'}-${new Date().toISOString().split('T')[0]}.pdf`;
      // Each sheet carries its own styles so the PDF renderer sees the full look.
      const pages = target.sheets.map(s => `<style>${target.css}</style><div class="rp-doc">${s}</div>`);
      await downloadReportPdf(pages, filename);
    } catch (error) {
      console.error('Download failed:', error);
      notifyToast('Failed to download PDF. Please try again.', 'error');
    }
  };

  const handleWhatsAppShare = async () => {
    const mobile = fullAppointment?.patientMobile || fullAppointment?.mobile;
    if (!mobile) {
      notifyToast('No patient mobile number found for this appointment.', 'warning');
      return;
    }
    // Same signed-token URL the QR uses, so the link works from the patient's phone.
    const reportUrl = await getTrackingUrl(appointmentId);
    const centreName = paper.centre?.name || fullAppointment?.hospitalName || '1Rad Flow Diagnostic Center';
    const message = `Hello ${fullAppointment?.patientName},\n\nYour Diagnostic Report for ${fullAppointment?.service || 'the clinical study'} is now available.\n\n📄 View/Download Report: ${reportUrl}\n\nThank you for choosing ${centreName}.`;
    const cleanedMobile = mobile.replace(/\D/g, '');
    const finalMobile = cleanedMobile.length === 10 ? `91${cleanedMobile}` : cleanedMobile;
    window.open(`https://wa.me/${finalMobile}?text=${encodeURIComponent(message)}`, '_blank', 'noopener,noreferrer');
  };

  const paperLabel = {
    [PAPER_MODES.IMAGES]: 'Your header & footer',
    [PAPER_MODES.STANDARD]: 'Standard design',
    [PAPER_MODES.LETTERHEAD]: paper.letterhead ? 'Your letterhead' : 'Your printed paper',
  }[shown?.mode || paper.mode];
  const pdfNote = docs.pdf && docs.print && docs.pdf !== docs.print
    ? 'A PDF has no printed paper, so it carries the 1Rad header with your centre’s name.'
    : '';
  const printLabel = { [PAPER_MODES.IMAGES]: 'with your header and footer', [PAPER_MODES.STANDARD]: 'on the 1Rad standard design', [PAPER_MODES.LETTERHEAD]: 'on your own letterhead paper' }[docs.print?.mode || paper.mode];

  const isNarrowPreview = typeof window !== 'undefined' && window.innerWidth < 900;
  const FONT = "Inter, system-ui, 'Helvetica Neue', Arial, sans-serif";
  const hasPdfCopy = !!(docs.pdf && docs.print && docs.pdf !== docs.print);
  const fitOn = isFitActive(fit);
  const who = [formatAgeSex(fullAppointment), fullAppointment?.dailyTokenNumber ? `Token ${fullAppointment.dailyTokenNumber}` : '', fullAppointment?.service || fullAppointment?.modality || ''].filter(Boolean).join(' · ');
  const goPage = (i) => { setPage(i); document.querySelector(`#printable-report [data-page-index="${i}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); };
  const sq = { width: 44, height: 44, borderRadius: 10, border: '1px solid #D1D5DB', background: '#FFFFFF', fontSize: 20, cursor: 'pointer', fontFamily: 'inherit', color: '#111827' };
  const cardBox = { background: '#FFFFFF', border: '1px solid #E5E7EB', borderRadius: 16, padding: 16 };
  const other = { minHeight: 48, borderRadius: 12, border: '1px solid #D1D5DB', background: '#FFFFFF', fontSize: 16, fontWeight: 600, cursor: ready ? 'pointer' : 'wait', color: '#111827', fontFamily: 'inherit', opacity: ready ? 1 : 0.6 };

  const modalContent = (
    <div data-testid="printed-page" role="dialog" aria-label="Printed page" style={{ position: 'fixed', inset: 0, zIndex: 10000, background: '#F6F7FB', fontFamily: FONT, color: '#111827', display: 'flex', flexDirection: 'column', alignItems: 'stretch', justifyContent: 'flex-start' }}>
      <header style={{ flex: 'none', background: '#FFFFFF', borderBottom: '1px solid #E5E7EB', display: 'flex', alignItems: 'center', gap: 16, padding: isNarrowPreview ? '8px 12px' : '10px 24px', flexWrap: 'wrap' }}>
        <button type="button" onClick={onClose} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 15, fontWeight: 600, minHeight: 44, padding: '0 12px', borderRadius: 10, border: '1px solid #D1D5DB', background: '#FFFFFF', color: '#374151', cursor: 'pointer', fontFamily: 'inherit' }}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6" /></svg>{backLabel}
        </button>
        <div style={{ flex: 1, minWidth: 200 }}>
          <h1 style={{ margin: 0, fontSize: 20, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>Printed page · {titleName(fullAppointment?.patientName) || 'Report'}</h1>
          {who && <div style={{ fontSize: 14, color: '#4B5563' }}>{who}</div>}
        </div>
        <span style={{ fontSize: 14, fontWeight: 700, color: isFinalized ? '#166534' : '#92400E', background: isFinalized ? '#DCFCE7' : '#FEF3C7', borderRadius: 999, padding: '6px 14px' }}>{loadingProtocol ? 'Opening…' : isFinalized ? 'Signed' : 'Not signed yet'}</span>
      </header>

      <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: isNarrowPreview ? 'column' : 'row', gap: 16, padding: isNarrowPreview ? 10 : '16px 24px 24px', overflow: isNarrowPreview ? 'auto' : 'hidden' }}>

        {!isNarrowPreview && ready && pageCount > 1 && (
          <nav aria-label="Pages" style={{ flex: '0 0 104px', display: 'flex', flexDirection: 'column', gap: 8, alignItems: 'center', overflowY: 'auto' }}>
            <div style={{ fontSize: 13, fontWeight: 700, color: '#4B5563' }}>{pageCount} pages</div>
            {shown.sheets.map((_, i) => (
              <button key={i} type="button" aria-pressed={page === i} aria-label={`Page ${i + 1}`} onClick={() => goPage(i)}
                style={{ flex: 'none', width: 92, height: 130, borderRadius: 6, border: page === i ? '3px solid #0F52BA' : '1px solid #D1D5DB', background: '#FFFFFF', padding: 8, cursor: 'pointer', display: 'flex', flexDirection: 'column', gap: 5, boxSizing: 'border-box', position: 'relative' }}>
                {[100, 100, 70, 100, 85, 60].map((w, k) => <span key={k} style={{ height: 4, background: '#D1D5DB', borderRadius: 2, width: `${w}%` }} />)}
                <span style={{ position: 'absolute', bottom: 6, left: 0, right: 0, textAlign: 'center', fontSize: 14, fontWeight: 700, color: page === i ? '#0F52BA' : '#4B5563' }}>{i + 1}</span>
              </button>
            ))}
          </nav>
        )}

        <section aria-label="The page as it will print" style={{ flex: '1 1 520px', minWidth: 0, minHeight: isNarrowPreview ? 420 : 0, background: '#E5E8EF', borderRadius: 16, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
          <div style={{ flex: 'none', display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', padding: '12px 16px' }}>
            {hasPdfCopy && (
              <div role="group" aria-label="Show it" style={{ display: 'flex', background: '#FFFFFF', border: '1px solid #D1D5DB', borderRadius: 999, padding: 3 }}>
                {[['print', 'On your paper'], ['pdf', 'As a PDF']].map(([k, label]) => (
                  <button key={k} type="button" aria-pressed={view === k} onClick={() => setView(k)} style={{ minHeight: 40, padding: '0 16px', borderRadius: 999, border: 0, background: view === k ? '#0B3F91' : 'transparent', color: view === k ? '#FFFFFF' : '#374151', fontSize: 14, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}>{label}</button>
                ))}
              </div>
            )}
            <div style={{ fontSize: 14, color: '#374151', flex: 1, minWidth: 180 }}>
              {view === 'pdf' && hasPdfCopy ? 'A PDF has no printed paper, so it carries the 1Rad header with your centre’s name.'
                : docs.screen && docs.screen !== docs.print ? 'Real size is A4, 210 × 297 mm. The striped bands are your printed header and footer; nothing prints there.'
                  : `Real size is A4, 210 × 297 mm · ${paperLabel}`}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <button type="button" aria-label="Smaller" onClick={() => setSheetScale(s => Math.max(0.3, +(s - 0.1).toFixed(2)))} style={sq}>−</button>
              <button type="button" aria-label="Real size" onClick={() => setSheetScale(1)} style={{ ...sq, width: 'auto', minWidth: 60, padding: '0 8px', fontSize: 14, fontWeight: 600 }}>{Math.round(sheetScale * 100)}%</button>
              <button type="button" aria-label="Bigger" onClick={() => setSheetScale(s => Math.min(2, +(s + 0.1).toFixed(2)))} style={sq}>+</button>
            </div>
          </div>
          <div className="preview-canvas" style={{ flex: 1, minHeight: 0, overflow: 'auto', display: 'flex', justifyContent: 'center', alignItems: 'flex-start', padding: isNarrowPreview ? '8px' : '8px 16px 24px' }}>
            {!ready ? (
              <div style={{ color: '#374151', fontWeight: 600, fontSize: 16, marginTop: '18vh' }}>Getting the page ready…</div>
            ) : (
              <div style={{ width: `${210 * sheetScale}mm`, height: `${(297 * pageCount + 10 * (pageCount - 1)) * sheetScale}mm`, position: 'relative', flexShrink: 0 }}>
                <div id="printable-report" className="rp-doc" style={{ width: '210mm', position: 'absolute', top: 0, left: 0, transform: `scale(${sheetScale})`, transformOrigin: 'top left' }}>
                  <style>{shown.css}</style>
                  {shown.sheets.map((s, i) => (
                    <div key={`${view}-${i}`} className="a4-page" data-page-index={i} style={{ width: '210mm', height: '297mm', marginBottom: i === pageCount - 1 ? 0 : '10mm', boxShadow: '0 10px 30px rgba(17,24,39,.18)' }}
                      dangerouslySetInnerHTML={sanitizeMarkup(s)} />
                  ))}
                </div>
              </div>
            )}
          </div>
          {ready && <div style={{ flex: 'none', textAlign: 'center', fontSize: 14, color: '#374151', padding: '8px 12px' }}>{pageCount === 1 ? '1 page' : `${pageCount} pages`} · every line fits; nothing is cut</div>}
        </section>

        <aside aria-label="Print and send" style={{ flex: isNarrowPreview ? 'none' : '0 1 360px', minWidth: isNarrowPreview ? 0 : 300, display: 'flex', flexDirection: 'column', gap: 12, overflowY: isNarrowPreview ? 'visible' : 'auto' }}>
          <div style={{ ...cardBox, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <button type="button" data-testid="print-btn" onClick={handlePrint} disabled={!ready} style={{ minHeight: 60, borderRadius: 14, border: 0, background: '#0F52BA', color: '#FFFFFF', fontSize: 19, fontWeight: 700, cursor: ready ? 'pointer' : 'wait', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10, fontFamily: 'inherit', opacity: ready ? 1 : 0.6 }}>
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 9V3h12v6" /><rect x="3" y="9" width="18" height="8" rx="2" /><path d="M7 14h10v7H7z" /></svg>Print
            </button>
            <div style={{ fontSize: 14, color: '#4B5563', textAlign: 'center' }}>{ready ? `${pageCount === 1 ? '1 page' : `${pageCount} pages`} · ${printLabel}` : 'Getting the page ready…'}</div>
          </div>

          <div style={cardBox}>
            <h2 style={{ margin: '0 0 8px', fontSize: 16 }}>In the print window, keep these</h2>
            <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 8, fontSize: 15 }}>
              <li style={{ display: 'flex', gap: 10, alignItems: 'center' }}><Tick /><span>Paper size: <b>A4</b></span></li>
              <li style={{ display: 'flex', gap: 10, alignItems: 'center' }}><Tick /><span>Scale: <b>100</b> (or Default)</span></li>
              <li style={{ display: 'flex', gap: 10, alignItems: 'center' }}><Tick /><span>“Fit to page”: <b>off</b></span></li>
            </ul>
          </div>

          <div data-testid="printer-state" style={{ background: fitOn ? '#F0FDF4' : '#FFF7ED', border: `1px solid ${fitOn ? '#86EFAC' : '#FDBA74'}`, borderRadius: 16, padding: 16, display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ fontSize: 16, fontWeight: 700, color: fitOn ? '#166534' : '#9A3412' }}>{fitOn ? 'This computer’s printer is corrected' : 'This computer’s printer is not checked yet'}</div>
            <div style={{ fontSize: 14, color: fitOn ? '#14532D' : '#7C2D12', lineHeight: 1.45 }}>
              {fitOn ? `It printed ${describeFit(fit)}, and 1Rad now allows for that.` : 'If the text comes out too high, too low or shifted on the paper, a two-minute check with a ruler fixes it.'}
            </div>
            <button type="button" onClick={() => setCheckOpen(true)} style={{ alignSelf: 'flex-start', minHeight: 44, padding: '0 14px', borderRadius: 10, border: `1px solid ${fitOn ? '#86EFAC' : '#FDBA74'}`, background: '#FFFFFF', color: fitOn ? '#166534' : '#9A3412', fontSize: 15, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}>{fitOn ? 'Check the printer again' : 'Check my printer'}</button>
          </div>

          <div style={{ ...cardBox, display: 'flex', flexDirection: 'column', gap: 8 }}>
            <h2 style={{ margin: '0 0 2px', fontSize: 16 }}>Or give it another way</h2>
            <button type="button" onClick={handleDownload} disabled={!ready} style={other}>Download as a PDF</button>
            <button type="button" onClick={handleWhatsAppShare} style={{ ...other, cursor: 'pointer', opacity: 1 }}>Send on WhatsApp</button>
            {pdfNote && <div style={{ fontSize: 13, color: '#4B5563' }}>{pdfNote}</div>}
          </div>
        </aside>
      </div>
      {checkOpen && <PrinterCheck css={docs.print?.css || ''} onClose={() => { setCheckOpen(false); setFit(loadPrinterFit()); }} />}
    </div>
  );

  return createPortal(modalContent, document.body);
};

export default ReportPreviewModal;
