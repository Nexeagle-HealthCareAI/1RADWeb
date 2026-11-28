import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ctApi, ctSession, errorText } from './ctApi';
import CtIcon from './CtIcon';

export default function CtLogin({ note, onSignedIn }) {
  const navigate = useNavigate();
  const [loginId, setLoginId] = useState('admin@123');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [remember, setRemember] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e) => {
    e.preventDefault();
    if (!password) { setError('Type the password.'); return; }
    setBusy(true); setError('');
    try {
      const res = await ctApi.login(loginId.trim(), password, remember);
      ctSession.token = res.token;
      if (res.deviceToken) ctSession.deviceToken = res.deviceToken;
      const me = await ctApi.me();
      onSignedIn(me);
      navigate(me.person ? '/ct' : '/ct/who', { replace: true });
    } catch (err) {
      setError(err?.response?.status === 429 ? 'Too many tries. Wait a few minutes and try again.' : errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="ct ct-auth">
      <div className="ct-auth-card">
        <div className="ct-auth-head">
          <span className="ct-logo lg"><CtIcon name="logo" size={30} stroke="#fff" /></span>
          <h1>CT Calculations</h1>
          <p>Daily revenue and expenses for the CT room</p>
        </div>
        {note && <div className="ct-alert warn" role="alert">{note}</div>}
        <form className="ct-form" onSubmit={submit} noValidate>
          <label className="ct-field">User ID
            <input value={loginId} onChange={(e) => setLoginId(e.target.value)} autoComplete="username" autoCapitalize="none" spellCheck="false" />
          </label>
          <label className="ct-field">Password
            <span className="ct-input-wrap">
              <input type={show ? 'text' : 'password'} value={password} onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password" autoFocus />
              <button type="button" className="ct-icon-btn" aria-label={show ? 'Hide password' : 'Show password'} aria-pressed={show} onClick={() => setShow((s) => !s)}>
                <CtIcon name="eye" size={20} stroke="#667085" />
              </button>
            </span>
          </label>
          <label className="ct-check">
            <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
            Keep me signed in on this device
          </label>
          {error && <div className="ct-alert bad" role="alert">{error}</div>}
          <button type="submit" className="ct-btn primary lg" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
        </form>
        <p className="ct-auth-foot">One shared login for the centre. Separate from your 1Rad Flow account.</p>
      </div>
    </div>
  );
}
