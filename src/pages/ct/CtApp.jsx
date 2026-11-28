import { useCallback, useEffect, useState } from 'react';
import { NavLink, Navigate, Route, Routes, useNavigate } from 'react-router-dom';
import { ctApi, ctSession, errorText, PERSON_NEEDED_EVENT, SIGNED_OUT_EVENT } from './ctApi';
import { CtProvider } from './CtContext';
import { useCt, useIsPhone } from './ctHooks';
import { avatarColours, initials } from './ctFormat';
import CtIcon from './CtIcon';
import CtLogin from './CtLogin';
import CtWho from './CtWho';
import CtDaySheet from './CtDaySheet';
import CtExpenses from './CtExpenses';
import CtAnalytics from './CtAnalytics';
import CtActivity from './CtActivity';
import CtSettings from './CtSettings';
import './ct.css';

/**
 * CT Calculations — a standalone day book for the CT room at /ct. Its own shared
 * sign-in and its own data; nothing here touches the 1Rad staff login.
 */
export default function CtApp() {
  const navigate = useNavigate();
  const [me, setMe] = useState(null);      // { person, device, reportingFeePercent, usingDefaultPassword }
  const [booting, setBooting] = useState(() => !!ctSession.token);
  const [signedOutNote, setSignedOutNote] = useState('');
  const [bootError, setBootError] = useState('');

  const loadMe = useCallback(async () => {
    const m = await ctApi.me();
    setMe(m);
    return m;
  }, []);

  useEffect(() => {
    if (!ctSession.token) return;
    ctApi.me()
      .then(setMe)
      .catch((err) => { if (err?.response?.status !== 401 && err?.response?.status !== 403) setBootError(errorText(err)); })
      .finally(() => setBooting(false));
  }, []);

  useEffect(() => {
    const out = (e) => {
      setMe(null);
      setSignedOutNote(e.detail?.message || '');
      navigate('/ct/login', { replace: true });
    };
    const who = () => navigate('/ct/who', { replace: true });
    window.addEventListener(SIGNED_OUT_EVENT, out);
    window.addEventListener(PERSON_NEEDED_EVENT, who);
    return () => { window.removeEventListener(SIGNED_OUT_EVENT, out); window.removeEventListener(PERSON_NEEDED_EVENT, who); };
  }, [navigate]);

  const signOut = useCallback(async () => {
    try { await ctApi.logout(); } catch { /* signing out locally is enough */ }
    ctSession.token = null;
    setMe(null);
    navigate('/ct/login', { replace: true });
  }, [navigate]);

  if (booting) return <div className="ct ct-boot" aria-busy="true"><span className="ct-spinner" aria-hidden="true" /> Opening CT Calculations…</div>;

  if (bootError && !me) {
    return (
      <div className="ct ct-boot" role="alert">
        <p>{bootError}</p>
        <button type="button" className="ct-btn primary" onClick={() => { setBootError(''); setBooting(true); loadMe().catch((e) => setBootError(errorText(e))).finally(() => setBooting(false)); }}>Try again</button>
      </div>
    );
  }

  const signedIn = !!ctSession.token && !!me;
  const value = { me, setMe, loadMe, signOut, feePercent: me?.reportingFeePercent ?? 20 };

  return (
    <CtProvider value={value}>
      <Routes>
        <Route path="login" element={<CtLogin note={signedOutNote} onSignedIn={(m) => { setSignedOutNote(''); setMe(m); }} />} />
        <Route path="who" element={signedIn || ctSession.token ? <CtWho /> : <Navigate to="/ct/login" replace />} />
        <Route path="*" element={
          !ctSession.token ? <Navigate to="/ct/login" replace />
            : !me ? null
            : !me.person ? <Navigate to="/ct/who" replace />
            : <CtShell />
        } />
      </Routes>
    </CtProvider>
  );
}

const SECTIONS = [
  { to: '/ct', label: 'Day sheet', icon: 'sheet', end: true },
  { to: '/ct/expenses', label: 'Expenses', icon: 'receipt' },
  { to: '/ct/analytics', label: 'Analytics', icon: 'chart' },
  { to: '/ct/activity', label: 'Activity', icon: 'clock', desktopOnly: true },
];

function CtShell() {
  const { me, signOut } = useCt();
  const phone = useIsPhone();
  const navigate = useNavigate();
  const [menu, setMenu] = useState(false);
  const name = me.person.name;

  useEffect(() => {
    if (!menu) return undefined;
    const close = (e) => { if (!e.target.closest?.('.ct-menu, .ct-person')) setMenu(false); };
    const esc = (e) => { if (e.key === 'Escape') setMenu(false); };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', esc); };
  }, [menu]);

  const go = (to) => { setMenu(false); navigate(to); };

  return (
    <div className="ct">
      <header className="ct-top">
        <NavLink to="/ct" className="ct-brand" aria-label="CT Calculations, day sheet">
          <span className="ct-logo"><CtIcon name="logo" stroke="#fff" /></span>
          <span className="ct-brand-text"><b>CT Calculations</b><small>1Rad Flow</small></span>
        </NavLink>
        {!phone && (
          <nav className="ct-tabs" aria-label="Sections">
            {SECTIONS.map((s) => (
              <NavLink key={s.to} to={s.to} end={s.end} className={({ isActive }) => `ct-tab${isActive ? ' on' : ''}`}>{s.label}</NavLink>
            ))}
          </nav>
        )}
        <div className="ct-top-right">
          <button type="button" className="ct-person" aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu((m) => !m)}>
            <span className="ct-avatar" style={avatarColours(name)}>{initials(name)}</span>
            {!phone && <span className="ct-person-text">{name} · {me.device.name}</span>}
            {!phone && <CtIcon name="down" size={16} stroke="#667085" />}
          </button>
          {menu && (
            <div className="ct-menu" role="menu">
              <div className="ct-menu-head"><b>{name}</b><span>{me.device.name}</span></div>
              {phone && <button type="button" role="menuitem" onClick={() => go('/ct/activity')}><CtIcon name="clock" /> Activity log</button>}
              <button type="button" role="menuitem" onClick={() => go('/ct/who?switch=1')}><CtIcon name="users" /> Switch person</button>
              <button type="button" role="menuitem" onClick={() => go('/ct/settings')}><CtIcon name="settings" /> Settings and studies</button>
              <button type="button" role="menuitem" onClick={() => { setMenu(false); signOut(); }}><CtIcon name="logout" /> Sign out</button>
            </div>
          )}
        </div>
      </header>

      {me.usingDefaultPassword && <DefaultPasswordBanner />}

      <main className="ct-main">
        <Routes>
          <Route index element={<CtDaySheet />} />
          <Route path="expenses" element={<CtExpenses />} />
          <Route path="analytics" element={<CtAnalytics view="revenue" />} />
          <Route path="analytics/profit" element={<CtAnalytics view="profit" />} />
          <Route path="activity" element={<CtActivity />} />
          <Route path="settings" element={<CtSettings />} />
          <Route path="*" element={<Navigate to="/ct" replace />} />
        </Routes>
      </main>

      {phone && (
        <nav className="ct-bottom" aria-label="Sections">
          {SECTIONS.filter((s) => !s.desktopOnly).map((s) => (
            <NavLink key={s.to} to={s.to} end={s.end} className={({ isActive }) => `ct-bottom-item${isActive ? ' on' : ''}`}>
              <CtIcon name={s.icon} size={22} />
              <span>{s.label}</span>
            </NavLink>
          ))}
        </nav>
      )}
    </div>
  );
}

function DefaultPasswordBanner() {
  const [hidden, setHidden] = useState(() => { try { return sessionStorage.getItem('ct.pwnote') === '1'; } catch { return false; } });
  if (hidden) return null;
  const hide = () => { setHidden(true); try { sessionStorage.setItem('ct.pwnote', '1'); } catch { /* fine */ } };
  return (
    <div className="ct-banner" role="note">
      <span>Everyone is still using the starting password. <NavLink to="/ct/settings">Set a new one</NavLink> so only your team can sign in.</span>
      <button type="button" className="ct-btn ghost sm" onClick={hide}>Later</button>
    </div>
  );
}

