import { liveAwareInterval, onLive, LIVE_EVENTS } from '../live/liveUpdates';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import apiClient from '../api/apiClient';
import { registerStudy, uploadStudyAssetToStudy } from '../utils/azureUpload';
import useOffline from '../hooks/useOffline';
import usePackage from '../hooks/usePackage';
import useAuth from '../auth/useAuth';
import { useViewport } from '../components/saral/hooks';
import { t } from '../i18n';
import PacsBoard from './cloudpacs/PacsBoard';
import PacsLink from './cloudpacs/PacsLink';
import SharePanel from './cloudpacs/SharePanel';
import { titleCase } from './cloudpacs/studyText';

/**
 * Cloud PACS (/studies) — every study the centre holds.
 *
 * This file owns the data: loading, uploads, linking, deleting. The screens are
 *   PacsBoard   the table (cards on a phone), groups, filters
 *   PacsLink    "Whose are they?" after an upload, and Link / Move
 *   SharePanel  share a study
 *
 * One load brings the newest studies for the chosen period; grouping, scan
 * type and sorting then happen on the page so every count on screen agrees.
 */
const BOARD_LOAD = 200;
const istDay = (d) => d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

export default function StudiesPage() {
  const navigate = useNavigate();
  const vp = useViewport();
  const { isOnline, addToOutbox } = useOffline();
  const { pacsOnly } = usePackage();
  const { activeCenter } = useAuth();

  const [q, setQ] = useState('');
  const [period, setPeriod] = useState('all'); // 'today' | 'week' | 'all' | 'range'
  const [range, setRange] = useState({ from: '', to: '' });
  const [studies, setStudies] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [storage, setStorage] = useState({ used: 0, quota: null });

  const fileInputRef = useRef(null);
  const [uploads, setUploads] = useState([]); // [{ key, name, size, pct, stage, error }]
  const [linkFor, setLinkFor] = useState(null); // { fromUpload, items: [{ key, studyId, fileName, size }] }
  const [shareFor, setShareFor] = useState(null);
  const [deleteFor, setDeleteFor] = useState(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  const [toast, setToast] = useState(null); // { kind: 'ok'|'err', text }
  const toastTimer = useRef(null);
  const showToast = useCallback((kind, text) => {
    setToast({ kind, text });
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 4000);
  }, []);
  useEffect(() => () => clearTimeout(toastTimer.current), []);

  const fetchStudies = useCallback(async (opts = {}) => {
    // `silent` skips the loading state, so background refreshes update the rows in place.
    if (!opts.silent) { setLoading(true); setError(null); }
    try {
      const today = istDay(new Date()); // the centre's own day, not the UTC day
      const params = { page: 1, pageSize: BOARD_LOAD, sortBy: 'created', sortDir: 'desc' };
      if (q.trim()) params.q = q.trim();
      if (period === 'today') { params.from = today; params.to = today; }
      else if (period === 'week') { params.from = istDay(new Date(Date.now() - 6 * 86400000)); params.to = today; }
      else if (period === 'range') { if (range.from) params.from = range.from; if (range.to) params.to = range.to; }
      const res = await apiClient.get('/Study/studies', { params });
      const data = res?.data?.data || {};
      setStudies(data.items || []);
      setTotal(data.total || 0);
      setStorage({ used: data.usedBytes ?? 0, quota: data.quotaBytes ?? null });
    } catch (e) {
      if (!opts.silent) { setError(e?.response?.data?.error || e.message || t('cp.loadFailed')); setStudies([]); }
    } finally {
      if (!opts.silent) setLoading(false);
    }
  }, [q, period, range.from, range.to]);

  // Typing in the search box should not fire a request per letter.
  useEffect(() => {
    const id = setTimeout(() => { fetchStudies(); }, 250);
    return () => clearTimeout(id);
  }, [fetchStudies]);

  // While any study is still being read, refresh by itself.
  const anyProcessing = studies.some((s) => {
    const st = String(s.status || '').toLowerCase();
    return st && st !== 'ready' && st !== 'failed';
  });
  useEffect(() => {
    if (!anyProcessing) return undefined;
    // With the live channel up, progress arrives as pushes; the 4 s poll becomes a 30 s safety net.
    return liveAwareInterval(() => fetchStudies({ silent: true }), 4000, 30_000);
  }, [anyProcessing, fetchStudies]);
  // New uploads or links from other screens, or from the scanner link.
  useEffect(() => onLive(LIVE_EVENTS.studies, () => fetchStudies({ silent: true })), [fetchStudies]);

  // ── Upload: each file becomes one study, and the "Whose are they?" screen opens at once ──
  const handleFiles = useCallback(async (fileList) => {
    const files = Array.from(fileList || []);
    if (files.length === 0) return;
    await Promise.all(files.map(async (file) => {
      const key = `${file.name}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      setUploads((u) => [...u, { key, name: file.name, size: file.size, pct: 0, stage: 'starting', error: null }]);
      let lastUpdate = 0;
      const onProgress = (p) => {
        const now = Date.now();
        if (now - lastUpdate > 150 || p.pct === 1) { // about six updates a second is plenty
          lastUpdate = now;
          setUploads((u) => u.map((x) => (x.key === key ? { ...x, pct: p.pct ?? x.pct, stage: p.stage } : x)));
        }
      };
      try {
        const studyId = await registerStudy({ source: 'web-upload' });
        setLinkFor((cur) => ({ fromUpload: true, items: [...(cur?.fromUpload ? cur.items : []), { key, studyId, fileName: file.name, size: file.size }] }));
        fetchStudies({ silent: true });
        await uploadStudyAssetToStudy(file, studyId, onProgress);
        setUploads((u) => u.map((x) => (x.key === key ? { ...x, pct: 1, stage: 'done' } : x)));
      } catch (e) {
        setUploads((u) => u.map((x) => (x.key === key ? { ...x, stage: 'error', error: e.message } : x)));
      }
    }));
    fetchStudies();
  }, [fetchStudies]);

  // Link a study to a patient or a visit. Queued when offline, like the rest of the app.
  const placeStudy = async (studyId, body) => {
    try {
      if (!isOnline) throw Object.assign(new Error('offline'), { offline: true });
      await apiClient.post(`/Study/studies/${studyId}/assign`, body);
    } catch (e) {
      if (e.offline || !e.response) await addToOutbox('STUDY_ASSIGN', { id: studyId, body });
      else throw e;
    }
    fetchStudies({ silent: true });
  };

  const reextract = async (s) => {
    try {
      await apiClient.post(`/Study/studies/${s.imagingStudyId}/reextract`);
      showToast('ok', t('cp.rereadStarted'));
      fetchStudies();
    } catch (e) {
      showToast('err', e?.response?.data?.error || e.message || t('cp.rereadFailed'));
    }
  };

  const exportStudy = async (s) => {
    try {
      const res = await apiClient.get(`/Study/studies/${s.imagingStudyId}/export`);
      const files = res?.data?.data?.files || [];
      if (files.length === 0) { showToast('err', t('cp.nothingToDownload')); return; }
      showToast('ok', t('cp.downloading', { n: files.length }));
      // One download per original file, spaced out so the browser does not drop any.
      for (const f of files) {
        if (!f.downloadUrl) continue;
        const a = document.createElement('a');
        a.href = f.downloadUrl; a.download = f.fileName || 'study-file'; a.target = '_blank';
        document.body.appendChild(a); a.click(); document.body.removeChild(a);
        await new Promise((r) => setTimeout(r, 400));
      }
    } catch (e) {
      showToast('err', e?.response?.data?.error || e.message || t('cp.downloadFailed'));
    }
  };

  const confirmDelete = async () => {
    const s = deleteFor;
    if (!s) return;
    const queued = async () => { await addToOutbox('STUDY_DELETE', { id: s.imagingStudyId }); setDeleteFor(null); showToast('ok', t('cp.deletedQueued')); fetchStudies(); };
    if (!isOnline) { await queued(); return; }
    setDeleteBusy(true);
    try {
      await apiClient.delete(`/Study/studies/${s.imagingStudyId}`);
      setDeleteFor(null);
      showToast('ok', t('cp.deleted'));
      fetchStudies();
    } catch (e) {
      if (!e.response) await queued();
      else showToast('err', e?.response?.data?.error || e.message || t('cp.deleteFailed'));
    } finally {
      setDeleteBusy(false);
    }
  };

  // The link screen keeps the studies it opened with, even if the list behind it
  // is searched, filtered or refreshed meanwhile; fresh rows replace older copies.
  const linkStudies = useMemo(() => {
    const seen = linkFor?.seen;
    if (!seen?.length) return studies;
    const have = new Set(studies.map(s => s.imagingStudyId));
    return [...studies, ...seen.filter(s => !have.has(s.imagingStudyId))];
  }, [linkFor, studies]);
  const openViewer = (s) => (vp.phone ? navigate(`/reporting?studyId=${s.imagingStudyId}&view=dicom`) : window.open(`/reporting?studyId=${s.imagingStudyId}&view=dicom`, '_blank', 'noopener'));
  const openReport = (s) => navigate(`/reporting?studyId=${s.imagingStudyId}`);
  const btn = { minHeight: 46, padding: '0 18px', borderRadius: 12, fontSize: 15, fontWeight: 700, fontFamily: 'inherit', cursor: 'pointer' };

  return (
    <div style={{ background: '#F6F7FB', minHeight: '100%' }}>
      <input
        ref={fileInputRef} type="file" multiple accept=".zip,.dcm,.dicom,application/zip,application/dicom" style={{ display: 'none' }}
        onChange={(e) => { handleFiles(e.target.files); e.target.value = ''; }}
      />
      <PacsBoard
        pacsOnly={pacsOnly} phone={vp.phone}
        studies={studies} total={total} loading={loading} error={error} storage={storage} uploads={uploads}
        q={q} setQ={setQ} period={period} setPeriod={setPeriod} range={range} setRange={setRange}
        onUpload={() => fileInputRef.current?.click()}
        onDropFiles={handleFiles}
        onRefresh={() => fetchStudies()}
        onOpenViewer={openViewer}
        onOpenReport={openReport}
        onShare={setShareFor}
        onAssign={(s) => setLinkFor({ fromUpload: false, seen: studies, items: [{ key: s.imagingStudyId, studyId: s.imagingStudyId }] })}
        onExport={exportStudy}
        onRetry={reextract}
        onDelete={setDeleteFor}
      />

      {shareFor && (
        <SharePanel
          key={shareFor.imagingStudyId}
          study={shareFor} pacsOnly={pacsOnly} centreName={activeCenter?.name || ''}
          onClose={() => setShareFor(null)} showToast={showToast}
        />
      )}

      {linkFor && (
        <PacsLink
          key={linkFor.fromUpload ? 'upload' : linkFor.items[0].key}
          pacsOnly={pacsOnly} fromUpload={linkFor.fromUpload} items={linkFor.items} studies={linkStudies} uploads={uploads}
          onAddFiles={() => fileInputRef.current?.click()}
          onClose={() => { setLinkFor(null); setUploads((u) => u.filter((x) => x.stage !== 'done')); fetchStudies(); }}
          placeStudy={placeStudy}
          onOpenViewer={openViewer}
          onOpenReport={openReport}
        />
      )}

      {deleteFor && (
        <div onClick={() => !deleteBusy && setDeleteFor(null)} style={{ position: 'fixed', inset: 0, zIndex: 12500, background: 'rgba(17,24,39,0.5)', display: 'flex', alignItems: vp.phone ? 'flex-end' : 'center', justifyContent: 'center', padding: vp.phone ? 0 : 20 }}>
          <div role="dialog" aria-modal="true" aria-label={t('cp.deleteTitle')} onClick={(e) => e.stopPropagation()}
            style={{ background: 'white', width: 440, maxWidth: '100%', borderRadius: vp.phone ? '20px 20px 0 0' : 20, padding: 24, fontFamily: "'Inter', system-ui, sans-serif", color: '#111827' }}>
            <h3 style={{ margin: 0, fontSize: 19, fontWeight: 700, color: '#B91C1C' }}>{t('cp.deleteTitle')}</h3>
            <div style={{ fontSize: 15, color: '#4B5563', margin: '6px 0 12px' }}>{titleCase(deleteFor.patientName) || t('cp.unknownPatient')}{deleteFor.studyDescription ? ` · ${titleCase(deleteFor.studyDescription)}` : ''}</div>
            <div style={{ background: '#FEF2F2', border: '1px solid #FECACA', borderRadius: 12, padding: '12px 14px', fontSize: 14, color: '#7F1D1D', lineHeight: 1.5 }}>{t('cp.deleteWarn')}</div>
            <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 16, flexWrap: 'wrap' }}>
              <button type="button" disabled={deleteBusy} onClick={() => setDeleteFor(null)} style={{ ...btn, border: '1px solid #D1D5DB', background: 'white', color: '#111827', flex: vp.phone ? 1 : 'none' }}>{t('cp.keepIt')}</button>
              <button type="button" disabled={deleteBusy} onClick={confirmDelete} style={{ ...btn, border: 'none', background: '#DC2626', color: 'white', flex: vp.phone ? 1 : 'none', opacity: deleteBusy ? 0.6 : 1 }}>{deleteBusy ? t('cp.deleting') : t('cp.deleteYes')}</button>
            </div>
          </div>
        </div>
      )}

      {toast && (
        <div role="status" style={{ position: 'fixed', left: vp.phone ? 12 : 'auto', right: vp.phone ? 12 : 24, bottom: 24, zIndex: 13000, padding: '12px 18px', borderRadius: 12, background: '#111827', color: toast.kind === 'ok' ? '#6EE7B7' : '#FCA5A5', fontSize: 15, fontWeight: 600, fontFamily: "'Inter', system-ui, sans-serif", boxShadow: '0 10px 30px rgba(0,0,0,.3)' }}>
          {toast.kind === 'ok' ? '✓ ' : '! '}{toast.text}
        </div>
      )}
    </div>
  );
}
