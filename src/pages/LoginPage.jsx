import { useState, useEffect } from 'react';
import { t, useLang } from '../i18n';
import LanguageSwitcher from '../i18n/LanguageSwitcher';
import { useNavigate, useLocation, Navigate, Link } from 'react-router-dom';
import useAuth from '../auth/useAuth';
import PinSetupModal from '../auth/PinSetupModal';
import { ROLE_HOME, ROLE_LABELS, NAV_ITEMS } from '../data/roles';
import AuthErrorModal from '../components/AuthErrorModal';
import '../styles/global.css';
import './login.css';
import { idProblem, cleanId, mobileDigits, looksLikeEmail } from '../auth/signInRules';

// Sibling NexEagle platforms, cross-promoted on the login banner. prodUrl/devUrl are the real
// URLs; features are grounded in each product's own repo (1HMS's feature-module list, DoctorDekho's
// README), not guesses.
const OTHER_PLATFORMS = [
  {
    key: '1hms',
    name: '1HMS Flow',
    tagline: 'Hospital Management System',
    icon: '🏥',
    accent: '#0891b2',
    features: [
      'OPD, IPD & pathology in one connected system',
      'ABDM-integrated digital health records',
      'Pharmacy, billing & HR built in',
      'Doctor calendar & appointment scheduling',
    ],
    prodUrl: 'https://1hms.nexeagle.com',
    devUrl: 'https://1hms-dev.nexeagle.com',
  },
  {
    key: 'doctordekho',
    name: 'DoctorDekho',
    tagline: 'Find & Book a Doctor',
    icon: '🩺',
    accent: '#7c3aed',
    features: [
      'Search doctors by specialty, condition or symptom',
      'Book across hospitals & labs instantly',
      'WhatsApp OTP login — no passwords',
      'English, Hindi, Bengali & Hinglish',
    ],
    prodUrl: 'https://doctordekho.nexeagle.com',
    devUrl: 'https://doctordekho-dev.nexeagle.com',
  },
];

// The grey steps along the foot of the name panel are a step wedge: the strip of greys printed on
// X-ray film to check that the darks and lights came out right. It is the one ornament on the page.
const WEDGE = Array.from({ length: 11 }, (_, i) => `hsl(202 14% ${6 + i * 8.6}%)`);

export default function LoginPage() {
  useLang();
  const { login, hasAdminDoctor, sendOtp, verifyOtp, currentUser, signInFromCache, enrollPin } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const from = location.state?.from?.pathname || '/';

  // Banner reason ferried in via the URL by the apiClient 401 handler when
  // the server-side session middleware revokes a token. We pull it from the
  // raw URL (rather than location.state) so a fresh tab opening this URL
  // also surfaces the banner.
  const urlReason = typeof window !== 'undefined'
    ? new URLSearchParams(window.location.search).get('reason')
    : null;
  const sessionBanner = urlReason === 'signed-out-elsewhere' ? {
    title: 'Signed out on another device',
    body: 'You were signed in on another device of the same type. The previous session here was ended. Sign in again to continue.',
  } : urlReason === 'session-upgraded' ? {
    title: 'Please sign in again',
    body: 'We upgraded the session security on this server. Sign in once to refresh your access — you won\'t need to do this again.',
  } : urlReason === 'session-expired' ? {
    title: 'Session ended',
    body: 'Your previous sign-in expired. Please sign in again to continue.',
  } : null;

  // If no AdminDoctor exists, redirect to register immediately
  // Temporarily disabled for development - you can always access login
  // if (!hasAdminDoctor) {
  //   return <Navigate to="/register" replace />;
  // }

  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [otp, setOtp] = useState('');
  const [loginMode, setLoginMode] = useState('password'); // 'password' | 'otp' | 'pin'
  const [otpStep, setOtpStep] = useState('request'); // 'request' or 'verify'
  // PIN-unlock state (offline re-entry). Populated on mount from authDb.
  // pinUsers is the saved-PIN profile list; selecting one enables PIN entry.
  const [pinUsers, setPinUsers] = useState([]);          // [{userId, name, lockedUntilMs}]
  const [selectedPinUserId, setSelectedPinUserId] = useState(null);
  const [pinValue, setPinValue] = useState('');
  const [pinError, setPinError] = useState('');
  const [pinLockUntilMs, setPinLockUntilMs] = useState(0);
  const [pinLockNowTick, setPinLockNowTick] = useState(0);
  // PIN setup modal state (post-login prompt).
  const [pinSetupOpen, setPinSetupOpen] = useState(false);
  const [pinSetupUserId, setPinSetupUserId] = useState(null);
  const [pinSetupUserName, setPinSetupUserName] = useState('');
  const [postLoginRoles, setPostLoginRoles] = useState([]);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  // Which boxes have been left, and whether Sign in or Send code was pressed: a problem is
  // shown only once the person has had a chance to finish typing.
  const [touched, setTouched] = useState({});
  const [tried, setTried] = useState('');   // '' | 'password' | 'code'
  const [countdown, setCountdown] = useState(0);
  const [timerId, setTimerId] = useState(null);
  const [errorCode, setErrorCode] = useState(null);
  const [accountStatus, setAccountStatus] = useState(null);
  const [successMessage, setSuccessMessage] = useState(null);
  // Premium error modal — surfaces login failures (wrong credentials,
  // unknown user, inactive account, OTP rejection) in a high-attention
  // overlay rather than an easy-to-miss inline band.
  const [errorModal, setErrorModal] = useState({ open: false });
  // Live connectivity — powers the "works offline" highlight on the sign-in
  // card so users are reassured the app keeps working without internet.
  const [isOnline, setIsOnline] = useState(typeof navigator === 'undefined' ? true : navigator.onLine);

  useEffect(() => {
    const goOnline = () => setIsOnline(true);
    const goOffline = () => setIsOnline(false);
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    return () => {
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
    };
  }, []);

  const startCountdown = () => {
    if (timerId) clearInterval(timerId);
    setCountdown(30);
    const id = setInterval(() => {
      setCountdown(prev => {
        if (prev <= 1) {
          clearInterval(id);
          setTimerId(null);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    setTimerId(id);
  };

  useEffect(() => {
    return () => {
      if (timerId) clearInterval(timerId);
    };
  }, [timerId]);
  
  useEffect(() => {
    if (location.state?.message) {
      setSuccessMessage(location.state.message);
      // Optional: Clear state after showing
      window.history.replaceState({}, document.title);
    }
  }, [location.state]);

  // Detect saved-PIN profiles on this device. If any exist, default the
  // login mode to PIN entry. The user can switch to password/OTP via the
  // existing toggle row.
  useEffect(() => {
    let cancelled = false;
    import('../auth/pinAuth').then(({ listPinUsers }) => listPinUsers()).then((rows) => {
      if (cancelled) return;
      setPinUsers(rows);
      if (rows.length > 0) {
        setLoginMode('pin');
        setSelectedPinUserId(rows[0].userId);
        setPinLockUntilMs(rows[0].lockedUntilMs || 0);
      }
    }).catch(() => { /* no-op: fall back to password */ });
    return () => { cancelled = true; };
  }, []);

  // Tick every second while a lockout is active so the countdown UI updates.
  useEffect(() => {
    if (!pinLockUntilMs || pinLockUntilMs <= Date.now()) return undefined;
    const id = setInterval(() => setPinLockNowTick(t => (t + 1) | 0), 1000);
    return () => clearInterval(id);
  }, [pinLockUntilMs]);

  // PIN submit handler. Verifies via pinAuth, restores AuthContext via
  // signInFromCache on success, and surfaces lockout / wrong / expired
  // cases with the right messaging.
  const handlePinSubmit = async (e) => {
    e?.preventDefault?.();
    if (!selectedPinUserId) return;
    if (pinValue.length < 4) { setPinError('Enter your 4-digit PIN.'); return; }
    if (pinLockUntilMs > Date.now()) return; // safety; UI already disables submit
    setPinError('');
    setLoading(true);
    try {
      const { verifyPin } = await import('../auth/pinAuth');
      const r = await verifyPin(selectedPinUserId, pinValue);
      if (r.success) {
        const sr = signInFromCache(r.session);
        if (!sr.success) {
          setPinError(sr.error || 'Could not restore session.');
          return;
        }
        const target = resolveRedirectPath(sr.user?.roles);
        navigate(target, { replace: true });
        return;
      }
      if (r.reason === 'locked') {
        setPinLockUntilMs(r.lockUntilMs || 0);
        setPinError('');
      } else if (r.reason === 'wrong') {
        setPinError(`Wrong PIN. ${r.attemptsLeft} attempt${r.attemptsLeft === 1 ? '' : 's'} left.`);
      } else if (r.reason === 'removed') {
        // PIN slot wiped (lockout cap hit). Drop to password mode and
        // refresh the saved-PIN list so this user disappears from the UI.
        setPinError('Too many wrong attempts. Sign in with your password to continue.');
        setPinUsers(prev => prev.filter(u => u.userId !== selectedPinUserId));
        setSelectedPinUserId(null);
        setLoginMode('password');
      } else if (r.reason === 'session-expired') {
        setPinError('Your offline session has expired. Sign in with your password to renew.');
        setPinUsers(prev => prev.filter(u => u.userId !== selectedPinUserId));
        setSelectedPinUserId(null);
        setLoginMode('password');
      } else {
        setPinError('Could not verify PIN. Try again or use your password.');
      }
      setPinValue('');
    } finally {
      setLoading(false);
    }
  };

  const pinLockedSecondsLeft = pinLockUntilMs > Date.now()
    ? Math.max(0, Math.ceil((pinLockUntilMs - Date.now()) / 1000))
    : 0;
  // eslint-disable-next-line no-unused-vars
  const _pinTick = pinLockNowTick; // dependency for re-render during lockout

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError(null);
    // One screen: the code box shows only after a code was sent; otherwise it is a password sign-in.
    if (loginMode === 'otp' && otpStep === 'verify') {
      await handleVerifyOtp();
    } else {
      setTried('password');
      if (idProblem(identifier)) { document.getElementById('lg-id')?.focus(); return; }
      if (!password) { document.getElementById('lg-pw')?.focus(); return; }
      await handleLogin(cleanId(identifier), password);
    }
  };

  const resolveRedirectPath = (userRoles) => {
    const rolesList = userRoles || [];
    const home = ROLE_HOME[rolesList[0]] || '/';
    if (from === '/') return home;
    
    // Check if the user is allowed to access the 'from' path
    const matchingNavItem = NAV_ITEMS.find(item => from.startsWith(item.route));
    if (matchingNavItem) {
      const isAllowed = matchingNavItem.allowedRoles.some(role => rolesList.includes(role));
      if (!isAllowed) return home;
    } else {
      // Safe fallback for custom routes/endpoints (e.g. admin actions)
      const isAdminRoute = from.startsWith('/admin-board') || from.startsWith('/subscription') || from.startsWith('/dicom-bridge');
      const hasAdminRole = rolesList.includes('admin') || rolesList.includes('admindoctor');
      if (isAdminRoute && !hasAdminRole) {
        return home;
      }
    }
    return from;
  };

  // Build modal config from an auth failure. Different error codes map to
  // different copy + CTAs so the user gets a real next step instead of a
  // generic "something went wrong".
  const buildErrorModal = (result, { context }) => {
    const code = result.errorCode;
    if (code === 'USER_NOT_FOUND') {
      return {
        open: true,
        variant: 'info',
        title: 'No account for this identity',
        message: result.error || 'We could not find an account with this email or mobile.',
        identifiers: { email: identifier.includes('@') ? identifier : undefined, mobile: identifier.includes('@') ? undefined : identifier },
        primaryAction: { label: 'Register a new centre  →', onClick: () => navigate('/register', { state: { identifier, isFromLogin: true } }) },
        tertiaryAction: { label: 'Try a different email / mobile', onClick: () => setErrorModal({ open: false }) },
      };
    }
    if (code === 'ACCOUNT_INACTIVE') {
      return {
        open: true,
        variant: 'warn',
        title: 'Account awaiting verification',
        message: `Status: ${result.accountStatus?.toUpperCase() || 'PENDING'}. Please wait for an administrator to verify your account, or contact support if this is taking too long.`,
        primaryAction: { label: 'Got it', onClick: () => setErrorModal({ open: false }) },
        tertiaryAction: { label: 'Use a different account', onClick: () => setErrorModal({ open: false }) },
      };
    }
    // Generic credential failure / OTP failure / network failure.
    const isOtp = context === 'otp';
    return {
      open: true,
      variant: 'error',
      title: isOtp ? 'Verification failed' : 'Sign-in failed',
      message: result.error || (isOtp
        ? 'The code you entered did not match. Request a fresh code and try again.'
        : 'Wrong email/mobile or password. Please check and try again.'),
      primaryAction: { label: 'Try again', onClick: () => setErrorModal({ open: false }) },
      secondaryAction: !isOtp ? {
        label: 'Forgot password?',
        onClick: () => navigate('/forgot-password', { state: { identifier } }),
      } : undefined,
      tertiaryAction: { label: 'Register as a new centre', onClick: () => navigate('/register', { state: { identifier, isFromLogin: true } }) },
    };
  };

  const handleLogin = async (id, pwd) => {
    setLoading(true);
    setErrorCode(null);
    setAccountStatus(null);
    const result = await login(id, pwd);
    setLoading(false);
    if (result.success) {
      // Offer PIN setup ONCE per device per user. Skipped if the user has
      // already dismissed the prompt OR already has a PIN. Either way, the
      // post-setup navigation is the same as the legacy flow.
      try {
        const userId = result.user?.id;
        if (userId) {
          const [{ hasPin }, { isPinSetupDismissed }] = await Promise.all([
            import('../auth/pinAuth'),
            import('../auth/PinSetupModal'),
          ]);
          const [alreadyHasPin, dismissed] = await Promise.all([
            hasPin(userId),
            Promise.resolve(isPinSetupDismissed(userId)),
          ]);
          if (!alreadyHasPin && !dismissed) {
            setPostLoginRoles(result.user?.roles || []);
            setPinSetupUserId(userId);
            setPinSetupUserName(result.user?.name || '');
            setPinSetupOpen(true);
            return; // Modal handles its own navigation after enroll/skip.
          }
        }
      } catch (_) { /* fall through to navigation on any failure */ }
      const targetPath = resolveRedirectPath(result.user?.roles);
      navigate(targetPath, { replace: true });
    } else {
      setError(result.error);
      setErrorCode(result.errorCode);
      setAccountStatus(result.accountStatus);
      setErrorModal(buildErrorModal(result, { context: 'password' }));
    }
  };

  const handleRequestOtp = async () => {
    setTried('code');
    if (idProblem(identifier, true)) { document.getElementById('lg-id')?.focus(); return false; }
    setLoading(true);
    const result = await sendOtp(cleanId(identifier));
    setLoading(false);
    if (result.success) {
      setOtpStep('verify');
      setError(null);
      startCountdown();
    } else {
      setError(result.error);
      setErrorModal(buildErrorModal(result, { context: 'otp' }));
    }
  };

  const handleVerifyOtp = async () => {
    setTouched(x => ({ ...x, otp: true }));
    if (otp.length < 6) { document.getElementById('lg-otp')?.focus(); return; }
    setLoading(true);
    const result = await verifyOtp(cleanId(identifier), otp);
    setLoading(false);
    if (result.success) {
      if (result.isRegistered) {
        const targetPath = resolveRedirectPath(result.user?.roles);
        navigate(targetPath, { replace: true });
      } else {
        // Dual-path: New user detected, route to registration
        navigate('/register', { state: { identifier, isFromLogin: true } });
      }
    } else {
      setError(result.error);
      setErrorModal(buildErrorModal(result, { context: 'otp' }));
    }
  };


  const pickMode = (m) => { setLoginMode(m); setError(null); setPinError(''); };
  // Password and the SMS code share one screen. Asking for a code swaps the password
  // box for the code box; "Use the password instead" swaps it back.
  const codeSent = loginMode === 'otp' && otpStep === 'verify';
  const askForCode = async () => { setLoginMode('otp'); setError(null); await handleRequestOtp(); };
  const backToPassword = () => { setLoginMode('password'); setOtpStep('request'); setOtp(''); setError(null); setTried(''); setTouched({}); };
  // The words under each box, if any.
  const idBad = (touched.id || tried) ? idProblem(identifier, tried === 'code') : null;
  const pwBad = tried === 'password' && !password;
  const otpBad = touched.otp && otp.length < 6;
  const idGood = !idProblem(identifier) && !looksLikeEmail(identifier.trim()) ? mobileDigits(identifier) : '';
  const others = OTHER_PLATFORMS.filter(p => p.prodUrl);

  return (
    <div className="lg-page">
      <aside className="lg-name">
        <div className="lg-brand">
          <img src={`${import.meta.env.BASE_URL}Logo.png`} alt="" width="36" height="36" />
          <span>NexEagle</span>
        </div>
        <div className="lg-name-body">
          <h1 className="lg-product">1Rad Flow</h1>
          <p className="lg-pitch">{t('lg.pitch')}</p>
        </div>
        {others.length > 0 && (
          <nav className="lg-also" aria-label={t('lg.also')}>
            <span>{t('lg.also')}</span>
            {others.map(p => (
              <a key={p.key} href={p.prodUrl} target="_blank" rel="noopener noreferrer"><b>{p.name}</b><small>{p.tagline}</small></a>
            ))}
          </nav>
        )}
        <div className="lg-wedge" aria-hidden="true">{WEDGE.map(c => <i key={c} style={{ background: c }} />)}</div>
      </aside>

      <main className="lg-main">
        <div className="lg-lang"><LanguageSwitcher /></div>
        <div className="lg-form-col">
          <h2 className="lg-title">{t('lg.title')}</h2>
          <p className="lg-sub">{t('lg.sub')}</p>

          {sessionBanner && (
            <div role="alert" className="lg-note lg-note-warn">
              <strong>{sessionBanner.title}</strong>
              <span>{sessionBanner.body}</span>
            </div>
          )}

          {loginMode === 'pin' && (
            <form onSubmit={handlePinSubmit} autoComplete="off">
              {pinUsers.length > 1 && (
                <div className="lg-field">
                  <span className="lg-label">{t('lg.saved')}</span>
                  <div className="lg-people">
                    {pinUsers.map(u => (
                      <button key={u.userId} type="button" aria-pressed={selectedPinUserId === u.userId}
                        className={selectedPinUserId === u.userId ? 'lg-person is-on' : 'lg-person'}
                        onClick={() => { setSelectedPinUserId(u.userId); setPinValue(''); setPinError(''); setPinLockUntilMs(u.lockedUntilMs || 0); }}>
                        {u.name}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <div className="lg-field">
                <label className="lg-label" htmlFor="lg-pin">{t('lg.pin')}</label>
                <input id="lg-pin" type="password" className="lg-input lg-input-code" inputMode="numeric" pattern="[0-9]*" maxLength={4}
                  autoComplete="off" autoFocus value={pinValue}
                  onChange={e => { setPinValue(e.target.value.replace(/\D/g, '').slice(0, 4)); setPinError(''); }}
                  disabled={pinLockedSecondsLeft > 0 || loading} />
              </div>
              {pinLockedSecondsLeft > 0 && (
                <div role="alert" className="lg-note lg-note-bad">
                  <span>{t('lg.pinLocked', { m: Math.floor(pinLockedSecondsLeft / 60), s: String(pinLockedSecondsLeft % 60).padStart(2, '0') })}</span>
                </div>
              )}
              {pinError && pinLockedSecondsLeft === 0 && <div role="alert" className="lg-note lg-note-bad"><span>{pinError}</span></div>}
              <button type="submit" className="lg-go" disabled={loading || pinLockedSecondsLeft > 0 || pinValue.length < 4 || !selectedPinUserId}>
                {loading ? t('lg.unlocking') : t('lg.unlock')}
              </button>
              <button type="button" className="lg-link lg-link-block" onClick={() => pickMode('password')}>{t('lg.usePassword')}</button>
            </form>
          )}

          {loginMode !== 'pin' && (
            <form onSubmit={handleSubmit} noValidate>
              <div className="lg-field lg-field-slot">
                <label className="lg-label" htmlFor="lg-id">{t('lg.id')}</label>
                <input id="lg-id" type="text" className={idBad ? 'lg-input is-bad' : 'lg-input'} value={identifier}
                  onChange={(e) => { setIdentifier(e.target.value.slice(0, 120)); setError(null); }}
                  onBlur={() => setTouched(x => ({ ...x, id: true }))}
                  inputMode="email" autoCapitalize="none" autoCorrect="off" spellCheck={false}
                  aria-invalid={idBad ? 'true' : undefined} aria-describedby={idBad ? 'lg-id-msg' : undefined}
                  autoComplete="username" disabled={codeSent} />
                {/* The line under this box is always kept, so a message that appears as the person
                    moves on to press Sign in does not push the button out from under the pointer. */}
                <div className="lg-slot">
                  {idBad && <p id="lg-id-msg" role="alert" className="lg-bad" data-testid="login-id-msg">{t(idBad[0], idBad[1])}</p>}
                </div>
              </div>

              {!codeSent ? (
                <div className="lg-field">
                  <label className="lg-label" htmlFor="lg-pw">{t('lg.password')}</label>
                  <div className="lg-pw">
                    <input id="lg-pw" type={showPassword ? 'text' : 'password'} className={pwBad ? 'lg-input is-bad' : 'lg-input'} value={password}
                      onChange={(e) => { setPassword(e.target.value.slice(0, 128)); setError(null); }}
                      aria-invalid={pwBad ? 'true' : undefined} aria-describedby={pwBad ? 'lg-pw-msg' : undefined}
                      autoComplete="current-password" />
                    <button type="button" className="lg-show" aria-pressed={showPassword} onClick={() => setShowPassword(!showPassword)}>
                      {showPassword ? t('lg.hide') : t('lg.show')}
                    </button>
                  </div>
                  {pwBad && <p id="lg-pw-msg" role="alert" className="lg-bad" data-testid="login-pw-msg">{t('lg.v.pwEmpty')}</p>}
                  <p className="lg-under"><Link to="/forgot-password" className="lg-link">{t('lg.forgot')}</Link></p>
                </div>
              ) : (
                <div className="lg-field" data-testid="login-code">
                  <label className="lg-label" htmlFor="lg-otp">{t('lg.codeTo', { mobile: idGood })}</label>
                  <input id="lg-otp" type="text" inputMode="numeric" className={otpBad ? 'lg-input lg-input-code is-bad' : 'lg-input lg-input-code'} maxLength="6" value={otp}
                    onChange={(e) => { setOtp(e.target.value.replace(/\D/g, '').slice(0, 6)); setError(null); }}
                    aria-invalid={otpBad ? 'true' : undefined} aria-describedby={otpBad ? 'lg-otp-msg' : undefined}
                    autoComplete="one-time-code" autoFocus />
                  {otpBad && <p id="lg-otp-msg" role="alert" className="lg-bad" data-testid="login-otp-msg">{t('lg.v.code', { n: otp.length })}</p>}
                  <p className="lg-hint">
                    {t('lg.noCode')}{' '}
                    {countdown > 0
                      ? <span>{t('lg.resendIn', { s: countdown < 10 ? `0${countdown}` : countdown })}</span>
                      : <button type="button" className="lg-link" onClick={handleRequestOtp}>{t('lg.resend')}</button>}
                  </p>
                </div>
              )}

              {error && (
                <div role="alert" className={errorCode === 'USER_NOT_FOUND' ? 'lg-note' : 'lg-note lg-note-bad'}>
                  <span>{error}</span>
                  {errorCode === 'USER_NOT_FOUND' && (
                    <button type="button" className="lg-link" onClick={() => navigate('/register', { state: { identifier, isFromLogin: true } })}>
                      {t('lg.registerNew')}
                    </button>
                  )}
                  {errorCode === 'ACCOUNT_INACTIVE' && <span>{t('lg.status', { status: accountStatus || '' })}</span>}
                </div>
              )}

              {successMessage && <div role="status" className="lg-note lg-note-good"><span>{successMessage}</span></div>}

              <button type="submit" className="lg-go" disabled={loading}>
                {loading ? t('lg.signingIn') : codeSent ? t('lg.verify') : t('lg.signIn')}
              </button>

              {!codeSent ? (
                <>
                  <div className="lg-or" role="separator"><span>{t('lg.or')}</span></div>
                  <button type="button" className="lg-alt" data-testid="login-send-code" disabled={loading} onClick={askForCode}>{t('lg.sendCode')}</button>
                  <p className="lg-hint lg-hint-center">{t('lg.codeHelp')}</p>
                  {pinUsers.length > 0 && <button type="button" className="lg-link lg-link-block" onClick={() => pickMode('pin')}>{t('lg.usePin')}</button>}
                </>
              ) : (
                <button type="button" className="lg-link lg-link-block" onClick={backToPassword}>{t('lg.usePassword')}</button>
              )}
            </form>
          )}

          <p className="lg-new">{t('lg.new')} <Link to="/register" className="lg-link">{t('lg.register')}</Link></p>

          <p className={isOnline ? 'lg-net' : 'lg-net is-off'} data-testid="login-net">
            <i aria-hidden="true" />
            <span><strong>{isOnline ? t('login.offline') : t('login.noNet')}</strong>{isOnline ? t('login.offlineSub') : t('login.noNetSub')}</span>
          </p>
        </div>
      </main>

      <AuthErrorModal
        {...errorModal}
        onClose={() => setErrorModal({ open: false })}
      />

      <PinSetupModal
        open={pinSetupOpen}
        userId={pinSetupUserId}
        userName={pinSetupUserName}
        onEnroll={async (pin) => {
          const r = await enrollPin(pin);
          if (r?.success) {
            setPinSetupOpen(false);
            navigate(resolveRedirectPath(postLoginRoles), { replace: true });
          }
          return r;
        }}
        onDismiss={() => {
          setPinSetupOpen(false);
          navigate(resolveRedirectPath(postLoginRoles), { replace: true });
        }}
      />
    </div>
  );
}
