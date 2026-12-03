import React, { useEffect, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import apiClient from '../../api/apiClient';
import useEscape from '../../hooks/useEscape';
import { C, FONT } from '../../components/saral/tokens';
import { MOD, modKey, titleCase, asUtc } from './studyText';

/**
 * Share a study — built to the "6 · Share a study" design.
 *
 * One question first ("What do you want to do?"), then who, what they get, how
 * long, and a 4-digit code. The link is a stored one: it shows under "Who can
 * see it now" and can be stopped at any time.
 *
 * If the server has not been updated yet (no stored links), the screen says so
 * and falls back to the older 24-hour link that shows the pictures only.
 */

const PURPOSES = [
  { id: 'REFERRER', title: 'Send to the doctor who sent the patient', sub: 'The signed report with the pictures, in one message', ink: '#166534', bg: '#DCFCE7', d: 'M4 5h16v12H9l-5 4zM8 10h8M8 13h5' },
  { id: 'ANYONE', title: 'Show it to anyone', sub: 'Patient, family or any doctor. View only, on any phone, no account.', ink: '#3730A3', bg: '#EEF2FF', d: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z' },
  { id: 'OUTSIDE', title: 'Ask another doctor to write the report', sub: 'They see the pictures, write and sign. The report comes back here, signed.', ink: '#9A3412', bg: '#FFEDD5', d: 'M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4' },
];
const LIVES = { REFERRER: [[24, '24 hours'], [168, '7 days'], [720, '30 days'], [0, 'Until I stop it']], ANYONE: [[24, '24 hours'], [168, '7 days'], [720, '30 days'], [0, 'Until I stop it']], OUTSIDE: [[0, 'Until signed'], [24, '24 hours'], [72, '3 days']] };
const PURPOSE_WORD = { REFERRER: 'Referring doctor', ANYONE: 'View only', OUTSIDE: 'Outside doctor' };

const digits = (v) => String(v || '').replace(/\D/g, '');
const waNumber = (m) => { const d = digits(m); return d.length === 10 ? `91${d}` : d; }; // Indian numbers by default
const when = (iso) => {
  if (!iso) return '';
  const d = new Date(asUtc(iso));
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
};
// A link opens on the site it was made on (Dev links on Dev, live links on live).
// Only the desktop app, which has no web address of its own, uses the configured one.
const webOrigin = () => (/^https?:$/.test(window.location.protocol) ? window.location.origin : (import.meta.env.VITE_APP_URL || '').replace(/\/$/, ''));

export default function SharePanel({ study, pacsOnly, centreName = '', onClose, showToast }) {
  useEscape(onClose);
  const mk = modKey(study.modality);
  const patient = titleCase(study.patientName) || 'Patient';
  const signed = study.reportStatus === 'Finalized';
  const scanLine = [MOD[mk].name, titleCase(study.studyDescription)].filter(Boolean).join(' ');

  const [purpose, setPurpose] = useState(study.appointmentId && signed ? 'REFERRER' : 'ANYONE');
  const [visit, setVisit] = useState(null);
  const [toName, setToName] = useState('');
  const [toMobile, setToMobile] = useState('');
  const [other, setOther] = useState(false); // referrer: send to someone else
  const [withReport, setWithReport] = useState(true);
  const [withPictures, setWithPictures] = useState(true);
  const [hours, setHours] = useState(168);
  const [pin, setPin] = useState(true);
  const [shares, setShares] = useState(null); // null = loading, false = server has no stored links
  const [made, setMade] = useState(null);     // { link, pin, old }
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [qr, setQr] = useState(false);
  const [copied, setCopied] = useState('');

  const loadShares = () => apiClient.get(`/Study/studies/${study.imagingStudyId}/shares`)
    .then((res) => setShares(Array.isArray(res?.data?.data) ? res.data.data : []))
    .catch((e) => setShares([404, 405].includes(e?.response?.status) ? false : []));
  useEffect(() => { loadShares(); }, [study.imagingStudyId]); // eslint-disable-line react-hooks/exhaustive-deps

  // The visit tells us who sent the patient.
  useEffect(() => {
    if (!study.appointmentId) return undefined;
    let live = true;
    apiClient.get(`/appointments/${study.appointmentId}`).then((res) => { const d = res?.data?.data || res?.data; if (live && d) setVisit(d); }).catch(() => {});
    return () => { live = false; };
  }, [study.appointmentId]);
  const refName = (visit?.referredBy || '').trim();
  const refMobile = digits(visit?.referredContact);
  const useReferrer = purpose === 'REFERRER' && !other && !!refName && refName.toLowerCase() !== 'self';

  const name = useReferrer ? refName : toName.trim();
  const mobile = useReferrer ? refMobile : digits(toMobile);
  const reportOn = purpose !== 'OUTSIDE' && withReport && signed;
  const picturesOn = purpose === 'OUTSIDE' || withPictures;
  const lives = LIVES[purpose];
  const life = lives.some(l => l[0] === hours) ? hours : lives[purpose === 'OUTSIDE' ? 0 : 1][0];
  const outside = purpose === 'OUTSIDE';
  const pinOn = pin || outside; // a link that can sign a report always has a code
  const canMake = (reportOn || picturesOn) && !busy && (!outside || (name.length >= 3 && !signed));

  const pickPurpose = (id) => { setPurpose(id); setMade(null); setProblem(''); setQr(false); };

  const message = (m) => {
    const what = purpose === 'OUTSIDE' ? `Please report this study: ${patient}, ${scanLine}${centreName ? `, from ${centreName}` : ''}. You can see the pictures, write and sign from this link.`
      : `${reportOn ? 'Report' : 'Pictures'}${reportOn && picturesOn ? ' and pictures' : ''} for ${patient}, ${scanLine}${centreName ? `, from ${centreName}` : ''}.`;
    return `${what}\n${m.link}${m.pin ? '\nThe 4-digit code comes in a separate message.' : ''}`;
  };

  const make = async () => {
    if (!canMake) return null;
    setBusy(true); setProblem('');
    try {
      if (shares === false) throw Object.assign(new Error('old'), { old: true });
      const res = await apiClient.post(`/Study/studies/${study.imagingStudyId}/shares`, {
        purpose, recipientName: name || null, recipientMobile: mobile || null,
        includeReport: reportOn, includePictures: picturesOn, includeHistory: purpose === 'OUTSIDE',
        expiresInHours: life, requirePin: pinOn,
      });
      const d = res?.data?.data;
      if (!d?.token) throw new Error('The link could not be made.');
      const m = { link: `${webOrigin()}/share/${d.token}`, pin: d.pin || '', old: false, id: d.share?.id || null };
      setMade(m); loadShares();
      return m;
    } catch (e) {
      if (e.old || [404, 405].includes(e?.response?.status)) {
        // Server without stored links: the older 24-hour, pictures-only link.
        try {
          const res = await apiClient.post(`/Study/studies/${study.imagingStudyId}/share`);
          const token = res?.data?.data?.token;
          if (!token) throw new Error('none');
          const m = { link: `${webOrigin()}/share/${token}`, pin: '', old: true };
          setShares(false); setMade(m);
          return m;
        } catch { setProblem('The link could not be made. Please try again.'); }
      } else setProblem(e?.response?.data?.error || e.message || 'The link could not be made. Please try again.');
      return null;
    } finally { setBusy(false); }
  };

  const send = async (how) => {
    const m = made || await make();
    if (!m) return;
    if (how === 'copy') {
      try { await navigator.clipboard.writeText(m.link); setCopied('link'); setTimeout(() => setCopied(''), 2000); } catch { showToast && showToast('err', 'Could not copy. Select the link and copy it by hand.'); }
    } else if (how === 'qr') setQr(true);
    else if (how === 'wa') window.open(`https://wa.me/${waNumber(mobile)}?text=${encodeURIComponent(message(m))}`, '_blank', 'noopener');
    else if (how === 'sms') window.open(`sms:${mobile}?&body=${encodeURIComponent(message(m))}`, '_self');
    else if (how === 'pin-wa') window.open(`https://wa.me/${waNumber(mobile)}?text=${encodeURIComponent(`Code for the link I sent: ${m.pin}`)}`, '_blank', 'noopener');
  };

  const stop = async (sh) => {
    try { await apiClient.delete(`/Study/shares/${sh.id}`); setShares(list => (Array.isArray(list) ? list.filter(x => x.id !== sh.id) : list));
      // The green "link is ready" box must not keep offering a link that no longer opens.
      setMade(m => (m && (!m.id || m.id === sh.id) ? null : m)); setQr(false); showToast && showToast('ok', 'Stopped. That link no longer opens.'); }
    catch { showToast && showToast('err', 'Could not stop it just now. Please try again.'); }
  };

  const h2 = { margin: '0 0 8px', fontSize: 16, fontWeight: 700 };
  const card = { background: 'white', border: `1px solid ${C.line}`, borderRadius: 16, padding: 18 };
  const box = (on, off) => ({ display: 'flex', alignItems: 'flex-start', gap: 10, borderRadius: 12, padding: '10px 12px', cursor: off ? 'not-allowed' : 'pointer', opacity: off ? 0.6 : 1, border: on ? `2px solid ${C.primary}` : `1px solid ${C.line}`, background: on ? '#F8FAFF' : 'white' });
  const input = { height: 46, borderRadius: 12, border: `1px solid ${C.lineStrong}`, padding: '0 12px', fontSize: 15, fontFamily: 'inherit', boxSizing: 'border-box', minWidth: 0 };
  const btn = (solid, off) => ({ minHeight: 50, padding: '0 20px', borderRadius: 12, fontSize: 16, fontWeight: 700, fontFamily: 'inherit', cursor: off ? 'not-allowed' : 'pointer', opacity: off ? 0.5 : 1, display: 'inline-flex', alignItems: 'center', gap: 8, border: solid ? 'none' : `1px solid ${C.lineStrong}`, background: solid ? '#166534' : 'white', color: solid ? 'white' : C.ink });
  const initials = (n) => String(n || '').replace(/^dr\.?\s*/i, '').split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join('') || '+';

  return (
    <div data-testid="share-panel" role="dialog" aria-label={`Share ${patient}`} style={{ position: 'fixed', inset: 0, zIndex: 12000, background: '#F6F7FB', fontFamily: FONT, color: C.ink, display: 'flex', flexDirection: 'column', overflow: 'auto' }}>
      <header style={{ background: 'white', borderBottom: `1px solid ${C.line}`, display: 'flex', alignItems: 'center', gap: 16, padding: '10px 24px', flexWrap: 'wrap' }}>
        <button type="button" onClick={onClose} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 15, fontWeight: 600, minHeight: 44, padding: '0 12px', borderRadius: 10, border: `1px solid ${C.lineStrong}`, background: 'white', color: '#374151', cursor: 'pointer', fontFamily: 'inherit' }}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6" /></svg>Cloud PACS
        </button>
        <div aria-hidden="true" style={{ width: 48, height: 48, borderRadius: 10, background: '#0B0F19', color: '#9CA3AF', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 12, fontWeight: 800 }}>{mk}</div>
        <div style={{ flex: 1, minWidth: 220 }}>
          <h1 style={{ margin: 0, fontSize: 20, fontWeight: 700 }}>Share · {patient}</h1>
          <div style={{ fontSize: 14, color: C.muted }}>{[scanLine, signed ? 'report signed' : study.reportStatus === 'Draft' ? 'report being written' : 'no report yet'].filter(Boolean).join(' · ')}</div>
        </div>
      </header>

      <div style={{ display: 'flex', gap: 16, padding: '20px 24px 24px', alignItems: 'flex-start', flexWrap: 'wrap', flex: 1 }}>

        {/* Why, and who can see it now */}
        <section aria-label="Why are you sharing" style={{ flex: '1 1 320px', maxWidth: 400, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <h2 style={h2}>What do you want to do?</h2>
          <div role="radiogroup" aria-label="Purpose" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {PURPOSES.filter(p => p.id !== 'REFERRER' || !pacsOnly || study.appointmentId).map(p => {
              const on = purpose === p.id;
              return (
                <button key={p.id} type="button" role="radio" aria-checked={on} onClick={() => pickPurpose(p.id)}
                  style={{ display: 'flex', alignItems: 'center', gap: 12, textAlign: 'left', minHeight: 76, padding: on ? '11px 13px' : '12px 14px', borderRadius: 14, cursor: 'pointer', fontFamily: 'inherit', background: 'white', border: on ? `2px solid ${C.primary}` : `1px solid ${C.line}`, color: C.ink }}>
                  <span style={{ flex: 'none', width: 46, height: 46, borderRadius: 12, display: 'flex', alignItems: 'center', justifyContent: 'center', color: p.ink, background: p.bg }}>
                    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={p.d} /></svg>
                  </span>
                  <span><span style={{ display: 'block', fontSize: 16, fontWeight: 700 }}>{p.title}</span><span style={{ display: 'block', fontSize: 13, color: C.muted }}>{p.sub}</span></span>
                </button>
              );
            })}
          </div>

          <div style={{ ...card, marginTop: 6 }}>
            <h2 style={h2}>Who can see it now</h2>
            <div data-testid="share-list" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {shares === null && <div style={{ fontSize: 14, color: C.muted }}>Looking…</div>}
              {shares === false && <div style={{ fontSize: 14, color: C.dueInk }}>This server makes 24-hour picture links only. Longer links, the report with the scan, the code and Stop arrive with the next server update.</div>}
              {Array.isArray(shares) && shares.length === 0 && <div style={{ fontSize: 14, color: C.muted }}>Nobody outside the centre.</div>}
              {Array.isArray(shares) && shares.map(sh => (
                <div key={sh.id} style={{ display: 'flex', alignItems: 'center', gap: 10, border: `1px solid ${C.line}`, borderRadius: 12, padding: '8px 10px' }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 15, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{sh.recipientName || PURPOSE_WORD[sh.purpose] || 'Link'}</div>
                    <div style={{ fontSize: 13, color: C.muted }}>
                      {[sh.purpose === 'OUTSIDE' ? 'Writes the report' : [sh.includeReport ? 'Report' : '', sh.includePictures ? 'pictures' : ''].filter(Boolean).join(' and ').replace(/^p/, 'P'),
                        sh.completedAt ? `report signed ${when(sh.completedAt)}` : sh.openCount > 0 ? `opened ${when(sh.lastOpenedAt)}` : 'not opened yet',
                        sh.expiresAt ? `ends ${when(sh.expiresAt)}` : 'until stopped'].filter(Boolean).join(' · ')}
                    </div>
                  </div>
                  <button type="button" onClick={() => stop(sh)} style={{ minHeight: 40, padding: '0 14px', borderRadius: 10, border: '1px solid #FECACA', background: 'white', color: C.danger, fontSize: 14, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}>Stop</button>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Details */}
        <section aria-label="Details" style={{ flex: '999 1 480px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={card}>
            <h2 style={h2}>{purpose === 'REFERRER' ? 'Send to' : purpose === 'ANYONE' ? 'Send to (optional)' : 'Which doctor?'}</h2>
            {purpose === 'REFERRER' && useReferrer ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, border: `2px solid ${C.primary}`, background: '#F8FAFF', borderRadius: 12, padding: '10px 12px' }}>
                <span style={{ flex: 'none', width: 44, height: 44, borderRadius: '50%', background: C.primarySoft, color: C.primary, display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700 }}>{initials(refName)}</span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 16, fontWeight: 700 }}>{refName}</div>
                  <div style={{ fontSize: 13, color: C.muted }}>Sent this patient{refMobile.length >= 4 ? ` · mobile ending ${refMobile.slice(-4)}, from the visit` : ' · no mobile on the visit, so copy the link or show the QR'}</div>
                </div>
                <button type="button" onClick={() => { setOther(true); setMade(null); }} style={{ minHeight: 40, padding: '0 12px', borderRadius: 10, border: `1px solid ${C.lineStrong}`, background: 'white', fontSize: 14, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}>Someone else</button>
              </div>
            ) : (
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {purpose !== 'ANYONE' && <input aria-label="Doctor's name" placeholder="Doctor's name" value={toName} onChange={e => { setToName(e.target.value); setMade(null); }} style={{ ...input, flex: '1 1 200px' }} />}
                <input type="tel" inputMode="tel" aria-label="Mobile number" placeholder={purpose === 'ANYONE' ? 'Mobile number, or leave empty and copy the link' : 'Mobile number'} value={toMobile} onChange={e => { setToMobile(e.target.value); setMade(null); }} style={{ ...input, flex: '1 1 220px' }} />
                {purpose === 'REFERRER' && refName && refName.toLowerCase() !== 'self' && other && (
                  <button type="button" onClick={() => { setOther(false); setMade(null); }} style={{ minHeight: 46, padding: '0 12px', borderRadius: 12, border: `1px solid ${C.lineStrong}`, background: 'white', fontSize: 14, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' }}>Back to {refName}</button>
                )}
                {purpose === 'REFERRER' && (!refName || refName.toLowerCase() === 'self') && <div style={{ flexBasis: '100%', fontSize: 13, color: C.muted }}>No referring doctor is written on this {study.appointmentId ? 'visit' : 'study'}, so type who it goes to.</div>}
                {purpose === 'OUTSIDE' && <div style={{ flexBasis: '100%', fontSize: 13, color: signed ? C.danger : C.muted }}>{signed ? 'This study already has a signed report, so there is nothing to ask for.' : 'They do not need a 1Rad account. Their name goes under the report, so write it as it should print. The patient\'s mobile and address are never shown to them.'}</div>}
              </div>
            )}
          </div>

          <div style={card}>
            <h2 style={h2}>What they get</h2>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))', gap: 8 }}>
              {purpose === 'OUTSIDE' ? (
                <>
                  <label style={box(true, true)}><input type="checkbox" checked readOnly disabled style={{ width: 18, height: 18, marginTop: 2 }} /><span><span style={{ display: 'block', fontSize: 15, fontWeight: 600 }}>All the pictures</span><span style={{ display: 'block', fontSize: 13, color: C.muted }}>Needed to report</span></span></label>
                  <label style={box(true, true)}><input type="checkbox" checked readOnly disabled style={{ width: 18, height: 18, marginTop: 2 }} /><span><span style={{ display: 'block', fontSize: 15, fontWeight: 600 }}>History from the front desk</span><span style={{ display: 'block', fontSize: 13, color: C.muted }}>{(visit?.notes || '').trim() ? String(visit.notes).trim().slice(0, 70) : 'Whatever was written for the visit'}</span></span></label>
                </>
              ) : (
                <>
                  <label style={box(reportOn, !signed)}>
                    <input type="checkbox" checked={reportOn} disabled={!signed} onChange={e => { setWithReport(e.target.checked); setMade(null); }} style={{ width: 18, height: 18, marginTop: 2 }} />
                    <span><span style={{ display: 'block', fontSize: 15, fontWeight: 600 }}>The signed report</span><span style={{ display: 'block', fontSize: 13, color: C.muted }}>{signed ? 'As a page to read, with the impression first' : 'Not signed yet. Sign the report first to send it.'}</span></span>
                  </label>
                  <label style={box(picturesOn)}>
                    <input type="checkbox" checked={picturesOn} onChange={e => { setWithPictures(e.target.checked); setMade(null); }} style={{ width: 18, height: 18, marginTop: 2 }} />
                    <span><span style={{ display: 'block', fontSize: 15, fontWeight: 600 }}>All the pictures</span><span style={{ display: 'block', fontSize: 13, color: C.muted }}>In the phone viewer, full screen if they wish</span></span>
                  </label>
                </>
              )}
            </div>
            {!reportOn && !picturesOn && <div role="alert" style={{ fontSize: 13, color: C.danger, fontWeight: 600, marginTop: 8 }}>Choose the report, the pictures, or both.</div>}
          </div>

          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
            <div style={{ ...card, flex: '1 1 280px' }}>
              <h2 style={h2}>{outside ? 'How long can they work on it?' : 'How long does the link work?'}</h2>
              <div role="group" aria-label="How long" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {lives.map(([h, label]) => (
                  <button key={h} type="button" aria-pressed={life === h} onClick={() => { setHours(h); setMade(null); }}
                    style={{ minHeight: 42, padding: '0 14px', borderRadius: 999, fontSize: 14, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit', background: life === h ? '#1E1B4B' : 'white', color: life === h ? 'white' : '#374151', border: `1px solid ${life === h ? '#1E1B4B' : C.lineStrong}` }}>{label}</button>
                ))}
              </div>
            </div>
            <div style={{ ...card, flex: '1 1 280px' }}>
              <h2 style={h2}>Keep it safe</h2>
              <label style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 15, cursor: 'pointer' }}>
                <input type="checkbox" checked={pinOn} disabled={outside} onChange={e => { setPin(e.target.checked); setMade(null); }} style={{ width: 18, height: 18 }} />Ask for a 4-digit code, sent separately
              </label>
              <div style={{ fontSize: 13, color: C.muted, marginTop: 6 }}>{outside ? 'Always on for this: the doctor signs with the link and the code together. Their report is issued as signed, with no second sign-off here.' : 'You can stop the link at any time, and you can see when it was opened.'}</div>
            </div>
          </div>

          {problem && <div role="alert" style={{ background: C.dangerSoft, color: C.danger, borderRadius: 10, padding: '10px 14px', fontSize: 14, fontWeight: 600 }}>{problem}</div>}

          {made && (
            <div data-testid="share-made" style={{ ...card, border: '1px solid #86EFAC', background: '#F0FDF4' }}>
              <div style={{ fontSize: 14, fontWeight: 700, color: '#166534' }}>The link is ready{made.old ? ' (24 hours, pictures only)' : ''}</div>
              <div style={{ fontSize: 14, wordBreak: 'break-all', marginTop: 4, userSelect: 'all' }}>{made.link}</div>
              {made.pin && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 10, flexWrap: 'wrap' }}>
                  <span style={{ fontSize: 14 }}>Code: <b data-testid="share-pin" style={{ fontSize: 22, letterSpacing: 4, fontVariantNumeric: 'tabular-nums' }}>{made.pin}</b></span>
                  <span style={{ fontSize: 13, color: C.muted, flex: '1 1 200px' }}>Shown once. Send it apart from the link.</span>
                  {mobile && <button type="button" onClick={() => send('pin-wa')} style={{ ...btn(false), minHeight: 40, fontSize: 14 }}>Send the code on WhatsApp</button>}
                </div>
              )}
              {qr && <div style={{ marginTop: 12, background: 'white', padding: 12, borderRadius: 12, display: 'inline-block' }}><QRCodeSVG value={made.link} size={168} /></div>}
            </div>
          )}

          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
            <button type="button" data-testid="share-wa" disabled={!canMake || !mobile} title={mobile ? '' : 'Needs a mobile number'} onClick={() => send('wa')} style={btn(true, !canMake || !mobile)}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 0 1-13.500 7.800L3 21l1.300-4.300A9 9 0 1 1 21 12z" /></svg>
              {busy ? 'Making the link…' : purpose === 'OUTSIDE' ? 'Send the request on WhatsApp' : 'Send on WhatsApp'}
            </button>
            <button type="button" disabled={!canMake || !mobile} onClick={() => send('sms')} style={btn(false, !canMake || !mobile)}>Send by SMS</button>
            <button type="button" data-testid="share-copy" disabled={!canMake} onClick={() => send('copy')} style={btn(false, !canMake)}>{copied === 'link' ? 'Copied' : 'Copy link'}</button>
            <button type="button" disabled={!canMake} onClick={() => send('qr')} style={btn(false, !canMake)}>Show QR</button>
          </div>
        </section>

        {/* What they will see */}
        <aside aria-label="What they will see" style={{ flex: '1 1 260px', maxWidth: 320, display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ fontSize: 13, fontWeight: 600, color: C.muted }}>On their phone</div>
          <div style={{ borderRadius: 26, border: '8px solid #111827', background: '#F6F7FB', overflow: 'hidden' }}>
            <div style={{ background: '#1E1B4B', color: 'white', padding: '12px 14px' }}>
              <div style={{ fontSize: 12, color: '#C7D2FE' }}>{centreName || 'Your centre'}</div>
              <div style={{ fontSize: 15, fontWeight: 700 }}>{patient} · {scanLine}</div>
            </div>
            <div style={{ padding: 10, display: 'grid', gap: 8 }}>
              {reportOn && (
                <div style={{ background: 'white', border: `1px solid ${C.line}`, borderRadius: 12, padding: 10 }}>
                  <div style={{ fontSize: 11, fontWeight: 700, color: '#166534' }}>REPORT · SIGNED</div>
                  <div style={{ fontSize: 13, color: '#374151', marginTop: 2 }}>The impression first, then the full report to read.</div>
                </div>
              )}
              {purpose === 'OUTSIDE' && (
                <div style={{ background: 'white', border: `1px solid ${C.line}`, borderRadius: 12, padding: 10 }}>
                  <div style={{ fontSize: 11, fontWeight: 700, color: '#9A3412' }}>HISTORY</div>
                  <div style={{ fontSize: 13, color: '#374151', marginTop: 2 }}>What the front desk wrote for this visit.</div>
                  <div style={{ marginTop: 8, textAlign: 'center', borderRadius: 10, padding: 9, fontSize: 14, fontWeight: 700, background: '#C2410C', color: 'white' }}>Write the report</div>
                </div>
              )}
              {picturesOn && (
                <div style={{ background: '#0B0F19', borderRadius: 12, padding: 10, color: '#E5E7EB' }}>
                  <div style={{ height: 120, borderRadius: 8, background: '#000', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><div style={{ width: '46%', aspectRatio: '0.9', borderRadius: '48%', background: '#2B3240' }} /></div>
                  <div style={{ fontSize: 12, marginTop: 6 }}>Slide to move through the pictures · Full screen</div>
                </div>
              )}
              <div style={{ fontSize: 11, color: C.muted, textAlign: 'center' }}>
                {[name ? `Private link for ${name}` : 'Private link', life ? `works for ${lives.find(l => l[0] === life)?.[1]}` : 'works until you stop it', pinOn ? 'asks for the code' : '', 'no app or account needed'].filter(Boolean).join(' · ')}
              </div>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
