import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { t } from '../../i18n';
import useAuth from '../../auth/useAuth';
import { useBillingSettings } from '../../api/billing/billingSettingsApi';
import { fetchBills } from '../../api/billing/moneyApi';
import { moneyRole } from '../../pages/money/mnUtil';
import CollectSheet from '../../pages/money/CollectSheet';
import { formatToken } from '../../utils/tokenFormat';
import { getServiceLines } from '../../utils/appointmentServices';
import { STAGES, stageOf, countStages, moneyOf, nextStep, minutesSince, waitText, sexWord, rupees, groupRows } from './frontDeskRules';
import { shareOffIn } from '../../utils/shareOff';
import './frontDesk.css';

// The front desk: the day's list with one next step on each row, and a panel for
// everything else about the visit that is pressed. The board keeps the data and
// the actions; this file only draws them.

const LINE_WORD = { NOT_STARTED: 'fd.line.waiting', IN_PROGRESS: 'fd.line.inTest', SCANNED: 'fd.line.done', COMPLETED: 'fd.line.done', REPORTING: 'fd.line.done', REPORTED: 'fd.line.ready', DELIVERED: 'fd.line.given', CANCELLED: 'fd.line.cancelled' };
const PAGE = 60;

export default function FrontDesk({
  rows = [], loading = false, today, tab, onTab, filters, onFilters, search, onSearch,
  archive, modalities = [], doctors = [], requestsCount = 0, onRequests, onNew, isOverdue, paidIds, billsFrom,
  onArrive, onGive, onGiveLine, onEdit, onToken, onDetails, onChangeSender, onCancel, onReport, onMoneyChanged, oldListHref,
}) {
  const navigate = useNavigate();
  const { activeCenter, currentUser } = useAuth();
  const role = moneyRole(currentUser);
  const settings = useBillingSettings(activeCenter?.id);
  const [stage, setStage] = useState('all');
  const [openId, setOpenId] = useState(null);
  const [shown, setShown] = useState(PAGE);
  const [bills, setBills] = useState(() => new Map());
  const [collect, setCollect] = useState(null);
  const [notice, setNotice] = useState('');
  const [now, setNow] = useState(() => Date.now());
  const searchRef = useRef(null);

  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 60000); return () => clearInterval(id); }, []);

  // Bills for the visits on screen, so each row can say what is still to pay.
  const loadBills = useCallback(async () => {
    try {
      const map = new Map();
      let cursor = null;
      for (let page = 0; page < 6; page += 1) {
        const r = await fetchBills({ startDate: billsFrom, pageSize: 500, cursor });
        for (const b of r.items || []) if (b.appointmentId) map.set(b.appointmentId, b);
        cursor = r.nextCursor || null;
        if (!cursor) break;
      }
      setBills(map);
    } catch { /* the list still works; money shows from the paid list */ }
  }, [billsFrom]);
  useEffect(() => {
    const first = setTimeout(loadBills, 0);
    const id = setInterval(() => { if (!document.hidden) loadBills(); }, 30000);
    return () => { clearTimeout(first); clearInterval(id); };
  }, [loadBills]);

  // A visit that was just booked, marked arrived or cancelled changes its bill: read the bills again.
  const rowsMark = useMemo(() => rows.map((r) => `${r.appointmentId}:${r.status}`).join('|'), [rows]);
  useEffect(() => { if (!rowsMark) return undefined; const soon = setTimeout(loadBills, 600); return () => clearTimeout(soon); }, [rowsMark, loadBills]);

  const counts = useMemo(() => countStages(rows), [rows]);
  const list = useMemo(() => (stage === 'all' ? rows : rows.filter((r) => stageOf(r.status) === stage)), [rows, stage]);
  const open = useMemo(() => rows.find((r) => r.appointmentId === openId) || null, [rows, openId]);
  const lateCount = useMemo(() => (isOverdue ? rows.filter((r) => isOverdue(r.appointmentId)).length : 0), [rows, isOverdue]);
  const isToday = tab === 'TODAY' && filters.date === today;
  // Today's list is read in groups, starting with who needs the desk now. Any other day, or one stage on its own, stays a plain list.
  const ordered = useMemo(() => (isToday && stage === 'all'
    ? groupRows(list, (app) => nextStep(app, moneyOf(app, bills.get(app.appointmentId) || null, paidIds), isToday))
    : list.map((app) => ({ app, group: null }))), [list, bills, paidIds, isToday, stage]);
  const visible = ordered.slice(0, shown);
  const groupCount = useMemo(() => { const n = {}; for (const r of ordered) if (r.group) n[r.group] = (n[r.group] || 0) + 1; return n; }, [ordered]);

  // N opens a new visit and / goes to the search box, unless something is open or a box is being typed in.
  useEffect(() => {
    const onKey = (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey || collect) return;
      const el = e.target;
      if (el && (el.isContentEditable || /^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName))) return;
      if (document.querySelector('[role="dialog"]')) return;
      if (e.key === 'n' || e.key === 'N') { e.preventDefault(); onNew?.(); }
      else if (e.key === '/') { e.preventDefault(); searchRef.current?.focus(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [collect, onNew]);

  const facts = (app) => {
    const bill = bills.get(app.appointmentId) || null;
    const money = moneyOf(app, bill, paidIds);
    return { bill, money, step: nextStep(app, money, isToday), stage: stageOf(app.status) };
  };
  const senderOf = (app) => {
    const name = String(app.referredBy || '').trim();
    if (!name || name.toLowerCase() === 'self') return null;
    const share = getServiceLines(app).reduce((s, l) => s + (Number(l.referralCutValue) || 0), 0);
    return share > 0 ? { name, share, asked: shareOffIn(app.notes) } : null;
  };
  const take = (app, bill) => { if (bill) setCollect({ bill, sender: senderOf(app) }); else onDetails(app); };
  const afterPay = (res) => {
    setCollect(null);
    setNotice(res?.asked ? t('mn.pay.asked') : t('mn.pay.doneNoNo', { amount: rupees(res?.amount || 0) }));
    setTimeout(() => setNotice(''), 5000);
    loadBills();
    onMoneyChanged?.();
  };

  const whereText = (app, f) => {
    if (f.stage === 'waiting') { const m = minutesSince(app.arrivedAt, now); return m == null ? t('fd.st.waiting') : t('fd.st.waitingFor', { time: waitText(m) }); }
    return t(`fd.st.${f.stage}`);
  };
  const stepButton = (app, f, big) => {
    const cls = `fd-btn${big ? ' fd-btn-big' : ''}`;
    if (f.step === 'arrive') return <button type="button" className={`${cls} fd-btn-act`} onClick={() => onArrive(app)} data-testid="fd-arrive">{t('fd.arrived')}</button>;
    if (f.step === 'pay') return <button type="button" className={`${cls} fd-btn-go`} onClick={() => take(app, f.bill)} data-testid="fd-pay">{big ? t('fd.takeAmount', { amount: rupees(f.money.amount) }) : t('fd.take')}</button>;
    if (f.step === 'give') return <button type="button" className={`${cls} fd-btn-line`} onClick={() => onGive(app)} data-testid="fd-give">{t('fd.give')}</button>;
    return null;
  };
  const moneyCell = (f) => {
    if (f.money.kind === 'paid') return <span className="fd-paid">{t('fd.paid')}</span>;
    if (f.money.kind === 'due' || f.money.kind === 'part') return <span className="fd-due">{rupees(f.money.amount)}</span>;
    if (f.money.kind === 'noBill' && f.money.amount > 0) return <span className="fd-quiet">{rupees(f.money.amount)}</span>;
    return <span className="fd-quiet">{t('fd.none')}</span>;
  };
  const who = (app) => [app.patientAge, sexWord(app.patientGender) ? t(sexWord(app.patientGender)) : '', app.mobile].filter(Boolean).join(', ');
  const day = (iso) => (iso ? new Date(iso).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short' }) : '');
  const todayLabel = filters.date === today ? `${t('fd.today')}, ${day(`${today}T12:00:00+05:30`)}` : day(`${filters.date}T12:00:00+05:30`);

  const panel = open ? (() => {
    const f = facts(open);
    const lines = getServiceLines(open);
    const tok = open.tokenNo ?? open.dailyTokenNumber;
    const cancelled = f.stage === 'cancelled';
    const share = lines.reduce((s, l) => s + (Number(l.referralCutValue) || 0), 0);
    const self = !open.referredBy || String(open.referredBy).trim().toLowerCase() === 'self';
    return (
      <aside className="fd-panel" aria-label={t('fd.thisVisit')} data-testid="fd-panel">
        <button type="button" className="fd-link fd-quiet fd-panel-close" onClick={() => setOpenId(null)} data-testid="fd-panel-close">{t('fd.closePanel')}</button>
        <div>
          <div className="fd-bigtoken">{tok != null ? formatToken(tok) : t('fd.noToken')}</div>
          <h2 className="fd-name">{open.patientName}</h2>
          <div className="fd-quiet">{[who(open), open.ptid || open.patientIdentifier].filter(Boolean).join(', ')}</div>
          <div className={`fd-where fd-where-${f.stage}`}>{whereText(open, f)}{open.priority && open.priority !== 'ROUTINE' ? <span className="fd-urgent"> {t(open.priority === 'STAT' ? 'fd.emergency' : 'fd.urgent')}</span> : null}</div>
        </div>

        <div className="fd-sec">
          {lines.map((l, i) => {
            const st = String(l.status || '').toUpperCase();
            return (
              <div className="fd-line" key={l.id || i}>
                <span>{l.serviceName}<small>{t(LINE_WORD[st] || 'fd.line.waiting')}</small></span>
                <b>{rupees(l.amount)}</b>
                {!cancelled && (st === 'REPORTED' || st === 'DELIVERED') && l.id && (
                  <span className="fd-line-acts">
                    <button type="button" className="fd-link" onClick={() => onReport(open, l.id)} data-testid="fd-line-print">{t('fd.printReport')}</button>
                    {st === 'REPORTED' && lines.length > 1 && <button type="button" className="fd-link" onClick={() => onGiveLine(open, l)} data-testid="fd-line-give">{t('fd.giveThis')}</button>}
                  </span>
                )}
              </div>
            );
          })}
          <div className="fd-topay">
            <b>{f.money.kind === 'paid' ? t('fd.paidFull') : t('fd.toPay')}</b>
            <b data-testid="fd-panel-money">{f.money.kind === 'paid' ? '' : f.money.kind === 'none' ? t('fd.none') : rupees(f.money.amount)}</b>
          </div>
          {f.money.kind === 'part' && <div className="fd-quiet fd-small">{t('fd.partPaid', { paid: rupees(f.money.paid) })}</div>}
          {f.money.kind === 'noBill' && !cancelled && <div className="fd-quiet fd-small">{t('fd.noBillYet')}</div>}
          <div className="fd-quiet fd-small">{self ? t('fd.self') : t('fd.sentBy', { name: open.referredBy })}{!self && share > 0 ? ` ${t('fd.share', { amount: rupees(share) })}` : ''}</div>
          {!self && shareOffIn(open.notes) > 0 && f.money.kind !== 'paid' && <div className="fd-asked" data-testid="fd-asked">{t('fd.asked', { name: open.referredBy, amount: rupees(shareOffIn(open.notes)) })}</div>}
          {open.doctor && <div className="fd-quiet fd-small">{t('fd.reportBy', { name: open.doctor })}</div>}
        </div>

        {!cancelled && <div className="fd-acts">{stepButton(open, f, true)}{f.step === 'pay' && f.stage === 'ready' && <button type="button" className="fd-btn fd-btn-big fd-btn-line" onClick={() => onGive(open)}>{t('fd.give')}</button>}</div>}

        <div className="fd-links">
          {!cancelled && <button type="button" className="fd-link" onClick={() => onEdit(open)} data-testid="fd-edit">{t('fd.change')}</button>}
          {!cancelled && <button type="button" className="fd-link" onClick={() => onToken(open)} data-testid="fd-token">{t('fd.token')}</button>}
          {f.bill && <button type="button" className="fd-link" onClick={() => navigate(`/money/bills?q=${encodeURIComponent(f.bill.displayId || '')}`)} data-testid="fd-bill">{t('fd.openBill')}</button>}
          {!cancelled && <button type="button" className="fd-link" onClick={() => onChangeSender(open)} data-testid="fd-sender">{t('fd.changeSender')}</button>}
          <button type="button" className="fd-link" onClick={() => onDetails(open)} data-testid="fd-details">{t('fd.details')}</button>
          {!cancelled && f.stage !== 'given' && <button type="button" className="fd-link fd-bad" onClick={() => onCancel(open)} data-testid="fd-cancel">{t('fd.cancel')}</button>}
        </div>
      </aside>
    );
  })() : null;

  return (
    <div className={`fd${open ? ' has-panel' : ''}`} data-testid="fd">
      <div className="fd-main">
        <div className="fd-top">
          <h1>{t('nav.appointments')}</h1>
          <div className="fd-seg" role="group" aria-label={t('fd.whichDays')}>
            <button type="button" aria-pressed={tab === 'PAST'} className={tab === 'PAST' ? 'is-on' : ''} onClick={() => onTab('PAST')} data-testid="fd-tab-past">{t('fd.earlier')}</button>
            <button type="button" aria-pressed={tab === 'TODAY'} className={tab === 'TODAY' ? 'is-on' : ''} onClick={() => onTab('TODAY')} data-testid="fd-tab-today">{tab === 'TODAY' ? todayLabel : t('fd.today')}</button>
            <button type="button" aria-pressed={tab === 'FUTURE'} className={tab === 'FUTURE' ? 'is-on' : ''} onClick={() => onTab('FUTURE')} data-testid="fd-tab-future">{t('fd.coming')}</button>
          </div>
          {tab === 'PAST' && archive && (
            <span className="fd-range">
              <select className="fd-in" value={archive.mode} onChange={(e) => archive.onMode(e.target.value)} aria-label={t('fd.whichEarlier')} data-testid="fd-archive">
                <option value="YESTERDAY">{t('fd.yesterday')}</option><option value="RANGE">{t('fd.chooseDates')}</option><option value="ALL">{t('fd.allEarlier')}</option>
              </select>
              {archive.mode === 'RANGE' && (<>
                <input type="date" className="fd-in" value={archive.range.start || ''} max={today} onChange={(e) => archive.onRange({ ...archive.range, start: e.target.value })} aria-label={t('fd.from')} />
                <input type="date" className="fd-in" value={archive.range.end || ''} max={today} onChange={(e) => archive.onRange({ ...archive.range, end: e.target.value })} aria-label={t('fd.to')} />
              </>)}
            </span>
          )}
          <button type="button" className="fd-btn fd-btn-act fd-new" onClick={onNew} data-testid="fd-new">{t('fd.newVisit')}</button>
        </div>

        {(requestsCount > 0 || lateCount > 0) && (
          <div className="fd-note" data-testid="fd-note">
            <span>
              {requestsCount > 0 && <b>{t(requestsCount === 1 ? 'fd.requests.one' : 'fd.requests', { n: requestsCount })}</b>}
              {requestsCount > 0 && lateCount > 0 ? ' ' : ''}
              {lateCount > 0 && t(lateCount === 1 ? 'fd.late.one' : 'fd.late', { n: lateCount })}
            </span>
            {requestsCount > 0 && <button type="button" className="fd-link" onClick={onRequests} data-testid="fd-requests">{t('fd.checkThem')}</button>}
          </div>
        )}
        {notice && <div className="fd-done" role="status" data-testid="fd-notice">{notice}</div>}

        <div className="fd-find">
          <input ref={searchRef} className="fd-in fd-search" value={search} onChange={(e) => { onSearch(e.target.value); setShown(PAGE); }} placeholder={t('fd.find')} aria-label={t('fd.find')} data-testid="fd-search" />
          <select className="fd-in" value={filters.modality} onChange={(e) => onFilters({ ...filters, modality: e.target.value })} aria-label={t('filter.testType')} data-testid="fd-kind">
            <option value="ALL">{t('ab.allTests')}</option>{modalities.map((m) => <option key={m} value={m}>{m}</option>)}
          </select>
          <select className="fd-in" value={filters.doctor} onChange={(e) => onFilters({ ...filters, doctor: e.target.value })} aria-label={t('fd.doctor')} data-testid="fd-doctor">
            <option value="ALL">{t('ab.allDoctors')}</option>{doctors.map((d) => <option key={d} value={d}>{d}</option>)}
          </select>
        </div>

        <div className="fd-stages" role="group" aria-label={t('fd.where')}>
          {['all', ...STAGES].map((s) => (
            <button type="button" key={s} aria-pressed={stage === s} className={stage === s ? 'is-on' : ''} onClick={() => { setStage(s); setShown(PAGE); }} data-testid={`fd-stage-${s}`}>
              {t(`fd.stage.${s}`)} <i>{counts[s]}</i>
            </button>
          ))}
        </div>

        {loading && !rows.length ? <p className="fd-empty">{t('fd.loading')}</p>
          : !list.length ? <p className="fd-empty" data-testid="fd-empty">{search ? t('fd.nothingFound') : t('fd.nothing')}</p>
          : (
            <div className="fd-table" role="table" aria-label={t('nav.appointments')}>
              <div className="fd-row fd-head" role="row">
                <span role="columnheader">{t('ab.col.token')}</span><span role="columnheader">{t('ab.col.patient')}</span><span role="columnheader">{t('ab.col.tests')}</span>
                <span role="columnheader">{t('fd.col.where')}</span><span role="columnheader" className="fd-r">{t('fd.toPay')}</span><span role="columnheader" className="fd-r">{t('fd.col.next')}</span>
              </div>
              {visible.map(({ app, group }, i) => {
                const f = facts(app);
                const head = group && group !== visible[i - 1]?.group ? (
                  <div className="fd-group" role="row" data-testid={`fd-group-${group}`}>
                    <span role="rowheader"><b>{t(`fd.group.${group}`)}</b> <i>{groupCount[group]}</i></span><small>{t(`fd.group.${group}.sub`)}</small>
                  </div>
                ) : null;
                const tok = app.tokenNo ?? app.dailyTokenNumber;
                const tests = getServiceLines(app).map((l) => l.serviceName).filter(Boolean);
                const late = isOverdue?.(app.appointmentId);
                const self = !app.referredBy || String(app.referredBy).trim().toLowerCase() === 'self';
                return (
                  <Fragment key={app.appointmentId}>
                  {head}
                  <div role="row" tabIndex={0} data-testid="fd-row"
                    className={`fd-row${openId === app.appointmentId ? ' is-open' : ''}${f.stage === 'cancelled' ? ' is-cancelled' : ''}`}
                    onClick={() => setOpenId(app.appointmentId)} onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) setOpenId(app.appointmentId); }}>
                    <span role="cell" className="fd-tok">{tok != null ? formatToken(tok) : <span className="fd-quiet">{t('fd.noTokenShort')}</span>}</span>
                    <span role="cell" className="fd-who">
                      <b>{app.patientName}</b>
                      {app.priority && app.priority !== 'ROUTINE' && <span className="fd-urgent"> {t(app.priority === 'STAT' ? 'fd.emergency' : 'fd.urgent')}</span>}
                      <small>{who(app)}</small>
                    </span>
                    <span role="cell" className="fd-tests">{tests.join(', ') || t('fd.none')}<small>{self ? t('fd.walkIn') : app.referredBy}{tab !== 'TODAY' && app.dateTime ? `, ${day(app.dateTime)}` : ''}</small></span>
                    <span role="cell" className={`fd-where fd-where-${f.stage}${late ? ' is-late' : ''}`}>{whereText(app, f)}</span>
                    <span role="cell" className="fd-r fd-money">{moneyCell(f)}</span>
                    <span role="cell" className="fd-r fd-next" onClick={(e) => e.stopPropagation()}>{stepButton(app, f, false)}</span>
                  </div>
                  </Fragment>
                );
              })}
            </div>
          )}
        {list.length > shown && <button type="button" className="fd-link fd-more" onClick={() => setShown((n) => n + PAGE)} data-testid="fd-more">{t('fd.showMore', { n: list.length - shown })}</button>}
        <p className="fd-foot">{t('fd.hint')} {t('fd.keys')} {oldListHref && <a className="fd-link fd-quiet" href={oldListHref} data-testid="fd-old">{t('fd.oldList')}</a>}</p>
      </div>
      {panel}
      <CollectSheet open={!!collect} bill={collect?.bill || null} sender={collect?.sender || null} role={role} settings={settings} centre={activeCenter} onClose={() => setCollect(null)} onDone={afterPay} />
    </div>
  );
}
