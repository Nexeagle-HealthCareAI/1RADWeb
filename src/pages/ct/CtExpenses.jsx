import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ctApi, errorText } from './ctApi';
import { useCt, useIsNarrow, useIsPhone } from './ctHooks';
import { dayLabel, monthKey, monthLabel, plural, rupees, timeIst, todayIst, toNumber } from './ctFormat';
import { blankExpense, expenseFromDraft, expenseIsEmpty, expenseProblem, expenseToDraft, filterList } from './ctRows';
import CtDateBar from './CtDateBar';
import CtGrid from './CtGrid';
import CtIcon from './CtIcon';
import useCtLookups, { usePoll } from './useCtLookups';

const TYPES = [{ value: 'VARIABLE', label: 'Variable' }, { value: 'CONSTANT', label: 'Constant' }];
const MODES = [{ value: '', label: '—' }, { value: 'CASH', label: 'Cash' }, { value: 'UPI', label: 'UPI' }, { value: 'CARD', label: 'Card' }, { value: 'BANK', label: 'Bank' }];
const MODE_LABEL = { CASH: 'Cash', UPI: 'UPI', CARD: 'Card', BANK: 'Bank' };

export default function CtExpenses() {
  const { toast, feePercent } = useCt();
  const phone = useIsPhone();
  const narrow = useIsNarrow();   // cards + form instead of the spreadsheet
  const [params, setParams] = useSearchParams();
  const date = params.get('date') && params.get('date') <= todayIst() ? params.get('date') : todayIst();
  const setDate = (d) => setParams(d === todayIst() ? {} : { date: d }, { replace: true });

  const [loaded, setLoaded] = useState({ date: null, day: null, profit: null });
  const day = loaded.date === date ? loaded.day : null;
  const profit = loaded.date === date ? loaded.profit : null;
  const loading = loaded.date !== date;
  const setDay = useCallback((fn) => setLoaded((l) => ({ ...l, day: typeof fn === 'function' ? fn(l.day) : fn })), []);
  const setProfit = useCallback((p) => setLoaded((l) => ({ ...l, profit: p })), []);
  const [error, setError] = useState('');
  const [show, setShow] = useState('all');
  const [version, setVersion] = useState(0);
  const [editing, setEditing] = useState(null);  // phone form
  const [costForm, setCostForm] = useState(null); // constant cost form: {} new, or a cost
  const lookups = useCtLookups();

  const fetchDay = useCallback(() => Promise.all([ctApi.expenses(date), ctApi.profitReport(date, date).catch(() => null)]), [date]);
  const load = useCallback(() => fetchDay()
    .then(([d, p]) => { setLoaded({ date, day: d, profit: p }); setError(''); })
    .catch((err) => setError(errorText(err))), [fetchDay, date]);

  useEffect(() => {
    let alive = true;
    fetchDay()
      .then(([d, p]) => { if (alive) { setLoaded({ date, day: d, profit: p }); setError(''); } })
      .catch((err) => alive && setError(errorText(err)));
    return () => { alive = false; };
  }, [fetchDay, date]);
  usePoll(load, 30000, !editing && !costForm && !loading);

  const items = useMemo(() => day?.items || [], [day]);
  const shown = useMemo(() => items.filter((e) => show === 'all' || e.costType === (show === 'v' ? 'VARIABLE' : 'CONSTANT')), [items, show]);
  const t = useMemo(() => {
    const variable = items.filter((e) => e.costType === 'VARIABLE').reduce((s, e) => s + Number(e.amount), 0);
    const constant = items.filter((e) => e.costType === 'CONSTANT').reduce((s, e) => s + Number(e.amount), 0);
    return { variable, constant, spent: variable + constant, shownTotal: shown.reduce((s, e) => s + Number(e.amount), 0) };
  }, [items, shown]);

  const refreshAfterChange = () => { setVersion((v) => v + 1); ctApi.profitReport(date, date).then(setProfit).catch(() => {}); };

  const save = useCallback(async (body, original) => {
    try {
      const saved = original ? await ctApi.updateExpense(original.id, body) : await ctApi.addExpense(body);
      setDay((d) => ({ ...d, items: original ? d.items.map((x) => (x.id === saved.id ? saved : x)) : [...d.items.filter((x) => x.id !== saved.id), saved] }));
      refreshAfterChange();
      return saved;
    } catch (err) {
      if (err?.response?.status === 409 && err.response.data?.data) {
        const latest = err.response.data.data;
        setDay((d) => ({ ...d, items: d.items.map((x) => (x.id === latest.id ? latest : x)) }));
        toast(err.response.data.error, { tone: 'warn' });
      }
      throw new Error(errorText(err));
    }
  }, [toast, date]); // eslint-disable-line react-hooks/exhaustive-deps

  const remove = useCallback(async (row) => {
    try {
      await ctApi.deleteExpense(row.id);
      await load();
      refreshAfterChange();
      toast(`Deleted ${row.item}`, {
        ms: 8000,
        action: { label: 'Undo', run: async () => { try { await ctApi.restoreExpense(row.id); await load(); refreshAfterChange(); } catch (err) { toast(errorText(err), { tone: 'bad' }); } } },
      });
    } catch (err) { toast(errorText(err), { tone: 'bad' }); }
  }, [load, toast]); // eslint-disable-line react-hooks/exhaustive-deps

  const itemSuggest = useCallback((q) => {
    const s = q.trim().toLowerCase();
    return lookups.suggestions.expenseItems
      .filter((x) => !s || x.item.toLowerCase().includes(s)).slice(0, 8)
      .map((x) => ({
        value: x.item, label: x.item, hint: `${x.category ? `${x.category} · ` : ''}${x.costType === 'CONSTANT' ? 'Constant' : 'Variable'} · ${rupees(x.amount)}`,
        onPick: (row, set) => set({
          item: x.item, category: row.category || x.category || '', costType: x.costType || 'VARIABLE',
          ...(String(row.amount).trim() ? {} : { amount: String(x.amount) }),
          ...(row.paidTo ? {} : { paidTo: x.paidTo || '' }), ...(x.paymentMode ? { paymentMode: x.paymentMode } : {}),
        }),
      }));
  }, [lookups.suggestions.expenseItems]);
  const categorySuggest = useCallback((q) => filterList(lookups.suggestions.categories, q, 8).map((c) => ({ value: c, label: c })), [lookups.suggestions.categories]);

  const columns = useMemo(() => [
    { key: 'item', label: 'Item', type: 'auto', suggest: itemSuggest, placeholder: 'Type what the money was for' },
    { key: 'category', label: 'Category', type: 'auto', width: 160, suggest: categorySuggest },
    { key: 'costType', label: 'Type', type: 'select', width: 110, options: TYPES, cellClass: (d) => (d.costType === 'CONSTANT' ? 'type-c' : 'type-v') },
    { key: 'paidTo', label: 'Paid to', type: 'text', width: 160 },
    { key: 'paymentMode', label: 'Paid by', type: 'select', width: 84, options: MODES },
    { key: 'amount', label: 'Amount', type: 'number', width: 110, align: 'right' },
  ], [itemSuggest, categorySuggest]);
  const trailing = [{ key: 'by', label: 'Entered by', width: 120, render: (d) => <span className="ct-muted">{d.constantCostId ? 'Monthly cost · ' : ''}{d.createdByName ? `${d.createdByName.split(' ')[0]} · ${timeIst(d.createdAt)}` : ''}</span> }];

  const cons = day?.constants;
  const month = monthKey(date);
  const profitToday = profit?.totals?.profit;

  return (
    <div className="ct-page">
      <CtDateBar date={date} onChange={setDate} kind="expenses" version={version} compact={phone} />

      {phone ? (
        <section className="ct-stat card" aria-label="Day totals">
          <div className="ct-stat-row"><span>Spent · {dayLabel(date, 'short')}</span>
            {profitToday != null && <span>Profit <b className={profitToday < 0 ? 'neg' : 'pos'}>{rupees(profitToday)}</b></span>}</div>
          <b className="big">{rupees(t.spent)}</b>
          <div className="ct-splitbar" aria-hidden="true"><i style={{ width: `${t.spent ? (t.variable / t.spent) * 100 : 0}%` }} /></div>
          <div className="ct-stat-row"><span className="type-v-text">Variable {rupees(t.variable)}</span><span className="type-c-text">Constant {rupees(t.constant)}</span></div>
        </section>
      ) : (
        <section className="ct-stats four" aria-label="Day totals">
          <div className="ct-stat"><span>Variable today</span><b className="inc">{rupees(t.variable)}</b><small>goes up and down with the work done</small></div>
          <div className="ct-stat"><span>Constant paid today</span><b>{rupees(t.constant)}</b><small>the same every month, busy or quiet</small></div>
          <div className="ct-stat"><span>Spent today</span><b>{rupees(t.spent)}</b><small>{plural(items.length, 'entry', 'entries')}</small></div>
          <div className="ct-stat dark">
            <span>Profit today</span><b className={profitToday < 0 ? 'neg' : ''}>{profitToday == null ? '—' : rupees(profitToday)}</b>
            {profit && <small>net {rupees(profit.totals.net)} − {feePercent}% fee {rupees(profit.totals.fee)} − variable {rupees(profit.totals.variable)} − constant share {rupees(profit.totals.constant)}</small>}
          </div>
        </section>
      )}

      {error && <div className="ct-alert bad" role="alert">{error} <button type="button" className="ct-link" onClick={() => load()}>Try again</button></div>}

      <div className="ct-two-col">
        {!narrow ? (
          <section className="ct-card ct-sheet grow">
            <div className="ct-card-head">
              <h1>Expenses · {dayLabel(date)}</h1>
              <div className="ct-seg sm" role="radiogroup" aria-label="Show">
                {[['all', 'All'], ['v', 'Variable'], ['c', 'Constant']].map(([k, l]) => (
                  <button key={k} type="button" role="radio" aria-checked={show === k} className={show === k ? 'on' : ''} onClick={() => setShow(k)}>{l}</button>
                ))}
              </div>
            </div>
            {loading && !error ? <p className="ct-empty">Loading…</p> : (
              <CtGrid
                key={date}
                label={`Expenses on ${dayLabel(date)}`}
                rows={shown.map(expenseToDraft)}
                columns={columns}
                trailing={trailing}
                blank={(prev) => ({ ...blankExpense(prev), costType: show === 'c' ? 'CONSTANT' : 'VARIABLE' })}
                validate={expenseProblem}
                isEmpty={expenseIsEmpty}
                onSave={(d, original) => save(expenseFromDraft(d, date), original)}
                onDelete={(d) => remove(items.find((x) => x.id === d.id))}
                minWidth={860}
                footer={(
                  <tr>
                    <td colSpan={6} className="ct-grid-total">{show === 'all' ? 'Day total' : show === 'v' ? 'Variable total' : 'Constant total'} · {plural(shown.length, 'entry', 'entries')}</td>
                    <td className="num"><b>{rupees(t.shownTotal)}</b></td>
                    <td colSpan={2} />
                  </tr>
                )}
              />
            )}
            <p className="ct-hint pad">A saved item fills its category and type, so “Contrast” brings back Consumables · Variable. Monthly costs such as rent are set once on the right.</p>
          </section>
        ) : (
          <section className="ct-cards" aria-label="Expenses">
            {!loading && items.length === 0 && <p className="ct-empty">Nothing spent on {dayLabel(date, 'short')} yet.</p>}
            {[...items].reverse().map((e) => (
              <button key={e.id} type="button" className="ct-row-card" onClick={() => setEditing(e)}>
                <span className="ct-row-main">
                  <b className="ellipsis">{e.item}</b>
                  <span className="ct-row-meta">
                    <span className={`ct-chip ${e.costType === 'CONSTANT' ? 'type-c' : 'type-v'}`}>{e.costType === 'CONSTANT' ? 'Constant' : 'Variable'}</span>
                    <span className="ct-muted ellipsis">{[e.category, MODE_LABEL[e.paymentMode], e.createdByName && `by ${e.createdByName.split(' ')[0]}`].filter(Boolean).join(' · ')}</span>
                  </span>
                </span>
                <span className="ct-row-money"><b>{rupees(e.amount)}</b></span>
              </button>
            ))}
            <button type="button" className="ct-fab" onClick={() => setEditing({})}><CtIcon name="plus" size={22} width={2.4} /> Add expense</button>
          </section>
        )}

        <ConstantPanel cons={cons} month={month} date={date} onChanged={() => { load(); refreshAfterChange(); }} onEdit={setCostForm} />
      </div>

      {editing && (
        <ExpenseForm date={date} row={editing.id ? editing : null} lookups={lookups} onClose={() => setEditing(null)} onSave={save}
          onDelete={async (r) => { await remove(r); setEditing(null); }} />
      )}
      {costForm && (
        <ConstantForm cost={costForm.id ? costForm : null} month={month} onClose={() => setCostForm(null)}
          onSaved={() => { setCostForm(null); load(); refreshAfterChange(); }} />
      )}
    </div>
  );
}

function ConstantPanel({ cons, month, date, onChanged, onEdit }) {
  const { toast } = useCt();
  const [busy, setBusy] = useState(null);
  const pay = async (c) => {
    setBusy(c.id);
    try { await ctApi.payConstant(c.id, { month, date }); toast(`${c.name} marked paid for ${monthLabel(month)}`, { tone: 'ok' }); onChanged(); }
    catch (err) { toast(errorText(err), { tone: 'bad' }); }
    finally { setBusy(null); }
  };
  const unpay = async (c) => {
    setBusy(c.id);
    try { await ctApi.deleteExpense(c.paid.expenseId); toast(`${c.name} is due again for ${monthLabel(month)}`); onChanged(); }
    catch (err) { toast(errorText(err), { tone: 'bad' }); }
    finally { setBusy(null); }
  };
  return (
    <aside className="ct-card pad ct-constants" aria-label={`Monthly constant costs, ${monthLabel(month)}`}>
      <div className="ct-card-head tight">
        <h2>Constant costs · {monthLabel(month).split(' ')[0]}</h2>
        <b className="num">{cons ? rupees(cons.total) : ''}</b>
      </div>
      <p className="ct-hint">Set once; they repeat every month. Mark each one paid when it goes out. Profit counts them spread over the days of the month.</p>
      {cons && cons.items.length === 0 && <p className="ct-empty sm">No monthly costs yet. Add rent, salaries, the machine EMI and so on.</p>}
      <ul className="ct-cost-list">
        {cons?.items.map((c) => (
          <li key={c.id}>
            <button type="button" className="ct-cost-main" onClick={() => onEdit(c)} aria-label={`Edit ${c.name}`}>
              <b>{c.name}</b>
              <small>{c.dueDay ? `Due on the ${ordinal(c.dueDay)}` : 'Monthly'}{c.category ? ` · ${c.category}` : ''}{c.paid ? ` · paid ${c.paid.byName ? `by ${c.paid.byName.split(' ')[0]}` : ''}` : ''}</small>
            </button>
            <span className="num">{rupees(c.monthlyAmount)}</span>
            {c.paid
              ? <button type="button" className="ct-status paid" disabled={busy === c.id} onClick={() => unpay(c)} title="Paid. Click to mark as due again." aria-label={`${c.name} is paid. Mark as due again`}><CtIcon name="check" size={14} width={2.6} /> Paid</button>
              : <button type="button" className="ct-status due" disabled={busy === c.id} onClick={() => pay(c)} aria-label={`Mark ${c.name} paid for ${monthLabel(month)}`}>Mark paid</button>}
          </li>
        ))}
      </ul>
      {cons && <div className="ct-cost-foot"><span>Counted per day in profit</span><b className="num">{rupees(cons.perDay)} / day</b></div>}
      <button type="button" className="ct-btn dashed" onClick={() => onEdit({})}><CtIcon name="plus" size={16} /> Add a constant cost</button>
    </aside>
  );
}

function ordinal(n) {
  const s = ['th', 'st', 'nd', 'rd'], v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

function ConstantForm({ cost, month, onClose, onSaved }) {
  const { toast } = useCt();
  const [f, setF] = useState({
    name: cost?.name || '', category: cost?.category || '', monthlyAmount: cost ? String(cost.monthlyAmount) : '',
    dueDay: cost?.dueDay ? String(cost.dueDay) : '', fromMonth: month,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (p) => { setF((x) => ({ ...x, ...p })); setError(''); };
  const amountChanged = cost && toNumber(f.monthlyAmount) !== Number(cost.monthlyAmount);

  const submit = async (e) => {
    e.preventDefault();
    const amount = toNumber(f.monthlyAmount);
    if (!f.name.trim()) { setError('Name the cost, e.g. Rent.'); return; }
    if (Number.isNaN(amount) || amount < 0 || String(f.monthlyAmount).trim() === '') { setError('Type the monthly amount.'); return; }
    const due = f.dueDay ? Number(f.dueDay) : null;
    if (due != null && (due < 1 || due > 31)) { setError('Due day is 1 to 31.'); return; }
    setBusy(true);
    try {
      const body = { name: f.name.trim(), category: f.category.trim(), monthlyAmount: amount, dueDay: due, fromMonth: f.fromMonth };
      if (cost) await ctApi.updateConstant(cost.id, body); else await ctApi.addConstant(body);
      toast(cost ? `Saved ${body.name}` : `Added ${body.name}`, { tone: 'ok' });
      onSaved();
    } catch (err) { setError(errorText(err)); } finally { setBusy(false); }
  };
  const stop = async () => {
    setBusy(true);
    try { await ctApi.stopConstant(cost.id, f.fromMonth); toast(`${cost.name} stops from ${monthLabel(f.fromMonth)}`); onSaved(); }
    catch (err) { setError(errorText(err)); } finally { setBusy(false); }
  };

  return (
    <div className="ct-modal-overlay" role="dialog" aria-modal="true" aria-label={cost ? `Edit ${cost.name}` : 'Add a constant cost'}>
      <form className="ct-modal" onSubmit={submit} noValidate>
        <header><h2>{cost ? cost.name : 'Add a constant cost'}</h2><button type="button" className="ct-icon-btn" aria-label="Close" onClick={onClose}><CtIcon name="close" /></button></header>
        <label className="ct-field">Name<input value={f.name} onChange={(e) => set({ name: e.target.value })} placeholder="e.g. Rent, Staff salaries, CT machine EMI" autoFocus /></label>
        <div className="ct-two">
          <label className="ct-field">Monthly amount<input value={f.monthlyAmount} onChange={(e) => set({ monthlyAmount: e.target.value })} inputMode="decimal" /></label>
          <label className="ct-field">Due day <span className="ct-muted">(optional)</span><input value={f.dueDay} onChange={(e) => set({ dueDay: e.target.value.replace(/\D/g, '').slice(0, 2) })} inputMode="numeric" placeholder="1–31" /></label>
        </div>
        <label className="ct-field">Category <span className="ct-muted">(optional)</span><input value={f.category} onChange={(e) => set({ category: e.target.value })} placeholder="e.g. Premises, Staff, Machine" /></label>
        <label className="ct-field">{cost ? 'Change counts from' : 'Counts from'}
          <input type="month" value={f.fromMonth} onChange={(e) => set({ fromMonth: e.target.value })} />
          {amountChanged && <small className="ct-muted">Months before {monthLabel(f.fromMonth)} keep {rupees(cost.monthlyAmount)}.</small>}
        </label>
        {error && <div className="ct-alert bad" role="alert">{error}</div>}
        <footer>
          {cost && <button type="button" className="ct-btn ghost danger" onClick={stop} disabled={busy}>Stop from {monthLabel(f.fromMonth).split(' ')[0]}</button>}
          <span className="grow" />
          <button type="button" className="ct-btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="ct-btn primary" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
        </footer>
      </form>
    </div>
  );
}

function ExpenseForm({ date, row, lookups, onClose, onSave, onDelete }) {
  const [d, setD] = useState(() => (row ? expenseToDraft(row) : blankExpense()));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (p) => { setD((x) => ({ ...x, ...p })); setError(''); };
  const quick = lookups.suggestions.expenseItems.slice(0, 8);

  const submit = async (next) => {
    const problem = expenseProblem(d);
    if (problem) { setError(problem); return; }
    setBusy(true);
    try {
      await onSave(expenseFromDraft(d, date), row);
      if (next) setD(blankExpense(d)); else onClose();
    } catch (err) { setError(err?.message || errorText(err)); } finally { setBusy(false); }
  };

  return (
    <div className="ct-sheet-overlay" role="dialog" aria-modal="true" aria-label={row ? `Edit ${row.item}` : 'New expense'}>
      <div className="ct-sheet-form">
        <header className="ct-sheet-head">
          <button type="button" className="ct-icon-btn" aria-label="Close" onClick={onClose}><CtIcon name="close" size={22} /></button>
          <div><b>{row ? 'Edit expense' : 'New expense'}</b><small>{dayLabel(date)}</small></div>
          {row && <button type="button" className="ct-btn ghost sm danger" onClick={() => onDelete(row)}><CtIcon name="trash" size={16} /> Delete</button>}
        </header>
        <form className="ct-sheet-body" onSubmit={(e) => { e.preventDefault(); submit(!row); }} noValidate>
          <label className="ct-field">Amount
            <span className="ct-money-input"><span aria-hidden="true">₹</span><input value={d.amount} onChange={(e) => set({ amount: e.target.value })} inputMode="decimal" autoFocus={!row} /></span>
          </label>
          <label className="ct-field">What was it for?<input value={d.item} onChange={(e) => set({ item: e.target.value })} placeholder="e.g. Iohexol contrast 100 ml × 3" /></label>
          {quick.length > 0 && (
            <div className="ct-field"><span>Saved items <small className="ct-muted">· fill category and type</small></span>
              <div className="ct-chips">
                {quick.map((x) => (
                  <button key={x.item} type="button" aria-pressed={d.item === x.item} className={`ct-chip-btn${d.item === x.item ? ' on' : ''}`}
                    onClick={() => set({ item: x.item, category: x.category || '', costType: x.costType || 'VARIABLE', ...(String(d.amount).trim() ? {} : { amount: String(x.amount) }), paidTo: d.paidTo || x.paidTo || '', ...(x.paymentMode ? { paymentMode: x.paymentMode } : {}) })}>
                    {x.item.length > 22 ? `${x.item.slice(0, 21)}…` : x.item}
                  </button>
                ))}
              </div>
            </div>
          )}
          <div className="ct-field"><span>Cost type</span>
            <div className="ct-seg tall" role="radiogroup" aria-label="Cost type">
              <button type="button" role="radio" aria-checked={d.costType === 'VARIABLE'} className={d.costType === 'VARIABLE' ? 'on' : ''} onClick={() => set({ costType: 'VARIABLE' })} disabled={!!d.constantCostId}>Variable<small>rises with patients</small></button>
              <button type="button" role="radio" aria-checked={d.costType === 'CONSTANT'} className={d.costType === 'CONSTANT' ? 'on' : ''} onClick={() => set({ costType: 'CONSTANT' })}>Constant<small>same every month</small></button>
            </div>
          </div>
          <label className="ct-field">Category
            <input value={d.category} onChange={(e) => set({ category: e.target.value })} list="ct-cats" placeholder="e.g. Consumables" />
            <datalist id="ct-cats">{lookups.suggestions.categories.map((c) => <option key={c} value={c} />)}</datalist>
          </label>
          <div className="ct-two">
            <label className="ct-field">Paid to<input value={d.paidTo} onChange={(e) => set({ paidTo: e.target.value })} /></label>
            <div className="ct-field"><span>Paid by</span>
              <div className="ct-seg" role="radiogroup" aria-label="Paid by">
                {[['CASH', 'Cash'], ['UPI', 'UPI'], ['BANK', 'Bank']].map(([v, l]) => <button key={v} type="button" role="radio" aria-checked={d.paymentMode === v} className={d.paymentMode === v ? 'on' : ''} onClick={() => set({ paymentMode: v })}>{l}</button>)}
              </div>
            </div>
          </div>
          {error && <div className="ct-alert bad" role="alert">{error}</div>}
          <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
        </form>
        <footer className="ct-sheet-foot">
          <div className="ct-sheet-actions">
            <button type="button" className="ct-btn lg" onClick={() => (row ? onClose() : submit(false))} disabled={busy}>{row ? 'Cancel' : 'Save & close'}</button>
            <button type="button" className="ct-btn primary lg grow" onClick={() => submit(!row)} disabled={busy}>{busy ? 'Saving…' : row ? 'Save changes' : 'Save & add another'}</button>
          </div>
        </footer>
      </div>
    </div>
  );
}
