import React from 'react';
import { t } from '../../i18n';
import { asksOf } from './smartFindings';

const PAD = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', 'del'];
const shown = (label) => label.replace(/\s*\[[^\]]*\]/g, '').trim();

/**
 * The choices for one part: the findings seen most often as large buttons,
 * the one or two things the picked finding has to ask, and the words it wrote.
 */
export default function FindingPicker({ line, group, picked, ans, sentence, impLine, onPick, onAnswer, onOther, onWords, onNext, nextName, hideNext = false }) {
  const finding = picked ? line.findings.find(f => f.label === picked) : null;
  const asks = finding ? asksOf(finding, group, line.name) : [];
  const numbers = asks.filter(a => a.kind === 'number');
  const [active, setActive] = React.useState(null);
  const activeId = numbers.some(n => n.id === active) ? active : numbers[0]?.id;
  const press = (k) => {
    if (!activeId) return;
    const v = String(ans?.[activeId] ?? '');
    onAnswer(activeId, k === 'del' ? v.slice(0, -1) : (v.length < 5 && !(k === '.' && v.includes('.')) ? v + k : v));
  };
  const choice = (on) => ({
    minHeight: 48, padding: '6px 8px', borderRadius: 12, fontSize: 14, fontWeight: 600, fontFamily: 'inherit', cursor: 'pointer', lineHeight: 1.2,
    ...(on ? { background: '#3730A3', color: 'white', border: '2px solid #3730A3' } : { background: 'white', color: '#111827', border: '1px solid #D1D5DB' }),
  });
  const small = { minHeight: 44, padding: '0 14px', borderRadius: 10, fontSize: 14, fontWeight: 600, fontFamily: 'inherit', cursor: 'pointer' };
  return (
    <div data-testid="finding-picker" style={{ border: '2px solid #3730A3', borderRadius: 12, padding: 10, background: 'white', display: 'flex', flexDirection: 'column', gap: 10, flex: 'none' }}>
      <div style={{ fontSize: 13, fontWeight: 600, color: '#4B5563' }}>{t('fp.what')}</div>
      <div role="radiogroup" aria-label={line.name} style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 6 }}>
        {line.findings.map(f => (
          <button key={f.label} type="button" role="radio" aria-checked={picked === f.label} data-testid="finding-choice" onMouseDown={e => e.preventDefault()} onClick={() => onPick(f)} style={choice(picked === f.label)}>{shown(f.label)}</button>
        ))}
        <button type="button" data-testid="finding-other" onMouseDown={e => e.preventDefault()} onClick={onOther} style={{ ...choice(false), border: '1px dashed #9CA3AF', color: '#374151' }}>{t('fp.other')}</button>
      </div>

      {asks.length > 0 && (
        <div data-testid="finding-asks" style={{ background: '#EEF2FF', borderRadius: 12, padding: 10, display: 'flex', flexDirection: 'column', gap: 10 }}>
          {asks.map(a => a.kind === 'number' ? (
            <label key={a.id} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 15, fontWeight: 700 }}>
              <span style={{ flex: 1 }}>{t('fp.howBig')}</span>
              <input data-testid={`ask-${a.id}`} inputMode="decimal" value={ans?.[a.id] ?? ''} onFocus={() => setActive(a.id)}
                onChange={e => onAnswer(a.id, e.target.value.replace(/[^0-9.]/g, '').slice(0, 5))}
                style={{ width: 84, minHeight: 48, boxSizing: 'border-box', borderRadius: 10, border: `2px solid ${activeId === a.id ? '#3730A3' : '#C7D2FE'}`, fontSize: 24, fontWeight: 700, textAlign: 'right', padding: '0 10px', fontFamily: 'inherit', fontVariantNumeric: 'tabular-nums' }} />
              <span style={{ fontSize: 16, fontWeight: 600, color: '#374151', minWidth: 28 }}>{a.unit}</span>
            </label>
          ) : a.kind === 'side' ? (
            <div key={a.id} role="radiogroup" aria-label={t('fp.whichSide')} style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
              <span style={{ fontSize: 15, fontWeight: 700, flex: '1 1 100%' }}>{t('fp.whichSide')}</span>
              {[['R', t('fp.right')], ['L', t('fp.left')], ...(a.both ? [['B', t('fp.both')]] : [])].map(([id, label]) => (
                <button key={id} type="button" role="radio" aria-checked={ans?.side === id} data-testid={`ask-side-${id}`} onMouseDown={e => e.preventDefault()} onClick={() => onAnswer('side', id)}
                  style={{ ...choice(ans?.side === id), flex: 1, minHeight: 48, fontSize: 15, fontWeight: 700 }}>{label}</button>
              ))}
            </div>
          ) : (
            <div key={a.id} role="radiogroup" aria-label={t('fp.which')} style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
              <span style={{ fontSize: 15, fontWeight: 700, flex: '1 1 100%' }}>{t('fp.which')}</span>
              {a.options.map(o => (
                <button key={o} type="button" role="radio" aria-checked={ans?.[a.id] === o} data-testid="ask-option" onMouseDown={e => e.preventDefault()} onClick={() => onAnswer(a.id, o)}
                  style={{ ...choice(ans?.[a.id] === o), flex: '1 1 auto', minHeight: 44 }}>{o}</button>
              ))}
            </div>
          ))}
          {numbers.length > 0 && (
            <div aria-label={t('fp.pad')} data-testid="finding-pad" style={{ display: 'grid', gridTemplateColumns: 'repeat(6, minmax(0, 1fr))', gap: 6 }}>
              {PAD.map(k => (
                <button key={k} type="button" aria-label={k === 'del' ? t('fp.del') : k} onMouseDown={e => e.preventDefault()} onClick={() => press(k)}
                  style={{ minHeight: 44, borderRadius: 10, border: '1px solid #C7D2FE', background: 'white', fontSize: 18, fontWeight: 600, fontFamily: 'inherit', cursor: 'pointer', color: '#111827' }}>{k === 'del' ? '←' : k}</button>
              ))}
            </div>
          )}
        </div>
      )}

      {finding && (
        <div data-testid="finding-written" style={{ border: '1px solid #E5E7EB', borderRadius: 12, padding: 10, display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: '#4B5563' }}>{t('fp.written')}</div>
          <div style={{ fontSize: 15, lineHeight: 1.45 }}>{sentence}</div>
          {impLine ? <div style={{ fontSize: 14, color: '#1E3A8A' }}><b>{t('fp.added')}</b> {impLine}</div> : null}
        </div>
      )}

      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        {finding && <button type="button" data-testid="finding-words" onMouseDown={e => e.preventDefault()} onClick={onWords} style={{ ...small, border: '1px solid #D1D5DB', background: 'white', color: '#111827' }}>{t('fp.words')}</button>}
        {!hideNext && <button type="button" data-testid="finding-next" onMouseDown={e => e.preventDefault()} onClick={onNext} style={{ ...small, flex: 1, border: 0, background: '#3730A3', color: 'white', fontWeight: 700 }}>{nextName ? t('fp.next', { name: nextName }) : t('fp.done')}</button>}
      </div>
    </div>
  );
}
