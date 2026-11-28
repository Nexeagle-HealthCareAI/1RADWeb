import { useCallback, useEffect, useState } from 'react';
import { ctApi } from './ctApi';

/** Saved studies (with rates) and the most-used names, for quick picks. */
export default function useCtLookups() {
  const [studies, setStudies] = useState([]);
  const [suggestions, setSuggestions] = useState({ doctors: [], histories: [], expenseItems: [], categories: [] });

  const reload = useCallback(() => {
    ctApi.studies().then((s) => setStudies(s || [])).catch(() => {});
    ctApi.suggestions().then((s) => s && setSuggestions(s)).catch(() => {});
  }, []);

  useEffect(() => { reload(); }, [reload]);

  const addStudy = useCallback(async (name, rate) => {
    const s = await ctApi.addStudy({ name, rate });
    setStudies((list) => [...list.filter((x) => x.id !== s.id), s]);
    return s;
  }, []);

  return { studies: studies.filter((s) => s.isActive !== false), allStudies: studies, setStudies, suggestions, reload, addStudy };
}

/** Re-fetch every `ms` while the page is visible and nobody is typing in it. */
export function usePoll(fn, ms, enabled = true) {
  useEffect(() => {
    if (!enabled) return undefined;
    const tick = () => {
      if (document.visibilityState !== 'visible') return;
      const a = document.activeElement;
      if (a && a.closest?.('.ct-grid, .ct-sheet-form')) return;
      fn();
    };
    const id = window.setInterval(tick, ms);
    const vis = () => { if (document.visibilityState === 'visible') tick(); };
    document.addEventListener('visibilitychange', vis);
    return () => { window.clearInterval(id); document.removeEventListener('visibilitychange', vis); };
  }, [fn, ms, enabled]);
}

/** Save a blob from the API as a file. */
export function saveBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}
