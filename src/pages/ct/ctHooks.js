import { createContext, useContext, useEffect, useState } from 'react';

export const CtCtx = createContext(null);
export const useCt = () => useContext(CtCtx);

function useMedia(q) {
  const [on, setOn] = useState(() => typeof window !== 'undefined' && !!window.matchMedia?.(q).matches);
  useEffect(() => {
    const m = window.matchMedia?.(q);
    if (!m) return undefined;
    const change = () => setOn(m.matches);
    m.addEventListener?.('change', change);
    return () => m.removeEventListener?.('change', change);
  }, [q]);
  return on;
}

/** True on phone-sized screens (≤ 768px wide): bottom tabs, compact cards. */
export const useIsPhone = () => useMedia('(max-width: 768px)');

/** True when a spreadsheet would be cramped (phones and tablets held upright): use cards and a form. */
export const useIsNarrow = () => useMedia('(max-width: 900px)');
