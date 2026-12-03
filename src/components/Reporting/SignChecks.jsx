import React from 'react';
import { t } from '../../i18n';
import useEscape from '../../hooks/useEscape';

const TINT = { side: ['#FEF2F2', '#FECACA', '#B91C1C'], urgent: ['#FEF2F2', '#FECACA', '#B91C1C'] };

/** Before the sign step: the slips the report was read for, each one a question the doctor answers. */
export default function SignChecks({ checks, onCorrect, onAdd, onGo, onBack, onSign }) {
  useEscape(onBack);
  const n = checks.length;
  const btn = { minHeight: 44, padding: '0 14px', borderRadius: 10, fontSize: 14, fontWeight: 600, fontFamily: 'inherit', cursor: 'pointer' };
  return (
    <div data-testid="sign-checks" role="dialog" aria-modal="true" aria-label={t('sc.title')} style={{ position: 'fixed', inset: 0, zIndex: 9500, background: 'rgba(17,24,39,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16, fontFamily: "Inter, system-ui, sans-serif", color: '#111827' }}>
      <div style={{ width: 'min(720px, 100%)', maxHeight: '92vh', overflow: 'auto', background: 'white', borderRadius: 18, padding: '20px 22px', display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div>
          <h2 style={{ margin: 0, fontSize: 21 }}>{n === 0 ? t('sc.clear') : n === 1 ? t('sc.one') : t('sc.many', { n })}</h2>
          <div style={{ fontSize: 15, color: '#4B5563', marginTop: 4 }}>{t('sc.hint')}</div>
        </div>
        {checks.map(c => {
          const [bg, line, ink] = TINT[c.kind] || ['#FFF7ED', '#FED7AA', '#C2410C'];
          return (
            <div key={c.id} data-testid="sign-check" data-kind={c.kind} style={{ border: `1px solid ${line}`, background: bg, borderRadius: 14, padding: 14 }}>
              <div style={{ fontSize: 16, fontWeight: 700, color: ink }}>{c.title}</div>
              <div style={{ fontSize: 15, lineHeight: 1.45, marginTop: 2 }}>{c.body}</div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
                {c.fix?.addLine && <button type="button" data-testid="check-add" onClick={() => onAdd(c)} style={{ ...btn, border: 0, background: '#3730A3', color: 'white', fontWeight: 700 }}>{t('sc.add')}</button>}
                <button type="button" data-testid="check-go" onClick={() => onGo(c)} style={{ ...btn, border: '1px solid #D1D5DB', background: 'white', color: '#111827' }}>{t('sc.go')}</button>
                <button type="button" data-testid="check-ok" onClick={() => onCorrect(c)} style={{ ...btn, border: '1px solid #D1D5DB', background: 'white', color: '#111827' }}>{t('sc.correct')}</button>
              </div>
            </div>
          );
        })}
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', borderTop: '1px solid #E5E7EB', paddingTop: 12 }}>
          <button type="button" data-testid="checks-back" onClick={onBack} style={{ ...btn, minHeight: 50, border: '1px solid #D1D5DB', background: 'white', color: '#111827', fontSize: 15 }}>{t('sc.back')}</button>
          <span style={{ flex: 1, fontSize: 14, color: '#4B5563', textAlign: 'right' }}>{n > 0 ? t('sc.answer') : ''}</span>
          <button type="button" data-testid="checks-sign" disabled={n > 0} onClick={onSign}
            style={{ ...btn, minHeight: 50, padding: '0 22px', border: 0, fontSize: 16, fontWeight: 700, background: n > 0 ? '#D1D5DB' : '#166534', color: n > 0 ? '#374151' : 'white', cursor: n > 0 ? 'not-allowed' : 'pointer' }}>{t('sc.sign')}</button>
        </div>
      </div>
    </div>
  );
}
