import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ctApi, errorText } from './ctApi';
import { useCt } from './ctHooks';
import { avatarColours, initials } from './ctFormat';
import CtIcon from './CtIcon';

/**
 * "Who is using this device?" — asked once per new device (and when someone else
 * picks it up), so everything added, changed or deleted is saved under a name.
 */
export default function CtWho() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const switching = params.get('switch') === '1';
  const { me, setMe } = useCt();
  const [people, setPeople] = useState(null);
  const [pick, setPick] = useState(null);       // person id, or 'new'
  const [name, setName] = useState('');
  const [deviceName, setDeviceName] = useState('');
  const [nameTouched, setNameTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [current, setCurrent] = useState(me);

  useEffect(() => {
    let alive = true;
    Promise.all([ctApi.people(), me ? Promise.resolve(me) : ctApi.me()])
      .then(([list, m]) => {
        if (!alive) return;
        setPeople(list);
        setCurrent(m);
        setPick(m?.person?.id ?? (list.length ? null : 'new'));
      })
      .catch((err) => alive && setError(errorText(err)));
    return () => { alive = false; };
  }, [me]);

  // A new device asks for a name once; the first time it is named after the person.
  const firstTime = !current?.person && !switching;
  const isPhoneDevice = /Android|iPhone|iPad/.test(current?.device?.platform || '');
  const chosenName = pick === 'new' ? name.trim() : people?.find((p) => p.id === pick)?.name || '';
  const suggestedDevice = useMemo(() => {
    const first = chosenName.split(/\s+/)[0];
    return first ? `${first}’s ${isPhoneDevice ? 'phone' : 'computer'}` : '';
  }, [chosenName, isPhoneDevice]);
  const deviceValue = nameTouched ? deviceName : (firstTime ? suggestedDevice : current?.device?.name || '');

  const submit = async (e) => {
    e.preventDefault();
    if (!pick) { setError('Pick your name.'); return; }
    if (pick === 'new' && name.trim().length < 2) { setError('Type your full name.'); return; }
    setBusy(true); setError('');
    try {
      const body = pick === 'new' ? { name: name.trim() } : { personId: pick };
      if (firstTime || nameTouched) body.deviceName = deviceValue.trim() || undefined;
      const m = await ctApi.setPerson(body);
      setMe(m);
      navigate('/ct', { replace: true });
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="ct ct-auth">
      <form className="ct-auth-card wide" onSubmit={submit} noValidate>
        <div className="ct-who-head">
          <span className="ct-who-icon"><CtIcon name={isPhoneDevice ? 'phone' : 'pc'} size={26} stroke="#93370D" /></span>
          <h1>{switching ? 'Who is using this device now?' : firstTime ? 'New device. Who is this?' : 'Who is using this device?'}</h1>
          <p>{firstTime
            ? 'This device hasn’t signed in before. Pick your name so everything you add, change or delete is saved under you.'
            : 'Everything you add, change or delete from now on is saved under the name you pick.'}</p>
        </div>

        {!people && !error && <p className="ct-muted">Loading names…</p>}
        {people && (
          <div className="ct-who-list" role="radiogroup" aria-label="Your name">
            {people.map((p) => (
              <button key={p.id} type="button" role="radio" aria-checked={pick === p.id} className={`ct-who-item${pick === p.id ? ' on' : ''}`} onClick={() => setPick(p.id)}>
                <span className="ct-avatar lg" style={avatarColours(p.name)}>{initials(p.name)}</span>
                <span className="ct-who-text"><b>{p.name}</b><small>{p.lastDevice ? `Last seen on ${p.lastDevice}` : 'Not signed in yet'}</small></span>
                <span className="ct-radio" aria-hidden="true" />
              </button>
            ))}
            <button type="button" role="radio" aria-checked={pick === 'new'} className={`ct-who-item${pick === 'new' ? ' on' : ''}`} onClick={() => setPick('new')}>
              <span className="ct-avatar lg" style={{ background: '#F2F4F7', color: '#344054' }}><CtIcon name="plus" /></span>
              <span className="ct-who-text"><b>{people.length ? 'Someone else' : 'Add your name'}</b><small>Type your name</small></span>
              <span className="ct-radio" aria-hidden="true" />
            </button>
          </div>
        )}

        {pick === 'new' && (
          <label className="ct-field">Your full name
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Pooja Sharma" autoCapitalize="words" autoFocus maxLength={100} />
          </label>
        )}

        {(firstTime || pick) && (
          <label className="ct-field">Name this device <span className="ct-muted">(optional)</span>
            <input value={deviceValue} onChange={(e) => { setNameTouched(true); setDeviceName(e.target.value); }} maxLength={100} placeholder="e.g. Reception PC" />
            <small className="ct-muted">Detected: {current?.device?.platform || 'this browser'}</small>
          </label>
        )}

        {error && <div className="ct-alert bad" role="alert">{error}</div>}
        <button type="submit" className="ct-btn primary lg" disabled={busy || !pick}>
          {busy ? 'Saving…' : chosenName ? `Continue as ${chosenName}` : 'Continue'}
        </button>
        {switching && <button type="button" className="ct-btn ghost" onClick={() => navigate(-1)}>Cancel</button>}
        <p className="ct-auth-foot">You won’t be asked again on this device. Use “Switch person” in the menu if someone else picks it up.</p>
      </form>
    </div>
  );
}
