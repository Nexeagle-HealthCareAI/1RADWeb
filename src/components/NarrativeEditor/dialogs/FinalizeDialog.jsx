import React, { useState, useRef, useEffect } from 'react';

const OVL = {
  position: 'fixed', inset: 0,
  background: 'rgba(0,0,0,0.45)',
  zIndex: 1000,
  display: 'flex', alignItems: 'center', justifyContent: 'center',
  fontFamily: '"Segoe UI", system-ui, sans-serif',
};

const BOX = {
  background: '#fff',
  borderRadius: '8px',
  boxShadow: '0 24px 64px rgba(0,0,0,0.22)',
  width: '540px',
  maxHeight: '94vh',
  overflowY: 'auto',
  maxWidth: '96vw',
  overflow: 'hidden',
};

function Field({ label, value, onChange, placeholder, type = 'text', inputRef, autoComplete, onKeyDown }) {
  return (
    <div style={{ marginBottom: '14px' }}>
      <label style={{ display: 'block', fontSize: '14px', fontWeight: 600, color: '#374151', marginBottom: '4px' }}>
        {label}
      </label>
      <input
        ref={inputRef}
        type={type}
        value={value}
        onChange={e => onChange(e.target.value)}
        placeholder={placeholder}
        autoComplete={autoComplete}
        onKeyDown={onKeyDown}
        style={{
          width: '100%', boxSizing: 'border-box',
          padding: '0 12px', height: '46px', border: '1px solid #d1d5db',
          borderRadius: '10px', fontSize: '16px',
          fontFamily: 'inherit', outline: 'none',
        }}
      />
    </div>
  );
}

const ATTESTATION = `I attest that this report represents my independent review of the images and clinical history, and that all findings and conclusions stated herein are accurate to the best of my knowledge.`;

/**
 * FinalizeDialog — electronic sign-off (21 CFR Part 11). The signer is the
 * authenticated user (shown read-only); signing requires re-entering the account
 * password (the meaning-of-signature) and choosing a Preliminary (wet read) or
 * Final signature. The actual signing + content lock + audit happen server-side.
 *
 * Props:
 *   open          {boolean}
 *   signerName    {string}  — the logged-in radiologist's name (read-only)
 *   defaultCredentials {string} — pre-fill for the credentials line
 *   onFinalize    {async fn({ targetStatus, password, credentials }) => { ok }}
 *   onClose       {fn()}
 */
export default function FinalizeDialog({ open, signerName = '', defaultName = '', defaultCredentials = '', emptyBoxes = 0, onFinalize, onClose }) {
  const displayName = signerName || defaultName;
  const [credentials, setCredentials] = useState(defaultCredentials);
  const [targetStatus, setTargetStatus] = useState('Final');
  const [password, setPassword] = useState('');
  const [agreed, setAgreed]     = useState(false);
  const [busy, setBusy]         = useState(false);
  const [error, setError]       = useState('');
  const pwdRef = useRef(null);

  useEffect(() => {
    if (open) {
      setCredentials(defaultCredentials);
      setTargetStatus('Final');
      setPassword('');
      setAgreed(false);
      setBusy(false);
      setError('');
      setTimeout(() => pwdRef.current?.focus(), 60);
    }
  }, [open, defaultCredentials]);

  if (!open) return null;

  const canSign = password.trim() && agreed && !busy;
  const timestamp = new Date().toLocaleString(undefined, { dateStyle: 'full', timeStyle: 'long' });

  const handleSign = async () => {
    if (!canSign) return;
    setBusy(true);
    setError('');
    try {
      const res = await onFinalize?.({ targetStatus, password: password.trim(), credentials: credentials.trim() });
      if (res?.ok) {
        onClose?.();
      } else {
        setError(res?.message || 'Signature was not applied. Check your password and try again.');
        setPassword('');
        setTimeout(() => pwdRef.current?.focus(), 30);
      }
    } catch (e) {
      setError('Signing failed. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Escape' && !busy) onClose();
    if (e.key === 'Enter' && canSign) handleSign();
  };

  const isFinal = targetStatus === 'Final';

  return (
    <div style={OVL} onClick={() => !busy && onClose()} onKeyDown={handleKeyDown}>
      <div style={BOX} onClick={e => e.stopPropagation()}>

        {/* Header */}
        <div style={{ padding: '18px 22px 14px', borderBottom: '1px solid #e5e7eb', background: '#f8f9fa' }}>
          <div style={{ fontWeight: 700, fontSize: '19px', color: '#111827' }}>Sign this report</div>
          <div style={{ fontSize: '14px', color: '#4b5563', marginTop: '3px', lineHeight: 1.45 }}>
            {isFinal
              ? 'Once signed, the report is locked and can be given to the patient. A later correction is added as a separate note.'
              : 'A first reading is recorded under your name, and you can still change the report until you sign it as final.'}
          </div>
        </div>

        {/* Body */}
        <div style={{ padding: '20px 22px' }}>

          {emptyBoxes > 0 && (
            <div role="alert" style={{ background: '#fff7ed', border: '1px solid #fdba74', borderRadius: '10px', padding: '10px 14px', fontSize: '15px', color: '#9a3412', marginBottom: '16px', lineHeight: 1.45 }}>
              <strong>{emptyBoxes === 1 ? '1 empty box is' : `${emptyBoxes} empty boxes are`} still in the report</strong> (shown as ___). Press Cancel to fill them in, or sign as it is.
            </div>
          )}

          {/* Signature type */}
          <div style={{ marginBottom: '14px' }}>
            <label style={{ display: 'block', fontSize: '14px', fontWeight: 600, color: '#374151', marginBottom: '6px' }}>
              What are you signing?
            </label>
            <div style={{ display: 'flex', gap: '8px' }}>
              {[
                { v: 'Final',       title: 'Final report',  sub: 'Locks the report' },
                { v: 'Preliminary', title: 'First reading', sub: 'You can still change it' },
              ].map(opt => (
                <button
                  key={opt.v}
                  type="button"
                  onClick={() => setTargetStatus(opt.v)}
                  style={{
                    flex: 1, textAlign: 'left', padding: '10px 12px', minHeight: '56px', borderRadius: '10px', cursor: 'pointer',
                    border: targetStatus === opt.v ? '2px solid #2563eb' : '1px solid #d1d5db',
                    background: targetStatus === opt.v ? '#eff6ff' : '#fff',
                    fontFamily: 'inherit',
                  }}
                >
                  <div style={{ fontWeight: 700, fontSize: '15px', color: '#111827' }}>{opt.title}</div>
                  <div style={{ fontSize: '13px', color: '#4b5563' }}>{opt.sub}</div>
                </button>
              ))}
            </div>
          </div>

          {/* Signing as (read-only — bound to the authenticated user) */}
          <div style={{ marginBottom: '14px' }}>
            <label style={{ display: 'block', fontSize: '14px', fontWeight: 600, color: '#374151', marginBottom: '4px' }}>
              Signing as
            </label>
            <div style={{
              padding: '11px 12px', border: '1px solid #e5e7eb', borderRadius: '10px',
              fontSize: '16px', background: '#f9fafb', color: '#111827',
            }}>
              {displayName || 'You'}
            </div>
          </div>

          <Field
            label="Your degree, as it should print"
            value={credentials}
            onChange={setCredentials}
            placeholder="For example MD Radiodiagnosis"
          />

          <Field
            label="Your 1Rad password"
            value={password}
            onChange={setPassword}
            placeholder="Type it again to sign"
            type="password"
            inputRef={pwdRef}
            autoComplete="current-password"
            onKeyDown={handleKeyDown}
          />

          {/* Timestamp preview */}
          <div style={{
            background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: '5px',
            padding: '10px 14px', fontSize: '14px', color: '#166534', marginBottom: '16px',
          }}>
            <strong>Signed at:</strong> {timestamp}
          </div>

          {/* Attestation */}
          <div style={{
            background: '#fffbeb', border: '1px solid #fde68a', borderRadius: '5px',
            padding: '12px 14px', fontSize: '14px', color: '#78350f',
            lineHeight: 1.6, marginBottom: '14px',
          }}>
            {ATTESTATION}
          </div>

          <label style={{ display: 'flex', alignItems: 'flex-start', gap: '10px', cursor: 'pointer', fontSize: '15px', color: '#111827', lineHeight: 1.45 }}>
            <input
              type="checkbox"
              checked={agreed}
              onChange={e => setAgreed(e.target.checked)}
              style={{ marginTop: '2px', width: 20, height: 20, accentColor: '#2563eb', flexShrink: 0 }}
            />
            I agree with the statement above. The report is complete and ready to be given.
          </label>

          {error && (
            <div style={{
              marginTop: '12px', background: '#fef2f2', border: '1px solid #fecaca',
              borderRadius: '10px', padding: '10px 12px', fontSize: '14px', color: '#991b1b',
            }}>
              {error}
            </div>
          )}
        </div>

        {/* Footer */}
        <div style={{ padding: '12px 22px', borderTop: '1px solid #e5e7eb', display: 'flex', gap: '8px', justifyContent: 'flex-end' }}>
          <button
            onClick={onClose}
            disabled={busy}
            style={{ minHeight: '46px', padding: '0 20px', border: '1px solid #d1d5db', background: '#fff', borderRadius: '10px', cursor: busy ? 'not-allowed' : 'pointer', fontSize: '15px', fontFamily: 'inherit' }}
          >
            Cancel
          </button>
          <button
            disabled={!canSign}
            onClick={handleSign}
            style={{
              minHeight: '46px', padding: '0 24px',
              border: '1px solid #14532d',
              background: canSign ? '#166534' : '#86a893',
              color: '#fff',
              borderRadius: '10px',
              cursor: canSign ? 'pointer' : 'not-allowed',
              fontSize: '15px',
              fontWeight: 700,
              fontFamily: 'inherit',
            }}
          >
            {busy ? 'Signing…' : (isFinal ? 'Sign the report' : 'Sign as first reading')}
          </button>
        </div>

      </div>
    </div>
  );
}
