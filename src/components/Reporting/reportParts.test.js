// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { partsFromHtml, partsFor, readParts } from './reportParts';

const LAYOUT = '<h2>Technique</h2><p>Plain and contrast study.</p><h2>Findings</h2>'
  + '<p><strong>Liver:</strong> Normal in size.</p><p><strong>Spleen:</strong> Normal.</p><p><strong>Kidneys:</strong> Both normal.</p>'
  + '<p>A line with no label.</p><h2>Impression</h2><p><strong>Summary:</strong> Normal study.</p>';

describe('report parts', () => {
  it('reads bold-label findings paragraphs and stops at the impression', () => {
    expect(partsFromHtml(LAYOUT).map(p => p.name)).toEqual(['Liver', 'Spleen', 'Kidneys']);
  });

  it('uses the centre template when it is written part by part', () => {
    const r = partsFor({ templateHtml: LAYOUT, modality: 'CT', studyName: 'CT Abdomen' });
    expect(r.source).toBe('template');
    expect(r.parts).toHaveLength(3);
  });

  it('falls back to the built-in entry that fits the study, and to nothing when none fits', () => {
    expect(partsFor({ templateHtml: '<p>Prose only.</p>', modality: 'CT', studyName: 'CT Brain plain' }).label).toBe('CT Head');
    expect(partsFor({ templateHtml: '', modality: 'MRI', studyName: 'MRI Ankle' }).parts).toEqual([]);
    expect(partsFor({ templateHtml: '', modality: 'ECG', studyName: 'ECG' }).parts).toEqual([]);
  });

  it('tells normal wording from a finding, an empty line and a missing part', () => {
    const parts = partsFromHtml(LAYOUT);
    const page = '<p><strong>Liver:</strong>  Normal in size.</p><p><strong>Spleen:</strong> Enlarged, 15 cm.</p><p><strong>Kidneys:</strong> </p>';
    expect(readParts(page, parts)).toEqual({ liver: 'same', spleen: 'changed', kidneys: 'empty' });
    expect(readParts('<p>Nothing here.</p>', parts)).toEqual({ liver: 'missing', spleen: 'missing', kidneys: 'missing' });
  });
});
