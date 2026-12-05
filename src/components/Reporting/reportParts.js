import { NORMAL_FINDINGS } from '../NarrativeEditor/data/normalFindings';

/**
 * "Go through each part" — the body parts of a report, read from the report
 * layout itself.
 *
 * A part is any findings paragraph that opens with a bold label:
 *     <p><strong>Liver:</strong> Normal in size…</p>
 * The centre's own template is used when it is written that way; otherwise the
 * built-in normal-findings entry that fits the study. Nothing about a part is
 * stored anywhere new: whether it is normal, has a finding, or is missing is
 * read back from the report text, so it survives reloads and hand edits.
 */

const MOD_ALIAS = { 'X-RAY': 'XRAY', XRAY: 'XRAY', CR: 'XRAY', DX: 'XRAY', DR: 'XRAY', US: 'US', USG: 'US', ULTRASOUND: 'US', CT: 'CT', MRI: 'MRI', MR: 'MRI' };
const modKey = (m) => MOD_ALIAS[String(m || '').toUpperCase().trim()] || String(m || '').toUpperCase().trim();
// Words that mean the same body region in a study name and a library label.
const SAME = [['brain', 'head'], ['abdomen', 'abd', 'abdominal', 'kub'], ['pelvis', 'pelvic'], ['spine', 'spinal'], ['lumbar', 'ls', 'lumbosacral'], ['cervical', 'cspine', 'neck'], ['chest', 'thorax', 'hrct', 'lung']];
const canon = (w) => (SAME.find(g => g.includes(w)) || [w])[0];
const wordsOf = (s) => String(s || '').toLowerCase().split(/[^a-z]+/).filter(w => w.length > 1).map(canon);

export const norm = (s) => String(s || '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
const labelKey = (s) => norm(s).replace(/:$/, '').trim();

// "(Picture 1)", "(Pictures 1 and 2)", "(Pictures 1, 2 and 3)" at the end of a part.
const PICTURE_REF = /\s*\(Pictures? \d+(?:(?:, | and )\d+)*\)\s*$/;
const PICTURE_REF_NORM = /\s*\(pictures? \d+(?:(?:, | and )\d+)*\)\s*$/;
export const pictureRefText = (nums) => {
  const n = [...new Set(nums)].sort((a, b) => a - b);
  if (!n.length) return '';
  return n.length === 1 ? `(Picture ${n[0]})` : `(Pictures ${n.slice(0, -1).join(', ')} and ${n[n.length - 1]})`;
};
export const hasPictureRef = (html) => /\(Pictures? \d/.test(String(html || ''));

/** Bold-label paragraphs of a report layout, in order, up to the Impression heading. */
export function partsFromHtml(html) {
  if (!html || typeof DOMParser === 'undefined') return [];
  const doc = new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html');
  const out = [];
  const seen = new Set();
  for (const el of doc.body.querySelectorAll('h1,h2,h3,h4,p')) {
    const text = el.textContent || '';
    if (/^h\d$/i.test(el.tagName)) {
      if (/^\s*(impression|conclusion|opinion|advice)\b/i.test(text) && out.length) break;
      continue;
    }
    const lead = el.firstElementChild;
    if (!lead || !/^(strong|b)$/i.test(lead.tagName) || el.firstChild !== lead) continue;
    const leadText = lead.textContent || '';
    const name = leadText.trim().replace(/:$/, '').trim();
    const key = labelKey(name);
    const hasColon = /:\s*$/.test(leadText) || /^\s*:/.test(text.slice(leadText.length));
    if (!name || name.length > 48 || !hasColon) continue;
    if (/^(impression|conclusion|advice|technique|clinical|history|indication|comparison)/i.test(name) || seen.has(key)) continue;
    seen.add(key);
    out.push({ name, key, normalHtml: el.outerHTML, normalText: norm(text) });
  }
  return out;
}

/** The parts for this report: the chosen template if it is written part by part, else the built-in entry that fits. */
export function partsFor({ templateHtml, modality, studyName, smartHtml = '', smartLabel = '' }) {
  const own = partsFromHtml(templateHtml);
  if (own.length >= 3) return { parts: own, source: 'template' };
  // The built-in scan with findings to pick comes before the older normal-findings library.
  const smart = partsFromHtml(smartHtml);
  if (smart.length >= 3) return { parts: smart, source: 'library', label: smartLabel, html: smartHtml };
  const want = modKey(modality);
  const words = wordsOf(studyName);
  const scored = NORMAL_FINDINGS.filter(e => modKey(e.modality) === want)
    .map(e => ({ e, score: wordsOf(e.label).filter(w => words.includes(w) && w !== want.toLowerCase() && !['ct', 'mri', 'us', 'usg', 'xray', 'ray'].includes(w)).length }))
    .sort((a, b) => b.score - a.score);
  const best = scored[0];
  if (!best || best.score === 0) return { parts: [], source: null };
  const parts = partsFromHtml((best.e.sections || []).map(x => x.html).join(''));
  const html = (best.e.sections || []).map(x => x.html).join('');
  return parts.length >= 3 ? { parts, source: 'library', label: best.e.label, html } : { parts: [], source: null };
}

/** What the report text says about each part: 'same' as the normal wording, 'changed', or 'missing'. */
export function readParts(editorHtml, parts) {
  const found = {};
  if (editorHtml && typeof DOMParser !== 'undefined' && parts.length) {
    const doc = new DOMParser().parseFromString(`<div>${editorHtml}</div>`, 'text/html');
    for (const p of doc.body.querySelectorAll('p')) {
      // "(Picture 1)" at the end of a part says which picture shows it; it is not part of the wording.
      const text = norm(p.textContent).replace(PICTURE_REF_NORM, '');
      const i = text.indexOf(':');
      if (i < 1 || i > 50) continue;
      const key = text.slice(0, i).trim();
      if (!(key in found)) found[key] = text;
    }
  }
  const out = {};
  for (const part of parts) {
    const text = found[part.key];
    out[part.key] = text == null ? 'missing' : text === part.normalText ? 'same' : text.length <= part.key.length + 2 ? 'empty' : 'changed';
  }
  return out;
}

// ── Editor operations (TipTap) ────────────────────────────────────────────────
function locate(editor, parts) {
  const at = {}; // key → { pos, size, labelLen }
  let impressionPos = null;
  let lastEnd = null;
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === 'heading') {
      if (impressionPos == null && Object.keys(at).length && /^\s*(impression|conclusion|opinion|advice)\b/i.test(node.textContent)) impressionPos = pos;
      lastEnd = pos + node.nodeSize;
      return false;
    }
    if (node.type.name === 'paragraph') {
      const raw = node.textContent;
      // "IMPRESSION:" written as a bold line, not a heading, still ends the findings.
      if (impressionPos == null && /^\s*(impression|conclusion|opinion|advice)\s*:?\s*$/i.test(raw)) { impressionPos = pos; lastEnd = pos + node.nodeSize; return false; }
      const i = raw.indexOf(':');
      if (i > 0 && i <= 50) {
        const key = norm(raw.slice(0, i));
        if (parts.some(p => p.key === key) && !at[key]) at[key] = { pos, size: node.nodeSize, labelLen: i + 1 };
      }
      lastEnd = pos + node.nodeSize;
      return false;
    }
    return true;
  });
  return { at, impressionPos, lastEnd };
}

/** Where a missing part belongs: after the nearest earlier part that is on the page, else before Impression, else at the end. */
function insertPosFor(loc, parts, index) {
  for (let i = index - 1; i >= 0; i--) { const a = loc.at[parts[i].key]; if (a) return a.pos + a.size; }
  for (let i = index + 1; i < parts.length; i++) { const a = loc.at[parts[i].key]; if (a) return a.pos; }
  return loc.impressionPos ?? loc.lastEnd ?? null;
}

/** Put the normal wording for a part on the page (replacing whatever was written for it). */
export function writeNormal(editor, parts, index) {
  return writePart(editor, parts, index, parts[index].normalHtml);
}

/** Put a paragraph on the page for a part (replacing whatever was written for it). */
export function writePart(editor, parts, index, html) {
  if (!editor) return false;
  const part = parts[index];
  const loc = locate(editor, parts);
  const here = loc.at[part.key];
  const pos = here ? null : insertPosFor(loc, parts, index);
  const done = here ? editor.chain().insertContentAt({ from: here.pos, to: here.pos + here.size }, html).run()
    : pos == null ? editor.chain().focus('end').insertContent(html).run() : editor.chain().insertContentAt(pos, html).run();
  dropEmptyImpressionHeading(editor);
  return done;
}

/**
 * The impression is written in its own box and printed from there. A bare
 * "IMPRESSION:" heading left at the end of the page, with nothing under it,
 * would print as an empty heading, so it is taken off.
 */
export function dropEmptyImpressionHeading(editor) {
  if (!editor) return false;
  const doc = editor.state.doc;
  const isHeading = (node) => node.isTextblock && /^impression\s*:?$/i.test(node.textContent.replace(/\u00a0/g, ' ').trim());
  // from: where a bare heading starts, while nothing but empty lines has followed it
  let from = null;
  doc.forEach((node, pos) => {
    if (isHeading(node)) from = pos;
    else if (from != null && (node.textContent.trim() || !node.isTextblock)) from = null;
  });
  // never empty the whole page
  if (from == null || from === 0) return false;
  return editor.chain().deleteRange({ from, to: doc.content.size }).run();
}

/**
 * Keep "(Picture N)" at the end of each part in step with the pictures kept for it.
 * refs: { partKey: [picture numbers] }. A part with no picture loses its reference.
 * Only a part made of plain text is touched. Returns how many parts were changed.
 */
export function syncPictureRefs(editor, parts, refs = {}) {
  if (!editor || !parts.length) return 0;
  const loc = locate(editor, parts);
  const edits = [];
  for (const part of parts) {
    const here = loc.at[part.key];
    if (!here) continue;
    const node = editor.state.doc.nodeAt(here.pos);
    if (!node || node.type.name !== 'paragraph') continue;
    let plain = true; node.forEach(ch => { if (!ch.isText) plain = false; });
    if (!plain) continue;
    const text = node.textContent;
    const m = text.match(PICTURE_REF);
    const body = m ? text.slice(0, m.index) : text.replace(/\s+$/, '');
    const want = pictureRefText(refs[part.key] || []);
    const have = m ? m[0].trim() : '';
    if (want === have) continue;
    // A part with nothing written yet gets no reference.
    if (want && body.length <= here.labelLen) continue;
    edits.push({ from: here.pos + 1 + body.length, to: here.pos + 1 + text.length, text: want ? ` ${want}` : '' });
  }
  if (!edits.length) return 0;
  // From the end of the page backwards, so earlier positions stay true.
  let chain = editor.chain();
  for (const e of edits.sort((a, b) => b.from - a.from)) chain = e.text ? chain.insertContentAt({ from: e.from, to: e.to }, e.text) : chain.deleteRange({ from: e.from, to: e.to });
  chain.run();
  return edits.length;
}

/** Open a part for a finding: make sure its line is on the page, then select its wording so typing or dictating replaces it. */
export function startFinding(editor, parts, index) {
  if (!editor) return false;
  const part = parts[index];
  let loc = locate(editor, parts);
  if (!loc.at[part.key]) {
    const html = `<p><strong>${part.name}:</strong> </p>`;
    const pos = insertPosFor(loc, parts, index);
    if (pos == null) editor.chain().focus('end').insertContent(html).run(); else editor.chain().insertContentAt(pos, html).run();
    loc = locate(editor, parts);
  }
  const here = loc.at[part.key];
  if (!here) return false;
  const from = Math.min(here.pos + 1 + here.labelLen + 1, here.pos + here.size - 1);
  const to = here.pos + here.size - 1;
  editor.chain().focus().setTextSelection({ from: Math.min(from, to), to }).scrollIntoView().run();
  return true;
}

/** Put the cursor on a part's line without changing it. */
export function goToPart(editor, parts, index) {
  if (!editor) return false;
  const here = locate(editor, parts).at[parts[index].key];
  if (!here) return false;
  editor.chain().focus().setTextSelection(here.pos + here.size - 1).scrollIntoView().run();
  return true;
}
