import BASE from './smartTemplates.json';
import EXTRA from './smartExtra';
import SENTENCES from './smartSentences';

/**
 * Findings the doctor can pick.
 *
 * Each scan is a list of parts; each part has its normal sentence and the
 * findings seen most often. A finding knows the words it writes on the page,
 * the line it adds to the impression, and the few things it has to ask
 * (a size, a side, a grade). Nothing here talks to the server.
 */

// Other names centres use for a built-in scan.
const MORE_NAMES = {
  'usg-abdomen-f': ['USG Upper Abdomen'],
  'usg-neck-nodes': ['USG Parotid', 'USG Salivary Glands', 'USG Submandibular'],
  'xray-ankle-foot': ['X-Ray Heel', 'X-Ray Calcaneum'],
  'xray-wrist-hand': ['X-Ray Wrist Joint'],
};
const pick = (id, names) => BASE.find(t => t.id === id).lines.filter(l => names.includes(l.name));
const TEMPLATES = [
  ...BASE.map(t => (MORE_NAMES[t.id] ? { ...t, services: [...t.services, ...MORE_NAMES[t.id]] } : t)),
  { id: 'usg-pelvis-m', group: 'USG', title: 'USG pelvis — male', services: ['USG Pelvis', 'USG Lower Abdomen'], sex: 'M', normalImpression: 'Normal pelvic ultrasound.', lines: pick('usg-abdomen-m', ['Urinary bladder', 'Prostate', 'Free fluid']) },
  ...EXTRA,
];

const GROUP_OF = { US: 'USG', USG: 'USG', ULTRASOUND: 'USG', XRAY: 'XRAY', 'X-RAY': 'XRAY', CR: 'XRAY', DX: 'XRAY', DR: 'XRAY', CT: 'CT', MRI: 'MRI', MR: 'MRI', MG: 'MG', MAMMO: 'MG', MAMMOGRAPHY: 'MG', DEXA: 'DEXA', BMD: 'DEXA' };
const STOP = new Set(['usg', 'us', 'ultrasound', 'sonography', 'x', 'ray', 'xray', 'ct', 'cect', 'ncct', 'mri', 'mr', 'of', 'the', 'and', 'with', 'without', 'scan', 'plain', 'contrast', 'both', 'study', 'ap', 'pa', 'lateral', 'view', 'views']);
const SAME = { brain: 'head', thorax: 'chest', lung: 'chest', lumbar: 'ls', lumbosacral: 'ls', abd: 'abdomen', abdominal: 'abdomen', pelvic: 'pelvis', obs: 'obstetric', pregnancy: 'obstetric', antenatal: 'obstetric', transvaginal: 'tvs', knees: 'knee', hips: 'hip', breasts: 'breast', testes: 'scrotum', mammogram: 'mammography', spinal: 'spine', dorsal: 'thoracic', paranasal: 'pns', sinuses: 'pns', cspine: 'cervical' };
// A study with one of these words is a different examination: it only fits a scan that names it too.
const SPECIAL = new Set(['angiography', 'angiogram', 'angio', 'venography', 'venogram', 'urography', 'enterography', 'enteroclysis', 'doppler', 'guided', 'fnac', 'biopsy', 'perfusion', 'arthrogram', 'arthrography', 'fistulogram', 'spectroscopy', 'coronary', 'aortogram', 'tractography', 'elastography', 'cisternography', 'myelography', 'whole', 'screening']);
const WHOLE_OK = new Set(['abdomen']);
const wordsOf = (s) => [...new Set(String(s || '').toLowerCase().split(/[^a-z0-9]+/).filter(w => w && !STOP.has(w)).map(w => SAME[w] || w))];

function groupFor(modality, studyName) {
  const m = GROUP_OF[String(modality || '').toUpperCase().trim()];
  if (m) return m;
  const s = ` ${String(studyName || '').toLowerCase()} `;
  if (/\b(usg|ultrasound|sonograph|doppler|tvs)\b/.test(s)) return 'USG';
  if (/x[\s-]?ray|\bcxr\b/.test(s)) return 'XRAY';
  if (/\b(mri|mr)\b/.test(s)) return 'MRI';
  if (/\b(ct|cect|ncct|hrct)\b/.test(s)) return 'CT';
  if (/mammo/.test(s)) return 'MG';
  if (/dexa|bone density/.test(s)) return 'DEXA';
  return null;
}

export const sexOf = (v) => { const s = String(v || '').trim().toUpperCase(); return s.startsWith('F') ? 'F' : s.startsWith('M') ? 'M' : null; };

/** The built-in scan that fits this study, or null. */
export function matchTemplate({ modality, studyName, sex }) {
  const group = groupFor(modality, studyName);
  const want = wordsOf(studyName);
  if (!group || !want.length) return null;
  const sx = sexOf(sex);
  let best = null;
  for (const tpl of TEMPLATES) {
    if (tpl.group !== group) continue;
    if (tpl.sex && sx && tpl.sex !== sx) continue;
    for (const name of [...(tpl.services || []), tpl.title]) {
      const have = wordsOf(name);
      if (!have.length) continue;
      const hit = have.filter(w => want.includes(w)).length;
      // Every word of the service is in the study name, or the other way round.
      if (hit !== have.length && hit !== want.length) continue;
      // "CT angiography brain" is not a plain CT head; "whole spine" is not one region.
      if (want.some(w => SPECIAL.has(w) && !have.includes(w) && !(w === 'whole' && want.some(x => WHOLE_OK.has(x))))) continue;
      const score = hit * 10 - Math.abs(have.length - want.length) + (tpl.sex && sx ? 1 : 0);
      if (hit > 0 && (!best || score > best.score)) best = { tpl, score };
    }
  }
  return best ? best.tpl : null;
}

const canon = (s) => String(s || '').toLowerCase().replace(/gallbladder/g, 'gall bladder').replace(/\bboth\b|\bthe\b/g, ' ').replace(/[^a-z0-9/ ]+/g, ' ').replace(/\s+/g, ' ').trim();
const keysOfLine = (name) => { const c = canon(name); return [...new Set([c, ...c.split('/').map(x => x.trim())].filter(Boolean))]; };

/** The part of a built-in scan that goes with a part name on the page. */
export function lineFor(template, partName) {
  if (!template) return null;
  const want = keysOfLine(partName);
  const fits = (line) => keysOfLine(line.name).some(k => want.includes(k));
  const own = template.lines.find(fits);
  if (own) return own;
  for (const tpl of TEMPLATES) {
    if (tpl.group !== template.group || tpl === template) continue;
    const other = tpl.lines.find(fits);
    if (other) return other;
  }
  return null;
}

// A normal line should not leave boxes to fill: sizes in brackets are optional.
const tidyNormal = (s) => String(s || '')
  .replace(/\s*\(\[[^\]]*\]\)/g, '')
  .replace(/\s*(Right|Left) \[[^\]]*\], (right|left) \[[^\]]*\]\./g, '')
  .replace(/\s{2,}/g, ' ').trim();
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** The scan written part by part, every part normal: what goes on an empty page. */
export function normalHtml(template) {
  return template.lines.map(l => `<p><strong>${esc(l.name)}:</strong> ${esc(tidyNormal(l.normal))}</p>`).join('');
}

// ── What a finding has to ask ────────────────────────────────────────────────
const UNITS = ['mm', 'cm', 'ml', 'cc', 'HU'];
const SIDE_TOKEN = /^(r\/l|right\/left(\/bilateral)?|side)$/i;
const ZONES = ['upper', 'mid', 'lower'];

/** Sizes, a side, or a choice this finding needs before its sentence is complete. */
export function asksOf(finding, group, lineName) {
  const own = SENTENCES[`${group}|${lineName}|${finding.label}`] || '';
  const tokens = [...`${finding.label} ${finding.imp} ${own}`.matchAll(/\[([^\]]*)\]/g)].map(m => m[1].trim());
  const asks = [];
  const has = (id) => asks.some(a => a.id === id);
  for (const tok of tokens) {
    if (UNITS.includes(tok)) { if (!has(tok)) asks.push({ id: tok, kind: 'number', unit: tok }); continue; }
    if (SIDE_TOKEN.test(tok)) {
      const both = /bilateral/i.test(tok);
      const a = asks.find(x => x.kind === 'side');
      if (a) { if (both) a.both = true; } else asks.push({ id: 'side', kind: 'side', both });
      continue;
    }
    if (tok === 'zone') { if (!has('zone')) asks.push({ id: 'zone', kind: 'option', options: ZONES }); continue; }
    if (tok.includes('/') && tok.length <= 60) { if (!has(tok)) asks.push({ id: tok, kind: 'option', options: tok.split('/').map(x => x.trim()) }); }
  }
  return asks;
}

const sideWord = (side, capital, both = 'bilateral') => {
  const w = side === 'R' ? 'right' : side === 'L' ? 'left' : side === 'B' ? both : '';
  return w && capital ? w[0].toUpperCase() + w.slice(1) : w;
};
const lowerFirst = (s) => (s.length > 1 && /[A-Z]/.test(s[0]) && /[a-z]/.test(s[1]) ? s[0].toLowerCase() + s.slice(1) : s);

function fill(text, ans = {}) {
  return String(text || '').replace(/\(?\[([^\]]*)\]\)?/g, (whole, raw) => {
    const tok = raw.trim();
    const wrap = (v) => (whole.startsWith('(') && whole.endsWith(')') ? `(${v})` : v);
    if (UNITS.includes(tok)) {
      const v = String(ans[tok] ?? '').trim();
      // In brackets the unit is part of the box: "([mm])" becomes "(12 mm)".
      if (whole.startsWith('(')) return v ? `(${v} ${tok})` : '([ ])';
      return v || '[ ]';
    }
    if (SIDE_TOKEN.test(tok)) {
      const w = sideWord(ans.side, /^[RS]/.test(tok));
      return w ? wrap(w) : wrap('[ ]');
    }
    if (tok === 'zone') return ans.zone ? wrap(ans.zone) : wrap('[ ]');
    if (tok.includes('/') && ans[tok]) return wrap(ans[tok]);
    return whole;
  });
}

/** The words a picked finding writes on the page for its part. */
export function sentenceFor(finding, ans, group, lineName) {
  const own = SENTENCES[`${group}|${lineName}|${finding.label}`];
  if (own) return fill(own, ans);
  // No hand-written sentence yet: the name on the button, with its values.
  let s = finding.label;
  const hasSide = /\[(R\/L|side)\]/i.test(s) || /\[right\/left(\/bilateral)?\]/i.test(finding.imp);
  s = s.replace(/\s*\[(R\/L|side)\]/gi, '');
  s = s.replace(/\s*\[(mm|cm|ml|cc|HU)\]/g, (m, u) => `, ${String(ans?.[u] ?? '').trim() || '[ ]'} ${u}`);
  s = s.replace(/\s*\[zone\]/g, () => `, ${ans?.zone || '[ ]'} zone`).replace(/\s*\[territory\]/g, ', [ ] territory');
  if (hasSide) s = `${sideWord(ans?.side, true) || '[ ]'} ${lowerFirst(s)}`;
  return /[.!?]$/.test(s) ? s : `${s}.`;
}

/** The line a picked finding adds to the impression ('' when it adds none). */
export const impressionFor = (finding, ans) => fill(finding.imp, ans).replace(/—/g, ';').replace(/\s+;/g, ';');

/** The paragraph for a part with a picked finding. */
export const findingHtml = (lineName, sentence) => `<p><strong>${esc(lineName)}:</strong> ${esc(sentence)}</p>`;

const rx = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function matcherOf(text) {
  const body = rx(String(text).replace(/—/g, ';').replace(/\s+;/g, ';').replace(/\(?\[[^\]]*\]\)?/g, 'TOKENBOX')).replace(/TOKENBOX/g, '.+?').replace(/\s+/g, '\\s+');
  return new RegExp(`^\\s*(?:\\d+[.)]\\s*)?${body}\\s*$`, 'i');
}

/**
 * The impression after a part changes: lines this part wrote before are taken
 * out, the new line goes in, and "all normal" wording leaves once something
 * abnormal is there. Lines the doctor typed are never touched.
 */
export function updateImpression(current, line, addText, template) {
  const mine = (line?.findings || []).filter(f => f.imp).map(f => matcherOf(f.imp));
  const normals = [template?.normalImpression, 'No significant abnormality detected.'].filter(Boolean).map(matcherOf);
  let lines = String(current || '').split('\n').map(l => l.trim()).filter(Boolean).filter(l => !mine.some(m => m.test(l)));
  const add = String(addText || '').trim();
  if (add) {
    lines = lines.filter(l => !normals.some(m => m.test(l)));
    if (!lines.some(l => l.toLowerCase() === add.toLowerCase())) lines.push(add);
  }
  return lines.join('\n');
}

export const ALL_TEMPLATES = TEMPLATES;
