import { useEffect, useRef, useState } from 'react';
import { ctApi } from './ctApi';
import { addMonths, daysInMonth, fromIso, monthKey, monthLabel, todayIst } from './ctFormat';
import CtIcon from './CtIcon';

const WD = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

/**
 * Pick the month once, then tap a day. Days that already have entries carry a dot.
 * `kind` picks which dots: 'patients' or 'expenses'. `version` refreshes the dots.
 */
export default function CtDateBar({ date, onChange, kind = 'patients', version = 0, compact = false }) {
  const [month, setMonth] = useState(monthKey(date));
  const [seenDate, setSeenDate] = useState(date);
  const [counts, setCounts] = useState({});
  // A day picked from outside (e.g. Today) brings its month into view.
  if (seenDate !== date) { setSeenDate(date); setMonth(monthKey(date)); }
  const strip = useRef(null);
  const today = todayIst();

  useEffect(() => {
    let alive = true;
    ctApi.calendar(month).then((c) => alive && setCounts(c?.[kind] || {})).catch(() => {});
    return () => { alive = false; };
  }, [month, kind, version]);

  // Keep the chosen day in view on narrow screens.
  useEffect(() => {
    const el = strip.current?.querySelector('[aria-checked="true"]');
    el?.scrollIntoView?.({ block: 'nearest', inline: 'center' });
  }, [date, month]);

  const n = daysInMonth(month);
  const days = Array.from({ length: n }, (_, i) => {
    const iso = `${month}-${String(i + 1).padStart(2, '0')}`;
    return { iso, d: i + 1, wd: WD[fromIso(iso).getDay()], future: iso > today, has: !!counts[iso] };
  });
  const goMonth = (delta) => {
    const next = addMonths(month, delta);
    setMonth(next);
    // Jump to the same day in the new month (or its last day / today).
    const day = Math.min(Number(date.slice(8, 10)), daysInMonth(next));
    let iso = `${next}-${String(day).padStart(2, '0')}`;
    if (iso > today) iso = monthKey(today) === next ? today : `${next}-01`;
    if (iso <= today) onChange(iso);
  };
  const nextDisabled = addMonths(month, 1) > monthKey(today);

  return (
    <section className={`ct-datebar${compact ? ' compact' : ''}`} aria-label="Pick a day">
      <div className="ct-month">
        <button type="button" className="ct-icon-btn bordered" aria-label="Previous month" onClick={() => goMonth(-1)}><CtIcon name="left" size={16} /></button>
        <label className="ct-month-label">
          <span className="ct-eyebrow">Month</span>
          <input type="month" value={month} max={monthKey(today)} aria-label="Month"
            onChange={(e) => { if (e.target.value) { setMonth(e.target.value); const first = `${e.target.value}-01`; onChange(e.target.value === monthKey(today) ? today : first <= today ? first : today); } }} />
          <b aria-hidden="true">{monthLabel(month)}</b>
        </label>
        <button type="button" className="ct-icon-btn bordered" aria-label="Next month" disabled={nextDisabled} onClick={() => goMonth(1)}><CtIcon name="right" size={16} /></button>
      </div>
      <div className="ct-days" ref={strip} role="radiogroup" aria-label="Day">
        {days.map((x) => (
          <button key={x.iso} type="button" role="radio" aria-checked={x.iso === date} disabled={x.future}
            aria-label={`${fromIso(x.iso).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}${x.has ? `, ${counts[x.iso]} entries` : ''}`}
            className={`ct-day${x.iso === date ? ' on' : ''}${x.iso === today ? ' today' : ''}`} onClick={() => onChange(x.iso)}>
            <small>{x.wd}</small>{x.d}
            <i className={x.has ? `dot ${kind}` : 'dot'} aria-hidden="true" />
          </button>
        ))}
      </div>
      {date !== today && (
        <button type="button" className="ct-btn sm" onClick={() => onChange(today)}>Today</button>
      )}
    </section>
  );
}
