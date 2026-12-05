import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import apiClient from '../api/apiClient';

/**
 * Key images for the report on screen, saved on the server against the exact
 * DICOM instance (so they survive reloads, other devices, printing, and feed
 * drafting from images). Owner = this visit study, or the PACS study.
 */
export const MAX_REPORT_PICTURES = 6;

/** The kept picture as the server draws it (a JPEG). Resolves to a Blob, or null when it cannot be read. */
export async function fetchKeyPicture(id, size = 1200) {
  try {
    const res = await apiClient.get(`/reporting/key-images/${id}/picture`, { params: { size }, responseType: 'blob', suppressErrorToast: true });   // a picture that cannot be read shows as a dash, not as an error
    return res?.data && res.data.size > 0 && /^image\//.test(res.data.type || 'image/jpeg') ? res.data : null;
  } catch { return null; }
}

export default function useKeyImages({ appointmentId, serviceId, studyId, notify, forReport = true }) {
  const [items, setItems] = useState([]);
  const owner = useMemo(() => (studyId
    ? { imagingStudyId: studyId }
    : appointmentId ? { appointmentId, appointmentServiceId: serviceId || null } : null),
  [appointmentId, serviceId, studyId]);

  useEffect(() => {
    let alive = true;
    if (!owner) return undefined;
    const params = owner.imagingStudyId
      ? { studyId: owner.imagingStudyId }
      : { appointmentId: owner.appointmentId, ...(owner.appointmentServiceId ? { serviceId: owner.appointmentServiceId } : {}) };
    apiClient.get('/reporting/key-images', { params })
      .then((res) => { if (alive) setItems(res?.data?.data || []); })
      .catch(() => { if (alive) setItems([]); });
    return () => { alive = false; setItems([]); };
  }, [owner]);

  const sops = useMemo(() => items.map(k => k.sopInstanceUid), [items]);

  /** Star / un-star one image. `file` needs sopInstanceUID; `asset` gives series + upload id. */
  const toggle = useCallback(async (file, asset, sliceIndex, voi = null) => {
    if (!owner) return;
    const sop = file?.sopInstanceUID;
    if (!sop) {
      notify?.('info', 'KEY IMAGE', 'Key images can be saved once this study has finished processing on the server.');
      return;
    }
    const existing = items.find(k => k.sopInstanceUid === sop);
    try {
      if (existing) {
        setItems(list => list.filter(k => k.id !== existing.id));
        await apiClient.delete(`/reporting/key-images/${existing.id}`);
      } else {
        const res = await apiClient.post('/reporting/key-images', {
          ...owner,
          studyAssetId: asset?.sourceAssetId || null,
          seriesInstanceUid: asset?.seriesUID || null,
          sopInstanceUid: sop,
          sliceIndex: Number.isFinite(sliceIndex) ? sliceIndex : null,
          // A picture kept while the report is being written prints in it (up to six).
          inReport: !!forReport && items.filter(k => k.inReport).length < MAX_REPORT_PICTURES,
          // The brightness on screen when it was kept, so it prints the way it was seen.
          ...(voi && Number.isFinite(voi.center) && Number.isFinite(voi.width) && voi.width > 1 ? { windowCenter: Math.round(voi.center * 10) / 10, windowWidth: Math.round(voi.width * 10) / 10 } : {}),
        });
        const saved = res?.data?.data;
        if (saved) setItems(list => (list.some(k => k.id === saved.id) ? list : [...list, saved]));
      }
    } catch (e) {
      if (existing) setItems(list => (list.some(k => k.id === existing.id) ? list : [...list, existing]));
      notify?.('warning', 'KEY IMAGE', e?.response?.data?.error || 'Could not save the key image.');
    }
  }, [owner, items, notify, forReport]);

  // Change a kept picture (caption, print switch, order, marks). Shown at once, put back if the server refuses.
  const itemsRef = useRef(items);
  useEffect(() => { itemsRef.current = items; }, [items]);
  const update = useCallback(async (id, patch) => {
    const before = itemsRef.current.find(k => k.id === id);
    if (!before) return false;
    setItems(list => list.map(k => (k.id === id ? { ...k, ...patch } : k)));
    try {
      const res = await apiClient.patch(`/reporting/key-images/${id}`, patch);
      const saved = res?.data?.data;
      if (saved) setItems(list => list.map(k => (k.id === id ? { ...k, ...saved } : k)));
      return true;
    } catch (e) {
      setItems(list => list.map(k => (k.id === id ? before : k)));
      notify?.('warning', 'PICTURE', e?.response?.data?.error || 'Could not save the change to this picture.');
      return false;
    }
  }, [notify]);

  const remove = useCallback(async (id) => {
    const before = itemsRef.current.find(k => k.id === id);
    if (!before) return false;
    setItems(list => list.filter(k => k.id !== id));
    try { await apiClient.delete(`/reporting/key-images/${id}`); return true; } catch (e) {
      setItems(list => (list.some(k => k.id === id) ? list : [...list, before]));
      notify?.('warning', 'PICTURE', e?.response?.data?.error || 'Could not remove this picture.');
      return false;
    }
  }, [notify]);

  return { keyImages: items, keyImageSops: sops, toggleKeyImage: toggle, updateKeyImage: update, removeKeyImage: remove };
}
