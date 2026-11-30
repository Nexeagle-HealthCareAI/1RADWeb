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
  handleSaveReport,
  isTablet,
  canSign = true,
  keyImageCount = 0,
  visionEnabled = false,
  visionDraft = null,
  onVisionDraft,
  onApplyVisionDraft,
  onDiscardVisionDraft,
}) {
  // Images start hidden on tablets (one screen), visible on desktop.
  const [showImgs, setShowImgs] = React.useState(!isTablet);
  const [readyOpen, setReadyOpen] = React.useState(false);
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
    <div onKeyDown={onKeyDown} style={{ flex: 1, minHeight: 0, minWidth: 0, display: 'flex', background: C.ground, fontFamily: FONT, color: C.ink }}>

      {/* Images — half the screen, or a slim handle when hidden */}
      {showImgs ? (
        <div style={{ width: isTablet ? '44%' : 'clamp(380px, 40%, 560px)', minWidth: 360, display: 'flex', flexDirection: 'column', minHeight: 0, position: 'relative', borderRight: `1px solid ${C.line}` }}>
          <div style={{ flex: 1, minHeight: 0, display: 'flex' }}>{renderDicomPanel()}</div>
          <button type="button" onClick={() => setShowImgs(false)}
            style={{ position: 'absolute', top: 8, right: 8, zIndex: 30, height: 36, padding: '0 12px', borderRadius: 10, border: '1.5px solid #374151', background: 'rgba(11,17,32,0.85)', color: '#E5E7EB', fontSize: 13, fontWeight: 700, cursor: 'pointer' }}>
            {t('rp.hideImgs')}
          </button>
        </div>
      ) : (
        <div style={{ width: 52, flexShrink: 0, background: '#0B1120', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <button type="button" onClick={() => setShowImgs(true)}
            style={{ writingMode: 'vertical-rl', height: 170, borderRadius: 10, border: '1.5px solid #374151', background: 'transparent', color: '#E5E7EB', fontSize: 13, fontWeight: 700, padding: '10px 5px', cursor: 'pointer' }}>
            {t('rp.showImgs')}
          </button>
        </div>
      )}

      {/* The paper */}
      <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', minHeight: 0 }}>

        {/* Template line */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 14px', background: 'white', borderBottom: `1px solid ${C.line}`, flexWrap: 'wrap' }}>
          {/* Where you are: look → write → sign */}
          <ol data-testid="pad-steps" aria-label="Steps" style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            {step(1, t('rp.step1'), 'done')}
            {stepBar}
            {step(2, t('rp.step2'), isFinalized ? 'done' : 'now')}
            {stepBar}
            {step(3, t('rp.step3'), isFinalized ? 'done' : 'todo')}
          </ol>
          <span style={{ fontSize: 14, fontWeight: 700, color: savedTone, whiteSpace: 'nowrap' }}>{saveStatus === 'CONFLICT' ? '⚠ ' : (isOnline && lastSavedAt && !(savingVisible && saveStatus === 'SAVING')) ? '✓ ' : ''}{savedText}</span>
          {saveStatus === 'CONFLICT' && (
            <button type="button" onClick={handleUndoConflict}
              style={{ height: 36, padding: '0 12px', borderRadius: 10, border: `1.5px solid ${C.danger}`, background: 'white', color: C.danger, fontSize: 13, fontWeight: 800, cursor: 'pointer', fontFamily: 'inherit' }}>
              {t('rp.undo')}
            </button>
          )}
          <span style={{ flex: 1 }}></span>
          <div style={{ flex: '0 1 250px', minWidth: 170, display: 'flex', alignItems: 'center', gap: 8 }}>
          <div style={{ flex: 1, minWidth: 0 }} title={t('rp.template')} aria-label={t('rp.template')}>
            <SearchableTemplatePicker
              templates={templates}
              value={selectedTemplateId}
              placeholder="…"
              onChange={(tpl) => { setSelectedTemplateId(tpl.id); applyEditorContent(tpl.content || tpl.Content || ''); }}
            />
          </div>
          </div>
        </div>

        {/* The editor (the page's live instance: autosave, macros, RadLex, dialogs) */}
        <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', background: 'white', position: 'relative' }}>
          {renderNarrativeEditor('', { simpleTools: true, simpleToolsStart: startButtons })}

          {/* Ready sentences — press one and it goes in where the cursor is */}
          {readyOpen && (
            <aside data-testid="ready-sentences" aria-label={t('rp.ready')}
              style={{ position: 'absolute', top: 62, right: 10, bottom: 10, width: 300, maxWidth: '80%', zIndex: 40, background: 'white', border: `1.5px solid ${C.lineStrong}`, borderRadius: 14, boxShadow: '0 12px 32px rgba(17,24,39,0.18)', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
              <div style={{ padding: '12px 14px 8px', display: 'flex', alignItems: 'flex-start', gap: 8 }}>
                <div style={{ flex: 1 }}>
                  <div style={{ fontSize: 16, fontWeight: 800 }}>{t('rp.ready')}</div>
                  <div style={{ fontSize: 13, color: C.muted }}>{t('rp.readyHint')}</div>
                </div>
                <button type="button" onClick={() => setReadyOpen(false)}
                  style={{ height: 36, padding: '0 10px', borderRadius: 8, border: `1.5px solid ${C.lineStrong}`, background: 'white', fontSize: 13, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}>{t('rp.close')}</button>
              </div>
              {readySets.length > 1 && (
                <div style={{ padding: '0 14px 8px' }}>
                  <select aria-label={t('rp.ready')} value={readySet?.id || ''} onChange={e => setReadyId(e.target.value)}
                    style={{ width: '100%', height: 40, borderRadius: 10, border: `1.5px solid ${C.lineStrong}`, fontSize: 14, fontFamily: 'inherit', padding: '0 8px', background: 'white' }}>
                    {readySets.map(e => <option key={e.id} value={e.id}>{e.label}</option>)}
                  </select>
                </div>
              )}
              <div style={{ flex: 1, overflow: 'auto', padding: '0 10px 12px', display: 'grid', gap: 6, alignContent: 'start' }}>
                {readyList.length === 0 && <div style={{ padding: 12, fontSize: 14, color: C.muted }}>{t('rp.readyNone')}</div>}
                {readyList.map((p, i) => (
                  <button key={i} type="button" disabled={isFinalized} onMouseDown={e => e.preventDefault()} onClick={() => insertIntoEditor && insertIntoEditor(p.html)}
                    style={{ display: 'flex', alignItems: 'flex-start', gap: 8, textAlign: 'left', border: `1px solid ${C.line}`, background: 'white', padding: '8px 10px', borderRadius: 10, fontSize: 14, lineHeight: 1.4, color: C.ink, minHeight: 44, cursor: isFinalized ? 'not-allowed' : 'pointer', fontFamily: 'inherit' }}>
                    <span aria-hidden="true" style={{ flex: 'none', width: 22, height: 22, borderRadius: '50%', background: C.primarySoft, color: C.primary, fontWeight: 800, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>+</span>
                    <span>{p.text}</span>
                  </button>
                ))}
              </div>
            </aside>
          )}
        </div>

        {/* Impression & advice — finally first-class fields */}
        <div style={{ display: 'grid', gridTemplateColumns: isTablet ? '1fr' : '2fr 1fr', gap: 10, padding: '10px 14px', background: C.ground, borderTop: `1px solid ${C.line}` }}>
          <label style={{ display: 'grid', gap: 4 }}>
            <span style={{ fontSize: 13, fontWeight: 800, color: C.primary, letterSpacing: 1 }}>{t('rp.impression').toUpperCase()}</span>
            <textarea rows={2} value={impression} disabled={isFinalized} placeholder={t('rp.impressionHint')}
              onChange={e => setImpression(e.target.value)} style={{ ...fieldBox, border: `2px solid ${C.primary}`, fontWeight: 600 }} />
          </label>
          <label style={{ display: 'grid', gap: 4 }}>
            <span style={{ fontSize: 13, fontWeight: 800, color: C.muted, letterSpacing: 1 }}>{t('rp.advice').toUpperCase()}</span>
            <textarea rows={2} value={advice} disabled={isFinalized}
              onChange={e => setAdvice(e.target.value)} style={fieldBox} />
          </label>
        </div>

        {/* One action bar */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px', background: 'white', borderTop: `1px solid ${C.line}` }}>
          <button type="button" onClick={handlePreviewPrint}
            style={{ height: 46, padding: '0 16px', borderRadius: 14, border: `1.5px solid ${C.lineStrong}`, background: 'white', color: C.ink, fontSize: 15, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}>
            {t('rp.preview')}
          </button>
          {!leftText && <button type="button" onClick={() => handleSaveReport(false)}
            style={{ height: 46, padding: '0 16px', borderRadius: 14, border: 'none', background: 'transparent', color: C.primary, fontSize: 15, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}>
            {t('rp.saveNow')}
          </button>}
          {/* What is left before signing — one plain line, with the way there */}
          {leftText ? (
            <span role="status" data-testid="pad-left" style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10, fontSize: 15, fontWeight: 700, color: C.dueInk }}>
              <span style={{ whiteSpace: 'nowrap' }}>{leftText}</span>
              {blanks > 0 && (
                <button type="button" onClick={() => window.dispatchEvent(new CustomEvent('narrative-editor:next-field'))}
                  style={{ height: 40, padding: '0 14px', borderRadius: 10, border: 'none', background: C.due, color: 'white', fontSize: 14, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit', whiteSpace: 'nowrap', flex: 'none' }}>
                  {t('rp.takeMe')}
                </button>
              )}
            </span>
          ) : (
            <span style={{ flex: 1, textAlign: 'center', fontSize: 12, color: C.faint }}>{isFinalized ? '' : canSign ? t('rp.signHint') : t('rp.doctorSigns')}</span>
          )}
          {isFinalized ? (
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, background: C.okSoft, color: C.ok, borderRadius: 999, padding: '10px 18px', fontSize: 16, fontWeight: 800 }}
              title={t('rp.signedNote')}>
              ✓ {t('rp.signed')} · {reportStatus}
            </span>
          ) : !canSign ? (
            <span style={{ display: 'inline-flex', alignItems: 'center', background: C.ground, color: C.muted, borderRadius: 16, padding: '0 20px', height: 54, fontSize: 15, fontWeight: 700, border: `1.5px solid ${C.line}` }}>
              {t('rp.doctorSigns')}
            </span>
          ) : (
            <button type="button" onClick={openSign}
              style={{ height: 54, padding: '0 28px', borderRadius: 16, border: 'none', background: C.ok, color: 'white', fontSize: 18, fontWeight: 800, cursor: 'pointer', fontFamily: 'inherit' }}>
              {t('rp.sign')} ▸
            </button>
          )}
        </div>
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
