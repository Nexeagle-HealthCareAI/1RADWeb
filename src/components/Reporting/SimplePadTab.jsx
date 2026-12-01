import React from 'react';
import { t } from '../../i18n';
import { C, FONT } from '../saral/tokens';
import SearchableTemplatePicker from '../SearchableTemplatePicker';
import { sanitizeReportHtml } from '../../utils/sanitizeHtml';
import { NORMAL_FINDINGS } from '../NarrativeEditor/data/normalFindings';

// ── Ready sentences — the normal-findings library cut into single sentences ──
const MOD_ALIAS = { 'X-RAY': 'XRAY', XRAY: 'XRAY', CR: 'XRAY', DX: 'XRAY', US: 'US', USG: 'US', ULTRASOUND: 'US', CT: 'CT', MRI: 'MRI', MR: 'MRI' };
const modKey = (m) => MOD_ALIAS[String(m || '').toUpperCase().trim()] || String(m || '').toUpperCase().trim();
const plain = (html) => String(html || '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
function sentencesOf(entry) {
  const out = [];
  for (const sec of entry.sections || []) {
    const re = /<p[^>]*>([\s\S]*?)<\/p>/gi;
    let m;
    while ((m = re.exec(sec.html || '')) !== null) {
      const text = plain(m[1]);
      if (text.length > 3) out.push({ text, html: `<p>${m[1]}</p>` });
    }
  }
  return out;
}
/** Library entries for this scan, best match for the study name first. */
function readySetsFor(modality, studyName) {
  const want = modKey(modality);
  const sameMod = NORMAL_FINDINGS.filter(e => modKey(e.modality) === want);
  const pool = sameMod.length ? sameMod : [];
  const words = String(studyName || '').toLowerCase().split(/[^a-z]+/).filter(w => w.length > 2);
  const score = (e) => words.filter(w => String(e.label || '').toLowerCase().includes(w)).length;
  return [...pool].sort((a, b) => score(b) - score(a));
}
// Same shapes the editor's F2 jump treats as a fill-in box.
const BLANK_RE = /\[[^\][\n]{0,80}\]|_{3,}|\*{3,}/g;
const countBlanks = (html) => (plain(html).match(BLANK_RE) || []).length;

/**
 * Report pad — the simple reporting tab (Saral look). One rule: the doctor sees
 * the images, one sheet of paper, and one green button.
 *
 *   images (left, can hide) | template line → editor → impression & advice → Sign
 *
 * Everything here reuses the page's live machinery: the same NarrativeEditor
 * instance (render prop), the same autosave/OCC hook, and the editor's own
 * Finalize dialog (password sign-off, Preliminary/Final) opened through the
 * `narrative-editor:open-finalize` event — so signing from here is the REAL
 * sign (POST /reporting/report/finalize), not the broken isFinalized save.
 */
export default function SimplePadTab({
  renderDicomPanel,
  renderNarrativeEditor,
  templates,
  selectedTemplateId,
  setSelectedTemplateId,
  applyEditorContent,
  editorText = '',
  insertIntoEditor,
  modality = '',
  studyName = '',
  impression, setImpression,
  advice, setAdvice,
  saveStatus, lastSavedAt, savingVisible, handleUndoConflict,
  isOnline,
  isFinalized, reportStatus,
  handlePreviewPrint,
  isTablet,
  canSign = true,
  keyImageCount = 0,
  visionEnabled = false,
  visionDraft = null,
  onVisionDraft,
  onApplyVisionDraft,
  onDiscardVisionDraft,
  // Workspace chrome (the pad now owns the whole screen: its own header, no
  // app sidebar, no tab strip).
  patient = null,
  services = [],
  activeServiceId = null,
  onPickService,
  onBack,
  hasPics = true,
  onOpenViewer,
  onOpenTimeline,
}) {
  // While the workspace is open, the app's own chrome steps aside so the
  // doctor has the pictures, the page and the sentences — nothing else.
  React.useEffect(() => {
    document.body.classList.add('rp-focus');
    return () => document.body.classList.remove('rp-focus');
  }, []);
  // Images start hidden on tablets (one screen), visible on desktop.
  const [showImgs, setShowImgs] = React.useState(!isTablet);
  const [readyOpen, setReadyOpen] = React.useState(!isTablet);
  const readySets = React.useMemo(() => readySetsFor(modality, studyName), [modality, studyName]);
  const [readyId, setReadyId] = React.useState(null);
  const readySet = readySets.find(e => e.id === readyId) || readySets[0] || null;
  const readyList = React.useMemo(() => (readySet ? sentencesOf(readySet) : []), [readySet]);
  const blanks = React.useMemo(() => countBlanks(editorText), [editorText]);
  const leftText = isFinalized ? '' : blanks > 1 ? t('rp.leftBlanks', { n: blanks }) : blanks === 1 ? t('rp.leftBlank') : !String(impression || '').trim() ? t('rp.leftImpression') : '';

  const openSign = React.useCallback(() => {
    if (!isFinalized && canSign) window.dispatchEvent(new CustomEvent('narrative-editor:open-finalize'));
  }, [isFinalized, canSign]);

  const onKeyDown = (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); openSign(); }
  };

  const selectedTemplate = (templates || []).find(x => String(x.id) === String(selectedTemplateId));
  const allNormal = () => {
    if (!selectedTemplate) return;
    applyEditorContent(selectedTemplate.content || selectedTemplate.Content || '');
  };

  const savedText = !isOnline ? t('rp.offline')
    : (savingVisible && saveStatus === 'SAVING') ? t('rp.saving')
      : saveStatus === 'CONFLICT' ? t('rp.conflict')
        : lastSavedAt ? t('rp.savedAt', { time: new Date(lastSavedAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) })
          : t('rp.unsaved');
  const savedTone = saveStatus === 'CONFLICT' ? C.danger : !isOnline ? C.dueInk : lastSavedAt ? C.ok : C.muted;

  const fieldBox = {
    width: '100%', boxSizing: 'border-box', border: `1.5px solid ${C.lineStrong}`, borderRadius: 12,
    padding: '10px 12px', fontFamily: 'inherit', fontSize: 16, lineHeight: 1.5, resize: 'vertical', background: 'white',
  };

  const startButtons = (
    <>
          <button type="button" onClick={allNormal} disabled={!selectedTemplate || isFinalized}
        title={selectedTemplate ? '' : t('rp.pickTemplate')}
        style={{ height: 44, padding: '0 12px', borderRadius: 12, border: 'none', background: C.okSoft, color: C.ok, fontSize: 15, fontWeight: 800, cursor: selectedTemplate && !isFinalized ? 'pointer' : 'not-allowed', opacity: selectedTemplate && !isFinalized ? 1 : 0.5, fontFamily: 'inherit' }}>
        {t('rp.allNormal')}
      </button>
      {visionEnabled && canSign && !isFinalized && (
        <button type="button" onClick={onVisionDraft} disabled={!keyImageCount || visionDraft?.busy}
          title={keyImageCount ? '' : t('rp.aiDraftNeedKeys')}
          style={{ height: 44, padding: '0 12px', borderRadius: 12, border: `1.5px solid ${C.primary}`, background: 'white', color: C.primary, fontSize: 15, fontWeight: 800, cursor: keyImageCount && !visionDraft?.busy ? 'pointer' : 'not-allowed', opacity: keyImageCount ? 1 : 0.55, fontFamily: 'inherit' }}>
          ✨ {visionDraft?.busy ? t('rp.aiDrafting') : `${t('rp.aiDraft')}${keyImageCount ? ` (${keyImageCount})` : ''}`}
        </button>
      )}
      <button type="button" onClick={() => setReadyOpen(o => !o)} aria-expanded={readyOpen}
        style={{ height: 44, padding: '0 12px', borderRadius: 12, border: `1.5px solid ${C.lineStrong}`, background: readyOpen ? C.primarySoft : 'white', color: C.ink, fontSize: 15, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit', display: 'inline-flex', alignItems: 'center', gap: 8 }}>
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 7h5v5H7c0 2 1 3 3 3M14 7h5v5h-3c0 2 1 3 3 3" /></svg>
        {t('rp.ready')}
      </button>
    </>
  );
  const step = (n, label, state) => (
    <li aria-current={state === 'now' ? 'step' : undefined} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14, fontWeight: state === 'now' ? 800 : 600, color: state === 'done' ? C.ok : state === 'now' ? C.primary : C.muted }}>
      <span style={{ width: 26, height: 26, borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 13, fontWeight: 800, background: state === 'done' ? C.okSoft : state === 'now' ? C.primary : '#F3F4F6', color: state === 'now' ? 'white' : 'inherit' }}>
        {state === 'done' ? '✓' : n}
      </span>
      {label}
    </li>
  );
  const stepBar = <li aria-hidden="true" style={{ width: 20, height: 2, background: C.lineStrong }} />;

  return (
    <div onKeyDown={onKeyDown} data-testid="report-workspace" style={{ flex: 1, minHeight: 0, minWidth: 0, display: 'flex', flexDirection: 'column', background: '#EEF0F5', fontFamily: FONT, color: C.ink }}>
      <style>{`
        body.rp-focus .sidebar, body.rp-focus .top-nav, body.rp-focus .reporting-header { display: none !important; }
        body.rp-focus .reporting-app-container { margin: 0 !important; width: 100% !important; height: 100vh !important; }
      `}</style>

      {/* One header: who, what, saved, sign */}
      <header style={{ background: 'white', borderBottom: `1px solid ${C.line}`, display: 'flex', alignItems: 'center', gap: 14, padding: '8px 16px', flexWrap: 'wrap' }}>
        <button type="button" onClick={onBack}
          style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minHeight: 44, padding: '0 12px', borderRadius: 10, border: `1.5px solid ${C.lineStrong}`, background: 'white', color: '#374151', fontSize: 15, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6" /></svg>
          {t('rp.back')}
        </button>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flex: '1 1 300px', minWidth: 0 }}>
          {(patient?.tokenNo || patient?.dailyTokenNumber) && (
            <span title="Token" style={{ flex: 'none', minWidth: 36, height: 36, padding: '0 6px', borderRadius: 9, background: C.primarySoft, color: C.primary, fontWeight: 800, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>{patient.tokenNo || patient.dailyTokenNumber}</span>
          )}
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 17, fontWeight: 800, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {String(patient?.patientName || '…').toLowerCase().replace(/\b\w/g, ch => ch.toUpperCase())}
              <span style={{ fontWeight: 500, color: C.muted }}>{[patient?.patientAge != null ? ` · ${patient.patientAge}` : '', patient?.patientGender ? ` ${String(patient.patientGender).charAt(0).toUpperCase()}` : ''].join('')}</span>
            </div>
            <div style={{ fontSize: 14, color: C.muted, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {studyName || modality}{patient?.referredBy ? ` · ${t('rp.sentBy', { name: patient.referredBy })}` : ''}
            </div>
          </div>
          <span style={{ flex: 'none', fontSize: 13, fontWeight: 700, borderRadius: 999, padding: '4px 10px', color: isFinalized ? C.ok : '#92400E', background: isFinalized ? C.okSoft : '#FEF3C7' }}>
            {isFinalized ? `${t('rp.signed')} · ${reportStatus}` : t('stage.drafting')}
          </span>
          {services.length > 1 && (
            <select aria-label="Study" value={activeServiceId || ''} onChange={e => onPickService && onPickService(e.target.value)}
              style={{ height: 40, maxWidth: 220, borderRadius: 10, border: `1.5px solid ${C.lineStrong}`, fontSize: 14, fontFamily: 'inherit', padding: '0 8px', background: 'white' }}>
              {services.filter(l => l.id).map(l => <option key={l.id} value={l.id}>{l.modality} · {l.serviceName}</option>)}
            </select>
          )}
        </div>
        <span role="status" data-testid="pad-saved" style={{ fontSize: 14, fontWeight: 700, color: savedTone, whiteSpace: 'nowrap' }}>{saveStatus === 'CONFLICT' ? '⚠ ' : (isOnline && lastSavedAt && !(savingVisible && saveStatus === 'SAVING')) ? '✓ ' : ''}{savedText}</span>
        {saveStatus === 'CONFLICT' && (
          <button type="button" onClick={handleUndoConflict}
            style={{ height: 40, padding: '0 12px', borderRadius: 10, border: `1.5px solid ${C.danger}`, background: 'white', color: C.danger, fontSize: 14, fontWeight: 800, cursor: 'pointer', fontFamily: 'inherit' }}>
            {t('rp.undo')}
          </button>
        )}
        <button type="button" onClick={handlePreviewPrint}
          style={{ minHeight: 46, padding: '0 16px', borderRadius: 12, border: `1.5px solid ${C.lineStrong}`, background: 'white', color: C.ink, fontSize: 15, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}>
          {t('rp.printed')}
        </button>
        {isFinalized ? (
          <span title={t('rp.signedNote')} style={{ display: 'inline-flex', alignItems: 'center', minHeight: 46, padding: '0 18px', borderRadius: 12, background: C.okSoft, color: C.ok, fontSize: 16, fontWeight: 800 }}>✓ {t('rp.signed')}</span>
        ) : !canSign ? (
          <span style={{ display: 'inline-flex', alignItems: 'center', minHeight: 46, padding: '0 16px', borderRadius: 12, background: C.ground, color: C.muted, border: `1.5px solid ${C.line}`, fontSize: 15, fontWeight: 700 }}>{t('rp.doctorSigns')}</span>
        ) : (
          <button type="button" onClick={openSign} title={t('rp.signHint')}
            style={{ minHeight: 46, padding: '0 24px', borderRadius: 12, border: 'none', background: C.ok, color: 'white', fontSize: 16, fontWeight: 800, cursor: 'pointer', fontFamily: 'inherit' }}>
            {t('rp.sign')}
          </button>
        )}
      </header>

      {/* Where you are: look → write → sign, and the template that loaded */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '6px 16px', background: 'white', borderBottom: `1px solid ${C.line}`, flexWrap: 'wrap' }}>
        <ol data-testid="pad-steps" aria-label="Steps" style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          {step(1, t('rp.step1'), 'done')}
          {stepBar}
          {step(2, t('rp.step2'), isFinalized ? 'done' : 'now')}
          {stepBar}
          {step(3, t('rp.step3'), isFinalized ? 'done' : 'todo')}
        </ol>
        <span style={{ flex: 1 }}></span>
        <span style={{ fontSize: 14, color: C.muted }}>{selectedTemplate ? t('rp.tplLoaded') : t('rp.pickTemplate')}</span>
        <div style={{ flex: '0 1 260px', minWidth: 180 }} title={t('rp.template')}>
          <SearchableTemplatePicker
            templates={templates}
            value={selectedTemplateId}
            placeholder="…"
            onChange={(tpl) => { setSelectedTemplateId(tpl.id); applyEditorContent(tpl.content || tpl.Content || ''); }}
          />
        </div>
      </div>

      <div style={{ flex: 1, minHeight: 0, display: 'flex', gap: 12, padding: 12 }}>

        {/* Pictures — a phone-sized viewer beside the page */}
        {!hasPics ? null : showImgs ? (
          <aside aria-label={t('rp.pictures')} style={{ flex: 'none', width: isTablet ? '44%' : 'clamp(360px, 30%, 430px)', background: '#0B0F19', borderRadius: 22, border: '6px solid #1F2937', display: 'flex', flexDirection: 'column', overflow: 'hidden', minHeight: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 10px', color: '#F9FAFB' }}>
              <span style={{ flex: 1, fontSize: 14, fontWeight: 700 }}>{t('rp.pictures')}</span>
              <button type="button" onClick={onOpenViewer}
                style={{ minHeight: 36, padding: '0 10px', borderRadius: 9, border: '1px solid #374151', background: '#1F2937', color: '#F9FAFB', fontSize: 13, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}>{t('rp.bigPictures')}</button>
              <button type="button" onClick={() => setShowImgs(false)}
                style={{ minHeight: 36, padding: '0 10px', borderRadius: 9, border: '1px solid #374151', background: 'transparent', color: '#D1D5DB', fontSize: 13, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}>{t('rp.hideImgs')}</button>
            </div>
            <div style={{ flex: 1, minHeight: 0, display: 'flex' }}>{renderDicomPanel({ phone: true })}</div>
          </aside>
        ) : (
          <div style={{ width: 52, flexShrink: 0, background: '#0B0F19', borderRadius: 14, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <button type="button" onClick={() => setShowImgs(true)}
              style={{ writingMode: 'vertical-rl', height: 170, borderRadius: 10, border: '1.5px solid #374151', background: 'transparent', color: '#E5E7EB', fontSize: 13, fontWeight: 700, padding: '10px 5px', cursor: 'pointer' }}>
              {t('rp.showImgs')}
            </button>
          </div>
        )}

        {/* The page */}
        <main style={{ flex: 1, minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', background: 'white', border: `1px solid ${C.line}`, borderRadius: 14, overflow: 'hidden' }}>
            {renderNarrativeEditor('', { simpleTools: true, simpleToolsStart: startButtons })}
          </div>

          {/* Impression & advice — part of the report, kept as their own fields */}
          <div style={{ display: 'grid', gridTemplateColumns: isTablet ? '1fr' : '2fr 1fr', gap: 10, background: '#F8FAFF', border: '1px solid #E0E7FF', borderRadius: 14, padding: '8px 12px' }}>
            <label style={{ display: 'grid', gap: 2 }}>
              <span style={{ fontSize: 13, fontWeight: 800, color: C.primary }}>{t('rp.impression')}</span>
              <textarea rows={2} value={impression} disabled={isFinalized} placeholder={t('rp.impressionHint')}
                onChange={e => setImpression(e.target.value)} style={{ ...fieldBox, padding: '6px 10px', border: `1.5px solid ${C.primary}`, fontWeight: 600 }} />
            </label>
            <label style={{ display: 'grid', gap: 2 }}>
              <span style={{ fontSize: 13, fontWeight: 800, color: C.muted }}>{t('rp.advice')}</span>
              <textarea rows={2} value={advice} disabled={isFinalized}
                onChange={e => setAdvice(e.target.value)} style={{ ...fieldBox, padding: '6px 10px' }} />
            </label>
          </div>

          {/* What is left before signing — one plain line, with the way there */}
          {leftText && (
            <div role="status" data-testid="pad-left" style={{ display: 'flex', alignItems: 'center', gap: 12, background: '#FFF7ED', border: '1px solid #FED7AA', borderRadius: 14, padding: '8px 12px', color: C.dueInk, fontSize: 15, fontWeight: 700 }}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 8v5M12 16v.5" /></svg>
              <span style={{ flex: 1 }}>{leftText}</span>
              {blanks > 0 && (
                <button type="button" onClick={() => window.dispatchEvent(new CustomEvent('narrative-editor:next-field'))}
                  style={{ height: 40, padding: '0 16px', borderRadius: 10, border: 'none', background: C.due, color: 'white', fontSize: 15, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit', whiteSpace: 'nowrap' }}>
                  {t('rp.takeMe')}
                </button>
              )}
            </div>
          )}
        </main>

        {/* Ready sentences — press one and it goes in where the cursor is */}
        {readyOpen && (
          <aside data-testid="ready-sentences" aria-label={t('rp.ready')}
            style={{ flex: 'none', width: isTablet ? 260 : 'clamp(240px, 20%, 290px)', background: 'white', border: `1px solid ${C.line}`, borderRadius: 14, display: 'flex', flexDirection: 'column', overflow: 'hidden', minHeight: 0 }}>
            <div style={{ padding: '12px 14px 8px', display: 'flex', alignItems: 'flex-start', gap: 8 }}>
              <div style={{ flex: 1 }}>
                <div style={{ fontSize: 16, fontWeight: 800 }}>{t('rp.ready')}</div>
                <div style={{ fontSize: 13, color: C.muted }}>{t('rp.readyHint')}</div>
              </div>
              <button type="button" onClick={() => setReadyOpen(false)} aria-label={t('rp.close')}
                style={{ width: 36, height: 36, borderRadius: 8, border: `1.5px solid ${C.lineStrong}`, background: 'white', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#374151" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
              </button>
            </div>
            {readySets.length > 1 && (
              <div style={{ padding: '0 12px 8px' }}>
                <select aria-label={t('rp.ready')} value={readySet?.id || ''} onChange={e => setReadyId(e.target.value)}
                  style={{ width: '100%', height: 40, borderRadius: 10, border: `1.5px solid ${C.lineStrong}`, fontSize: 14, fontFamily: 'inherit', padding: '0 8px', background: 'white' }}>
                  {readySets.map(e => <option key={e.id} value={e.id}>{e.label}</option>)}
                </select>
              </div>
            )}
            <div style={{ flex: 1, overflow: 'auto', padding: '0 10px 10px', display: 'flex', flexDirection: 'column', gap: 6 }}>
              {readyList.length === 0 && <div style={{ padding: 12, fontSize: 14, color: C.muted }}>{t('rp.readyNone')}</div>}
              {readyList.map((p, i) => (
                <button key={i} type="button" disabled={isFinalized} onMouseDown={e => e.preventDefault()} onClick={() => insertIntoEditor && insertIntoEditor(p.html)}
                  style={{ display: 'flex', alignItems: 'flex-start', gap: 8, textAlign: 'left', border: `1px solid ${C.line}`, background: 'white', padding: '8px 10px', borderRadius: 10, fontSize: 14, lineHeight: 1.4, color: C.ink, minHeight: 44, flex: 'none', cursor: isFinalized ? 'not-allowed' : 'pointer', fontFamily: 'inherit' }}>
                  <span aria-hidden="true" style={{ flex: 'none', width: 22, height: 22, borderRadius: '50%', background: C.primarySoft, color: C.primary, fontWeight: 800, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>+</span>
                  <span>{p.text}</span>
                </button>
              ))}
            </div>
            <div style={{ borderTop: `1px solid ${C.line}`, padding: 10 }}>
              <button type="button" onClick={onOpenTimeline}
                style={{ width: '100%', minHeight: 44, borderRadius: 10, border: `1.5px solid ${C.lineStrong}`, background: C.ground, fontSize: 14, fontWeight: 700, color: '#374151', cursor: 'pointer', fontFamily: 'inherit' }}>
                {t('rp.earlier')}
              </button>
            </div>
          </aside>
        )}
      </div>
      {visionDraft?.open && (
        <VisionDraftSheet draft={visionDraft} onApply={onApplyVisionDraft} onDiscard={onDiscardVisionDraft} />
      )}
    </div>
  );
}

/** Review an AI draft before anything touches the report. */
function VisionDraftSheet({ draft, onApply, onDiscard }) {
  const [useImpression, setUseImpression] = React.useState(!!draft.impression);
  const btn = (primary) => ({
    height: 44, padding: '0 16px', borderRadius: 12, fontSize: 15, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit',
    border: primary ? 'none' : `1.5px solid ${C.lineStrong}`, background: primary ? C.primary : 'white', color: primary ? 'white' : C.ink,
  });
  React.useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onDiscard(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onDiscard]);
  return (
    <div role="dialog" aria-modal="true" aria-labelledby="ai-draft-title"
      style={{ position: 'fixed', inset: 0, zIndex: 9000, background: 'rgba(15,23,42,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
      <div style={{ width: 'min(760px, 100%)', maxHeight: '90vh', overflow: 'auto', background: 'white', borderRadius: 18, padding: 20, display: 'flex', flexDirection: 'column', gap: 12, fontFamily: FONT, color: C.ink, boxShadow: '0 20px 60px rgba(0,0,0,0.25)' }}>
        <div id="ai-draft-title" style={{ fontSize: 20, fontWeight: 800 }}>✨ {t('rp.aiDraftTitle', { n: draft.imagesUsed || 0 })}</div>
        <div style={{ background: C.dueSoft, color: C.dueInk, borderRadius: 12, padding: '10px 12px', fontSize: 14, fontWeight: 700 }}>
          {t('rp.aiDraftWarn')}
          {draft.stripsMasked && <div style={{ fontWeight: 500, marginTop: 4 }}>{t('rp.aiDraftMasked')}</div>}
        </div>
        <div style={{ border: `1.5px solid ${C.line}`, borderRadius: 12, padding: '10px 14px', fontSize: 15, lineHeight: 1.6 }}
          dangerouslySetInnerHTML={{ __html: sanitizeReportHtml(draft.findingsHtml || '') }} />
        {draft.impression && (
          <div style={{ border: `2px solid ${C.primary}`, borderRadius: 12, padding: '10px 14px', fontSize: 15, fontWeight: 600 }}>
            <div style={{ fontSize: 12, letterSpacing: 1, color: C.primary, fontWeight: 800, marginBottom: 4 }}>{t('rp.impression').toUpperCase()}</div>
            {draft.impression}
          </div>
        )}
        {draft.impression && (
          <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 15, cursor: 'pointer' }}>
            <input type="checkbox" checked={useImpression} onChange={e => setUseImpression(e.target.checked)} style={{ width: 18, height: 18 }} />
            {t('rp.aiUseImpression')}
          </label>
        )}
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
          <button type="button" style={btn(false)} onClick={onDiscard}>{t('rp.aiDiscard')}</button>
          <button type="button" style={btn(false)} onClick={() => onApply('append', useImpression)}>{t('rp.aiAppend')}</button>
          <button type="button" style={btn(true)} onClick={() => onApply('replace', useImpression)} autoFocus>{t('rp.aiReplace')}</button>
        </div>
      </div>
    </div>
  );
}
