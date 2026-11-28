import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ctApi, errorText } from './ctApi';
import { useCt, useIsNarrow, useIsPhone } from './ctHooks';
import { dayLabel, plural, rupees, timeIst, todayIst } from './ctFormat';
import {
  blankRevenue, draftNet, filterList, revenueFromDraft, revenueFromPasted, revenueIsEmpty, revenueProblem,
  revenueToDraft, sumRevenue,
} from './ctRows';
import CtDateBar from './CtDateBar';
import CtGrid from './CtGrid';
import CtEntrySheet from './CtEntrySheet';
import CtIcon from './CtIcon';
import useCtLookups, { saveBlob, usePoll } from './useCtLookups';

const SEX = [{ value: '', label: '—' }, { value: 'M', label: 'M' }, { value: 'F', label: 'F' }, { value: 'O', label: 'O' }];
const FILM = [{ value: 'Y', label: 'Yes' }, { value: 'N', label: 'No' }];
const MODE = [{ value: '', label: '—' }, { value: 'CASH', label: 'Cash' }, { value: 'UPI', label: 'UPI' }, { value: 'CARD', label: 'Card' }];
const MODE_LABEL = { CASH: 'Cash', UPI: 'UPI', CARD: 'Card' };

function uniq(list) {
  const seen = new Set();
  const out = [];
  for (const raw of list) {
    const v = (raw || '').trim();
    if (v && !seen.has(v.toLowerCase())) { seen.add(v.toLowerCase()); out.push(v); }
  }
  return out;
}

export default function CtDaySheet() {
  const { toast } = useCt();
  const phone = useIsPhone();
  const narrow = useIsNarrow();   // cards + form instead of the spreadsheet
  const [params, setParams] = useSearchParams();
  const date = params.get('date') && params.get('date') <= todayIst() ? params.get('date') : todayIst();
  const setDate = (d) => setParams(d === todayIst() ? {} : { date: d }, { replace: true });

  // Rows belong to the day they were loaded for, so switching days never shows the old list.
  const [sheet, setSheet] = useState({ date: null, rows: [] });
  const rows = useMemo(() => (sheet.date === date ? sheet.rows : []), [sheet, date]);
  const setRows = useCallback((fn) => setSheet((s) => ({ ...s, rows: typeof fn === 'function' ? fn(s.rows) : fn })), []);
  const loading = sheet.date !== date;
  const [error, setError] = useState('');
  const [version, setVersion] = useState(0);
  const [search, setSearch] = useState('');
  const [pasted, setPasted] = useState(null);
  const [editing, setEditing] = useState(null);   // phone form: a row, or {} for new
  const lookups = useCtLookups();

  const load = useCallback(() => ctApi.revenue(date)
    .then((list) => { setSheet({ date, rows: list || [] }); setError(''); })
    .catch((err) => setError(errorText(err))), [date]);

  useEffect(() => {
    let alive = true;
    ctApi.revenue(date)
      .then((list) => { if (alive) { setSheet({ date, rows: list || [] }); setError(''); } })
      .catch((err) => alive && setError(errorText(err)));
    return () => { alive = false; };
  }, [date]);
  // Others at the centre may be entering patients too: refresh every 30 s.
  usePoll(load, 30000, !editing && !loading);

  const totals = useMemo(() => sumRevenue(rows), [rows]);
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r) => [r.patientName, r.referredBy, r.study, r.history].some((v) => (v || '').toLowerCase().includes(q)));
  }, [rows, search]);

  // ── saving ───────────────────────────────────────────────────────────────
  const save = useCallback(async (body, original) => {
    try {
      if (!original) {
        const created = await ctApi.addRevenue(body);
        setRows((rs) => [...rs.filter((r) => r.id !== created.id), created]);
        setVersion((v) => v + 1);
        return created;
      }
      const updated = await ctApi.updateRevenue(original.id, body);
      setRows((rs) => rs.map((r) => (r.id === updated.id ? updated : r)));
      return updated;
    } catch (err) {
      if (err?.response?.status === 409 && err.response.data?.data) {
        const latest = err.response.data.data;
        setRows((rs) => rs.map((r) => (r.id === latest.id ? latest : r)));
        toast(err.response.data.error, { tone: 'warn' });
      }
      throw new Error(errorText(err));
    }
  }, [toast, setRows]);

  const remove = useCallback(async (row) => {
    try {
      await ctApi.deleteRevenue(row.id);
      setRows((rs) => rs.filter((r) => r.id !== row.id));
      setVersion((v) => v + 1);
      toast(`Deleted ${row.patientName}`, {
        action: {
          label: 'Undo',
          run: async () => {
            try { const back = await ctApi.restoreRevenue(row.id); setRows((rs) => [...rs, back].sort((a, b) => a.createdAt.localeCompare(b.createdAt))); setVersion((v) => v + 1); }
            catch (err) { toast(errorText(err), { tone: 'bad' }); }
          },
        },
        ms: 8000,
      });
    } catch (err) {
      toast(errorText(err), { tone: 'bad' });
    }
  }, [toast, setRows]);

  const addPasted = async () => {
    const list = pasted.map(revenueFromPasted).filter((r) => r.patientName);
    try {
      const created = await ctApi.addRevenueBulk(date, list);
      setRows((rs) => [...rs, ...created]);
      setVersion((v) => v + 1);
      toast(`Added ${created.length} rows`, { tone: 'ok' });
      setPasted(null);
    } catch (err) {
      toast(errorText(err), { tone: 'bad' });
    }
  };

  // ── quick picks for the sheet ────────────────────────────────────────────
  const studySuggest = useCallback((q, d) => {
    const s = q.trim().toLowerCase();
    const list = lookups.studies
      .filter((x) => !s || x.name.toLowerCase().includes(s))
      .sort((a, b) => (a.name.toLowerCase().startsWith(s) ? 0 : 1) - (b.name.toLowerCase().startsWith(s) ? 0 : 1) || (b.uses || 0) - (a.uses || 0))
      .slice(0, 8)
      .map((x) => ({
        value: x.name, label: x.name, hint: x.rate ? rupees(x.rate) : undefined,
        onPick: (_row, set) => set({ study: x.name, ...(x.rate && !Number(d.amount) ? { amount: String(x.rate) } : {}) }),
      }));
    const exact = lookups.studies.some((x) => x.name.toLowerCase() === s);
    if (s && !exact) {
      const name = q.trim();
      list.push({
        value: name, label: `Save “${name}” as a new study`, action: true,
        onPick: (row, set) => {
          set({ study: name });
          lookups.addStudy(name, Number(row.amount) || 0)
            .then(() => toast(`Saved ${name}. It will be offered next time.`, { tone: 'ok' }))
            .catch((err) => toast(errorText(err), { tone: 'bad' }));
        },
      });
    }
    return list;
  }, [lookups, toast]);

  // What was typed today counts too, before the server's lists catch up.
  const doctorNames = useMemo(() => uniq([...rows.map((r) => r.referredBy), ...lookups.suggestions.doctors]), [rows, lookups.suggestions.doctors]);
  const historyNames = useMemo(() => uniq([...rows.flatMap((r) => (r.history || '').split(',')), ...lookups.suggestions.histories]), [rows, lookups.suggestions.histories]);

  const historySuggest = useCallback((q) => {
    // Several histories can go in one box, separated by commas: suggest for the last one.
    const parts = q.split(',');
    const last = parts.pop();
    const before = parts.map((p) => p.trim()).filter(Boolean);
    return filterList(historyNames.filter((h) => !before.includes(h)), last, 6)
      .map((h) => ({ value: [...before, h].join(', '), label: h }));
  }, [historyNames]);

  const doctorSuggest = useCallback((q) => filterList(doctorNames, q, 6).map((d) => ({ value: d, label: d })), [doctorNames]);

  const columns = useMemo(() => [
    { key: 'patientName', label: 'Patient name', type: 'text', width: 170, placeholder: 'Type a name to add a patient' },
    { key: 'age', label: 'Age', type: 'number', width: 50, align: 'right' },
    { key: 'gender', label: 'Sex', type: 'select', width: 58, options: SEX },
    { key: 'study', label: 'Study', type: 'auto', width: 140, suggest: studySuggest },
    { key: 'history', label: 'History', type: 'auto', suggest: historySuggest },  // takes the spare width
    { key: 'referredBy', label: 'Referred by', type: 'auto', width: 140, suggest: doctorSuggest },
    { key: 'film', label: 'Film', type: 'select', width: 64, options: FILM },
    { key: 'amount', label: 'Amount', type: 'number', width: 84, align: 'right' },
    { key: 'less', label: 'Less', type: 'number', width: 70, align: 'right', cellClass: () => 'less' },
    { key: 'incentive', label: 'Incentive', type: 'number', width: 82, align: 'right', cellClass: () => 'inc' },
    { key: 'paymentMode', label: 'Paid by', type: 'select', width: 76, options: MODE },
  ], [studySuggest, historySuggest, doctorSuggest]);

  const trailing = [
    { key: 'net', label: 'Net', width: 86, align: 'right', render: (d) => { const n = draftNet(d); return <b>{n == null ? '—' : rupees(n)}</b>; } },
    { key: 'by', label: 'Entered by', width: 98, render: (d) => <span className="ct-muted">{d.createdByName ? `${d.createdByName.split(' ')[0]} · ${timeIst(d.createdAt)}` : ''}</span> },
  ];

  const download = async () => {
    try { const res = await ctApi.exportExcel(date, date); saveBlob(res.data, `ct-${date}.xlsx`); }
    catch (err) { toast(errorText(err), { tone: 'bad' }); }
  };

  const title = dayLabel(date);

  return (
    <div className="ct-page">
      <CtDateBar date={date} onChange={setDate} kind="patients" version={version} compact={phone} />

      <section className={`ct-stats${phone ? ' phone' : ''}`} aria-label={`Totals for ${title}`}>
        {phone ? (
          <div className="ct-stat hero">
            <span>Net · {dayLabel(date, 'short')} · {plural(totals.count, 'patient')}</span>
            <b>{rupees(totals.net)}</b>
            <div className="ct-stat-split">
              <span><small>Amount</small>{rupees(totals.amount)}</span>
              <span><small>Less</small>{rupees(totals.less)}</span>
              <span><small>Incentive</small>{rupees(totals.incentive)}</span>
            </div>
          </div>
        ) : (
          <>
            <div className="ct-stat"><span>Patients</span><b>{totals.count}</b><small>{plural(totals.films, 'film')} delivered</small></div>
            <div className="ct-stat"><span>Amount</span><b>{rupees(totals.amount)}</b><small>{totals.count ? `${rupees(totals.amount / totals.count)} per patient` : '—'}</small></div>
            <div className="ct-stat"><span>Less given</span><b className="less">{rupees(totals.less)}</b></div>
            <div className="ct-stat"><span>Incentive given</span><b className="inc">{rupees(totals.incentive)}</b></div>
            <div className="ct-stat hero"><span>Net for the day</span><b>{rupees(totals.net)}</b><small>Amount − Less − Incentive</small></div>
          </>
        )}
      </section>

      {error && <div className="ct-alert bad" role="alert">{error} <button type="button" className="ct-link" onClick={() => load()}>Try again</button></div>}

      {!narrow && (
        <section className="ct-card ct-sheet">
          <div className="ct-card-head">
            <h1>{title}</h1>
            <span className="ct-muted">Type straight into the rows. Each row saves when you leave it.</span>
            <label className="ct-search">
              <CtIcon name="search" size={16} stroke="#667085" />
              <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Find patient or doctor" aria-label="Find patient or doctor" />
            </label>
            <button type="button" className="ct-btn" onClick={download}><CtIcon name="download" size={16} /> Excel</button>
          </div>
          {pasted && (
            <div className="ct-confirm" role="alert">
              <span>Add {pasted.filter((c) => (c[0] || '').trim()).length} pasted rows to {title}? Columns: Name, Age, Sex, Study, History, Referred by, Film, Amount, Less, Incentive, Paid by.</span>
              <button type="button" className="ct-btn primary sm" onClick={addPasted}>Add rows</button>
              <button type="button" className="ct-btn ghost sm" onClick={() => setPasted(null)}>Cancel</button>
            </div>
          )}
          {loading && !error ? <p className="ct-empty">Loading {title}…</p> : (
            <CtGrid
              key={date}
              label={`Patients on ${title}`}
              rows={shown.map(revenueToDraft)}
              columns={columns}
              trailing={trailing}
              blank={blankRevenue}
              validate={revenueProblem}
              isEmpty={revenueIsEmpty}
              onSave={(d, original) => save(revenueFromDraft(d, date), original)}
              onDelete={(d) => remove(rows.find((r) => r.id === d.id))}
              onPasteRows={setPasted}
              rowTitle={(d) => d.updatedByName ? `Changed by ${d.updatedByName}` : undefined}
              minWidth={1300}
              footer={(
                <tr>
                  <td colSpan={8} className="ct-grid-total">Day total · {plural(totals.count, 'patient')} · {plural(totals.films, 'film')} delivered</td>
                  <td className="num">{rupees(totals.amount)}</td>
                  <td className="num less">{rupees(totals.less)}</td>
                  <td className="num inc">{rupees(totals.incentive)}</td>
                  <td />
                  <td className="num"><b>{rupees(totals.net)}</b></td>
                  <td colSpan={2} />
                </tr>
              )}
            />
          )}
          <div className="ct-keys">
            <span><kbd>Tab</kbd> next box</span><span><kbd>Enter</kbd> save, next row</span><span><kbd>↑</kbd><kbd>↓</kbd> move rows</span>
            <span><kbd>Ctrl</kbd><kbd>D</kbd> copy the box above</span><span><kbd>Esc</kbd> undo typing</span><span>Paste rows from Excel into the empty name box</span>
          </div>
        </section>
      )}

      {narrow && (
        <section className="ct-cards" aria-label={`Patients on ${title}`}>
          {loading && !error && <p className="ct-empty">Loading…</p>}
          {!loading && rows.length === 0 && <p className="ct-empty">No patients yet on {dayLabel(date, 'short')}. Tap “Add patient”.</p>}
          {[...rows].reverse().map((r, i) => (
            <button key={r.id} type="button" className="ct-row-card" onClick={() => setEditing(r)}>
              <span className="ct-row-n">{rows.length - i}</span>
              <span className="ct-row-main">
                <b className="ellipsis">{r.patientName}{(r.age != null || r.gender) && <span className="ct-muted"> · {r.age ?? ''}{r.gender || ''}</span>}</b>
                <span className="ct-row-meta">
                  {r.study && <span className="ct-chip study">{r.study}</span>}
                  <span className="ct-muted ellipsis">{r.referredBy || 'No referral'}{r.paymentMode ? ` · ${MODE_LABEL[r.paymentMode]}` : ''}</span>
                </span>
              </span>
              <span className="ct-row-money">
                <b>{rupees(r.net)}</b>
                <small className={r.incentive ? 'inc' : 'ct-muted'}>{r.incentive ? `inc ${rupees(r.incentive)}` : r.createdByName ? `by ${r.createdByName.split(' ')[0]}` : ''}</small>
              </span>
            </button>
          ))}
          <button type="button" className="ct-fab" onClick={() => setEditing({})}><CtIcon name="plus" size={22} width={2.4} /> Add patient</button>
        </section>
      )}

      {editing && (
        <CtEntrySheet
          date={date}
          row={editing.id ? editing : null}
          number={editing.id ? rows.findIndex((r) => r.id === editing.id) + 1 : rows.length + 1}
          lookups={{ ...lookups, suggestions: { ...lookups.suggestions, doctors: doctorNames, histories: historyNames } }}
          onClose={() => setEditing(null)}
          onSave={save}
          onDelete={async (r) => { await remove(r); setEditing(null); }}
        />
      )}
    </div>
  );
}
