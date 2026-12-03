import { useEffect, useRef } from 'react';

// Screens that opened later sit on top, so only the newest one answers the Escape key.
const open = [];

/** Calls `fn` when Escape is pressed while `on` is true. */
export default function useEscape(fn, on = true) {
  const latest = useRef(fn);
  useEffect(() => { latest.current = fn; });
  useEffect(() => {
    if (!on) return undefined;
    const me = {};
    open.push(me);
    const onKey = (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented || open[open.length - 1] !== me) return;
      e.preventDefault();
      if (latest.current) latest.current();
    };
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('keydown', onKey); const i = open.indexOf(me); if (i >= 0) open.splice(i, 1); };
  }, [on]);
}
