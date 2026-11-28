import { useEffect, useState } from 'react';
import { ctApi, errorText } from './ctApi';
import { useCt } from './ctHooks';
import { rupees, toNumber } from './ctFormat';
import CtIcon from './CtIcon';

/** The reporting fee, the shared password and the saved studies with their rates. */
export default function CtSettings() {
  const { toast, loadMe, feePercent } = useCt();
  const [feeText, setFee] = useState(null);
  const fee = feeText ?? String(feePercent);
  const [pw, setPw] = useState({ current: '', next: '', again: '' });
  const [pwError, setPwError] = useState('');
  const [studies, setStudies] = useState(null);
  const [newStudy, setNewStudy] = useState({ name: '', rate: '' });
  const [busy, setBusy] = useState('');

  useEffect(() => { ctApi.studies().then(setStudies).catch((err) => toast(errorText(err), { tone: 'bad' })); }, [toast]);

  const saveFee = async (e) => {
    e.preventDefault();
    const n = toNumber(fee);
    if (Number.isNaN(n) || n < 0 || n > 100) { toast('The reporting fee must be between 0 and 100%.', { tone: 'bad' }); return; }
    setBusy('fee');
    try { await ctApi.saveSettings({ reportingFeePercent: n }); await loadMe(); setFee(null); toast(`Reporting fee is now ${n}% of net revenue`, { tone: 'ok' }); }
    catch (err) { toast(errorText(err), { tone: 'bad' }); } finally { setBusy(''); }
  };

  const savePw = async (e) => {
    e.preventDefault();
    if (pw.next.length < 6) { setPwError('Use at least 6 characters.'); return; }
    if (pw.next !== pw.again) { setPwError('The two new passwords don’t match.'); return; }
    setBusy('pw'); setPwError('');
    try {
      await ctApi.changePassword(pw.current, pw.next);
      setPw({ current: '', next: '', again: '' });
      await loadMe();
      toast('Password changed. Every other device has been signed out.', { tone: 'ok', ms: 7000 });
    } catch (err) { setPwError(errorText(err)); } finally { setBusy(''); }
  };

  const updateStudy = async (s, patch) => {
    try {
      const u = await ctApi.updateStudy(s.id, { name: patch.name ?? s.name, rate: patch.rate ?? s.rate, isActive: patch.isActive ?? s.isActive });
      setStudies((list) => list.map((x) => (x.id === s.id ? { ...x, ...u } : x)));
    } catch (err) { toast(errorText(err), { tone: 'bad' }); }
  };

  const addStudy = async (e) => {
    e.preventDefault();
    if (!newStudy.name.trim()) return;
    const rate = toNumber(newStudy.rate);
    if (Number.isNaN(rate) || rate < 0) { toast('Type the rate as a number.', { tone: 'bad' }); return; }
    try {
      const s = await ctApi.addStudy({ name: newStudy.name.trim(), rate });
      setStudies((list) => [...(list || []).filter((x) => x.id !== s.id), s]);
      setNewStudy({ name: '', rate: '' });
      toast(`Saved ${s.name}`, { tone: 'ok' });
    } catch (err) { toast(errorText(err), { tone: 'bad' }); }
  };

  return (
    <div className="ct-page narrow">
      <h1 className="ct-h1">Settings and studies</h1>

      <section className="ct-card pad">
        <h2>Reporting fee</h2>
        <p className="ct-hint">Profit is Net revenue − this share of net revenue − variable costs − constant costs.</p>
        <form className="ct-inline-form" onSubmit={saveFee}>
          <label className="ct-field inline">Fee
            <span className="ct-suffix"><input value={fee} onChange={(e) => setFee(e.target.value)} inputMode="decimal" aria-label="Reporting fee, percent of net revenue" /><span>% of net revenue</span></span>
          </label>
          <button type="submit" className="ct-btn primary" disabled={busy === 'fee'}>Save</button>
        </form>
      </section>

      <section className="ct-card pad">
        <h2>Saved studies and rates</h2>
        <p className="ct-hint">Picking a study on the day sheet fills its rate as the amount. Rates of 0 fill nothing.</p>
        <div className="ct-table-wrap">
          <table className="ct-table">
            <thead><tr><th scope="col">Study</th><th scope="col" className="num">Rate</th><th scope="col" className="num">Used (6 months)</th><th scope="col">In the list</th></tr></thead>
            <tbody>
              {studies?.map((s) => (
                <tr key={s.id} className={s.isActive ? '' : 'muted'}>
                  <td><b>{s.name}</b></td>
                  <td className="num">
                    <input className="ct-cell-input num" defaultValue={s.rate || ''} inputMode="decimal" aria-label={`Rate for ${s.name}`}
                      onBlur={(e) => { const r = toNumber(e.target.value); if (!Number.isNaN(r) && r !== Number(s.rate)) updateStudy(s, { rate: r }); }}
                      placeholder={rupees(0)} />
                  </td>
                  <td className="num">{s.uses ?? 0}</td>
                  <td>
                    <button type="button" className={`ct-btn sm${s.isActive ? '' : ' ghost'}`} aria-pressed={s.isActive} onClick={() => updateStudy(s, { isActive: !s.isActive })}>
                      {s.isActive ? <><CtIcon name="check" size={14} /> Shown</> : 'Hidden'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <form className="ct-inline-form" onSubmit={addStudy}>
          <label className="ct-field inline grow">New study<input value={newStudy.name} onChange={(e) => setNewStudy((x) => ({ ...x, name: e.target.value }))} placeholder="e.g. CT Angiography" /></label>
          <label className="ct-field inline">Rate<input value={newStudy.rate} onChange={(e) => setNewStudy((x) => ({ ...x, rate: e.target.value }))} inputMode="decimal" placeholder="₹" /></label>
          <button type="submit" className="ct-btn primary"><CtIcon name="plus" size={16} /> Add study</button>
        </form>
      </section>

      <section className="ct-card pad">
        <h2>Shared password</h2>
        <p className="ct-hint">Everyone at the centre signs in with user ID <b>admin@123</b> and this password. Changing it signs out every other device.</p>
        <form className="ct-form" onSubmit={savePw} noValidate>
          <label className="ct-field">Current password<input type="password" value={pw.current} onChange={(e) => setPw((x) => ({ ...x, current: e.target.value }))} autoComplete="current-password" /></label>
          <div className="ct-two">
            <label className="ct-field">New password<input type="password" value={pw.next} onChange={(e) => setPw((x) => ({ ...x, next: e.target.value }))} autoComplete="new-password" /></label>
            <label className="ct-field">New password again<input type="password" value={pw.again} onChange={(e) => setPw((x) => ({ ...x, again: e.target.value }))} autoComplete="new-password" /></label>
          </div>
          {pwError && <div className="ct-alert bad" role="alert">{pwError}</div>}
          <button type="submit" className="ct-btn primary" disabled={busy === 'pw'}>Change password</button>
        </form>
      </section>
    </div>
  );
}
