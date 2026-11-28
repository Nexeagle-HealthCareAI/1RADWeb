import { useCallback, useEffect, useMemo, useState } from 'react';
import { ctApi, errorText } from './ctApi';
import { useCt, useIsPhone } from './ctHooks';
import { avatarColours, dateIst, dayLabel, initials, timeIst, todayIst } from './ctFormat';
import CtIcon from './CtIcon';

const ACTIONS = [['', 'All'], ['ADD', 'Added'], ['EDIT', 'Changed'], ['DELETE', 'Deleted'], ['SIGN', 'Sign-ins']];
const BADGE = {
  ADD: ['Added', 'add'], EDIT: ['Changed', 'edit'], DELETE: ['Deleted', 'del'], RESTORE: ['Restored', 'add'],
  PAY: ['Paid', 'edit'], SETTINGS: ['Settings', 'edit'], SIGN_IN: ['Signed in', 'sign'], NEW_DEVICE: ['New device', 'new'],
  SWITCH: ['Switched', 'sign'], BLOCK: ['Blocked', 'del'], UNBLOCK: ['Unblocked', 'sign'],
};

/** Every addition, change, deletion and sign-in: who, when and on which device. Nothing here can be edited. */
export default function CtActivity() {
  const { me, toast } = useCt();
  const phone = useIsPhone();
  const [date, setDate] = useState(todayIst());
  const [action, setAction] = useState('');
  const [personId, setPersonId] = useState('');
  const [data, setData] = useState(null);
  const [devices, setDevices] = useState([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');

  const [reload, setReload] = useState(0);
  const load = useCallback(() => setReload((n) => n + 1), []);

  useEffect(() => {
    let alive = true;
    Promise.all([
      ctApi.activity({ from: date, to: date, action: action || undefined, personId: personId || undefined }),
      ctApi.devices(),
    ])
      .then(([a, d]) => { if (alive) { setData(a); setDevices(d); setError(''); } })
      .catch((err) => alive && setError(errorText(err)));
    return () => { alive = false; };
  }, [date, action, personId, reload]);

  const people = useMemo(() => data?.people || [], [data]);

  const restore = async (e) => {
    setBusy(String(e.id));
    try {
      if (e.entityType === 'REVENUE') await ctApi.restoreRevenue(e.entityId);
      else await ctApi.restoreExpense(e.entityId);
      toast('Restored', { tone: 'ok' });
      load();
    } catch (err) { toast(errorText(err), { tone: 'bad' }); } finally { setBusy(''); }
  };

  const block = async (d) => {
    setBusy(d.id);
    try {
      if (d.isBlocked) await ctApi.unblockDevice(d.id); else await ctApi.blockDevice(d.id);
      toast(d.isBlocked ? `Unblocked ${d.name}` : `Blocked ${d.name}. It is signed out now.`, { tone: d.isBlocked ? 'ok' : 'warn' });
      load();
    } catch (err) { toast(errorText(err), { tone: 'bad' }); } finally { setBusy(''); }
  };

  const [renaming, setRenaming] = useState(null);   // { id, name }
  const rename = async (e) => {
    e.preventDefault();
    const name = renaming.name.trim();
    if (!name) return;
    try { await ctApi.renameDevice(renaming.id, name); setRenaming(null); load(); } catch (err) { toast(errorText(err), { tone: 'bad' }); }
  };

  // Deleted rows that are still deleted can be brought back from here.
  const deletedIds = useMemo(() => {
    const later = new Set();
    const out = new Set();
    for (const e of data?.items || []) {   // newest first
      if (e.action === 'RESTORE') later.add(e.entityId);
      if (e.action === 'DELETE' && !later.has(e.entityId) && (e.entityType === 'REVENUE' || e.entityType === 'EXPENSE')) out.add(e.id);
    }
    return out;
  }, [data]);

  return (
    <div className="ct-page">
      <div className="ct-two-col">
        <section className="grow ct-activity">
          <div className="ct-an-title">
            <h1>Activity log</h1>
            <p className="ct-muted">Every addition, change and deletion, with who did it and on which device. Nothing here can be edited.</p>
          </div>
          <div className="ct-filters">
            <div className={`ct-seg${phone ? ' pills' : ''}`} role="radiogroup" aria-label="Action">
              {ACTIONS.map(([k, l]) => <button key={k || 'all'} type="button" role="radio" aria-checked={action === k} className={action === k ? 'on' : ''} onClick={() => setAction(k)}>{l}</button>)}
            </div>
            {people.length > 0 && (
              <div className="ct-chips" role="radiogroup" aria-label="Person">
                <button type="button" role="radio" aria-checked={!personId} className={`ct-chip-btn person${!personId ? ' on' : ''}`} onClick={() => setPersonId('')}>Everyone</button>
                {people.map((p) => (
                  <button key={p.personId} type="button" role="radio" aria-checked={personId === p.personId} className={`ct-chip-btn person${personId === p.personId ? ' on' : ''}`} onClick={() => setPersonId(p.personId)}>
                    <span className="ct-avatar xs" style={avatarColours(p.name)}>{initials(p.name)}</span>{p.name.split(' ')[0]}
                  </button>
                ))}
              </div>
            )}
            <label className="ct-field inline push">Date<input type="date" value={date} max={todayIst()} onChange={(e) => e.target.value && setDate(e.target.value)} /></label>
          </div>

          {error && <div className="ct-alert bad" role="alert">{error}</div>}
          <div className="ct-card">
            <div className="ct-card-head tight"><b>{dayLabel(date)}</b><span className="ct-muted push">{data ? `${data.items.length} events` : ''}</span></div>
            {!data && !error && <p className="ct-empty">Loading…</p>}
            {data && data.items.length === 0 && <p className="ct-empty">Nothing matches these filters on this day.</p>}
            <ol className="ct-log">
              {data?.items.map((e) => {
                const [label, tone] = BADGE[e.action] || [e.action, 'sign'];
                return (
                  <li key={e.id}>
                    <time dateTime={e.at}>{timeIst(e.at)}</time>
                    <span className="ct-avatar" style={avatarColours(e.personName || '?')}>{initials(e.personName || '?')}</span>
                    <div className="grow">
                      <div className="ct-log-line"><b>{e.personName || 'Before a name was picked'}</b><span className={`ct-badge ${tone}`}>{label}</span><span>{e.summary}</span></div>
                      {e.changes && (
                        <div className="ct-diffs">
                          {Object.entries(e.changes).map(([field, ch]) => (
                            <span key={field}><span className="ct-muted">{field}</span> <s>{ch.from}</s> → <ins>{ch.to}</ins></span>
                          ))}
                        </div>
                      )}
                      <small className="ct-muted">{e.deviceName || 'Unknown device'}{e.forDate && e.forDate !== date ? ` · for ${dayLabel(e.forDate, 'date')}` : ''}</small>
                    </div>
                    {deletedIds.has(e.id) && <button type="button" className="ct-btn sm" disabled={busy === String(e.id)} onClick={() => restore(e)}><CtIcon name="undo" size={14} /> Restore</button>}
                  </li>
                );
              })}
            </ol>
          </div>
        </section>

        <aside className="ct-side">
          <div className="ct-card pad">
            <h2>{date === todayIst() ? 'Today' : dayLabel(date, 'date')} by person</h2>
            {people.length === 0 && <p className="ct-empty sm">No changes on this day.</p>}
            {people.map((p) => (
              <div key={p.personId} className="ct-person-row">
                <span className="ct-avatar" style={avatarColours(p.name)}>{initials(p.name)}</span>
                <span className="grow"><b>{p.name}</b><small>{p.added} added · {p.changed} changed · {p.deleted} deleted</small></span>
              </div>
            ))}
          </div>
          <div className="ct-card pad">
            <div className="ct-card-head tight flush"><h2>Devices</h2><span className="ct-muted push">{devices.length} known</span></div>
            {devices.map((d) => (
              <div key={d.id} className={`ct-device${d.isBlocked ? ' blocked' : ''}`}>
                <span className="ct-device-icon"><CtIcon name={/Android|iPhone|iPad/.test(d.platform || '') ? 'phone' : 'pc'} /></span>
                {renaming?.id === d.id ? (
                  <form className="grow ct-rename" onSubmit={rename}>
                    <input value={renaming.name} onChange={(e) => setRenaming({ id: d.id, name: e.target.value })} aria-label="Device name" autoFocus maxLength={100} />
                    <button type="submit" className="ct-btn primary sm">Save</button>
                    <button type="button" className="ct-btn ghost sm" onClick={() => setRenaming(null)}>Cancel</button>
                  </form>
                ) : (<>
                <span className="grow">
                  <b>{d.name} {d.isNew && !d.isBlocked && <span className="ct-badge new">New</span>}{d.isBlocked && <span className="ct-badge del">Blocked</span>}{d.isThisDevice && <span className="ct-badge sign">This device</span>}</b>
                  <small>{[d.lastPerson, d.platform, d.isNew ? `first seen ${dateIst(d.firstSeenAt)} ${timeIst(d.firstSeenAt)}` : `last seen ${dateIst(d.lastSeenAt)}`].filter(Boolean).join(' · ')}</small>
                </span>
                <span className="ct-device-actions">
                  <button type="button" className="ct-btn ghost sm" onClick={() => setRenaming({ id: d.id, name: d.name })} aria-label={`Rename ${d.name}`}>Rename</button>
                  {!d.isThisDevice && (
                    <button type="button" className={`ct-btn sm${d.isBlocked ? '' : ' danger'}`} disabled={busy === d.id} onClick={() => block(d)}>{d.isBlocked ? 'Unblock' : 'Block'}</button>
                  )}
                </span>
                </>)}
              </div>
            ))}
            <p className="ct-hint">A blocked device is signed out at once and can’t sign in until it is unblocked here. You are on {me.device.name}.</p>
          </div>
        </aside>
      </div>
    </div>
  );
}
