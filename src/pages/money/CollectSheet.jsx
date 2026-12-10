import React from 'react';
import { t } from '../../i18n';
import { Button, Chip, Sheet } from '../../components/saral/Saral';
import { C, inr } from '../../components/saral/tokens';
import { apiError, fieldStyle } from '../../components/saral/formUtil';
import { askOwner, takePayment } from '../../api/billing/moneyApi';
import { balanceOf, discountLimitPercent, newKey } from './mnUtil';

/**
 * Take money on one bill (Money ▸ Collect).
 *  • Discount: % chips or ₹, with a reason. Within the person's limit it is applied
 *    with the payment; above it, "Send to owner" raises an approval instead (the
 *    full amount can still be taken now).
 *  • Paid with: one or more parts (cash + UPI …), each with a reference for non-cash.
 *  • Cash: "Patient gave" works out the change, or keeps the extra as advance.
 * One request to the server, so the parts share one receipt number.
 *  • Who gives the discount (only when the caller names the sender and their share):
 *    the centre, or the sender from their share. Above the share the centre bears the rest.
 */
const MODES = ['CASH', 'UPI', 'CARD', 'BANK'];
const modeWord = (m) => t(`mn.pay.${m.toLowerCase()}`);
const REASONS = ['senior', 'staff', 'regular', 'camp', 'doctor', 'other'];
const PCTS = [0, 5, 10, 15, 20];
const field = { ...fieldStyle, borderRadius: 8 };
const chip = { borderRadius: 8 };
const num = (v) => Math.max(0, Math.round((Number(String(v).replace(/[^\d.]/g, '')) || 0) * 100) / 100);

export default function CollectSheet({ open, bill, role, settings, sender, onClose, onDone }) {
  const gross = Number(bill?.grossAmount) || 0;
  const already = Number(bill?.centreDiscount) || 0;
  const share = Math.max(0, Math.round(Number(sender?.share) || 0));
  const canSender = !!sender?.name && share > 0;
  const billSender = Number(bill?.referrerDiscount) || 0;
  // Without a named sender the sheet works as before: their discount is left as it is.
  const otherOff = (canSender ? 0 : billSender) + (Number(bill?.institutionalDeduction) || 0);
  const paid = Number(bill?.paidAmount) || 0;
  const hasMoney = paid > 0.009;
  const limitPct = discountLimitPercent(role, settings);
  const limitRs = limitPct == null ? Infinity : Math.round(gross * limitPct) / 100;
  // A discount always needs a reason here (Money ▸ Setup rule); the server enforces it
  // only when the centre switches DiscountReasonRequired on, so older screens keep working.

  const [off, setOff] = React.useState(already);           // everything taken off: centre and sender together
  const [who, setWho] = React.useState('centre');
  const [adj, setAdj] = React.useState('full');             // full bill, discount, part now, or a free visit
  const [reasonKey, setReasonKey] = React.useState('');
  const [reasonText, setReasonText] = React.useState('');
  const [parts, setParts] = React.useState([]);
  const [gave, setGave] = React.useState('');
  const [keepAdvance, setKeepAdvance] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState('');
  const key = React.useRef(newKey());

  const senderOff = canSender && who === 'sender' ? Math.min(off, share) : 0;
  const disc = Math.max(0, Math.round((off - senderOff) * 100) / 100);   // the centre's part
  const setDisc = setOff;
  const total = Math.max(0, Math.round((gross - off - otherOff) * 100) / 100);
  const due = Math.max(0, Math.round((total - paid) * 100) / 100);

  // Fresh form each time a bill is opened: one cash part for what is due.
  React.useEffect(() => {
    if (!open || !bill) return;
    // What the sender asked to give when booking is filled in, for the desk to keep or change.
    const asked = canSender && !(Number(bill.referrerDiscount) > 0) && !(Number(bill.paidAmount) > 0) ? Math.min(Number(sender.asked) || 0, Number(bill.grossAmount) || 0) : 0;
    setOff((Number(bill.centreDiscount) || 0) + (canSender ? (Number(bill.referrerDiscount) || 0) : 0) + asked);
    setWho(canSender && ((Number(bill.referrerDiscount) || 0) > 0 || asked > 0) ? 'sender' : 'centre');
    setAdj(((Number(bill.centreDiscount) || 0) + (canSender ? (Number(bill.referrerDiscount) || 0) : 0) + asked) > 0 ? 'discount' : 'full');
    setReasonKey(''); setReasonText(''); setGave(''); setKeepAdvance(false); setErr('');
    setParts([{ mode: 'CASH', amount: String(balanceOf(bill)), ref: '' }]);
    key.current = newKey();
  }, [open, bill?.invoiceId]); // eslint-disable-line react-hooks/exhaustive-deps

  // When the discount changes, a single part follows what is due.
  React.useEffect(() => {
    setParts(p => (p.length === 1 ? [{ ...p[0], amount: String(due) }] : p));
  }, [due]);

  if (!bill) return null;
  const raised = disc > already + 0.009;
  const above = raised && disc > limitRs + 0.009;
  const reason = reasonKey === 'other' ? reasonText.trim() : reasonKey ? t(`mn.pay.r.${reasonKey}`) : '';
  const taking = parts.reduce((a, p) => a + num(p.amount), 0);
  const cashPart = parts.filter(p => p.mode === 'CASH').reduce((a, p) => a + num(p.amount), 0);
  const gaveN = num(gave);
  const change = cashPart > 0 && gaveN > cashPart ? Math.round((gaveN - cashPart) * 100) / 100 : 0;
  const extraAdvance = keepAdvance ? change : 0;
  const over = taking > due + 0.009;
  const needReason = raised && !reason;
  // Money that did not come as cash is matched later against the bank or the UPI app,
  // so each such part needs its reference (UTR, or the card's last 4 digits).
  const needRef = parts.some(p => p.mode !== 'CASH' && num(p.amount) > 0 && p.ref.trim().length < 4);
  const senderChanged = canSender && Math.abs(senderOff - billSender) > 0.009;
  const canTake = !busy && !above && !over && !needReason && !needRef && (taking > 0.009 || (due <= 0.009 && (raised || senderChanged)));

  const setPart = (i, patch) => setParts(ps => ps.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  const addPart = () => setParts(ps => {
    const used = new Set(ps.map(p => p.mode));
    const mode = MODES.find(m => !used.has(m)) || 'UPI';
    const rest = Math.max(0, Math.round((due - ps.reduce((a, p) => a + num(p.amount), 0)) * 100) / 100);
    return [...ps, { mode, amount: String(rest), ref: '' }];
  });
  const removePart = (i) => setParts(ps => ps.filter((_, j) => j !== i));

  const take = async () => {
    if (!canTake) { if (needReason) setErr(t('mn.pay.needReason')); else if (needRef) setErr(t('mn.pay.needRef')); return; }
    setBusy(true); setErr('');
    try {
      const tenders = parts.filter(p => num(p.amount) > 0)
        .map(p => ({ mode: p.mode, amount: num(p.amount), reference: p.mode === 'CASH' ? null : (p.ref.trim() || null) }));
      if (extraAdvance > 0) {
        const c = tenders.find(x => x.mode === 'CASH');
        if (c) c.amount = Math.round((c.amount + extraAdvance) * 100) / 100;
      }
      await takePayment({
        invoiceId: bill.invoiceId,
        tenders,
        centreDiscount: raised || disc !== already ? disc : null,
        referrerDiscount: senderChanged ? senderOff : null,
        discountReason: raised ? reason : null,
        rowVersion: bill.rowVersion,
      }, key.current);
      onDone?.({ amount: tenders.reduce((a, x) => a + x.amount, 0) });
    } catch (e) {
      setErr(apiError(e) || t('mn.pay.failed'));
      key.current = newKey();
    } finally { setBusy(false); }
  };

  const sendToOwner = async () => {
    if (!reason) { setErr(t('mn.pay.needReason')); return; }
    setBusy(true); setErr('');
    try {
      await askOwner({ bill, centreDiscount: disc, referrerDiscount: canSender ? senderOff : null, reason });
      onDone?.({ asked: true });
    } catch (e) { setErr(apiError(e) || t('mn.fix.failed')); } finally { setBusy(false); }
  };

  const pickAdj = (k) => {
    setAdj(k); setErr(''); setReasonKey(''); setReasonText('');
    if (k === 'free') setOff(Math.max(0, gross - otherOff));
    else if (k !== 'discount') { setOff(already); setWho('centre'); }
  };
  const lab = { fontSize: 14, fontWeight: 600, color: C.muted };
  const adjBtn = (on) => ({ minHeight: 44, border: 0, borderRadius: 6, padding: '4px 8px', fontFamily: 'inherit', fontSize: 15, lineHeight: 1.2, fontWeight: 600, cursor: 'pointer', background: on ? '#16212B' : 'transparent', color: on ? '#fff' : '#55626E' });
  const pctOf = gross > 0 ? Math.round((off / gross) * 1000) / 10 : 0;

  return (
    <Sheet open={open} onClose={busy ? undefined : onClose} title={`${t('mn.pay.title')} · ${bill.displayId}`} wide
      footer={(
        <div style={{ display: 'grid', gap: 8 }}>
          {err && <div role="alert" style={{ color: C.danger, fontWeight: 700, fontSize: 15 }}>{err}</div>}
          {above ? (
            <>
              <Button kind="primary" size="lg" onClick={sendToOwner} disabled={busy}>{t('mn.pay.ask', { amount: inr(disc) })}</Button>
              <Button kind="quiet" onClick={() => setDisc(already + senderOff)} disabled={busy}>{t('mn.pay.take', { amount: inr(Math.max(0, gross - already - senderOff - otherOff - paid)) })}</Button>
            </>
          ) : (
            <Button kind="ok" size="lg" onClick={take} disabled={!canTake}>
              {t('mn.pay.take', { amount: inr(taking + extraAdvance) })}
            </Button>
          )}
        </div>
      )}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'flex-start' }}>
        {/* Who and what: on the right when there is room */}
        <div style={{ order: 2, flex: '1 1 260px', maxWidth: 340, background: 'white', borderRadius: 10, padding: 16, border: `1px solid ${C.line}` }}>
          <div style={{ fontSize: 18, fontWeight: 700 }}>{bill.patientName}</div>
          {(bill.items || []).map((it, i) => (
            <div key={i} style={{ display: 'flex', fontSize: 15, color: C.muted, padding: '2px 0' }}>
              <span style={{ flex: 1 }}>{it.description}{it.isFree ? ` · ${t('mn.tag.free')}` : ''}</span><span>{inr(it.amount * (it.quantity || 1))}</span>
            </div>
          ))}
          <div style={{ display: 'flex', marginTop: 6, fontSize: 16, fontWeight: 700 }}>
            <span style={{ flex: 1 }}>{t('mn.bill.total')}</span><span>{inr(total)}</span>
          </div>
          {hasMoney && <div style={{ display: 'flex', fontSize: 15, color: C.ok, fontWeight: 700 }}><span style={{ flex: 1 }}>{t('mn.bill.paid')}</span><span>{inr(paid)}</span></div>}
          <div style={{ display: 'flex', alignItems: 'baseline', fontSize: 17, fontWeight: 700, color: C.due, marginTop: 4 }}><span style={{ flex: 1 }}>{t('mn.bill.left')}</span><span style={{ fontSize: 28 }}>{inr(due)}</span></div>
        </div>

        <div style={{ order: 1, flex: '999 1 360px', minWidth: 0, display: 'grid', gap: 16 }}>
        {/* How much of the bill: one choice, and its details open below on this same screen */}
        {!hasMoney && gross > 0 && (
          <div style={{ display: 'grid', gap: 8 }}>
            <div style={lab}>{t('mn.pay.adj')}</div>
            <div role="group" aria-label={t('mn.pay.adj')} data-testid="pay-adj" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(110px, 1fr))', gap: 2, padding: 3, borderRadius: 8, background: '#EEF1F4' }}>
              {['full', 'discount', 'part', 'free'].map(k => (
                <button key={k} type="button" aria-pressed={adj === k} data-testid={`pay-adj-${k}`} onClick={() => pickAdj(k)} style={adjBtn(adj === k)}>{t(`mn.pay.adj.${k}`)}</button>
              ))}
            </div>
            {adj === 'part' && <div style={{ fontSize: 15, color: C.muted }}>{t('mn.pay.adj.partNote')}</div>}
            {adj === 'free' && <div style={{ fontSize: 15, color: C.muted }}>{t('mn.pay.adj.freeNote')}</div>}
          </div>
        )}
        {/* Discount (not after money was taken: that is a correction) */}
        {!hasMoney && gross > 0 && (adj === 'discount' || adj === 'free') && (
          <div style={{ display: 'grid', gap: 8, background: 'white', border: `1px solid ${C.line}`, borderRadius: 10, padding: 16 }}>
            {adj === 'discount' && <div style={lab}>{t('mn.pay.discount')}</div>}
            {adj === 'discount' && <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              {PCTS.map(p => (
                <Chip style={chip} key={p} on={Math.abs(pctOf - p) < 0.05} onClick={() => setDisc(Math.round(gross * p) / 100)}>
                  {p === 0 ? t('mn.pay.none') : `${p}%`}
                </Chip>
              ))}
              <input inputMode="decimal" aria-label={t('mn.pay.rupees')} placeholder={t('mn.pay.rupees')}
                value={off ? String(off) : ''} onChange={e => setDisc(Math.min(gross, num(e.target.value)))} data-testid="pay-off"
                style={{ ...field, width: 130, height: 44 }} />
            </div>}
            {canSender && off > 0 && (
              <div style={{ display: 'grid', gap: 8 }} data-testid="pay-who">
                <div style={lab}>{t('mn.pay.who')}</div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <Chip style={chip} on={who === 'centre'} onClick={() => setWho('centre')}>{t('mn.pay.who.centre')}</Chip>
                  <Chip style={chip} on={who === 'sender'} onClick={() => setWho('sender')}>{t('mn.pay.who.sender', { name: sender.name })}</Chip>
                </div>
                {who === 'sender' && (
                  <div style={{ fontSize: 15, color: C.muted }} data-testid="pay-who-line">
                    {t('mn.pay.who.keeps', { name: sender.name, off: inr(senderOff), keeps: inr(share - senderOff) })}
                    {off > share + 0.009 && <b style={{ display: 'block', color: C.ink || '#16212b' }}>{t('mn.pay.who.extra', { amount: inr(off - share) })}</b>}
                  </div>
                )}
              </div>
            )}
            <div style={{ fontSize: 14, color: above ? C.danger : C.faint, fontWeight: above ? 700 : 500 }}>
              {above ? t('mn.pay.above', { pct: limitPct }) : limitPct != null ? t('mn.pay.limit', { pct: limitPct, amount: inr(limitRs) }) : ''}
            </div>
            {raised && (
              <>
                <div style={lab}>{t('mn.pay.why')}</div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  {REASONS.map(r => <Chip style={chip} key={r} on={reasonKey === r} onClick={() => setReasonKey(r)}>{t(`mn.pay.r.${r}`)}</Chip>)}
                </div>
                {reasonKey === 'other' && (
                  <input aria-label={t('mn.pay.otherReason')} placeholder={t('mn.pay.otherReason')} value={reasonText}
                    onChange={e => setReasonText(e.target.value.slice(0, 200))} style={field} />
                )}
              </>
            )}
          </div>
        )}

        {/* How it is paid */}
        {!above && (due > 0.009) && (
          <div style={{ display: 'grid', gap: 10 }}>
            <div style={lab}>{t('mn.pay.with')}</div>
            {parts.map((p, i) => (
              <div key={i} style={{ background: 'white', border: `1px solid ${C.line}`, borderRadius: 10, padding: 12, display: 'grid', gap: 8 }}>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                  {MODES.map(m => <Chip style={chip} key={m} on={p.mode === m} onClick={() => setPart(i, { mode: m })} style={chip}>{modeWord(m)}</Chip>)}
                  <span style={{ flex: 1 }} />
                  <input inputMode="decimal" aria-label={`${modeWord(p.mode)} ₹`} value={p.amount}
                    onChange={e => setPart(i, { amount: e.target.value.replace(/[^\d.]/g, '') })}
                    style={{ ...field, width: 130, height: 44, fontWeight: 700, textAlign: 'right' }} />
                  {parts.length > 1 && (
                    <button type="button" onClick={() => removePart(i)} aria-label={t('mn.pay.remove')}
                      style={{ width: 40, height: 40, borderRadius: 10, border: `1.5px solid ${C.lineStrong}`, background: 'white', cursor: 'pointer', fontSize: 18 }}>×</button>
                  )}
                </div>
                {p.mode !== 'CASH' && (
                  <input aria-label={t('mn.pay.ref')} placeholder={t('mn.pay.ref')} value={p.ref}
                    onChange={e => setPart(i, { ref: e.target.value.slice(0, 60) })} style={{ ...field, height: 44 }} />
                )}
              </div>
            ))}
            {parts.length < 4 && <Button kind="ghost" icon="plus" onClick={addPart} style={{ justifySelf: 'start' }}>{t('mn.pay.split')}</Button>}

            {cashPart > 0 && (
              <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                <label style={{ fontSize: 15, fontWeight: 700 }} htmlFor="mn-gave">{t('mn.pay.gave')}</label>
                <input id="mn-gave" inputMode="decimal" value={gave} onChange={e => setGave(e.target.value.replace(/[^\d.]/g, ''))}
                  style={{ ...field, width: 130, height: 44 }} />
                {change > 0 && !keepAdvance && <strong style={{ color: C.due, fontSize: 17 }}>{t('mn.pay.change', { amount: inr(change) })}</strong>}
                {change > 0 && (
                  <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 15 }}>
                    <input type="checkbox" checked={keepAdvance} onChange={e => setKeepAdvance(e.target.checked)} />
                    {t('mn.pay.keepAdvance', { amount: inr(change) })}
                  </label>
                )}
              </div>
            )}

            <div data-testid="pay-hint" style={{ fontSize: 15, fontWeight: 700, color: over || needRef ? C.danger : C.muted }}>
              {over ? t('mn.pay.tooMuch') : needRef ? t('mn.pay.needRef')
                : `${t('mn.pay.sum', { amount: inr(taking) })}${taking < due - 0.009 ? ' · ' + t('mn.pay.leftAfter', { amount: inr(due - taking) }) : ''}`}
            </div>
          </div>
        )}
        </div>
      </div>
    </Sheet>
  );
}
