import { describe, it, expect } from 'vitest';
import { matchTemplate, lineFor, asksOf, sentenceFor, impressionFor, updateImpression, normalHtml, ALL_TEMPLATES } from './smartFindings';
import { runChecks } from './reportChecks';

describe('built-in scans', () => {
  it('has 75 scans, each with parts and its own id', () => {
    expect(ALL_TEMPLATES.length).toBe(75);
    expect(ALL_TEMPLATES.every(t => t.lines.length >= 2 && t.id && t.normalImpression)).toBe(true);
    expect(new Set(ALL_TEMPLATES.map(t => t.id)).size).toBe(ALL_TEMPLATES.length);
  });
  it('a different examination does not borrow a plain scan', () => {
    expect(matchTemplate({ modality: 'CT', studyName: 'CT Angiography Brain' })).toBe(null);
    expect(matchTemplate({ modality: 'MRI', studyName: 'MR Angiography Brain' })).toBe(null);
    expect(matchTemplate({ modality: 'MRI', studyName: 'MRI Whole Spine' })).toBe(null);
    expect(matchTemplate({ modality: 'US', studyName: 'USG Guided FNAC Thyroid' })).toBe(null);
    expect(matchTemplate({ modality: 'US', studyName: 'USG Whole Abdomen', sex: 'M' }).id).toBe('usg-abdomen-m');
  });
  it('finds the scans added from shared parts', () => {
    const id = (modality, studyName, sex) => matchTemplate({ modality, studyName, sex })?.id;
    expect(id('XRAY', 'X-Ray Elbow AP/Lat')).toBe('xray-elbow');
    expect(id('XRAY', 'X-Ray Heel')).toBe('xray-ankle-foot');
    expect(id('XRAY', 'HSG', 'F')).toBe('xray-hsg');
    expect(id('US', 'Follicular Study', 'F')).toBe('usg-follicular');
    expect(id('US', 'Renal Doppler')).toBe('usg-doppler-renal');
    expect(id('US', 'USG Upper Abdomen', 'F')).toBe('usg-abdomen-f');
    expect(id('US', 'USG Lower Abdomen', 'M')).toBe('usg-pelvis-m');
    expect(id('CT', 'CT Cervical Spine')).toBe('ct-c-spine');
    expect(id('MRI', 'MRCP')).toBe('mri-mrcp');
    expect(id('MRI', 'MRI Both Hips')).toBe('mri-hip');
  });
  it('a side asked only by the impression is written on the page too', () => {
    const t = matchTemplate({ modality: 'MRI', studyName: 'MRI Hip' });
    const f = lineFor(t, 'Labrum').findings[0];
    expect(asksOf(f, 'MRI', 'Labrum')).toEqual([{ id: 'side', kind: 'side', both: false }]);
    expect(sentenceFor(f, { side: 'L' }, 'MRI', 'Labrum')).toBe('Left labral tear.');
    expect(impressionFor(f, { side: 'L' })).toBe('Left acetabular labral tear.');
  });
  it('picks the scan by name, modality and sex', () => {
    expect(matchTemplate({ modality: 'US', studyName: 'USG Whole Abdomen', sex: 'Female' }).id).toBe('usg-abdomen-f');
    expect(matchTemplate({ modality: 'US', studyName: 'USG Whole Abdomen', sex: 'M' }).id).toBe('usg-abdomen-m');
    expect(matchTemplate({ modality: 'XRAY', studyName: 'X-Ray Chest PA' }).id).toBe('xray-chest-pa');
    expect(matchTemplate({ modality: 'CT', studyName: 'CT Brain Plain' }).id).toBe('ct-head-plain');
    expect(matchTemplate({ modality: 'CT', studyName: 'HRCT Thorax' }).id).toBe('ct-chest');
    expect(matchTemplate({ modality: 'MRI', studyName: 'MRI Lumbar Spine' }).id).toBe('mri-ls-spine');
    expect(matchTemplate({ modality: 'US', studyName: 'USG KUB', sex: 'M' }).id).toBe('usg-kub-m');
    expect(matchTemplate({ modality: 'CT', studyName: 'Something unknown' })).toBe(null);
  });
  it('a normal page leaves no boxes for organ sizes', () => {
    const html = normalHtml(matchTemplate({ modality: 'US', studyName: 'USG Whole Abdomen', sex: 'F' }));
    expect(html).toContain('<strong>Gall bladder:</strong>');
    expect(html).not.toMatch(/Spleen[^<]*\[/);
    expect(html).not.toMatch(/Right \[cm\]/);
  });
});

describe('a picked finding', () => {
  const tpl = matchTemplate({ modality: 'US', studyName: 'USG Whole Abdomen', sex: 'F' });
  const gb = lineFor(tpl, 'Gall bladder');
  const stone = gb.findings.find(f => f.label.startsWith('Single calculus'));
  it('asks only for the size', () => {
    expect(asksOf(stone, 'USG', 'Gall bladder')).toEqual([{ id: 'mm', kind: 'number', unit: 'mm' }]);
  });
  it('writes the sentence and the impression line', () => {
    expect(sentenceFor(stone, { mm: '12' }, 'USG', 'Gall bladder')).toBe('Gall bladder shows a single calculus measuring 12 mm. The wall is normal.');
    expect(sentenceFor(stone, {}, 'USG', 'Gall bladder')).toContain('measuring [ ] mm');
    expect(impressionFor(stone, { mm: '12' })).toBe('Cholelithiasis.');
  });
  it('asks for a side and fills it in both places', () => {
    const ov = lineFor(tpl, 'Ovaries');
    const cyst = ov.findings.find(f => f.label.startsWith('Simple cyst'));
    expect(asksOf(cyst, 'USG', ov.name).map(a => a.kind).sort()).toEqual(['number', 'side']);
    expect(sentenceFor(cyst, { side: 'R', mm: '32' }, 'USG', ov.name)).toBe('Right ovary shows a simple cyst measuring 32 mm.');
    expect(impressionFor(cyst, { side: 'R', mm: '32' })).toBe('Simple right ovarian cyst (32 mm); follow-up after next cycle.');
  });
  it('a finding without a written sentence uses the name on its button', () => {
    const t2 = matchTemplate({ modality: 'MRI', studyName: 'MRI Knee' });
    const men = lineFor(t2, 'Menisci');
    expect(sentenceFor(men.findings[0], {}, 'MRI', 'Menisci')).toBe('Medial tear.');
  });
  it('finds a part written as one word', () => {
    expect(lineFor(tpl, 'Gallbladder').name).toBe('Gall bladder');
    expect(lineFor(tpl, 'Both kidneys').name).toBe('Kidneys');
    expect(lineFor(tpl, 'Skull')).toBe(null);
  });
});

describe('the impression builds itself', () => {
  const tpl = matchTemplate({ modality: 'US', studyName: 'USG Whole Abdomen', sex: 'F' });
  const gb = lineFor(tpl, 'Gall bladder');
  it('adds a line, swaps it when the finding changes, removes it on normal', () => {
    let imp = updateImpression('', gb, 'Cholelithiasis.', tpl);
    expect(imp).toBe('Cholelithiasis.');
    imp = updateImpression(`Grade I fatty liver.\n${imp}\nTyped by the doctor.`, gb, 'Biliary sludge.', tpl);
    expect(imp).toBe('Grade I fatty liver.\nTyped by the doctor.\nBiliary sludge.');
    expect(updateImpression(imp, gb, '', tpl)).toBe('Grade I fatty liver.\nTyped by the doctor.');
  });
  it('takes the all-normal line out once something abnormal is added', () => {
    expect(updateImpression(tpl.normalImpression, gb, 'Cholelithiasis.', tpl)).toBe('Cholelithiasis.');
  });
  it('recognises a line with a size in it', () => {
    const polyp = gb.findings.find(f => f.label.startsWith('Polyp'));
    const first = impressionFor(polyp, { mm: '6' });
    expect(updateImpression(first, gb, impressionFor(polyp, { mm: '8' }), tpl)).toBe(impressionFor(polyp, { mm: '8' }));
  });
});

describe('checks before signing', () => {
  const ids = (x) => runChecks(x).map(c => c.kind);
  it('a clean report has nothing to ask', () => {
    expect(ids({ findingsHtml: '<p><strong>Liver:</strong> Liver is normal.</p><p><strong>Kidneys:</strong> Right kidney shows a calculus measuring 6 mm. Left kidney is normal.</p>', impression: 'Right renal calculus (6 mm), non-obstructing.', sex: 'F', abnormalParts: ['Kidneys'] })).toEqual([]);
  });
  it('left against right', () => {
    expect(ids({ findingsHtml: '<p><strong>Kidneys:</strong> Right kidney shows a calculus measuring 6 mm. Left kidney is normal.</p>', impression: 'Left renal calculus.' })).toEqual(['side']);
  });
  it('an organ that does not fit the patient', () => {
    expect(ids({ findingsHtml: '<p>Prostate is normal in size.</p>', impression: 'Normal study.', sex: 'F' })).toEqual(['sex']);
    expect(ids({ findingsHtml: '<p>Both ureters are not dilated. Prostate is normal.</p>', impression: 'Normal study.', sex: 'M' })).toEqual([]);
  });
  it('a number larger than any organ', () => {
    const c = runChecks({ findingsHtml: '<p>Right kidney measures 95 cm.</p>', impression: 'Normal.' });
    expect(c.map(x => x.kind)).toEqual(['number']);
    expect(c[0].body).toContain('9.5 cm');
  });
  it('a finding the impression leaves out', () => {
    const c = runChecks({ findingsHtml: '<p><strong>Gall bladder:</strong> Sludge.</p>', impression: 'Grade I fatty liver.', abnormalParts: ['Gall bladder'], expected: ['Biliary sludge.'] });
    expect(c[0].kind).toBe('missing');
    expect(c[0].fix.addLine).toBe('Biliary sludge.');
    expect(ids({ findingsHtml: '<p><strong>Gall bladder:</strong> Sludge.</p>', impression: 'Normal ultrasound of the abdomen.', abnormalParts: ['Gall bladder'] })).toEqual(['missing']);
  });
  it('something urgent, but not when it is ruled out', () => {
    expect(ids({ findingsHtml: '<p>Free gas is seen under the diaphragm.</p>', impression: 'Pneumoperitoneum.' })).toEqual(['urgent']);
    expect(ids({ findingsHtml: '<p>No pneumothorax.</p>', impression: 'Normal chest radiograph.' })).toEqual([]);
  });
  it('an empty impression, also when every part is normal', () => {
    const c = runChecks({ findingsHtml: '<p><strong>Liver:</strong> Normal.</p>', impression: '  ' });
    expect(c.map(x => x.id)).toEqual(['imp:empty']);
    expect(c[0].where).toBe('impression');
    // with a finding the older check already says the impression is empty, so it is not raised twice
    expect(runChecks({ findingsHtml: '<p><strong>Liver:</strong> Enlarged.</p>', impression: '', abnormalParts: ['Liver'] }).map(x => x.id)).toEqual(['imp:normal']);
  });
});
