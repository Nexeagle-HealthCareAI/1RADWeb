import React, { useEffect, useState } from 'react';
import apiClient from '../../api/apiClient';
import { getServiceLines } from '../../utils/appointmentServices';
import { formatPatientAge } from '../../utils/patientAge';
import { MOD, modKey, titleCase, fmtBytes, isReady } from '../cloudpacs/studyText';

/**
 * The selected visit, beside the Reports table ("1 · Reports" design).
 * Everything a doctor wants to know before opening a case: who, which scan,
 * what the front desk wrote, the pictures linked from Cloud PACS (or the
 * papers, for a centre without Cloud PACS) and the patient's earlier reports.
 * Looking here never changes the visit's stage.
 */

const LABEL = { fontSize: 12, fontWeight: 600, color: '#6B7280', letterSpacing: 0.2 };
const timeOf = (iso, utc) => {
  if (!iso) return '';
  const d = new Date(utc && typeof iso === 'string' && !/[zZ]|[+-]\d\d:?\d\d$/.test(iso) ? `${iso}Z` : iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit', hour12: true });
};
const dateOf = (iso) => (iso ? new Date(iso).toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' }) : '');
const sexLetter = (g) => { const s = String(g || '').trim().toUpperCase(); return s.startsWith('F') ? 'F' : s.startsWith('M') ? 'M' : ''; };

export default function CasePanel({ c, status, action, hasPics, studies, earlier, onOpen, onSeePictures, onPreview, previewBusy, onOpenEarlier }) {
  const id = c.appointmentId || c.id;
  const [detailBox, setDetailBox] = useState(null); // { id, data }
  useEffect(() => {
    let live = true;
    apiClient.get(`/appointments/${id}`).then((res) => {
      const d = res?.data?.data || res?.data;
      if (live && d) setDetailBox({ id, data: d });
    }).catch(() => { /* the row itself is enough to show */ });
    return () => { live = false; };
  }, [id]);
  const detail = detailBox?.id === id ? detailBox.data : null;

  const lines = getServiceLines(c);
  const scanName = lines.map(l => l.serviceName).filter(Boolean).join(', ') || c.service || '—';
  const mobile = String(c.mobile || detail?.mobile || '').replace(/\D/g, '');
  const scannedAt = detail?.scannedAt || c.scannedAt;
  const notes = (detail?.notes || c.notes || '').trim();
  const techNote = (detail?.technicianComments || c.technicianComments || '').trim();
  const papers = Number(c.assetCount || detail?.assetCount || 0);
  const readyStudy = studies.find(isReady);

  return (
    <aside aria-label="Selected case" data-testid="case-panel"
      style={{ flex: '0 1 380px', minWidth: 300, background: 'white', border: '1px solid #E5E7EB', borderRadius: 14, padding: 20, boxSizing: 'border-box', display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '8px 12px', flexWrap: 'wrap-reverse' }}>
        <div style={{ minWidth: 0, flex: '1 1 150px' }}>
          <div style={{ fontSize: 13, color: '#4B5563' }}>{[c.tokenNo ? `Token ${c.tokenNo}` : '', c.arrivedAt ? `Arrived ${timeOf(c.arrivedAt, true)}` : 'Not arrived yet'].filter(Boolean).join(' · ')}</div>
          <h2 style={{ margin: '4px 0 0', fontSize: 20, fontWeight: 700, overflowWrap: 'anywhere' }}>{titleCase(c.patientName) || 'Unnamed patient'}</h2>
          <div style={{ fontSize: 14, color: '#4B5563', marginTop: 2 }}>
            {[[formatPatientAge(c.patientAge, ''), sexLetter(c.patientGender)].filter(Boolean).join(' '), mobile.length >= 4 ? `Mobile ending ${mobile.slice(-4)}` : ''].filter(Boolean).join(' · ') || c.id}
          </div>
        </div>
        <span style={{ fontSize: 13, fontWeight: 600, color: status.fg, background: status.bg, borderRadius: 999, padding: '4px 10px', whiteSpace: 'nowrap' }}>{status.text}</span>
      </div>

      <div style={{ border: '1px solid #E5E7EB', borderRadius: 10, padding: '12px 14px' }}>
        <div style={LABEL}>SCAN</div>
        <div style={{ fontSize: 15, fontWeight: 600, marginTop: 2 }}>{scanName}</div>
        <div style={{ fontSize: 13, color: '#4B5563', marginTop: 2 }}>
          {[`Referred by ${c.referredBy || detail?.referredBy || 'Self'}`, scannedAt ? `Scanned ${timeOf(scannedAt, true)}` : ''].filter(Boolean).join(' · ')}
        </div>
        {techNote && <div style={{ fontSize: 13, color: '#374151', marginTop: 6 }}><b>Scan note:</b> {techNote}</div>}
      </div>

      <div>
        <div style={LABEL}>HISTORY FROM THE FRONT DESK</div>
        <p style={{ margin: '4px 0 0', fontSize: 14, lineHeight: 1.5, color: notes ? '#111827' : '#6B7280', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{notes || 'Nothing was written for this visit.'}</p>
      </div>

      {hasPics && (
        <div data-testid="case-pictures">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 }}>
            <div style={LABEL}>PICTURES</div>
            <div style={{ fontSize: 13, color: '#4B5563' }}>{studies.length ? `${studies.length} ${studies.length === 1 ? 'study' : 'studies'} from Cloud PACS` : ''}</div>
          </div>
          {studies.length === 0 ? (
            <div style={{ fontSize: 14, color: '#6B7280', marginTop: 4 }}>No pictures are linked to this visit yet. Upload them in Cloud PACS and choose this visit.</div>
          ) : (
            <div style={{ display: 'grid', gap: 6, marginTop: 8 }}>
              {studies.map(s => {
                const mk = modKey(s.modality), ready = isReady(s);
                return (
                  <button key={s.imagingStudyId} type="button" disabled={!ready} onClick={() => onSeePictures(s)}
                    style={{ display: 'flex', alignItems: 'center', gap: 10, textAlign: 'left', border: '1px solid #E5E7EB', borderRadius: 10, padding: 6, background: 'white', cursor: ready ? 'pointer' : 'default', fontFamily: 'inherit', color: '#111827' }}>
                    {s.thumbnailUrl
                      ? <img src={s.thumbnailUrl} alt="" style={{ width: 48, height: 48, borderRadius: 8, objectFit: 'cover', background: 'black' }} />
                      : <span aria-hidden="true" style={{ width: 48, height: 48, borderRadius: 8, background: '#1F2937', color: '#9CA3AF', fontSize: 12, fontWeight: 800, display: 'flex', alignItems: 'center', justifyContent: 'center', flex: 'none' }}>{mk}</span>}
                    <span style={{ minWidth: 0, flex: 1 }}>
                      <span style={{ display: 'block', fontSize: 14, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{[MOD[mk].name, titleCase(s.studyDescription)].filter(Boolean).join(' · ')}</span>
                      <span style={{ display: 'block', fontSize: 13, color: '#4B5563' }}>{ready ? fmtBytes(s.sizeBytes) : 'Getting ready…'}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {(papers > 0 || !hasPics) && (
        <div data-testid="case-papers">
          <div style={LABEL}>PAPERS FROM THE FRONT DESK</div>
          <div style={{ fontSize: 14, color: papers ? '#111827' : '#6B7280', marginTop: 4 }}>
            {papers ? `${papers} ${papers === 1 ? 'paper' : 'papers'} attached (doctor's slip, films or old reports). They open beside the report.` : 'No papers are attached to this visit.'}
          </div>
        </div>
      )}

      <div>
        <div style={LABEL}>EARLIER REPORTS</div>
        {earlier.length === 0 && <div style={{ fontSize: 14, color: '#6B7280', marginTop: 4 }}>None from the visits loaded here.</div>}
        {earlier.slice(0, 4).map(e => (
          <button key={e.appointmentId || e.id} type="button" onClick={() => onOpenEarlier(e)}
            style={{ display: 'flex', justifyContent: 'space-between', gap: 10, width: '100%', textAlign: 'left', fontSize: 14, padding: '8px 0', border: 'none', borderBottom: '1px solid #F3F4F6', background: 'transparent', color: '#3730A3', cursor: 'pointer', fontFamily: 'inherit' }}>
            <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{getServiceLines(e).map(l => l.serviceName).filter(Boolean).join(', ') || e.service || 'Report'}</span>
            <span style={{ color: '#4B5563', flex: 'none' }}>{dateOf(e.dateTime)}</span>
          </button>
        ))}
      </div>

      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        <button type="button" disabled={!action.enabled} onClick={onOpen} data-testid="case-open"
          title={!action.enabled ? 'Mark the patient as arrived at the front desk first' : undefined}
          style={{ flex: 1, minHeight: 46, border: 'none', background: action.enabled ? '#3730A3' : '#E5E7EB', color: action.enabled ? 'white' : '#6B7280', fontWeight: 600, fontSize: 15, borderRadius: 10, padding: '0 16px', cursor: action.enabled ? 'pointer' : 'not-allowed', fontFamily: 'inherit', whiteSpace: 'nowrap' }}>
          {action.label}
        </button>
        {hasPics && readyStudy ? (
          <button type="button" onClick={() => onSeePictures(readyStudy)}
            style={{ minHeight: 46, border: '1px solid #D1D5DB', background: 'white', color: '#111827', fontWeight: 600, fontSize: 15, borderRadius: 10, padding: '0 16px', cursor: 'pointer', fontFamily: 'inherit', whiteSpace: 'nowrap' }}>
            Only see pictures
          </button>
        ) : null}
        <button type="button" onClick={onPreview} disabled={previewBusy} aria-busy={previewBusy}
          style={{ minHeight: 46, border: '1px solid #D1D5DB', background: 'white', color: '#111827', fontWeight: 600, fontSize: 15, borderRadius: 10, padding: '0 16px', cursor: 'pointer', fontFamily: 'inherit', whiteSpace: 'nowrap' }}>
          {previewBusy ? 'Opening…' : 'See printed page'}
        </button>
      </div>
      <div style={{ fontSize: 12, color: '#6B7280', marginTop: -6 }}>Looking at a case does not change its stage.</div>
    </aside>
  );
}
