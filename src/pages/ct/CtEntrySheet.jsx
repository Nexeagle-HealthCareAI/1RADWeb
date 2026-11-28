import { useEffect, useMemo, useRef, useState } from 'react';
import { errorText } from './ctApi';
import { useCt } from './ctHooks';
import { dayLabel, rupees, toNumber } from './ctFormat';
import { blankRevenue, draftNet, filterList, revenueFromDraft, revenueProblem, revenueToDraft } from './ctRows';
import CtIcon from './CtIcon';

/** The phone form for one patient: big boxes, one-tap choices, the money worked out as you type. */
export default function CtEntrySheet({ date, row, number, lookups, onClose, onSave, onDelete }) {
  const { toast } = useCt();
  const [d, setD] = useState(() => (row ? revenueToDraft(row) : blankRevenue()));
  const [n, setN] = useState(number);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [newStudy, setNewStudy] = useState(false);
  const nameRef = useRef(null);
  const set = (patch) => { setD((x) => ({ ...x, ...patch })); setError(''); };

  useEffect(() => {
    const esc = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [onClose]);

  const topStudies = useMemo(() => {
    const list = [...lookups.studies].sort((a, b) => (b.uses || 0) - (a.uses || 0)).slice(0, 8);
    if (d.study && !list.some((s) => s.name === d.study)) list.unshift({ id: 'cur', name: d.study });
    return list;
  }, [lookups.studies, d.study]);
  const histories = useMemo(() => filterList(lookups.suggestions.histories, '', 6), [lookups.suggestions.histories]);
  const doctors = useMemo(() => filterList(lookups.suggestions.doctors, '', 5), [lookups.suggestions.doctors]);
  const historyParts = d.history.split(',').map((x) => x.trim()).filter(Boolean);
  const toggleHistory = (h) => {
    const has = historyParts.includes(h);
    set({ history: (has ? historyParts.filter((x) => x !== h) : [...historyParts, h]).join(', ') });
  };

  const pickStudy = (s) => {
    const patch = { study: s.name };
    if (s.rate && !toNumber(d.amount)) patch.amount = String(s.rate);
    set(patch);
  };

  const net = draftNet(d);
  const received = toNumber(d.amount) - toNumber(d.less);

  const submit = async (next) => {
    const problem = revenueProblem(d);
    if (problem) { setError(problem); return; }
    setBusy(true);
    try {
      if (newStudy && d.study.trim() && !lookups.studies.some((s) => s.name.toLowerCase() === d.study.trim().toLowerCase())) {
        await lookups.addStudy(d.study.trim(), toNumber(d.amount) || 0).catch(() => {});
      }
      await onSave(revenueFromDraft(d, date), row);
      if (next) {
        toast(`Saved ${d.patientName.trim()}`, { tone: 'ok', ms: 2500 });
        setD(blankRevenue(d));
        setN((x) => x + 1);
        setNewStudy(false);
        nameRef.current?.focus();
      } else onClose();
    } catch (err) {
      setError(err?.message || errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="ct-sheet-overlay" role="dialog" aria-modal="true" aria-label={row ? `Edit patient ${n}` : 'Add patient'}>
      <div className="ct-sheet-form">
        <header className="ct-sheet-head">
          <button type="button" className="ct-icon-btn" aria-label="Close" onClick={onClose}><CtIcon name="close" size={22} /></button>
          <div><b>{row ? `Patient ${n}` : `New patient · ${n}`}</b><small>{dayLabel(date)}</small></div>
          {row && <button type="button" className="ct-btn ghost sm danger" onClick={() => onDelete(row)}><CtIcon name="trash" size={16} /> Delete</button>}
        </header>

        <form className="ct-sheet-body" onSubmit={(e) => { e.preventDefault(); submit(!row); }} noValidate>
          <label className="ct-field">Patient name
            <input ref={nameRef} value={d.patientName} onChange={(e) => set({ patientName: e.target.value })} autoCapitalize="words" autoFocus={!row} enterKeyHint="next" />
          </label>

          <div className="ct-two">
            <label className="ct-field">Age
              <input value={d.age} onChange={(e) => set({ age: e.target.value.replace(/\D/g, '').slice(0, 3) })} inputMode="numeric" />
            </label>
            <div className="ct-field"><span>Sex</span>
              <div className="ct-seg" role="radiogroup" aria-label="Sex">
                {[['M', 'Male'], ['F', 'Female'], ['O', 'Other']].map(([v, l]) => (
                  <button key={v} type="button" role="radio" aria-checked={d.gender === v} className={d.gender === v ? 'on' : ''} onClick={() => set({ gender: d.gender === v ? '' : v })}>{l}</button>
                ))}
              </div>
            </div>
          </div>

          <div className="ct-field"><span>Study <small className="ct-muted">· a saved rate fills the amount</small></span>
            <div className="ct-chips" role="radiogroup" aria-label="Study">
              {topStudies.map((s) => (
                <button key={s.id} type="button" role="radio" aria-checked={d.study === s.name} className={`ct-chip-btn${d.study === s.name ? ' on' : ''}`} onClick={() => { setNewStudy(false); pickStudy(s); }}>{s.name}</button>
              ))}
              <button type="button" className={`ct-chip-btn add${newStudy ? ' on' : ''}`} onClick={() => { setNewStudy(true); set({ study: '' }); }}><CtIcon name="plus" size={14} width={2.4} /> New</button>
            </div>
            {newStudy && <input value={d.study} onChange={(e) => set({ study: e.target.value })} placeholder="Type the study, e.g. CT Angiography" aria-label="New study" autoFocus />}
          </div>

          <div className="ct-field"><span>History</span>
            {histories.length > 0 && (
              <div className="ct-chips">
                {histories.map((h) => (
                  <button key={h} type="button" aria-pressed={historyParts.includes(h)} className={`ct-chip-btn${historyParts.includes(h) ? ' on' : ''}`} onClick={() => toggleHistory(h)}>{h}</button>
                ))}
              </div>
            )}
            <input value={d.history} onChange={(e) => set({ history: e.target.value })} placeholder="e.g. Speaking & hearing problem" aria-label="History" />
          </div>

          <div className="ct-field"><span>Referred by</span>
            {doctors.length > 0 && (
              <div className="ct-chips scroll">
                {doctors.map((x) => (
                  <button key={x} type="button" aria-pressed={d.referredBy === x} className={`ct-chip-btn${d.referredBy === x ? ' on' : ''}`} onClick={() => set({ referredBy: d.referredBy === x ? '' : x })}>{x}</button>
                ))}
              </div>
            )}
            <input value={d.referredBy} onChange={(e) => set({ referredBy: e.target.value })} list="ct-doctors" placeholder="Doctor’s name, or Self" aria-label="Referred by" />
            <datalist id="ct-doctors">{lookups.suggestions.doctors.map((x) => <option key={x} value={x} />)}</datalist>
          </div>

          <div className="ct-two uneven">
            <div className="ct-field"><span>Film delivered</span>
              <div className="ct-seg" role="radiogroup" aria-label="Film delivered">
                {[['Y', 'Yes'], ['N', 'No']].map(([v, l]) => <button key={v} type="button" role="radio" aria-checked={d.film === v} className={d.film === v ? 'on' : ''} onClick={() => set({ film: v })}>{l}</button>)}
              </div>
            </div>
            <div className="ct-field"><span>Paid by</span>
              <div className="ct-seg" role="radiogroup" aria-label="Paid by">
                {[['CASH', 'Cash'], ['UPI', 'UPI'], ['CARD', 'Card']].map(([v, l]) => <button key={v} type="button" role="radio" aria-checked={d.paymentMode === v} className={d.paymentMode === v ? 'on' : ''} onClick={() => set({ paymentMode: v })}>{l}</button>)}
              </div>
            </div>
          </div>

          <div className="ct-three">
            <label className="ct-field">Amount<input value={d.amount} onChange={(e) => set({ amount: e.target.value })} inputMode="decimal" className="strong" /></label>
            <label className="ct-field less">Less<input value={d.less} onChange={(e) => set({ less: e.target.value })} inputMode="decimal" /></label>
            <label className="ct-field inc">Incentive<input value={d.incentive} onChange={(e) => set({ incentive: e.target.value })} inputMode="decimal" /></label>
          </div>
          {error && <div className="ct-alert bad" role="alert">{error}</div>}
          <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
        </form>

        <footer className="ct-sheet-foot">
          <div className="ct-sheet-sum">
            <span>Received <b>{Number.isNaN(received) ? '—' : rupees(received)}</b></span>
            <span>Net after incentive <b className="net">{net == null ? '—' : rupees(net)}</b></span>
          </div>
          <div className="ct-sheet-actions">
            <button type="button" className="ct-btn lg" onClick={() => (row ? onClose() : submit(false))} disabled={busy}>{row ? 'Cancel' : 'Save & close'}</button>
            <button type="button" className="ct-btn primary lg grow" onClick={() => submit(!row)} disabled={busy}>{busy ? 'Saving…' : row ? 'Save changes' : 'Save & next patient'}</button>
          </div>
        </footer>
      </div>
    </div>
  );
}
