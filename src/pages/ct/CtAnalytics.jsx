import { useEffect, useMemo, useState } from 'react';
import { NavLink } from 'react-router-dom';
import { ctApi, errorText } from './ctApi';
import { useCt, useIsPhone } from './ctHooks';
import { addDays, dayLabel, fromIso, monthKey, monthLabel, periodRange, plural, rupees, todayIst } from './ctFormat';
import CtIcon from './CtIcon';
import { saveBlob } from './useCtLookups';

const PERIODS = [['today', 'Today'], ['yesterday', 'Yesterday'], ['month', 'Month'], ['all', 'All time'], ['custom', 'Custom']];
const MODE_LABEL = { CASH: 'Cash', UPI: 'UPI', CARD: 'Card', NOT_GIVEN: 'Not given' };

function readPrefs() { try { return JSON.parse(sessionStorage.getItem('ct.analytics') || '{}'); } catch { return {}; } }
function writePrefs(p) { try { sessionStorage.setItem('ct.analytics', JSON.stringify(p)); } catch { /* fine */ } }

export default function CtAnalytics({ view }) {
  const { toast } = useCt();
  const phone = useIsPhone();
  const saved = readPrefs();
  const [period, setPeriod] = useState(saved.period || 'month');
  const [month, setMonth] = useState(saved.month || monthKey(todayIst()));
  const [custom, setCustom] = useState(saved.custom || { from: addDays(todayIst(), -13), to: todayIst() });
  const [group, setGroup] = useState('day');
  const [result, setResult] = useState({ key: null, view: null, report: null, chart: null });
  const [error, setError] = useState('');

  useEffect(() => { writePrefs({ period, month, custom }); }, [period, month, custom]);

  const range = useMemo(() => periodRange(period, { month, ...custom }), [period, month, custom]);
  const single = !!range.from && range.from === range.to;

  const key = `${view}|${range.from || ''}|${range.to}`;
  const loading = result.key !== key;
  // The last result of this view stays on screen while the next period loads.
  const report = result.view === view ? result.report : null;
  const chart = result.view === view ? result.chart : null;

  useEffect(() => {
    let alive = true;
    const get = view === 'profit' ? ctApi.profitReport : ctApi.revenueReport;
    const main = get(range.from, range.to);
    // A single day still shows the fortnight around it in the chart.
    const around = single ? get(addDays(range.to, -13), range.to) : main;
    Promise.all([main, around])
      .then(([r, c]) => { if (!alive) return; setResult({ key: `${view}|${range.from || ''}|${range.to}`, view, report: r, chart: c }); setError(''); })
      .catch((err) => alive && setError(errorText(err)));
    return () => { alive = false; };
  }, [view, range.from, range.to, single]);

  const rangeText = !report ? '' : report.from === report.to
    ? fromIso(report.from).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
    : `${dayLabel(report.from, 'date')} – ${dayLabel(report.to, 'date')} ${report.to.slice(0, 4)} · ${report.days.length} days`;

  const download = async () => {
    try { const res = await ctApi.exportExcel(range.from, range.to); saveBlob(res.data, `ct-calculations-${report?.from || 'all'}-to-${report?.to || ''}.xlsx`); }
    catch (err) { toast(errorText(err), { tone: 'bad' }); }
  };

  return (
    <div className="ct-page">
      <section className="ct-an-head">
        <div className="ct-an-title">
          <div className="ct-switch" role="tablist" aria-label="Analytics">
            <NavLink to="/ct/analytics" end role="tab" aria-selected={view === 'revenue'} className={view === 'revenue' ? 'on' : ''}>Revenue</NavLink>
            <NavLink to="/ct/analytics/profit" role="tab" aria-selected={view === 'profit'} className={view === 'profit' ? 'on' : ''}>Expenses &amp; profit</NavLink>
          </div>
          {!phone && <h1>{view === 'profit' ? 'Expenses and profit' : 'Revenue'}</h1>}
          <p className="ct-muted">{rangeText || ' '}</p>
        </div>
        <div className="ct-an-controls">
          <div className={`ct-seg${phone ? ' pills' : ''}`} role="radiogroup" aria-label="Period">
            {PERIODS.map(([k, l]) => <button key={k} type="button" role="radio" aria-checked={period === k} className={period === k ? 'on' : ''} onClick={() => setPeriod(k)}>{l}</button>)}
          </div>
          {period === 'month' && (
            <label className="ct-field inline">Month
              <input type="month" value={month} max={monthKey(todayIst())} onChange={(e) => e.target.value && setMonth(e.target.value)} />
            </label>
          )}
          {period === 'custom' && (
            <div className="ct-range">
              <label className="ct-field inline">From<input type="date" value={custom.from} max={custom.to} onChange={(e) => e.target.value && setCustom((c) => ({ ...c, from: e.target.value }))} /></label>
              <label className="ct-field inline">To<input type="date" value={custom.to} min={custom.from} max={todayIst()} onChange={(e) => e.target.value && setCustom((c) => ({ ...c, to: e.target.value }))} /></label>
            </div>
          )}
        </div>
      </section>

      {error && <div className="ct-alert bad" role="alert">{error}</div>}
      {loading && !report && <p className="ct-empty">Working out the numbers…</p>}
      {report && (view === 'profit'
        ? <ProfitView r={report} chart={chart} single={single} group={group} setGroup={setGroup} download={download} phone={phone} loading={loading} />
        : <RevenueView r={report} chart={chart} single={single} group={group} setGroup={setGroup} download={download} phone={phone} loading={loading} />)}
    </div>
  );
}

function Card({ label, value, sub, tone, dark }) {
  return (
    <div className={`ct-stat${dark ? ' dark' : ''}${tone === 'hero' ? ' hero' : ''}`}>
      <span>{label}</span><b className={tone && tone !== 'hero' ? tone : ''}>{value}</b>{sub && <small>{sub}</small>}
    </div>
  );
}

const pct = (part, whole) => (whole ? `${((part / whole) * 100).toFixed(1)}%` : '0%');

function axisTop(max) {
  if (max <= 0) return 1000;
  const step = max > 200000 ? 50000 : max > 50000 ? 10000 : max > 10000 ? 5000 : 1000;
  return Math.ceil(max / step) * step;
}

function Bars({ days, selected, segments, marker, height = 220, label }) {
  const max = axisTop(Math.max(1, ...days.map((d) => Math.max(segments.reduce((s, g) => s + Math.max(0, g.value(d)), 0), marker ? marker.value(d) : 0))));
  const h = (v) => Math.max(0, Math.round((v / max) * height));
  return (
    <div className="ct-chart" role="img" aria-label={label}>
      <div className="ct-chart-axis" style={{ height }}><span>{rupees(max)}</span><span>{rupees(max / 2)}</span><span>₹0</span></div>
      <div className="ct-chart-body">
        <div className="ct-chart-bars" style={{ height }}>
          {days.map((d) => {
            const dim = selected && selected !== d.date;
            const parts = segments.map((g) => ({ ...g, px: h(Math.max(0, g.value(d))) }));
            const tip = [dayLabel(d.date, 'short'), ...segments.map((g) => `${g.label} ${rupees(g.value(d))}`), marker ? `${marker.label} ${rupees(marker.value(d))}` : null].filter(Boolean).join(' · ');
            return (
              <div key={d.date} className={`ct-bar${dim ? ' dim' : ''}`} title={tip}>
                {[...parts].reverse().map((p) => <i key={p.key} style={{ height: p.px, background: p.colour }} />)}
                {marker && <em style={{ bottom: Math.max(0, h(marker.value(d)) - 2), background: marker.colour }} />}
              </div>
            );
          })}
        </div>
        <div className="ct-chart-x"><span>{days[0] && dayLabel(days[0].date, 'date')}</span><span>{days.length > 1 && dayLabel(days[days.length - 1].date, 'date')}</span></div>
      </div>
    </div>
  );
}

function Legend({ items }) {
  return (
    <div className="ct-legend">
      {items.map((i) => <span key={i.label}><i style={{ background: i.colour, height: i.line ? 3 : 10 }} />{i.label}</span>)}
    </div>
  );
}

function GroupSwitch({ group, setGroup }) {
  return (
    <div className="ct-seg sm" role="radiogroup" aria-label="Group by">
      <button type="button" role="radio" aria-checked={group === 'day'} className={group === 'day' ? 'on' : ''} onClick={() => setGroup('day')}>By day</button>
      <button type="button" role="radio" aria-checked={group === 'month'} className={group === 'month' ? 'on' : ''} onClick={() => setGroup('month')}>By month</button>
    </div>
  );
}

function RevenueView({ r, chart, single, group, setGroup, download, phone, loading }) {
  const t = r.totals;
  const chartDays = (chart || r).days;
  const best = r.days.reduce((b, d) => (d.net > (b?.net ?? -Infinity) ? d : b), null);
  const rows = group === 'month'
    ? [...r.months].reverse().map((m) => ({ key: m.month, label: monthLabel(m.month), ...m }))
    : [...r.days].reverse().filter((d) => d.patients > 0 || r.days.length <= 31).map((d) => ({ key: d.date, label: dayLabel(d.date, 'short'), ...d }));
  const topStudy = r.studies[0]?.patients || 1;
  return (
    <div className={`ct-an${loading ? ' is-loading' : ''}`}>
      <section className={`ct-stats five${phone ? ' phone-grid' : ''}`}>
        <Card label="Net amount" value={rupees(t.net)} sub="after less and incentive" tone="hero" />
        <Card label="Total amount" value={rupees(t.amount)} sub={`${rupees(t.avgPerPatient)} per patient`} />
        <Card label="Total less" value={rupees(t.less)} sub={`${pct(t.less, t.amount)} of amount`} tone="less" />
        <Card label="Total incentive" value={rupees(t.incentive)} sub={`${pct(t.incentive, t.amount)} of amount`} tone="inc" />
        <Card label="Patients" value={t.patients} sub={`${plural(t.films, 'film')} delivered`} />
      </section>

      <section className="ct-row-2">
        <div className="ct-card pad grow">
          <div className="ct-card-head tight">
            <h2>Net by day</h2>
            <Legend items={[{ label: 'Net', colour: '#0F766E' }, { label: 'Less + incentive', colour: '#F5C27A' }]} />
            {best && best.net > 0 && <span className="ct-muted push">Best day {dayLabel(best.date, 'date')} · {rupees(best.net)}</span>}
          </div>
          <Bars days={chartDays} selected={single ? r.to : null} height={phone ? 120 : 220} label="Net revenue by day"
            segments={[{ key: 'net', label: 'Net', colour: '#0F766E', value: (d) => d.net }, { key: 'cut', label: 'Less + incentive', colour: '#F5C27A', value: (d) => d.less + d.incentive }]} />
        </div>
        <div className="ct-card pad side">
          <h2>By study</h2>
          {r.studies.length === 0 && <p className="ct-empty sm">No patients in this period.</p>}
          {r.studies.slice(0, 8).map((s) => (
            <div key={s.name} className="ct-meter">
              <div><b>{s.name}</b><span className="num">{s.patients} · {rupees(s.amount)}</span></div>
              <i><em style={{ width: `${Math.round((s.patients / topStudy) * 100)}%` }} /></i>
            </div>
          ))}
          {r.modes.length > 0 && (
            <p className="ct-muted ct-modes">Collected: {r.modes.map((m) => `${MODE_LABEL[m.mode] || m.mode} ${rupees(m.collected)}`).join(' · ')}</p>
          )}
        </div>
      </section>

      <section className="ct-row-2">
        <div className="ct-card grow">
          <div className="ct-card-head">
            <h2>Breakdown</h2>
            <GroupSwitch group={group} setGroup={setGroup} />
            <button type="button" className="ct-btn push" onClick={download}><CtIcon name="download" size={16} /> Download Excel</button>
          </div>
          <div className="ct-table-wrap">
            <table className="ct-table">
              <thead><tr><th scope="col">{group === 'month' ? 'Month' : 'Day'}</th><th scope="col" className="num">Patients</th><th scope="col" className="num">Amount</th><th scope="col" className="num">Less</th><th scope="col" className="num">Incentive</th><th scope="col" className="num">Net</th></tr></thead>
              <tbody>
                {rows.map((x) => (
                  <tr key={x.key}><td><b>{x.label}</b></td><td className="num">{x.patients}</td><td className="num">{rupees(x.amount)}</td><td className="num less">{rupees(x.less)}</td><td className="num inc">{rupees(x.incentive)}</td><td className="num"><b>{rupees(x.net)}</b></td></tr>
                ))}
                {rows.length === 0 && <tr><td colSpan={6} className="ct-empty">No patients in this period.</td></tr>}
              </tbody>
              <tfoot><tr><td>Total</td><td className="num">{t.patients}</td><td className="num">{rupees(t.amount)}</td><td className="num less">{rupees(t.less)}</td><td className="num inc">{rupees(t.incentive)}</td><td className="num">{rupees(t.net)}</td></tr></tfoot>
            </table>
          </div>
        </div>
        <div className="ct-card pad side">
          <h2>Incentive by referring doctor</h2>
          {r.doctors.filter((d) => d.incentive > 0 || d.patients > 0).slice(0, 8).map((d) => (
            <div key={d.name} className="ct-person-row">
              <span className="ct-avatar sm warm">{d.name === 'Not given' ? '—' : d.name.replace(/^dr\.?\s+/i, '').split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase()}</span>
              <span className="grow"><b>{d.name}</b><small>{plural(d.patients, 'patient')}</small></span>
              <b className="num inc">{rupees(d.incentive)}</b>
            </div>
          ))}
          {r.doctors.length === 0 && <p className="ct-empty sm">No referrals in this period.</p>}
        </div>
      </section>
    </div>
  );
}

function ProfitView({ r, chart, single, group, setGroup, download, phone, loading }) {
  const t = r.totals;
  const chartDays = (chart || r).days;
  const outgoings = t.fee + t.variable + t.constant;
  const share = (v) => (outgoings ? Math.round((v / outgoings) * 100) : 0);
  const rows = group === 'month'
    ? [...r.months].reverse().map((m) => ({ key: m.month, label: monthLabel(m.month), ...m }))
    : [...r.days].reverse().map((d) => ({ key: d.date, label: dayLabel(d.date, 'short'), ...d }));
  const colour = { FEE: '#7C9CC9', VARIABLE: '#E8A33D', CONSTANT: '#98A2B3' };
  const typeLabel = { FEE: 'Fee', VARIABLE: 'Variable', CONSTANT: 'Constant' };
  return (
    <div className={`ct-an${loading ? ' is-loading' : ''}`}>
      <section className={`ct-stats six${phone ? ' phone-grid' : ''}`}>
        <Card label="Net revenue" value={rupees(t.net)} sub="after less and incentive" tone="teal" />
        <Card label="Reporting fee" value={rupees(t.fee)} sub={`${t.feePercent}% of net revenue`} tone="fee" />
        <Card label="Variable cost" value={rupees(t.variable)} sub={`${rupees(t.variablePerPatient)} per patient`} tone="inc" />
        <Card label="Constant cost" value={rupees(t.constant)} sub={`${rupees(t.constantPerDay)} per day`} />
        <Card label="Profit" value={rupees(t.profit)} sub={t.marginPercent == null ? 'no revenue yet' : `${t.marginPercent}% margin`} dark tone={t.profit < 0 ? 'neg' : ''} />
        <Card label="Break-even" value={t.breakEvenPatientsPerDay == null ? '—' : `${t.breakEvenPatientsPerDay} a day`}
          sub={t.breakEvenPatientsPerDay == null ? 'needs patients and costs' : `patients needed · you average ${t.avgPatientsPerDay}`} />
      </section>

      <section className="ct-row-2">
        <div className="ct-card pad grow">
          <div className="ct-card-head tight">
            <h2>Revenue against costs, by day</h2>
            <Legend items={[{ label: 'Constant', colour: '#98A2B3' }, { label: 'Reporting fee', colour: '#7C9CC9' }, { label: 'Variable', colour: '#F5C27A' }, { label: 'Net revenue', colour: '#0F766E', line: true }]} />
            <span className="ct-muted push">{t.lossDays ? `${t.lossDays} ${t.lossDays === 1 ? 'day' : 'days'} below costs` : 'Every day covered its costs'}</span>
          </div>
          <Bars days={chartDays} selected={single ? r.to : null} height={phone ? 120 : 220} label="Costs and net revenue by day"
            segments={[
              { key: 'c', label: 'Constant', colour: '#98A2B3', value: (d) => d.constant },
              { key: 'f', label: 'Fee', colour: '#7C9CC9', value: (d) => d.fee },
              { key: 'v', label: 'Variable', colour: '#F5C27A', value: (d) => d.variable },
            ]}
            marker={{ label: 'Net revenue', colour: '#0F766E', value: (d) => d.net }} />
        </div>
        <div className="ct-card pad side">
          <h2>Where the money goes</h2>
          <div className="ct-split3" aria-hidden="true">
            <i style={{ width: `${share(t.fee)}%`, background: colour.FEE }} />
            <i style={{ width: `${share(t.variable)}%`, background: '#F5C27A' }} />
            <i style={{ flex: 1, background: colour.CONSTANT }} />
          </div>
          <div className="ct-split3-labels"><span>Fee {share(t.fee)}%</span><span>Variable {share(t.variable)}%</span><span>Constant {outgoings ? 100 - share(t.fee) - share(t.variable) : 0}%</span></div>
          {r.costs.slice(0, 9).map((c) => (
            <div key={`${c.type}-${c.name}`} className="ct-cost-line">
              <i style={{ background: colour[c.type] }} /><b className="grow">{c.name}</b><small>{typeLabel[c.type]}</small><span className="num">{rupees(c.amount)}</span>
            </div>
          ))}
          {r.costs.length === 0 && <p className="ct-empty sm">No costs in this period yet.</p>}
        </div>
      </section>

      <section className="ct-card">
        <div className="ct-card-head">
          <h2>Profit and loss</h2>
          <GroupSwitch group={group} setGroup={setGroup} />
          <button type="button" className="ct-btn push" onClick={download}><CtIcon name="download" size={16} /> Download Excel</button>
        </div>
        <div className="ct-table-wrap">
          <table className="ct-table">
            <thead><tr><th scope="col">{group === 'month' ? 'Month' : 'Day'}</th><th scope="col" className="num">Patients</th><th scope="col" className="num">Net revenue</th><th scope="col" className="num">Reporting fee</th><th scope="col" className="num">Variable</th><th scope="col" className="num">Constant</th><th scope="col" className="num">Profit</th><th scope="col" className="num">Margin</th></tr></thead>
            <tbody>
              {rows.map((x) => (
                <tr key={x.key}>
                  <td><b>{x.label}</b></td><td className="num">{x.patients}</td><td className="num teal">{rupees(x.net)}</td><td className="num fee">{rupees(x.fee)}</td>
                  <td className="num inc">{rupees(x.variable)}</td><td className="num">{rupees(x.constant)}</td>
                  <td className={`num${x.profit < 0 ? ' neg' : ''}`}><b>{rupees(x.profit)}</b></td><td className="num ct-muted">{x.net ? `${Math.round((x.profit / x.net) * 100)}%` : '—'}</td>
                </tr>
              ))}
            </tbody>
            <tfoot><tr><td>Total</td><td className="num">{t.patients}</td><td className="num">{rupees(t.net)}</td><td className="num">{rupees(t.fee)}</td><td className="num">{rupees(t.variable)}</td><td className="num">{rupees(t.constant)}</td><td className={`num${t.profit < 0 ? ' neg' : ''}`}>{rupees(t.profit)}</td><td className="num">{t.marginPercent == null ? '—' : `${t.marginPercent}%`}</td></tr></tfoot>
          </table>
        </div>
        <p className="ct-hint pad">Profit = Net revenue − {t.feePercent}% reporting fee − variable costs − constant costs. Each monthly cost is spread evenly over the days of its month; change the fee in Settings.</p>
      </section>
    </div>
  );
}
