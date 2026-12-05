/**
 * Checks before signing.
 *
 * Plain rules that read the report for the slips made most often: the wrong
 * side, an organ that does not fit the patient, a number that cannot be right,
 * a finding left out of the impression. Each one is a question for the doctor,
 * who can always answer "it is correct". Nothing here uses AI or the server.
 */

const text = (html) => String(html || '')
  .replace(/<\/(p|li|div|h\d|tr)>/gi, '\n').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ' ')
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/[ \t]+/g, ' ');
const sentences = (s) => String(s || '').split(/(?<=[.;:!?])\s+|\n+/).map(x => x.trim()).filter(Boolean);

// Organs that come in pairs, with the words that mean the same organ.
const PAIRED = [
  ['kidney', /kidney|renal|nephro|pelvicalyceal/i],
  ['ureter', /ureter|vuj/i],
  ['ovary', /ovar|adnex/i],
  ['breast', /breast|mammar/i],
  ['testis', /test[ie]s|testic|epididym|hydrocele|varicocele/i],
  ['lung', /lung|pulmon|pneumothorax|consolidation|costophrenic|pleural/i],
  ['hip', /\bhip|femoral head/i],
  ['knee', /knee|menisc/i],
  ['shoulder', /shoulder|supraspinatus/i],
];
const sidesIn = (s) => {
  const out = new Set();
  if (/\b(bilateral|both)\b/i.test(s)) { out.add('R'); out.add('L'); }
  if (/\bright\b|\brt\b/i.test(s)) out.add('R');
  if (/\bleft\b|\blt\b/i.test(s)) out.add('L');
  return out;
};
function sidesByOrgan(body, skipNormal = false) {
  const map = {};
  for (const s of sentences(body)) {
    // "Left kidney is normal" names a side without putting a finding there.
    if (skipNormal && /\b(is|are|appears?) normal\b|unremarkable/i.test(s)) continue;
    const sides = sidesIn(s);
    if (!sides.size) continue;
    for (const [organ, re] of PAIRED) if (re.test(s)) { map[organ] = map[organ] || new Set(); sides.forEach(x => map[organ].add(x)); }
  }
  return map;
}
const word = (x) => (x === 'R' ? 'right' : 'left');

const MALE_ONLY = /\b(prostat\w*|test[ie]s|testic\w*|scrot\w*|seminal vesicles?|epididym\w*)\b/i;
const FEMALE_ONLY = /\b(uter\w*|ovar\w*|endometri\w*|cervix|adnex\w*|gestation\w*|fetus|foetus|fetal|placenta\w*|pregnan\w*)\b/i;

const URGENT = [
  /torsion/i, /ectopic/i, /pneumoperitoneum|free gas/i, /pneumothorax/i, /(sub|extra)dural/i, /intra(parenchymal|ventricular|cranial) (bleed|haemorrhage|hemorrhage)/i,
  /subarachnoid/i, /pulmonary embol/i, /dissection/i, /absent (fetal )?cardiac activity/i, /abruption/i, /perforation/i, /acute infarct/i,
];
const NEGATED = /\b(no|not|without|negative for|free of|rule out|excluded?)\b/i;
const SAYS_NORMAL = /^(normal\b|no (significant|acute|sonographic|mammographic|obvious)? ?(abnormalit|abnormal))/i;

/**
 * @param findingsHtml the report page
 * @param impression   the impression box
 * @param sex          'M' | 'F' | null
 * @param abnormalParts names of parts written with a finding
 * @param expected     impression lines that picked findings asked for
 * @returns a list of { id, kind, title, body, fix?, where }
 */
export function runChecks({ findingsHtml = '', impression = '', sex = null, abnormalParts = [], expected = [] } = {}) {
  const body = text(findingsHtml);
  const imp = String(impression || '');
  const out = [];

  // 1. Left or right
  const inBody = sidesByOrgan(body, true);
  const inImp = sidesByOrgan(imp);
  for (const organ of Object.keys(inImp)) {
    const a = inBody[organ];
    if (!a || !a.size) continue;
    const odd = [...inImp[organ]].filter(x => !a.has(x));
    if (odd.length) {
      out.push({ id: `side:${organ}`, kind: 'side', title: 'Left or right?', where: 'impression',
        body: `The findings mention the ${[...a].map(word).join(' and ')} ${organ}. The impression mentions the ${odd.map(word).join(' and ')} ${organ}.` });
    }
  }

  // 2. Does the organ fit the patient
  const all = `${body}\n${imp}`;
  const wrong = sex === 'F' ? all.match(MALE_ONLY) : sex === 'M' ? all.match(FEMALE_ONLY) : null;
  if (wrong) {
    out.push({ id: `sex:${wrong[0].toLowerCase()}`, kind: 'sex', title: 'Does this fit the patient?', where: 'findings',
      body: `The report mentions "${wrong[0]}", and the patient is recorded as ${sex === 'F' ? 'a woman' : 'a man'}.` });
  }

  // 3. A number that cannot be right
  for (const m of all.matchAll(/(\d+(?:\.\d+)?)\s*(cm|mm)\b/gi)) {
    const v = parseFloat(m[1]);
    const unit = m[2].toLowerCase();
    if ((unit === 'cm' && v > 40) || (unit === 'mm' && v > 400)) {
      const better = unit === 'cm' ? `${v / 10} cm` : `${v / 10} mm`;
      out.push({ id: `num:${m[0]}`, kind: 'number', title: 'Is this number right?', where: 'findings',
        body: `The report says ${v} ${unit}. That is larger than any organ. Did you mean ${better}?` });
      break;
    }
  }

  // 4. Empty boxes in the impression (the page counts its own)
  if (/\[[^\]]{0,80}\]|_{3,}/.test(imp)) {
    out.push({ id: 'blank:impression', kind: 'blank', title: 'Something is not filled in', where: 'impression', body: 'The impression still has an empty box.' });
  }

  // 5. A finding the impression does not mention
  const missing = expected.filter(line => line && !imp.toLowerCase().includes(String(line).toLowerCase().replace(/[.;]\s*$/, '')));
  if (missing.length) {
    out.push({ id: `imp:${missing[0]}`, kind: 'missing', title: 'Missing from the impression', where: 'impression', fix: { addLine: missing[0] },
      body: `You picked a finding that adds "${missing[0]}" but the impression does not say it.` });
  } else if (abnormalParts.length && (!imp.trim() || SAYS_NORMAL.test(imp.trim()))) {
    out.push({ id: 'imp:normal', kind: 'missing', title: 'Impression says normal', where: 'impression',
      body: `${abnormalParts.slice(0, 3).join(', ')} ${abnormalParts.length === 1 ? 'has' : 'have'} a finding, but the impression ${imp.trim() ? 'reads as normal' : 'is empty'}.` });  } else if (!imp.trim()) {
    // Every report needs its one-line answer, also when every part is normal.
    out.push({ id: 'imp:empty', kind: 'missing', title: 'The impression is empty', where: 'impression',
      body: 'The referring doctor reads the impression first. Write one line, or press "Write it from my findings".' });
  }

  // 6. Something the referring doctor should hear about now
  const urgent = sentences(all).find(s => URGENT.some(re => re.test(s)) && !NEGATED.test(s));
  if (urgent) {
    out.push({ id: 'urgent', kind: 'urgent', title: 'This may be urgent', where: 'findings',
      body: `"${urgent.slice(0, 140)}" Please make sure the referring doctor is told now, not only by the printed report.` });
  }
  return out;
}
