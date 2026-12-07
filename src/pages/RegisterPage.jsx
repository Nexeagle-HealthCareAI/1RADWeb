import { useState, useEffect } from 'react';
import { useNavigate, useLocation, Link } from 'react-router-dom';
import { t, useLang } from '../i18n';
import LanguageSwitcher from '../i18n/LanguageSwitcher';
import useAuth from '../auth/useAuth';
import apiClient from '../api/apiClient';
import AuthErrorModal from '../components/AuthErrorModal';
import { idProblem, mobileDigits } from '../auth/signInRules';
import '../styles/global.css';
import './login.css';

/**
 * Register a centre (redesign, Dec 2026). Four plain steps on the same page as sign-in:
 *   1 Your mobile   — the number is checked with a 6-digit code
 *   2 About you     — name, email, password; a doctor adds degree and registration number
 *   3 Your centre   — name and address; tax and registration numbers are optional and can wait
 *   4 What you need — the package; nothing is paid now
 * What is sent to the server is unchanged. Each box says what is wrong under it.
 */

// Product packages. `modules` is the value stored on the subscription; reporting is in all three.
const PACKAGES = [
  { modules: 'RIS,PACS', edition: 'RIS+PACS', key: 'both' },
  { modules: 'RIS', edition: 'RIS', key: 'ris' },
  { modules: 'PACS', edition: 'PACS', key: 'pacs' },
];
const STEPS = ['mobile', 'you', 'centre', 'need'];
const WEDGE = Array.from({ length: 11 }, (_, i) => `hsl(202 14% ${6 + i * 8.6}%)`);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const PAN_RE = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
const inr = (n) => '₹' + Number(n || 0).toLocaleString('en-IN');

/** The words to show under a box, or null when the entry is fine. */
function problems(f) {
  const p = {};
  const mob = idProblem(f.mobile, true);
  if (mob) p.mobile = mob[0] === 'lg.v.smsNeedsMobile' || mob[0] === 'lg.v.idEmpty' ? ['rg.v.mobile'] : mob;
  if (f.otp.length < 6) p.otp = ['lg.v.code', { n: f.otp.length }];
  if (f.name.trim().length < 2) p.name = ['rg.v.name'];
  if (!f.email.trim()) p.email = ['rg.v.emailEmpty'];
  else if (!EMAIL_RE.test(f.email.trim())) p.email = ['lg.v.email'];
  if (f.password.length < 6) p.password = ['rg.v.pwShort', { n: f.password.length }];
  if (!f.confirmPassword) p.confirmPassword = ['rg.v.pwAgain'];
  else if (f.confirmPassword !== f.password) p.confirmPassword = ['rg.v.pwDiffer'];
  if (f.role === 'admindoctor') {
    if (!f.degree.trim()) p.degree = ['rg.v.degree'];
    if (!f.licenseNo.trim()) p.licenseNo = ['rg.v.licence'];
    if (!f.specialization.trim()) p.specialization = ['rg.v.special'];
  }
  if (f.centerName.trim().length < 2) p.centerName = ['rg.v.centre'];
  if (f.centerAddress.trim().length < 8) p.centerAddress = ['rg.v.address'];
  if (f.gstinNumber && !GSTIN_RE.test(f.gstinNumber)) p.gstinNumber = ['rg.v.gstin'];
  if (f.panNumber && !PAN_RE.test(f.panNumber)) p.panNumber = ['rg.v.pan'];
  return p;
}
const FIELDS = {
  you: ['name', 'email', 'password', 'confirmPassword', 'degree', 'licenseNo', 'specialization'],
  centre: ['centerName', 'centerAddress', 'gstinNumber', 'panNumber'],
};

export default function RegisterPage() {
  useLang();
  const { registerAdminDoctor, sendOtp, verifyOtp } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  // Coming from sign-in with a number that has no account: start with it filled in.
  const carried = location.state?.identifier && !idProblem(location.state.identifier, true) ? mobileDigits(location.state.identifier) : '';

  const [f, setF] = useState({
    role: 'admindoctor', mobile: carried, otp: '', name: '', email: '', password: '', confirmPassword: '',
    specialization: '', licenseNo: '', degree: '', centerName: '', chainName: '', centerAddress: '',
    gstinNumber: '', registrationNumber: '', panNumber: '', nabhNumber: '', modules: 'RIS,PACS', cycle: 'Monthly',
  });
  const set = (key, val) => { setF(p => ({ ...p, [key]: val })); setError(''); };

  const [step, setStep] = useState('mobile');
  const [codeSent, setCodeSent] = useState(false);
  const [countdown, setCountdown] = useState(0);
  const [touched, setTouched] = useState({});
  const [tried, setTried] = useState({});          // steps on which Continue was pressed
  const [error, setError] = useState('');
  const [errorCode, setErrorCode] = useState(null);
  const [loading, setLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [more, setMore] = useState(false);          // the optional tax and registration numbers
  const [done, setDone] = useState(false);
  const [clash, setClash] = useState({ open: false, message: '' });

  // Prices for the last step (a public list; the page works without it).
  const [plans, setPlans] = useState([]);
  useEffect(() => {
    apiClient.get('/subscriptions/plans', { suppressErrorToast: true }).then(r => setPlans(r?.data?.data || [])).catch(() => setPlans([]));
  }, []);
  const planFor = (edition) => plans
    .filter(p => p.edition === edition && p.name === f.cycle && !p.isCustom && p.billingMode !== 'PerStudy')
    .sort((a, b) => a.price - b.price)[0];

  useEffect(() => {
    if (countdown <= 0) return undefined;
    const id = setTimeout(() => setCountdown(c => c - 1), 1000);
    return () => clearTimeout(id);
  }, [countdown]);

  const bad = problems(f);
  const show = (key, stepId) => ((touched[key] || tried[stepId]) ? bad[key] : null);
  const focusFirst = (keys) => { const k = keys.find(x => bad[x]); if (k) document.getElementById(`rg-${k}`)?.focus(); return !!k; };
  const go = (to) => { setStep(to); setError(''); window.scrollTo?.(0, 0); };

  const sendCode = async () => {
    setTried(x => ({ ...x, mobile: true })); setError('');
    if (bad.mobile) { document.getElementById('rg-mobile')?.focus(); return; }
    setLoading(true);
    const res = await sendOtp(mobileDigits(f.mobile));
    setLoading(false);
    if (!res.success) return setError(res.error);
    if (res.message?.toLowerCase().includes('already registered')) { setErrorCode('IDENTITY_ALREADY_ACTIVE'); return setError(t('rg.already')); }
    setCodeSent(true); setCountdown(30);
  };
  const checkCode = async () => {
    setTouched(x => ({ ...x, otp: true })); setError('');
    if (bad.otp) { document.getElementById('rg-otp')?.focus(); return; }
    setLoading(true);
    const res = await verifyOtp(mobileDigits(f.mobile), f.otp);
    setLoading(false);
    if (!res.success) return setError(res.error);
    if (res.type === 'Login') return navigate('/login');
    go('you');
  };
  const create = async () => {
    setLoading(true); setError(''); setErrorCode(null);
    const res = await registerAdminDoctor({
      fullName: f.name.trim(), email: f.email.trim(), mobile: mobileDigits(f.mobile), password: f.password,
      centerName: f.centerName.trim(), centerAddress: f.centerAddress.trim(), gstinNumber: f.gstinNumber,
      registrationNumber: f.registrationNumber, panNumber: f.panNumber, nabhNumber: f.nabhNumber,
      specialization: f.specialization.trim(), degree: f.degree.trim(), licenseNo: f.licenseNo.trim(), modules: f.modules,
    });
    setLoading(false);
    if (res.success) return setDone(true);
    setError(res.error); setErrorCode(res.errorCode);
    if (res.errorCode === 'IDENTITY_ALREADY_ACTIVE' || res.errorCode === 'ALREADY_REGISTERED') setClash({ open: true, message: res.error });
  };
  const submit = (e) => {
    e.preventDefault();
    if (loading) return;
    if (step === 'mobile') return codeSent ? checkCode() : sendCode();
    if (step === 'you' || step === 'centre') {
      setTried(x => ({ ...x, [step]: true }));
      if (step === 'centre' && (bad.gstinNumber || bad.panNumber)) setMore(true);
      if (focusFirst(FIELDS[step])) return undefined;
      return go(step === 'you' ? 'centre' : 'need');
    }
    return create();
  };

  const stepNo = STEPS.indexOf(step) + 1;
  const toSignIn = () => navigate('/login', { state: { identifier: mobileDigits(f.mobile), message: t('rg.doneNote') } });

  // One labelled box with its message underneath.
  const box = (key, stepId, label, props = {}, hint) => {
    const msg = show(key, stepId);
    const { area, code, upper, ...rest } = props;
    const Tag = area ? 'textarea' : 'input';
    return (
      <div className="lg-field">
        <label className="lg-label" htmlFor={`rg-${key}`}>{label}</label>
        <Tag id={`rg-${key}`} className={`lg-input${area ? ' rg-area' : ''}${code ? ' lg-input-code' : ''}${msg ? ' is-bad' : ''}`} value={f[key]}
          onChange={e => set(key, upper ? e.target.value.toUpperCase() : e.target.value)}
          onBlur={() => setTouched(x => ({ ...x, [key]: true }))}
          aria-invalid={msg ? 'true' : undefined} aria-describedby={msg ? `rg-${key}-msg` : hint ? `rg-${key}-hint` : undefined}
          {...rest} />
        {msg ? <p id={`rg-${key}-msg`} role="alert" className="lg-bad" data-testid={`reg-${key}-msg`}>{t(msg[0], msg[1])}</p>
          : hint ? <p id={`rg-${key}-hint`} className="lg-hint rg-hint">{hint}</p> : null}
      </div>
    );
  };

  return (
    <div className="lg-page">
      <aside className="lg-name">
        <div className="lg-brand">
          <img src={`${import.meta.env.BASE_URL}Logo.png`} alt="" width="36" height="36" />
          <span>NexEagle</span>
        </div>
        <div className="lg-name-body">
          <h1 className="lg-product rg-product">{t('rg.head')}</h1>
          <p className="lg-pitch">{t('rg.pitch')}</p>
          <ol className="rg-steps" aria-label={t('rg.stepsLabel')}>
            {STEPS.map((s, i) => (
              <li key={s} className={done || i + 1 < stepNo ? 'is-done' : i + 1 === stepNo ? 'is-now' : ''} aria-current={!done && i + 1 === stepNo ? 'step' : undefined}>
                <b>{i + 1}</b><span>{t(`rg.s.${s}`)}</span>
              </li>
            ))}
          </ol>
        </div>
        <div className="lg-wedge" aria-hidden="true">{WEDGE.map(c => <i key={c} style={{ background: c }} />)}</div>
      </aside>

      <main className="lg-main">
        <div className="lg-lang"><LanguageSwitcher /></div>
        <div className="lg-form-col">
          {done ? (
            <div data-testid="reg-done">
              <h2 className="lg-title">{t('rg.doneTitle', { centre: f.centerName.trim() })}</h2>
              <p className="lg-sub">{t('rg.doneSub', { mobile: mobileDigits(f.mobile) })}</p>
              <button type="button" className="lg-go" onClick={toSignIn}>{t('rg.toSignIn')}</button>
            </div>
          ) : (
            <form onSubmit={submit} noValidate>
              <p className="rg-count" data-testid="reg-count">{t('rg.count', { n: stepNo, of: STEPS.length })}</p>
              <h2 className="lg-title">{t(`rg.t.${step}`)}</h2>
              <p className="lg-sub">{t(`rg.sub.${step}`)}</p>

              {step === 'mobile' && (
                <>
                  <fieldset className="rg-choice" disabled={codeSent}>
                    <legend className="lg-label">{t('rg.who')}</legend>
                    {[['admindoctor', 'rg.who.doctor'], ['admin', 'rg.who.owner']].map(([val, key]) => (
                      <label key={val} className={f.role === val ? 'rg-pick is-on' : 'rg-pick'}>
                        <input type="radio" name="rg-role" checked={f.role === val} onChange={() => set('role', val)} />
                        <span>{t(key)}</span>
                      </label>
                    ))}
                  </fieldset>
                  {box('mobile', 'mobile', t('rg.mobile'), { type: 'tel', inputMode: 'numeric', autoComplete: 'tel-national', maxLength: 16, disabled: codeSent }, codeSent ? null : t('rg.mobileHint'))}
                  {codeSent && (
                    <>
                      {box('otp', 'mobile', t('lg.codeTo', { mobile: mobileDigits(f.mobile) }), {
                        type: 'text', inputMode: 'numeric', autoComplete: 'one-time-code', maxLength: 6, autoFocus: true, code: true,
                        onChange: e => set('otp', e.target.value.replace(/\D/g, '').slice(0, 6)),
                      })}
                      <p className="lg-hint rg-after">
                        {t('lg.noCode')}{' '}
                        {countdown > 0 ? <span>{t('lg.resendIn', { s: countdown < 10 ? `0${countdown}` : countdown })}</span>
                          : <button type="button" className="lg-link" onClick={sendCode}>{t('lg.resend')}</button>}
                        {' '}<button type="button" className="lg-link" onClick={() => { setCodeSent(false); set('otp', ''); setTouched({}); }}>{t('rg.changeNumber')}</button>
                      </p>
                    </>
                  )}
                </>
              )}

              {step === 'you' && (
                <>
                  {box('name', 'you', t('rg.name'), { type: 'text', autoComplete: 'name', maxLength: 80, autoFocus: true }, f.role === 'admindoctor' ? t('rg.nameHint') : null)}
                  {box('email', 'you', t('rg.email'), { type: 'email', inputMode: 'email', autoComplete: 'email', autoCapitalize: 'none', spellCheck: false, maxLength: 120 }, t('rg.emailHint'))}
                  <div className="lg-field">
                    <label className="lg-label" htmlFor="rg-password">{t('rg.password')}</label>
                    <div className="lg-pw">
                      <input id="rg-password" type={showPassword ? 'text' : 'password'} className={show('password', 'you') ? 'lg-input is-bad' : 'lg-input'} value={f.password}
                        onChange={e => set('password', e.target.value.slice(0, 128))} onBlur={() => setTouched(x => ({ ...x, password: true }))}
                        aria-invalid={show('password', 'you') ? 'true' : undefined} autoComplete="new-password" />
                      <button type="button" className="lg-show" aria-pressed={showPassword} onClick={() => setShowPassword(v => !v)}>{showPassword ? t('lg.hide') : t('lg.show')}</button>
                    </div>
                    {show('password', 'you') ? <p role="alert" className="lg-bad" data-testid="reg-password-msg">{t(...show('password', 'you'))}</p>
                      : <p className="lg-hint rg-hint">{t('rg.passwordHint')}</p>}
                  </div>
                  {box('confirmPassword', 'you', t('rg.passwordAgain'), { type: showPassword ? 'text' : 'password', autoComplete: 'new-password', maxLength: 128 })}
                  {f.role === 'admindoctor' && (
                    <>
                      {box('degree', 'you', t('rg.degree'), { type: 'text', maxLength: 80 }, t('rg.degreeHint'))}
                      {box('licenseNo', 'you', t('rg.licence'), { type: 'text', maxLength: 60 }, t('rg.licenceHint'))}
                      {box('specialization', 'you', t('rg.special'), { type: 'text', maxLength: 80 })}
                    </>
                  )}
                </>
              )}

              {step === 'centre' && (
                <>
                  {box('centerName', 'centre', t('rg.centre'), { type: 'text', autoComplete: 'organization', maxLength: 120, autoFocus: true }, t('rg.centreHint'))}
                  {box('centerAddress', 'centre', t('rg.address'), { area: true, rows: 3, autoComplete: 'street-address', maxLength: 300 })}
                  <button type="button" className="lg-link rg-more" aria-expanded={more} data-testid="reg-more" onClick={() => setMore(v => !v)}>
                    {more ? t('rg.lessNumbers') : t('rg.moreNumbers')}
                  </button>
                  {more && (
                    <div className="rg-optional">
                      {box('gstinNumber', 'centre', t('rg.gstin'), { type: 'text', maxLength: 15, upper: true, autoCapitalize: 'characters', spellCheck: false })}
                      {box('panNumber', 'centre', t('rg.pan'), { type: 'text', maxLength: 10, upper: true, autoCapitalize: 'characters', spellCheck: false })}
                      {box('registrationNumber', 'centre', t('rg.regNo'), { type: 'text', maxLength: 40, upper: true })}
                      {box('nabhNumber', 'centre', t('rg.nabh'), { type: 'text', maxLength: 40, upper: true })}
                    </div>
                  )}
                </>
              )}

              {step === 'need' && (
                <>
                  <fieldset className="rg-choice">
                    <legend className="lg-label">{t('rg.pack')}</legend>
                    {PACKAGES.map(p => { const plan = planFor(p.edition); return (
                      <label key={p.modules} className={f.modules === p.modules ? 'rg-pick rg-pack is-on' : 'rg-pick rg-pack'}>
                        <input type="radio" name="rg-pack" checked={f.modules === p.modules} onChange={() => set('modules', p.modules)} />
                        <span>
                          <strong>{t(`rg.p.${p.key}`)}</strong>
                          <small>{t(`rg.p.${p.key}.what`)}</small>
                          {plan && <small className="rg-price">{t(f.cycle === 'Yearly' ? 'rg.fromYear' : 'rg.fromMonth', { price: inr(plan.price) })}</small>}
                        </span>
                      </label>
                    ); })}
                  </fieldset>
                  <fieldset className="rg-choice rg-cycle">
                    <legend className="lg-label">{t('rg.cycle')}</legend>
                    {[['Monthly', 'rg.monthly'], ['Yearly', 'rg.yearly']].map(([val, key]) => (
                      <label key={val} className={f.cycle === val ? 'rg-pick is-on' : 'rg-pick'}>
                        <input type="radio" name="rg-cycle" checked={f.cycle === val} onChange={() => set('cycle', val)} />
                        <span>{t(key)}</span>
                      </label>
                    ))}
                  </fieldset>
                  <p className="lg-hint rg-free">{t('rg.free')}</p>
                </>
              )}

              {error && (
                <div role="alert" className={errorCode === 'IDENTITY_ALREADY_ACTIVE' ? 'lg-note' : 'lg-note lg-note-bad'} data-testid="reg-error">
                  <span>{error}</span>
                  {errorCode === 'IDENTITY_ALREADY_ACTIVE' && (
                    <button type="button" className="lg-link" onClick={() => navigate('/login', { state: { identifier: mobileDigits(f.mobile) } })}>{t('rg.signInInstead')}</button>
                  )}
                </div>
              )}

              <div className="rg-actions">
                {step !== 'mobile' && (
                  <button type="button" className="lg-alt rg-back" disabled={loading} onClick={() => go(STEPS[stepNo - 2])}>{t('rg.back')}</button>
                )}
                <button type="submit" className="lg-go" disabled={loading} data-testid="reg-next">
                  {loading ? t('rg.wait')
                    : step === 'mobile' ? (codeSent ? t('rg.checkCode') : t('lg.sendCode'))
                    : step === 'need' ? t('rg.create') : t('rg.next')}
                </button>
              </div>
            </form>
          )}

          {!done && <p className="lg-new">{t('rg.have')} <Link to="/login" className="lg-link">{t('lg.signIn')}</Link></p>}
        </div>
      </main>

      <AuthErrorModal
        open={clash.open}
        variant="info"
        title={t('rg.clashTitle')}
        message={clash.message || t('rg.already')}
        identifiers={{ email: f.email, mobile: f.mobile }}
        primaryAction={{ label: t('rg.signInInstead'), onClick: () => navigate('/login', { state: { identifier: mobileDigits(f.mobile) || f.email } }) }}
        secondaryAction={{ label: t('lg.forgot'), onClick: () => navigate('/forgot-password', { state: { identifier: f.email || f.mobile } }) }}
        tertiaryAction={{
          label: t('rg.otherEmail'),
          onClick: () => {
            // Keep the centre's details; clear only what collided.
            setClash({ open: false, message: '' }); setError(''); setErrorCode(null);
            setF(p => ({ ...p, email: '', password: '', confirmPassword: '' })); setTouched({}); setTried({}); go('you');
          },
        }}
        onClose={() => setClash({ open: false, message: '' })}
      />
    </div>
  );
}
