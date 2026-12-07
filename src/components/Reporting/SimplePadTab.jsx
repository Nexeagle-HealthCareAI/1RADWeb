import React from 'react';
import { t } from '../../i18n';
import { C, FONT } from '../saral/tokens';
import SearchableTemplatePicker from '../SearchableTemplatePicker';
import { sanitizeReportHtml } from '../../utils/sanitizeHtml';
import { NORMAL_FINDINGS } from '../NarrativeEditor/data/normalFindings';
import { partsFor, readParts, writeNormal, writePart, startFinding, goToPart, syncPictureRefs, hasPictureRef } from './reportParts';
import { matchTemplate, lineFor, normalHtml, sentenceFor, impressionFor, findingHtml, updateImpression, sexOf } from './smartFindings';
import { runChecks } from './reportChecks';
import FindingPicker from './FindingPicker';
import ReportPictures from './ReportPictures';
import SignChecks from './SignChecks';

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
const NO_PARTS = [];
const NO_PICKS = {};
const NO_IDS = [];
// State that belongs to one report: it starts again by itself when another report opens.
function useKeyed(key, initial) {
  const [box, setBox] = React.useState({ key, v: initial });
  const v = box.key === key ? box.v : initial;
  const set = (x) => setBox(b => ({ key, v: typeof x === 'function' ? x(b.key === key ? b.v : initial) : x }));
  return [v, set];
}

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
  isTablet: touchTablet,
  isPhone = false,
  canSign = true,
  keyImageCount = 0,
  keyPictures = [],
  onPictureUpdate,
  onPictureRemove,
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
  backTo = 'reports',
  paperCount = 0,
  getEditor,
  onWriteImpression,
  reportKey = '',
  loading = false,
  onOpenViewer,
  onOpenTimeline,
}) {
  // While the workspace is open, the app's own chrome steps aside so the
  // doctor has the pictures, the page and the sentences — nothing else.
  React.useEffect(() => {
    document.body.classList.add('rp-focus');
    return () => document.body.classList.remove('rp-focus');
  }, []);
  // A narrow window on a laptop gets the same one-column-at-a-time layout as a
  // tablet: three columns do not fit under about 1180 px.
  const [narrow, setNarrow] = React.useState(() => window.innerWidth < 1180);
  React.useEffect(() => {
    const onSize = () => setNarrow(window.innerWidth < 1180);
    window.addEventListener('resize', onSize);
    return () => window.removeEventListener('resize', onSize);
  }, []);
  const isTablet = touchTablet || narrow;
  // Images start hidden on tablets (one screen), visible on desktop.
  const [showImgs, setShowImgs] = React.useState(!isTablet);
  const readySets = React.useMemo(() => readySetsFor(modality, studyName), [modality, studyName]);
  const [readyId, setReadyId] = React.useState(null);
  const readySet = readySets.find(e => e.id === readyId) || readySets[0] || null;
  const readyList = React.useMemo(() => (readySet ? sentencesOf(readySet) : []), [readySet]);
  const blanks = React.useMemo(() => countBlanks(editorText), [editorText]);

  // ── Go through each part ────────────────────────────────────────────────
  const selectedTemplateHtml = React.useMemo(() => {
    const tpl = (templates || []).find(x => String(x.id) === String(selectedTemplateId));
    return tpl ? (tpl.content || tpl.Content || '') : '';
  }, [templates, selectedTemplateId]);
  // The built-in scan with findings to pick, when one fits this study.
  const sex = sexOf(patient?.patientGender ?? patient?.gender);
  const smart = React.useMemo(() => matchTemplate({ modality, studyName, sex }), [modality, studyName, sex]);
  const smartHtml = React.useMemo(() => (smart ? normalHtml(smart) : ''), [smart]);
  const partSet = React.useMemo(() => partsFor({ templateHtml: selectedTemplateHtml, modality, studyName, smartHtml, smartLabel: smart?.title || '' }), [selectedTemplateHtml, modality, studyName, smartHtml, smart]);
  // The built-in list is only offered when it fits the page: an empty page, or a
  // page already written with these labels. A layout written as plain prose
  // keeps the page as it is (pressing Normal would say everything twice).
  const libraryFits = React.useMemo(() => {
    if (partSet.source !== 'library') return true;
    // Headings alone are not a written report: a layout that is only "Clinical history / Technique /
    // Findings / Impression" labels (the skeleton made with each new service) counts as an empty page.
    const body = plain(String(editorText || '')
      .replace(/<h\d[^>]*>[\s\S]*?<\/h\d>/gi, ' ')
      .replace(/<p[^>]*>\s*<(strong|b)>[^<]{0,48}<\/\1>\s*:?\s*<\/p>/gi, ' ')
      .replace(/routine protocol for[^.<]*\.?/gi, ' '));
    if (body.length < 40) return true;
    return Object.values(readParts(editorText, partSet.parts)).some(v => v !== 'missing');
  }, [partSet, editorText]);
  const parts = libraryFits ? partSet.parts : NO_PARTS;
  const [switchArmed, setSwitchArmed] = React.useState(false);
  const switchToParts = () => {
    if (!switchArmed) { setSwitchArmed(true); return; }
    setSwitchArmed(false);
    applyEditorContent(partSet.html || '');
    setPanel('parts');
  };
  // Which parts the doctor has pressed Normal on. A layout that arrives already
  // filled in says "normal" everywhere, so the wording alone cannot tell us what
  // has been looked at; this small list can, and it is kept with the browser.
  const confirmKey = reportKey ? `1rad_parts_seen:${reportKey}` : '';
  const [confirmedBox, setConfirmedBox] = React.useState({ key: '', list: [] });
  const confirmed = React.useMemo(() => {
    if (confirmedBox.key === confirmKey) return confirmedBox.list;
    try { return JSON.parse(localStorage.getItem(confirmKey) || '[]'); } catch { return []; }
  }, [confirmedBox, confirmKey]);
  const setConfirmed = (list) => {
    setConfirmedBox({ key: confirmKey, list });
    try { if (confirmKey) localStorage.setItem(confirmKey, JSON.stringify(list)); } catch { /* private window */ }
  };
  const [openFinding, setOpenFinding] = React.useState(null);
  // picks: part key → { label, ans } for parts written by pressing a choice.
  const [openPick, setOpenPick] = useKeyed(reportKey, null);
  // Kept with the browser like the Normal ticks, so the name of a picked finding is still shown after the page is opened again.
  const picksKey = reportKey ? `1rad_parts_picks:${reportKey}` : '';
  const storedPicks = React.useMemo(() => { try { const v = JSON.parse(localStorage.getItem(picksKey) || 'null'); return v && typeof v === 'object' ? v : NO_PICKS; } catch { return NO_PICKS; } }, [picksKey]);
  const [picksRaw, setPicks] = useKeyed(reportKey, null);
  const picks = picksRaw || storedPicks;
  React.useEffect(() => { if (!picksKey || picksRaw == null) return; try { localStorage.setItem(picksKey, JSON.stringify(picksRaw)); } catch { /* private window */ } }, [picksKey, picksRaw]);
  const read = React.useMemo(() => readParts(editorText, parts), [editorText, parts]);
  const stateOf = (part) => {
    const r = read[part.key];
    // A picked finding counts at once, before the page text has caught up, so "Mark all the rest normal" pressed straight after never writes over it.
    if ((picks[part.key] && (picksRaw || r === 'changed')) || r === 'changed' || r === 'empty' || openFinding === part.key && r !== 'missing') return 'f';
    if (r === 'same' && (confirmed.includes(part.key) || isFinalized)) return 'n';
    return null;
  };
  const doneCount = parts.filter(p => stateOf(p)).length;
  const partsLeft = parts.length - doneCount;
  const pressNormal = (i) => {
    const part = parts[i];
    if (isFinalized) return;
    if (stateOf(part) === 'n') { setConfirmed(confirmed.filter(k => k !== part.key)); return; }
    writeNormal(getEditor && getEditor(), parts, i);
    setOpenFinding(null);
    setConfirmed([...confirmed.filter(k => k !== part.key), part.key]);
    const line = lineFor(smart, part.name);
    if (line) { setImpression(updateImpression(impression, line, '', smart)); dropPick(part.key); }
    if (openPick === part.key) setOpenPick(null);
  };
  // ── Findings to pick ────────────────────────────────────────────────────
  // picks: part key → { label, ans } for parts written by pressing a choice.
  const dropPick = (key) => setPicks(p0 => { const p = p0 || storedPicks; if (!(key in p)) return p; const n = { ...p }; delete n[key]; return n; });
  const writePick = (i, line, finding, ans) => {
    const part = parts[i];
    const sentence = sentenceFor(finding, ans, smart.group, line.name);
    writePart(getEditor && getEditor(), parts, i, findingHtml(part.name, sentence));
    setImpression(updateImpression(impression, line, impressionFor(finding, ans), smart));
    setPicks(p => ({ ...(p || storedPicks), [part.key]: { label: finding.label, ans } }));
    setConfirmed(confirmed.filter(k => k !== part.key));
  };
  const typeFinding = (i) => {
    const part = parts[i];
    if (startFinding(getEditor && getEditor(), parts, i)) { setOpenFinding(part.key); setConfirmed(confirmed.filter(k => k !== part.key)); }
  };
  const pressFinding = (i) => {
    const part = parts[i];
    if (isFinalized) return;
    const line = lineFor(smart, part.name);
    if (line && line.findings.length) {
      const opening = openPick !== part.key;
      setOpenPick(opening ? part.key : null);
      // Bring the part to the top of the list so its choices are in view.
      if (opening) requestAnimationFrame(() => partRowRefs.current[part.key]?.scrollIntoView({ block: 'start' }));
      return;
    }
    typeFinding(i);
  };
  const nextAfter = (i) => {
    const order = [...parts.slice(i + 1), ...parts.slice(0, i)];
    return order.find(p => !stateOf(p)) || null;
  };
  const goNext = (i) => {
    const nxt = nextAfter(i);
    const line = nxt && lineFor(smart, nxt.name);
    setOpenPick(nxt && line && line.findings.length ? nxt.key : null);
    if (nxt) { goToPart(getEditor && getEditor(), parts, parts.indexOf(nxt)); requestAnimationFrame(() => partRowRefs.current[nxt.key]?.scrollIntoView({ block: 'start' })); }
  };
  const restNormal = () => {
    if (isFinalized) return;
    const ed = getEditor && getEditor();
    const add = [];
    parts.forEach((part, i) => { if (!stateOf(part)) { writeNormal(ed, parts, i); add.push(part.key); } });
    setConfirmed([...new Set([...confirmed, ...add])]);
    setOpenPick(null);
    // Everything normal and nothing written yet: the scan's own normal impression.
    if (smart?.normalImpression && !String(impression || '').trim() && !parts.some(p => stateOf(p) === 'f') && !/\[/.test(smart.normalImpression)) setImpression(smart.normalImpression);
  };
  const [panel, setPanel] = React.useState('parts'); // 'parts' | 'ready'
  const [drawer, setDrawer] = React.useState(false); // tablets: the parts column slides in over the page
  const showParts = parts.length > 0 && panel === 'parts';

  // ── Impression written from the findings ────────────────────────────────
  const [impDraft, setImpDraft] = React.useState({ busy: false, text: '', error: '' });
  const writeImpression = async () => {
    const findings = plain(editorText);
    if (!findings) { setImpDraft({ busy: false, text: '', error: t('rp.impNeedText') }); return; }
    if (parts.length && partsLeft === 0 && !parts.some(p => stateOf(p) === 'f')) { setImpDraft({ busy: false, text: t('rp.impAllNormal'), error: '' }); return; }
    if (!onWriteImpression) return;
    setImpDraft({ busy: true, text: '', error: '' });
    try {
      const html = await onWriteImpression(findings);
      const text = String(html || '').replace(/<\/(p|li|div|h\d)>/gi, '\n').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/^\s*impression\s*:?\s*/i, '').replace(/\n{2,}/g, '\n').trim();
      setImpDraft({ busy: false, text, error: text ? '' : t('rp.impFailed') });
    } catch (e) {
      setImpDraft({ busy: false, text: '', error: e?.message || t('rp.impFailed') });
    }
  };

  // ── What is left, in one line ───────────────────────────────────────────
  const leftBits = isFinalized ? [] : [
    blanks > 1 ? t('rp.bitBlanks', { n: blanks }) : blanks === 1 ? t('rp.bitBlank') : '',
    parts.length && partsLeft > 0 ? (partsLeft === 1 ? t('rp.leftPart') : t('rp.leftParts', { n: partsLeft })) : '',
    !String(impression || '').trim() ? t('rp.bitImpression') : '',
  ].filter(Boolean);
  const impressionRef = React.useRef(null);
  const partRowRefs = React.useRef({});
  const takeMeNext = () => {
    if (blanks > 0) { window.dispatchEvent(new CustomEvent('narrative-editor:next-field')); return; }
    const i = parts.findIndex(p => !stateOf(p));
    if (i >= 0) {
      setPanel('parts'); setDrawer(true);
      goToPart(getEditor && getEditor(), parts, i);
      const row = partRowRefs.current[parts[i].key];
      if (row) { row.scrollIntoView({ block: 'nearest' }); row.querySelector('button')?.focus(); }
      return;
    }
    impressionRef.current?.focus();
  };

  // ── Find any tool ───────────────────────────────────────────────────────
  const fire = (name) => () => window.dispatchEvent(new CustomEvent(name));
  const ed = () => (getEditor ? getEditor() : null);
  const TOOLS = [
    { label: t('ft.table'), keys: 'table rows columns grid', run: () => ed()?.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run() },
    { label: t('ft.font'), keys: 'bigger smaller text size font letters colour color', run: fire('narrative-editor:open-font-dialog') },
    { label: t('ft.spacing'), keys: 'line spacing paragraph gap indent align', run: fire('narrative-editor:open-paragraph-dialog') },
    { label: t('ft.bullets'), keys: 'bullet list points dots', run: () => ed()?.chain().focus().toggleBulletList().run() },
    { label: t('ft.numbers'), keys: 'numbered list numbers 1 2 3', run: () => ed()?.chain().focus().toggleOrderedList().run() },
    { label: t('ft.find'), keys: 'find replace search word change', run: fire('narrative-editor:open-find-replace') },
    { label: t('ft.symbol'), keys: 'symbol degree plus minus special sign micro', run: fire('narrative-editor:open-symbol-picker') },
    { label: t('ft.header'), keys: 'header footer letterhead top bottom page', run: fire('narrative-editor:open-header-footer') },
    { label: t('ft.undo'), keys: 'undo back mistake', run: () => ed()?.chain().focus().undo().run() },
    { label: t('ft.redo'), keys: 'redo again forward', run: () => ed()?.chain().focus().redo().run() },
    { label: t('ft.nextBox'), keys: 'next empty box blank field fill', run: fire('narrative-editor:next-field') },
    { label: t('rp.earlier'), keys: 'old earlier previous report history compare prior', run: () => onOpenTimeline && onOpenTimeline() },
    { label: t('rp.printed'), keys: 'print printed page preview pdf paper', run: () => handlePreviewPrint && handlePreviewPrint() },
    hasPics && { label: t('rp.bigPictures'), keys: 'pictures images big viewer dicom scan full', run: () => onOpenViewer && onOpenViewer() },
    { label: t('rp.ready'), keys: 'ready sentences normal phrases lines', run: () => setPanel('ready') },
    parts.length > 0 && { label: t('rp.partsTitle'), keys: 'parts organs normal finding go through', run: () => setPanel('parts') },
    { label: t('ft.shortcuts'), keys: 'keyboard shortcuts keys help', run: fire('narrative-editor:open-shortcuts') },
    !isFinalized && canSign && { label: t('rp.sign'), keys: 'sign finish final done', run: () => openSign() },
  ].filter(Boolean);
  const [toolQ, setToolQ] = React.useState('');
  const [toolOpen, setToolOpen] = React.useState(false);
  const toolHits = React.useMemo(() => {
    const words = toolQ.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return TOOLS.slice(0, 7);
    return TOOLS.map(x => ({ x, score: words.filter(w => `${x.label} ${x.keys}`.toLowerCase().includes(w)).length })).filter(y => y.score > 0).sort((a, b) => b.score - a.score).map(y => y.x).slice(0, 7);
  }, [toolQ, TOOLS.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const runTool = (x) => { setToolOpen(false); setToolQ(''); try { x.run(); } catch { /* editor not ready */ } };

  // ── Checks before signing ───────────────────────────────────────────────
  const [checkSheet, setCheckSheet] = useKeyed(reportKey, false);
  const [okChecks, setOkChecks] = useKeyed(reportKey, NO_IDS);
  const checks = React.useMemo(() => {
    if (isFinalized) return [];
    const abnormal = parts.filter(p => read[p.key] === 'changed');
    const expected = abnormal.map(p => {
      const pk = picks[p.key];
      const line = pk && lineFor(smart, p.name);
      const f = line && line.findings.find(x => x.label === pk.label);
      return f ? impressionFor(f, pk.ans) : '';
    }).filter(x => x && !/\[/.test(x));
    return runChecks({ findingsHtml: editorText, impression, sex, abnormalParts: abnormal.map(p => p.name), expected }).filter(c => !okChecks.includes(c.id));
  }, [editorText, impression, sex, parts, read, picks, smart, okChecks, isFinalized]);
  // A picture that will print with neither a mark nor a caption tells the reader nothing.
  const pictureCheck = React.useMemo(() => {
    if (isFinalized || okChecks.includes('pic:bare')) return null;
    const printing = keyPictures.filter(k => k.inReport);
    const bare = printing.map((k, i) => (!k.marksJson && !String(k.note || '').trim() ? i + 1 : 0)).filter(Boolean);
    if (!bare.length) return null;
    return { id: 'pic:bare', kind: 'picture', title: t('sc.picTitle'), where: 'pictures', body: t(bare.length === 1 ? 'sc.picOne' : 'sc.picMany', { n: bare.join(', ') }) };
  }, [keyPictures, okChecks, isFinalized]);
  const allChecks = pictureCheck ? [...checks, pictureCheck] : checks;

  // "(Picture 1)" at the end of a part follows the pictures kept for it, their order and the print switch.
  const refSig = keyPictures.filter(k => k.inReport).map((k, i) => `${i + 1}:${k.partKey || ''}`).join('|');
  React.useEffect(() => {
    if (isFinalized || !parts.length) return undefined;
    if (!/:[^|]/.test(refSig) && !hasPictureRef(editorText)) return undefined;
    const id = setTimeout(() => {
      const refs = {};
      keyPictures.filter(k => k.inReport).forEach((k, i) => { if (k.partKey) (refs[k.partKey] = refs[k.partKey] || []).push(i + 1); });
      syncPictureRefs(getEditor && getEditor(), parts, refs);
    }, 250);
    return () => clearTimeout(id);
  }, [refSig, editorText, parts, isFinalized]); // eslint-disable-line react-hooks/exhaustive-deps

  const goSign = () => window.dispatchEvent(new CustomEvent('narrative-editor:open-finalize'));
  const openSign = () => {
    if (isFinalized || !canSign) return;
    if (allChecks.length) { setCheckSheet(true); return; }
    goSign();
  };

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
          // Nothing typed since the page opened: say nothing, rather than
          // "Not saved yet" over a draft that is safely on the server.
          : saveStatus === 'DIRTY' ? t('rp.unsaved') : '';
  const savedTone = saveStatus === 'CONFLICT' ? C.danger : !isOnline ? C.dueInk : lastSavedAt ? C.ok : C.muted;

  const fieldBox = {
    width: '100%', boxSizing: 'border-box', border: `1.5px solid ${C.lineStrong}`, borderRadius: 12,
    padding: '10px 12px', fontFamily: 'inherit', fontSize: 16, lineHeight: 1.5, resize: 'vertical', background: 'white',
  };

  const startButtons = (
    <>
      {visionEnabled && canSign && !isFinalized && (
        <button type="button" onClick={onVisionDraft} disabled={!keyImageCount || visionDraft?.busy}
          title={keyImageCount ? '' : t('rp.aiDraftNeedKeys')}
          style={{ height: 44, padding: '0 12px', borderRadius: 12, border: `1.5px solid ${C.primary}`, background: 'white', color: C.primary, fontSize: 15, fontWeight: 800, cursor: keyImageCount && !visionDraft?.busy ? 'pointer' : 'not-allowed', opacity: keyImageCount ? 1 : 0.55, fontFamily: 'inherit' }}>
          ✨ {visionDraft?.busy ? t('rp.aiDrafting') : `${t('rp.aiDraft')}${keyImageCount ? ` (${keyImageCount})` : ''}`}
        </button>
      )}
      <button type="button" onClick={onOpenTimeline}
        style={{ height: 44, padding: '0 14px', borderRadius: 10, border: `1px solid ${C.lineStrong}`, background: 'white', color: C.ink, fontSize: 15, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}>
        {t('rp.earlier')}
      </button>
    </>
  );
  const pill = { minHeight: 40, padding: '0 9px', borderRadius: 10, fontSize: 13, flex: 'none', fontWeight: 600, cursor: isFinalized ? 'not-allowed' : 'pointer', fontFamily: 'inherit' };
  const who = [patient?.patientAge != null && patient?.patientAge !== '' ? `${patient.patientAge}` : '', patient?.patientGender ? String(patient.patientGender).charAt(0).toUpperCase() : ''].filter(Boolean).join(' ');
  const token = patient?.tokenNo || patient?.dailyTokenNumber;


  // ── Phone: one part to a screen ─────────────────────────────────────────
  // The same parts, findings, impression and checks as the wide screen, as a
  // single column with large buttons. step: a part's index, or 'end' for the
  // impression and signing; null follows the first part not looked at yet.
  const [phoneStep, setPhoneStep] = useKeyed(reportKey, null);
  // The saved report reaches the page a moment after the screen opens. Until then the phone waits, so it never shows a finished report as not started.
  const [settledKey, setSettledKey] = React.useState('');
  const hasText = editorText.replace(/<[^>]+>/g, '').trim().length > 0;
  React.useEffect(() => {
    if (!isPhone || loading || settledKey === reportKey) return undefined;
    const id = setTimeout(() => setSettledKey(reportKey), hasText ? 60 : 1500);
    return () => clearTimeout(id);
  }, [isPhone, loading, hasText, reportKey, settledKey]);
  const phoneWaiting = isPhone && settledKey !== reportKey;
  // The caption a picture takes from its part: the part's name, with the picked finding when there is one.
  const pictureCaption = (partKey) => {
    const part = parts.find(p => p.key === partKey);
    if (!part) return '';
    const pk = picks[part.key];
    const label = pk ? String(pk.label).replace(/\s*\[[^\]]*\]/g, '').trim() : '';
    return label ? `${part.name}: ${label}` : part.name;
  };
  // A picture kept while a part is open belongs to that part, and takes the finding as its caption.
  const openPartKey = isPhone ? (typeof phoneStep === 'number' ? parts[phoneStep]?.key : null) : (openPick || openFinding || null);
  const seenPictures = React.useRef(null);
  React.useEffect(() => {
    const ids = keyPictures.map(k => k.id);
    const before = seenPictures.current;
    seenPictures.current = ids;
    if (!before || isFinalized || !onPictureUpdate || !openPartKey) return;
    const fresh = keyPictures.filter(k => !before.includes(k.id) && !k.partKey);
    if (fresh.length !== 1 || ids.length !== before.length + 1) return;
    const part = parts.find(p => p.key === openPartKey);
    if (!part) return;
    onPictureUpdate(fresh[0].id, { partKey: part.key, ...(fresh[0].note ? {} : { note: pictureCaption(part.key) }) });
  }, [keyPictures]); // eslint-disable-line react-hooks/exhaustive-deps

  // After signing one test of a visit, the next unsigned test is one press away.
  const testDone = (l) => (String(l.id) === String(activeServiceId) ? isFinalized : false) || ['REPORTED', 'COMPLETED', 'DELIVERED'].includes(String(l.status || '').toUpperCase());
  const testLines = services.filter(l => l.id);
  const nextTest = (() => {
    if (!isFinalized || testLines.length < 2) return null;
    const at = testLines.findIndex(l => String(l.id) === String(activeServiceId));
    const order = [...testLines.slice(at + 1), ...testLines.slice(0, Math.max(0, at))];
    return order.find(l => !testDone(l)) || null;
  })();
  const [showPage, setShowPage] = React.useState(false);
  if (isPhone) {
    const firstTodo = parts.findIndex(pt => !stateOf(pt));
    // A signed report opens on its last screen: there is nothing left to go through.
    const step = !parts.length || (isFinalized && phoneStep == null) ? 'end' : phoneStep != null ? phoneStep : firstTodo === -1 ? 'end' : firstTodo;
    const at = step === 'end' ? -1 : Math.min(step, parts.length - 1);
    const cur = at >= 0 ? parts[at] : null;
    const line = cur ? lineFor(smart, cur.name) : null;
    const after = (i) => { const j = parts.findIndex((pt, k) => k > i && !stateOf(pt)); return j === -1 ? 'end' : j; };
    const nxt = cur ? after(at) : 'end';
    const go = (to) => { setPhoneStep(to); requestAnimationFrame(() => document.querySelector('[data-testid=phone-body]')?.scrollTo({ top: 0 })); };
    const v = cur ? stateOf(cur) : null;
    const pk = cur ? picks[cur.key] : null;
    const pf = pk && line ? line.findings.find(x => x.label === pk.label) : null;
    const plain = (html) => String(html || '').replace(/<strong>[^<]*<\/strong>/i, '').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();
    const big = { minHeight: 54, borderRadius: 12, fontSize: 16, fontWeight: 700, fontFamily: 'inherit', cursor: 'pointer' };
    const noteOf = (pt) => { const st = stateOf(pt); return st === 'n' ? t('rp.normal') : st === 'f' ? (picks[pt.key]?.label || t('rp.finding')).replace(/\s*\[[^\]]*\]/g, '') : t('ph.todo'); };
    const lines = services.filter(l => l.id);
    return (
      <div onKeyDown={onKeyDown} data-testid="report-workspace" data-phone="1" style={{ position: 'fixed', inset: 0, zIndex: 2100, display: 'flex', flexDirection: 'column', background: '#EEF0F5', fontFamily: FONT, color: C.ink }}>
        <header style={{ background: 'white', borderBottom: `1px solid ${C.line}`, padding: '8px 12px', display: 'flex', alignItems: 'center', gap: 10, flex: 'none' }}>
          <button type="button" aria-label={t(backTo === 'pacs' ? 'rp.backPacs' : 'rp.backReports')} onClick={onBack}
            style={{ flex: 'none', width: 44, height: 44, borderRadius: 10, border: `1px solid ${C.lineStrong}`, background: 'white', color: '#374151', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}>
            <svg width="22" height="22" style={{ width: 22, height: 22, flex: 'none' }} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6" /></svg>
          </button>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 16, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{patient?.patientName || '…'}{who ? ` · ${who}` : ''}</div>
            <div style={{ fontSize: 13, color: C.muted, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{studyName}</div>
          </div>
          <span role="status" data-testid="pad-saved" style={{ flex: 'none', fontSize: 12, fontWeight: 600, color: savedTone, maxWidth: 96, textAlign: 'right' }}>{saveStatus === 'CONFLICT' ? '⚠ ' : (isOnline && lastSavedAt && !(savingVisible && saveStatus === 'SAVING')) ? '✓ ' : ''}{savedText}</span>
        </header>
        {lines.length > 1 && (
          <div style={{ background: 'white', borderBottom: `1px solid ${C.line}`, padding: '6px 12px', display: 'flex', alignItems: 'center', gap: 8, flex: 'none' }}>
            <select aria-label="Study" value={activeServiceId || ''} onChange={e => onPickService && onPickService(e.target.value)}
              style={{ flex: 1, minWidth: 0, height: 44, borderRadius: 10, border: `1px solid ${C.lineStrong}`, fontSize: 14, fontFamily: 'inherit', padding: '0 8px', background: 'white' }}>
              {lines.map((l, i) => <option key={l.id} value={l.id}>{t('rp.testN', { n: i + 1, m: lines.length })}: {l.serviceName} · {testDone(l) ? t('rp.testSigned') : t('rp.testOpen')}</option>)}
            </select>
            <span data-testid="tests-count" style={{ flex: 'none', fontSize: 13, fontWeight: 700, color: C.dueInk }}>{lines.filter(testDone).length === lines.length ? t('rp.testsAll', { m: lines.length }) : t('rp.testsShort', { d: lines.filter(testDone).length, m: lines.length })}</span>
          </div>
        )}
        {parts.length > 0 && (
          <div style={{ background: 'white', borderBottom: `1px solid ${C.line}`, padding: '8px 12px', display: 'flex', alignItems: 'center', gap: 10, flex: 'none' }}>
            <div aria-hidden="true" style={{ flex: 1, height: 8, borderRadius: 4, background: C.line, overflow: 'hidden' }}><div style={{ width: `${Math.round((doneCount / parts.length) * 100)}%`, height: '100%', background: C.primary }} /></div>
            <button type="button" data-testid="phone-list" onClick={() => go('end')} style={{ flex: 'none', minHeight: 36, padding: '0 10px', borderRadius: 999, border: `1px solid ${C.lineStrong}`, background: 'white', fontSize: 13, fontWeight: 600, fontFamily: 'inherit', color: '#374151', cursor: 'pointer' }}>
              <span data-testid="parts-progress">{t('rp.partsDone', { n: doneCount, m: parts.length })}</span>
            </button>
          </div>
        )}

        <main data-testid="phone-body" style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: 12, display: 'flex', flexDirection: 'column', gap: 12 }}>
          {phoneWaiting ? (
            <div data-testid="phone-wait" role="status" style={{ padding: '40px 12px', textAlign: 'center', fontSize: 16, color: C.muted }}>{t('ph.opening')}</div>
          ) : cur ? (
            <>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <h1 data-testid="phone-part" style={{ margin: 0, fontSize: 24, fontWeight: 700, flex: 1 }}>{cur.name}</h1>
                <span style={{ fontSize: 13, color: C.muted }}>{t('ph.partN', { n: at + 1, m: parts.length })}</span>
              </div>
              <button type="button" data-testid="phone-normal" disabled={isFinalized} aria-pressed={v === 'n'}
                onClick={() => { if (v !== 'n') pressNormal(at); go(nxt); }}
                style={{ ...big, minHeight: 60, ...(v === 'n' ? { background: C.ok, color: 'white', border: `1px solid ${C.ok}` } : { background: C.okSoft, color: C.ok, border: '1px solid #86EFAC' }) }}>{t('rp.normal')}</button>
              {v === 'n' && <div style={{ background: 'white', border: `1px solid ${C.line}`, borderRadius: 12, padding: '10px 12px', fontSize: 15, lineHeight: 1.45 }}>{plain(cur.normalHtml)}</div>}
              {line && line.findings.length > 0 && !isFinalized ? (
                <FindingPicker line={line} group={smart.group} picked={pk?.label || null} ans={pk?.ans || {}}
                  sentence={pf ? sentenceFor(pf, pk.ans, smart.group, line.name) : ''} impLine={pf ? impressionFor(pf, pk.ans) : ''}
                  onPick={(finding) => { setPhoneStep(at); writePick(at, line, finding, {}); }}
                  onAnswer={(id, value) => { if (pf) writePick(at, line, pf, { ...pk.ans, [id]: value }); }}
                  onOther={() => { setPhoneStep(at); dropPick(cur.key); setShowPage(true); typeFinding(at); }}
                  onWords={() => { setPhoneStep(at); setShowPage(true); typeFinding(at); }}
                  onNext={() => go(nxt)} nextName={nxt === 'end' ? '' : parts[nxt].name} hideNext />
              ) : !isFinalized ? (
                <button type="button" data-testid="phone-type" onClick={() => { setPhoneStep(at); setShowPage(true); typeFinding(at); }}
                  style={{ ...big, background: 'white', color: '#9A3412', border: '1px solid #FDBA74' }}>{t('ph.type')}</button>
              ) : null}
            </>
          ) : (
            <>
              <div style={{ background: '#F8FAFF', border: '1px solid #DCE8F9', borderRadius: 14, padding: 12, display: 'grid', gap: 8 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <label htmlFor="pad-impression" style={{ flex: 1, fontSize: 14, fontWeight: 700, color: C.primary }}>{t('rp.impression')}</label>
                  {!isFinalized && <button type="button" data-testid="imp-write" onClick={writeImpression} disabled={impDraft.busy} style={{ minHeight: 40, padding: '0 12px', borderRadius: 10, border: '1px solid #BCD2F2', background: 'white', color: C.primary, fontSize: 13, fontWeight: 600, fontFamily: 'inherit', cursor: 'pointer' }}>{impDraft.busy ? t('rp.impWriting') : t('rp.impWrite')}</button>}
                </div>
                {impDraft.text && (
                  <div data-testid="imp-draft" style={{ background: 'white', border: '1px solid #BCD2F2', borderRadius: 10, padding: '8px 10px' }}>
                    <div style={{ fontSize: 12, fontWeight: 600, color: C.primary }}>{t('rp.impFrom')}</div>
                    <div style={{ fontSize: 15, lineHeight: 1.45, whiteSpace: 'pre-wrap', margin: '2px 0 6px' }}>{impDraft.text}</div>
                    <div style={{ display: 'flex', gap: 8 }}>
                      <button type="button" onClick={() => { setImpression(impDraft.text); setImpDraft({ busy: false, text: '', error: '' }); }} style={{ minHeight: 40, padding: '0 14px', borderRadius: 10, border: 'none', background: C.primary, color: 'white', fontSize: 14, fontWeight: 600, fontFamily: 'inherit' }}>{t('rp.impKeep')}</button>
                      <button type="button" onClick={() => setImpDraft({ busy: false, text: '', error: '' })} style={{ minHeight: 40, padding: '0 12px', borderRadius: 10, border: `1px solid ${C.lineStrong}`, background: 'white', color: '#374151', fontSize: 14, fontWeight: 600, fontFamily: 'inherit' }}>{t('rp.impDrop')}</button>
                    </div>
                  </div>
                )}
                {impDraft.error && <div role="alert" style={{ fontSize: 13, color: C.dueInk, fontWeight: 600 }}>{impDraft.error}</div>}
                <textarea id="pad-impression" ref={impressionRef} rows={3} value={impression} disabled={isFinalized} placeholder={t('rp.impressionHint')}
                  onChange={e => setImpression(e.target.value)} style={{ ...fieldBox, fontSize: 16, padding: '8px 10px', border: `1.5px solid ${C.primary}`, fontWeight: 600 }} />
                <label style={{ display: 'grid', gap: 4, fontSize: 13, fontWeight: 700, color: C.muted }}>{t('rp.advice')}
                  <textarea rows={2} value={advice} disabled={isFinalized} onChange={e => setAdvice(e.target.value)} style={{ ...fieldBox, fontSize: 16, padding: '8px 10px' }} />
                </label>
              </div>
              {parts.length > 0 && (
                <section aria-label={t('rp.partsTitle')} style={{ background: 'white', border: `1px solid ${C.line}`, borderRadius: 14, padding: 6, display: 'flex', flexDirection: 'column' }}>
                  {parts.map((pt, i) => { const st = stateOf(pt); return (
                    <button key={pt.key} type="button" data-testid="part-row" data-state={st || 'todo'} onClick={() => go(i)}
                      style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 48, padding: '0 10px', border: 0, borderRadius: 10, background: 'transparent', fontFamily: 'inherit', fontSize: 15, textAlign: 'left', cursor: 'pointer', color: C.ink }}>
                      <span aria-hidden="true" style={{ flex: 'none', width: 14, height: 14, borderRadius: '50%', boxSizing: 'border-box', ...(st === 'n' ? { background: C.ok } : st === 'f' ? { background: C.due } : { border: '2px solid #9CA3AF' }) }} />
                      <span style={{ flex: 1, fontWeight: 600 }}>{pt.name}</span>
                      <span style={{ fontSize: 13, color: st ? C.muted : C.dueInk }}>{noteOf(pt)}</span>
                    </button>
                  ); })}
                </section>
              )}
              {keyPictures.length > 0 && (
                <section style={{ flex: 'none', background: 'white', border: `1px solid ${C.line}`, borderRadius: 14 }}>
                  <ReportPictures items={keyPictures} locked={isFinalized} onUpdate={onPictureUpdate} onRemove={onPictureRemove} t={t} parts={parts} captionFor={pictureCaption} defaultOpen />
                </section>
              )}
              {leftBits.length > 0 && (
                <div role="status" data-testid="pad-left" style={{ background: '#FFF7ED', border: '1px solid #FED7AA', borderRadius: 12, padding: '10px 12px', fontSize: 14, color: C.dueInk }}>
                  {leftBits.length === 1 ? t('rp.leftOne', { a: leftBits[0] }) : t('rp.leftMany', { n: leftBits.length, list: `${leftBits.slice(0, -1).join(', ')} ${t('rp.and')} ${leftBits[leftBits.length - 1]}` })}
                </div>
              )}
              <button type="button" onClick={handlePreviewPrint} style={{ ...big, background: 'white', color: C.ink, border: `1px solid ${C.lineStrong}`, fontWeight: 600 }}>{t('rp.printed')}</button>
            </>
          )}

          <button type="button" data-testid="phone-page-toggle" aria-expanded={showPage} onClick={() => setShowPage(x => !x)}
            style={{ ...big, minHeight: 46, fontSize: 15, fontWeight: 600, background: 'white', color: C.primary, border: '1px solid #BCD2F2' }}>{showPage ? t('ph.hidePage') : t('ph.seePage')}</button>
          {/* The page itself is always there, so parts and findings can be written on it; it is only shown on request.
              Closed, it is clipped and not hidden: the sign step opens from inside it and must stay visible. */}
          <div data-testid="phone-page" style={showPage ? { flex: 'none', height: '70vh', display: 'flex', flexDirection: 'column', background: 'white', border: `1px solid ${C.line}`, borderRadius: 14, overflow: 'hidden' } : { height: 0, overflow: 'hidden' }}>
            {renderNarrativeEditor('', { simpleTools: true })}
          </div>
        </main>

        <footer style={{ flex: 'none', background: 'white', borderTop: `1px solid ${C.line}`, padding: '10px 12px calc(10px + env(safe-area-inset-bottom))', display: 'flex', gap: 10 }}>
          {phoneWaiting ? (
            <span style={{ minHeight: 54, flex: 1 }} />
          ) : cur ? (
            <>
              <button type="button" data-testid="phone-rest" disabled={isFinalized || doneCount === parts.length} onClick={() => { restNormal(); go('end'); }}
                style={{ ...big, flex: 1, fontSize: 15, background: C.okSoft, color: C.ok, border: '1px solid #86EFAC', opacity: doneCount === parts.length ? 0.5 : 1 }}>{t('ph.restNormal')}</button>
              <button type="button" data-testid="phone-next" onClick={() => go(nxt)}
                style={{ ...big, flex: 1, background: C.primary, color: 'white', border: 0 }}>{nxt === 'end' ? t('ph.toSign') : t('fp.next', { name: parts[nxt].name })}</button>
            </>
          ) : isFinalized && nextTest ? (
            <>
              <span style={{ ...big, flex: 'none', padding: '0 14px', display: 'flex', alignItems: 'center', justifyContent: 'center', background: C.okSoft, color: C.ok, cursor: 'default' }}>✓ {t('rp.signed')}</span>
              <button type="button" data-testid="next-test" onClick={() => onPickService && onPickService(nextTest.id)}
                style={{ ...big, flex: 1, minWidth: 0, background: C.primary, color: 'white', border: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', padding: '0 12px' }}>{t('rp.nextTest', { name: nextTest.serviceName })}</button>
            </>
          ) : isFinalized ? (
            <span style={{ ...big, flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', background: C.okSoft, color: C.ok, cursor: 'default' }}>{t('rp.signed')}</span>
          ) : !canSign ? (
            <span style={{ ...big, flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', background: C.ground, color: C.muted, fontSize: 15, cursor: 'default' }}>{t('rp.doctorSigns')}</span>
          ) : (
            <button type="button" data-testid="phone-sign" onClick={openSign} style={{ ...big, flex: 1, minHeight: 58, fontSize: 17, background: C.ok, color: 'white', border: 0 }}>{t('rp.sign')}</button>
          )}
        </footer>
        {checkSheet && !isFinalized && (
          <SignChecks checks={allChecks}
            onCorrect={(c) => setOkChecks(list => [...list, c.id])}
            onAdd={(c) => setImpression([String(impression || '').trim(), c.fix.addLine].filter(Boolean).join('\n'))}
            onGo={(c) => { setCheckSheet(false); go('end'); if (c.where !== 'impression' && c.where !== 'pictures') setShowPage(true); }}
            onBack={() => setCheckSheet(false)}
            onSign={() => { setCheckSheet(false); goSign(); }} />
        )}
      </div>
    );
  }

  return (
    <div onKeyDown={onKeyDown} data-testid="report-workspace" style={{ flex: 1, minHeight: 0, minWidth: 0, display: 'flex', flexDirection: 'column', background: '#EEF0F5', fontFamily: FONT, color: C.ink }}>
      <style>{`
        body.rp-focus .sidebar, body.rp-focus .top-nav, body.rp-focus .reporting-header { display: none !important; }
        body.rp-focus .reporting-app-container { margin: 0 !important; width: 100% !important; height: 100vh !important; }
        /* The page column is narrower here: keep the editor's status line on one row. */
        [data-testid="report-workspace"] .word-statusbar { white-space: nowrap; overflow: hidden; }
        [data-testid="report-workspace"] .word-statusbar .statusbar-left { min-width: 0; overflow: hidden; flex: 1 1 auto; }
        [data-testid="report-workspace"] .word-statusbar .statusbar-right { flex: none; }
      `}</style>

      {/* One header: back, who, find any tool, saved, sign */}
      <header style={{ background: 'white', borderBottom: `1px solid ${C.line}`, display: 'flex', alignItems: 'center', gap: 14, padding: '8px 16px', flexWrap: 'wrap', position: 'relative', zIndex: 5 }}>
        <button type="button" onClick={onBack}
          style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minHeight: 44, padding: '0 12px', borderRadius: 10, border: `1px solid ${C.lineStrong}`, background: 'white', color: '#374151', fontSize: 15, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6" /></svg>
          {t(backTo === 'pacs' ? 'rp.backPacs' : 'rp.backReports')}
        </button>
        <div style={{ flex: services.length > 1 ? '1 1 170px' : '1 1 240px', minWidth: 0 }}>
          <div style={{ fontSize: 17, fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {String(patient?.patientName || '…').replace(/\^+/g, ' ').toLowerCase().replace(/\b\w/g, ch => ch.toUpperCase())}
            <span style={{ fontWeight: 500, color: C.muted }}>{[who ? ` · ${who}` : '', token ? ` · Token ${token}` : ''].join('')}</span>
          </div>
          {/* With several tests the test name is already in the list beside this, so the line is left for who sent the patient. */}
          <div data-testid="pad-subline" title={[studyName || modality, patient?.referredBy ? t('rp.sentBy', { name: patient.referredBy }) : ''].filter(Boolean).join(' · ')} style={{ fontSize: 14, color: C.muted, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {services.length > 1 && patient?.referredBy ? t('rp.sentBy', { name: patient.referredBy }) : <>{studyName || modality}{patient?.referredBy ? ` · ${t('rp.sentBy', { name: patient.referredBy })}` : ''}</>}
            {isFinalized ? <b style={{ color: C.ok }}> · {t('rp.signed')} · {reportStatus}</b> : null}
          </div>
        </div>
        {services.length > 1 && (() => {
          // A visit with several tests: say how many are signed and how many are left, and mark each one in the list.
          const lines = services.filter(l => l.id);
          const isDone = (l) => (String(l.id) === String(activeServiceId) ? isFinalized : false) || ['REPORTED', 'COMPLETED', 'DELIVERED'].includes(String(l.status || '').toUpperCase());
          const done = lines.filter(isDone).length;
          const left = lines.length - done;
          return (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flex: 'none' }}>
              <select aria-label="Study" value={activeServiceId || ''} onChange={e => onPickService && onPickService(e.target.value)}
                style={{ height: 44, maxWidth: 170, borderRadius: 10, border: `1px solid ${C.lineStrong}`, fontSize: 14, fontFamily: 'inherit', padding: '0 8px', background: 'white' }}>
                {lines.map((l, i) => <option key={l.id} value={l.id}>{t('rp.testN', { n: i + 1, m: lines.length })}: {l.modality} · {l.serviceName} · {isDone(l) ? t('rp.testSigned') : t('rp.testOpen')}</option>)}
              </select>
              <span data-testid="tests-count" role="status" style={{ display: 'inline-flex', alignItems: 'center', minHeight: 36, padding: '0 10px', borderRadius: 999, fontSize: 13, fontWeight: 700, background: left ? '#FFF7ED' : C.okSoft, color: left ? C.dueInk : C.ok, border: `1px solid ${left ? '#FED7AA' : '#86EFAC'}`, whiteSpace: 'nowrap' }}>
                {left === 0 ? t('rp.testsAll', { m: lines.length }) : t('rp.testsLeft', { d: done, m: lines.length, left })}
              </span>
            </div>
          );
        })()}
        {isTablet && (
          <button type="button" data-testid="open-parts" onClick={() => setDrawer(true)}
            style={{ minHeight: 46, padding: '0 14px', borderRadius: 12, border: '1px solid #BCD2F2', background: C.primarySoft, color: C.primary, fontSize: 15, fontWeight: 600, fontFamily: 'inherit', cursor: 'pointer' }}>
            {parts.length ? `${t('rp.partsShort')} ${doneCount}/${parts.length}` : t('rp.ready')}
          </button>
        )}
        {!isTablet && !nextTest && (
          <div style={{ flex: services.length > 1 ? '1 1 150px' : '1 1 300px', minWidth: services.length > 1 ? 140 : undefined, maxWidth: 420, position: 'relative' }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 10, height: 46, border: '2px solid #BCD2F2', background: '#F8FAFF', borderRadius: 12, padding: '0 14px', boxSizing: 'border-box' }}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={C.primary} strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
              <input type="search" data-testid="find-tool" aria-label={t('ft.label')} placeholder={t('ft.hint')} value={toolQ}
                role="combobox" aria-expanded={toolOpen} aria-controls="find-tool-list"
                onChange={e => { setToolQ(e.target.value); setToolOpen(true); }} onFocus={() => setToolOpen(true)} onBlur={() => setTimeout(() => setToolOpen(false), 150)}
                onKeyDown={e => { if (e.key === 'Enter' && toolHits[0]) { e.preventDefault(); e.stopPropagation(); runTool(toolHits[0]); } else if (e.key === 'Escape') { setToolOpen(false); e.currentTarget.blur(); } }}
                style={{ border: 0, outline: 'none', background: 'transparent', fontSize: 15, flex: 1, minWidth: 0, fontFamily: 'inherit' }} />
            </label>
            {toolOpen && (
              <div id="find-tool-list" role="listbox" aria-label={t('ft.label')} style={{ position: 'absolute', left: 0, right: 0, top: 52, background: 'white', border: `1px solid ${C.lineStrong}`, borderRadius: 14, boxShadow: '0 16px 40px rgba(17,24,39,.2)', padding: 6, zIndex: 50 }}>
                {toolHits.length === 0 && <div style={{ padding: '10px 12px', fontSize: 14, color: C.muted }}>{t('ft.none')}</div>}
                {toolHits.map((x, i) => (
                  <button key={x.label} type="button" role="option" aria-selected={i === 0} onMouseDown={e => e.preventDefault()} onClick={() => runTool(x)}
                    style={{ display: 'flex', alignItems: 'center', gap: 10, width: '100%', textAlign: 'left', padding: '9px 12px', borderRadius: 10, border: 'none', background: i === 0 ? C.primarySoft : 'transparent', fontSize: 15, fontWeight: 600, color: C.ink, cursor: 'pointer', fontFamily: 'inherit' }}>
                    <span style={{ flex: 1 }}>{x.label}</span>
                    {i === 0 && <kbd style={{ fontFamily: 'inherit', fontSize: 12, color: C.muted }}>Enter</kbd>}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
        <span role="status" data-testid="pad-saved" style={{ fontSize: 14, fontWeight: 600, color: savedTone, whiteSpace: 'nowrap' }}>{saveStatus === 'CONFLICT' ? '⚠ ' : (isOnline && lastSavedAt && !(savingVisible && saveStatus === 'SAVING')) ? '✓ ' : ''}{savedText}</span>
        {saveStatus === 'CONFLICT' && (
          <button type="button" onClick={handleUndoConflict}
            style={{ height: 40, padding: '0 12px', borderRadius: 10, border: `1.5px solid ${C.danger}`, background: 'white', color: C.danger, fontSize: 14, fontWeight: 800, cursor: 'pointer', fontFamily: 'inherit' }}>
            {t('rp.undo')}
          </button>
        )}
        <button type="button" onClick={handlePreviewPrint}
          style={{ minHeight: 46, padding: '0 16px', borderRadius: 12, border: `1px solid ${C.lineStrong}`, background: 'white', color: C.ink, fontSize: 15, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}>
          {t('rp.printed')}
        </button>
        {isFinalized ? (
          <>
            <span title={t('rp.signedNote')} style={{ display: 'inline-flex', alignItems: 'center', minHeight: 46, padding: '0 18px', borderRadius: 12, background: C.okSoft, color: C.ok, fontSize: 16, fontWeight: 800 }}>✓ {t('rp.signed')}</span>
            {nextTest && (
              <button type="button" data-testid="next-test" onClick={() => onPickService && onPickService(nextTest.id)}
                style={{ minHeight: 46, maxWidth: 260, padding: '0 18px', borderRadius: 12, border: 'none', background: C.primary, color: 'white', fontSize: 16, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {t('rp.nextTest', { name: nextTest.serviceName })}
              </button>
            )}
          </>
        ) : !canSign ? (
          <span style={{ display: 'inline-flex', alignItems: 'center', minHeight: 46, padding: '0 16px', borderRadius: 12, background: C.ground, color: C.muted, border: `1.5px solid ${C.line}`, fontSize: 15, fontWeight: 700 }}>{t('rp.doctorSigns')}</span>
        ) : (
          <button type="button" onClick={openSign} title={t('rp.signHint')}
            style={{ minHeight: 46, padding: '0 24px', borderRadius: 12, border: 'none', background: C.ok, color: 'white', fontSize: 16, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}>
            {t('rp.sign')}
          </button>
        )}
      </header>

      <div style={{ flex: 1, minHeight: 0, display: 'flex', gap: 12, padding: 12 }}>

        {/* Pictures — a phone-sized viewer beside the page. A centre without Cloud PACS sees its papers here. */}
        {hasPics ? (showImgs ? (
          <aside aria-label={t('rp.pictures')} style={{ flex: 'none', width: isTablet ? '40%' : 'clamp(300px, 25%, 380px)', background: '#0B0F19', borderRadius: 22, border: '6px solid #1F2937', display: 'flex', flexDirection: 'column', overflow: 'hidden', minHeight: 0, boxSizing: 'border-box' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 10px', color: '#F9FAFB' }}>
              <span style={{ flex: 1, fontSize: 14, fontWeight: 600 }}>{t('rp.pictures')}</span>
              <button type="button" onClick={onOpenViewer}
                style={{ minHeight: 38, padding: '0 12px', borderRadius: 10, border: '1px solid #374151', background: '#1F2937', color: '#F9FAFB', fontSize: 13, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}>{t('rp.bigPictures')}</button>
              <button type="button" onClick={() => setShowImgs(false)}
                style={{ minHeight: 38, padding: '0 10px', borderRadius: 10, border: '1px solid #374151', background: 'transparent', color: '#D1D5DB', fontSize: 13, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}>{t('rp.hideImgs')}</button>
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
        )) : paperCount > 0 && !isTablet ? (
          <aside aria-label={t('rp.papers')} data-testid="pad-papers" style={{ flex: 'none', width: 'clamp(260px, 22%, 320px)', background: 'white', border: `1px solid ${C.line}`, borderRadius: 16, display: 'flex', flexDirection: 'column', overflow: 'hidden', minHeight: 0 }}>
            <div style={{ padding: '14px 16px 8px' }}>
              <h2 style={{ margin: 0, fontSize: 17 }}>{t('rp.papers')}</h2>
              <div style={{ fontSize: 13, color: C.muted, marginTop: 2 }}>{t('rp.papersHint')}</div>
            </div>
            <div style={{ flex: 1, minHeight: 0, display: 'flex', margin: '0 12px 12px', borderRadius: 10, overflow: 'hidden', background: '#0B0F19' }}>{renderDicomPanel({ phone: true })}</div>
          </aside>
        ) : null}

        {/* Go through each part (or ready sentences when the layout has no parts) */}
        {isTablet && drawer && <div onClick={() => setDrawer(false)} style={{ position: 'fixed', inset: 0, zIndex: 40, background: 'rgba(17,24,39,0.35)' }} />}
        {(!isTablet || drawer) && (
          <aside aria-label={t('rp.partsTitle')} data-testid="pad-parts" style={{ flex: 'none', width: isTablet ? 'min(380px, 92vw)' : 'clamp(280px, 22%, 330px)', background: 'white', border: `1px solid ${C.line}`, borderRadius: isTablet ? '16px 0 0 16px' : 16, display: 'flex', flexDirection: 'column', overflow: 'hidden', minHeight: 0,
            ...(isTablet ? { position: 'fixed', top: 0, right: 0, bottom: 0, zIndex: 41, boxShadow: '-12px 0 40px rgba(17,24,39,.25)' } : null) }}>
            {isTablet && (
              <button type="button" onClick={() => setDrawer(false)} style={{ margin: '10px 10px 0', minHeight: 44, borderRadius: 10, border: `1px solid ${C.lineStrong}`, background: 'white', fontSize: 15, fontWeight: 600, fontFamily: 'inherit', color: C.ink }}>{t('rp.close')}</button>
            )}
            {showParts ? (
              <>
                <div style={{ padding: '14px 16px 10px' }}>
                  <h2 style={{ margin: 0, fontSize: 17 }}>{t('rp.partsTitle')}</h2>
                  <div style={{ fontSize: 13, color: C.muted, marginTop: 2 }}>{t('rp.partsHint')}</div>
                  <div aria-hidden="true" style={{ height: 8, borderRadius: 4, background: C.line, marginTop: 10, overflow: 'hidden' }}><div style={{ width: `${Math.round((doneCount / parts.length) * 100)}%`, height: 8, background: C.ok }} /></div>
                  <div data-testid="parts-progress" style={{ fontSize: 13, color: C.ok, fontWeight: 600, marginTop: 4 }}>{t('rp.partsDone', { n: doneCount, m: parts.length })}</div>
                </div>
                <div style={{ flex: 1, overflow: 'auto', display: 'flex', flexDirection: 'column', gap: 6, padding: '0 10px 10px' }}>
                  {parts.map((part, i) => {
                    const v = stateOf(part);
                    return (
                      <React.Fragment key={part.key}>
                      <div data-testid="part-row" data-state={v || 'todo'} ref={el => { partRowRefs.current[part.key] = el; }}
                        style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 6px', borderRadius: 12, border: `1px solid ${v === 'f' ? '#FDBA74' : '#F3F4F6'}`, background: v === 'f' ? '#FFF7ED' : 'white', flex: 'none' }}>
                        <span aria-hidden="true" style={{ flex: 'none', width: 24, height: 24, borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 13, fontWeight: 700, background: v === 'n' ? '#DCFCE7' : v === 'f' ? '#C2410C' : '#F3F4F6', color: v === 'n' ? C.ok : v === 'f' ? 'white' : '#9CA3AF' }}>{v === 'n' ? '✓' : v === 'f' ? '!' : ''}</span>
                        <button type="button" onMouseDown={e => e.preventDefault()} onClick={() => goToPart(getEditor && getEditor(), parts, i)} title={part.name}
                          style={{ flex: 1, minWidth: 0, textAlign: 'left', border: 'none', background: 'transparent', padding: 0, fontSize: 14, fontWeight: 600, lineHeight: 1.2, color: C.ink, cursor: 'pointer', fontFamily: 'inherit', overflowWrap: 'break-word' }}>{part.name}</button>
                        <button type="button" aria-pressed={v === 'n'} disabled={isFinalized} onMouseDown={e => e.preventDefault()} onClick={() => pressNormal(i)}
                          style={{ ...pill, ...(v === 'n' ? { background: C.ok, color: 'white', border: `1px solid ${C.ok}` } : { background: 'white', color: C.ok, border: '1px solid #86EFAC' }) }}>{t('rp.normal')}</button>
                        <button type="button" aria-pressed={v === 'f'} disabled={isFinalized} onMouseDown={e => e.preventDefault()} onClick={() => pressFinding(i)}
                          style={{ ...pill, ...(v === 'f' ? { background: '#C2410C', color: 'white', border: '1px solid #C2410C' } : { background: 'white', color: '#9A3412', border: '1px solid #FDBA74' }) }}>{t('rp.finding')}</button>
                      </div>
                      {openPick === part.key && !isFinalized && (() => {
                        const line = lineFor(smart, part.name);
                        if (!line) return null;
                        const pk = picks[part.key];
                        const f = pk && line.findings.find(x => x.label === pk.label);
                        return (
                          <FindingPicker line={line} group={smart.group} picked={pk?.label || null} ans={pk?.ans || {}}
                            sentence={f ? sentenceFor(f, pk.ans, smart.group, line.name) : ''} impLine={f ? impressionFor(f, pk.ans) : ''}
                            onPick={(finding) => writePick(i, line, finding, {})}
                            onAnswer={(id, value) => { if (f) writePick(i, line, f, { ...pk.ans, [id]: value }); }}
                            onOther={() => { setOpenPick(null); dropPick(part.key); typeFinding(i); }}
                            onWords={() => { setOpenPick(null); typeFinding(i); }}
                            onNext={() => goNext(i)} nextName={nextAfter(i)?.name || ''} />
                        );
                      })()}
                      </React.Fragment>
                    );
                  })}
                </div>
                <div style={{ borderTop: `1px solid ${C.line}`, padding: 10, display: 'grid', gap: 8 }}>
                  <button type="button" onClick={restNormal} disabled={isFinalized || partsLeft === 0}
                    style={{ width: '100%', minHeight: 46, borderRadius: 12, border: '1px solid #BCD2F2', background: C.primarySoft, color: C.primary, fontSize: 15, fontWeight: 600, cursor: isFinalized || partsLeft === 0 ? 'not-allowed' : 'pointer', opacity: isFinalized || partsLeft === 0 ? 0.55 : 1, fontFamily: 'inherit' }}>
                    {t('rp.restNormal')}
                  </button>
                  <button type="button" onClick={() => setPanel('ready')}
                    style={{ width: '100%', minHeight: 40, borderRadius: 10, border: `1px solid ${C.lineStrong}`, background: 'white', color: '#374151', fontSize: 14, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}>
                    {t('rp.ready')}
                  </button>
                </div>
              </>
            ) : (
              <>
                <div style={{ padding: '14px 16px 8px' }}>
                  <h2 style={{ margin: 0, fontSize: 17 }}>{t('rp.ready')}</h2>
                  <div style={{ fontSize: 13, color: C.muted, marginTop: 2 }}>{parts.length ? t('rp.readyHint') : t('rp.noParts')}</div>
                </div>
                {readySets.length > 1 && (
                  <div style={{ padding: '0 12px 8px' }}>
                    <select aria-label={t('rp.ready')} value={readySet?.id || ''} onChange={e => setReadyId(e.target.value)}
                      style={{ width: '100%', height: 40, borderRadius: 10, border: `1px solid ${C.lineStrong}`, fontSize: 14, fontFamily: 'inherit', padding: '0 8px', background: 'white' }}>
                      {readySets.map(e => <option key={e.id} value={e.id}>{e.label}</option>)}
                    </select>
                  </div>
                )}
                <div data-testid="ready-sentences" style={{ flex: 1, overflow: 'auto', padding: '0 10px 10px', display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {readyList.length === 0 && <div style={{ padding: 12, fontSize: 14, color: C.muted }}>{t('rp.readyNone')}</div>}
                  {readyList.map((p, i) => (
                    <button key={i} type="button" disabled={isFinalized} onMouseDown={e => e.preventDefault()} onClick={() => insertIntoEditor && insertIntoEditor(p.html)}
                      style={{ display: 'flex', alignItems: 'flex-start', gap: 8, textAlign: 'left', border: `1px solid ${C.line}`, background: 'white', padding: '8px 10px', borderRadius: 10, fontSize: 14, lineHeight: 1.4, color: C.ink, minHeight: 44, flex: 'none', cursor: isFinalized ? 'not-allowed' : 'pointer', fontFamily: 'inherit' }}>
                      <span aria-hidden="true" style={{ flex: 'none', width: 22, height: 22, borderRadius: '50%', background: C.primarySoft, color: C.primary, fontWeight: 800, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>+</span>
                      <span>{p.text}</span>
                    </button>
                  ))}
                </div>
                <div style={{ borderTop: `1px solid ${C.line}`, padding: 10, display: 'grid', gap: 8 }}>
                  {parts.length > 0 ? (
                    <button type="button" onClick={() => setPanel('parts')}
                      style={{ width: '100%', minHeight: 44, borderRadius: 10, border: '1px solid #BCD2F2', background: C.primarySoft, color: C.primary, fontSize: 14, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}>
                      {t('rp.partsTitle')}
                    </button>
                  ) : partSet.source === 'library' && !libraryFits && !isFinalized ? (
                    <button type="button" data-testid="switch-parts" onClick={switchToParts} onBlur={() => setSwitchArmed(false)}
                      style={{ width: '100%', minHeight: 44, borderRadius: 10, border: `1px solid ${switchArmed ? C.due : '#BCD2F2'}`, background: switchArmed ? C.dueSoft : C.primarySoft, color: switchArmed ? C.dueInk : C.primary, fontSize: 14, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit', padding: '6px 10px' }}>
                      {switchArmed ? t('rp.switchSure') : t('rp.switchParts')}
                    </button>
                  ) : (
                    <button type="button" onClick={allNormal} disabled={!selectedTemplate || isFinalized} title={selectedTemplate ? '' : t('rp.pickTemplate')}
                      style={{ width: '100%', minHeight: 44, borderRadius: 10, border: 'none', background: C.okSoft, color: C.ok, fontSize: 14, fontWeight: 700, cursor: selectedTemplate && !isFinalized ? 'pointer' : 'not-allowed', opacity: selectedTemplate && !isFinalized ? 1 : 0.5, fontFamily: 'inherit' }}>
                      {t('rp.allNormal')}
                    </button>
                  )}
                </div>
              </>
            )}
            <ReportPictures items={keyPictures} locked={isFinalized} onUpdate={onPictureUpdate} onRemove={onPictureRemove} t={t} parts={parts} captionFor={pictureCaption} />
            {/* The report layout in use — change it here */}
            <div style={{ borderTop: `1px solid ${C.line}`, padding: '8px 10px 10px' }}>
              <div style={{ fontSize: 12, fontWeight: 600, color: C.muted, marginBottom: 4 }}>{t('rp.layout')}</div>
              <SearchableTemplatePicker
                templates={templates}
                value={selectedTemplateId}
                placeholder="…"
                onChange={(tpl) => { setSelectedTemplateId(tpl.id); applyEditorContent(tpl.content || tpl.Content || ''); }}
              />
            </div>
          </aside>
        )}

        {/* The page */}
        <main style={{ flex: 1, minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', background: 'white', border: `1px solid ${C.line}`, borderRadius: 14, overflow: 'hidden' }}>
            {renderNarrativeEditor('', { simpleTools: true, simpleToolsStart: startButtons })}
          </div>

          {/* Impression & advice — part of the report, kept as their own fields */}
          <div style={{ display: 'grid', gridTemplateColumns: isTablet ? '1fr' : '2fr 1fr', gap: 10, background: '#F8FAFF', border: '1px solid #DCE8F9', borderRadius: 14, padding: '8px 12px' }}>
            <div style={{ display: 'grid', gap: 4, minWidth: 0 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <label htmlFor="pad-impression" style={{ fontSize: 13, fontWeight: 700, color: C.primary, flex: 1 }}>{t('rp.impression')}</label>
                {!isFinalized && (
                  <button type="button" data-testid="imp-write" onClick={writeImpression} disabled={impDraft.busy}
                    style={{ minHeight: 34, padding: '0 12px', borderRadius: 8, border: '1px solid #BCD2F2', background: 'white', color: C.primary, fontSize: 13, fontWeight: 600, cursor: impDraft.busy ? 'wait' : 'pointer', fontFamily: 'inherit' }}>
                    {impDraft.busy ? t('rp.impWriting') : impDraft.text ? t('rp.impAgain') : t('rp.impWrite')}
                  </button>
                )}
              </div>
              {impDraft.text && (
                <div data-testid="imp-draft" style={{ background: 'white', border: '1px solid #BCD2F2', borderRadius: 10, padding: '8px 10px' }}>
                  <div style={{ fontSize: 12, fontWeight: 600, color: C.primary }}>{t('rp.impFrom')}</div>
                  <div style={{ fontSize: 15, lineHeight: 1.45, whiteSpace: 'pre-wrap', margin: '2px 0 6px' }}>{impDraft.text}</div>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button type="button" onClick={() => { setImpression(impDraft.text); setImpDraft({ busy: false, text: '', error: '' }); }}
                      style={{ minHeight: 34, padding: '0 14px', borderRadius: 8, border: 'none', background: C.primary, color: 'white', fontSize: 13, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}>{t('rp.impKeep')}</button>
                    <button type="button" onClick={() => setImpDraft({ busy: false, text: '', error: '' })}
                      style={{ minHeight: 34, padding: '0 12px', borderRadius: 8, border: `1px solid ${C.lineStrong}`, background: 'white', color: '#374151', fontSize: 13, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}>{t('rp.impDrop')}</button>
                  </div>
                </div>
              )}
              {impDraft.error && <div role="alert" style={{ fontSize: 13, color: C.dueInk, fontWeight: 600 }}>{impDraft.error}</div>}
              <textarea id="pad-impression" ref={impressionRef} rows={2} value={impression} disabled={isFinalized} placeholder={t('rp.impressionHint')}
                onChange={e => setImpression(e.target.value)} style={{ ...fieldBox, padding: '6px 10px', border: `1.5px solid ${C.primary}`, fontWeight: 600 }} />
            </div>
            <label style={{ display: 'grid', gap: 4, alignContent: 'start' }}>
              <span style={{ fontSize: 13, fontWeight: 700, color: C.muted, minHeight: 34, display: 'flex', alignItems: 'center' }}>{t('rp.advice')}</span>
              <textarea rows={2} value={advice} disabled={isFinalized}
                onChange={e => setAdvice(e.target.value)} style={{ ...fieldBox, padding: '6px 10px' }} />
            </label>
          </div>

          {/* What is left before signing — one plain line, with the way there */}
          {leftBits.length > 0 && (
            <div role="status" data-testid="pad-left" style={{ display: 'flex', alignItems: 'center', gap: 12, background: '#FFF7ED', border: '1px solid #FED7AA', borderRadius: 14, padding: '8px 12px', color: C.dueInk, fontSize: 15, fontWeight: 600, flexWrap: 'wrap' }}>
              <span style={{ flex: '1 1 200px' }}>{leftBits.length === 1 ? t('rp.leftOne', { a: leftBits[0] }) : t('rp.leftMany', { n: leftBits.length, list: `${leftBits.slice(0, -1).join(', ')} ${t('rp.and')} ${leftBits[leftBits.length - 1]}` })}</span>
              <button type="button" onClick={takeMeNext}
                style={{ minHeight: 42, padding: '0 16px', borderRadius: 10, border: 'none', background: C.due, color: 'white', fontSize: 15, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit', whiteSpace: 'nowrap' }}>
                {t('rp.takeNext')}
              </button>
            </div>
          )}
        </main>
      </div>
      {visionDraft?.open && (
        <VisionDraftSheet draft={visionDraft} onApply={onApplyVisionDraft} onDiscard={onDiscardVisionDraft} />
      )}
      {checkSheet && !isFinalized && (
        <SignChecks checks={allChecks}
          onCorrect={(c) => setOkChecks(list => [...list, c.id])}
          onAdd={(c) => setImpression([String(impression || '').trim(), c.fix.addLine].filter(Boolean).join('\n'))}
          onGo={(c) => { setCheckSheet(false); if (c.where === 'impression') impressionRef.current?.focus(); else if (c.where !== 'pictures') getEditor?.()?.commands?.focus?.(); }}
          onBack={() => setCheckSheet(false)}
          onSign={() => { setCheckSheet(false); goSign(); }} />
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
