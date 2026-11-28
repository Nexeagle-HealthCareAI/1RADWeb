import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import CtIcon from './CtIcon';

/**
 * A spreadsheet-like sheet for desktop and tablet. Type straight into the cells;
 * a row saves when you leave it or press Enter. The last row is always empty for
 * the next entry.
 *
 * Keys: Tab / Shift+Tab next / previous cell · Enter save and go down · ↑ ↓ move rows ·
 * Ctrl+D copy the cell above · Esc undo the row's unsaved typing · paste rows from Excel.
 *
 * columns: [{ key, label, type: 'text'|'number'|'select'|'auto', width, align, options,
 *             suggest(query, draft) → [{ value, label, hint, onPick }], placeholder, cellClass(draft) }]
 */
export default function CtGrid({
  rows, columns, blank, rowKey = (r) => r.id, onSave, onDelete, validate, isEmpty,
  onPasteRows, footer, trailing, label, busyIds, rowTitle, minWidth = 900,
}) {
  const [drafts, setDrafts] = useState({});          // id → edited copy
  const [newRow, setNewRow] = useState(() => blank());
  const [status, setStatus] = useState({});          // id → { saving } | { error }
  const [suggest, setSuggest] = useState(null);      // { r, c, items, index }
  const wrap = useRef(null);
  const saving = useRef(new Set());

  // Saved rows that changed on the server drop their stale drafts.
  useEffect(() => {
    setDrafts((d) => {
      const next = { ...d };
      let changed = false;
      for (const r of rows) {
        const k = rowKey(r);
        if (next[k] && next[k].__base !== r.rowVersion && !status[k]?.saving) { delete next[k]; changed = true; }
      }
      return changed ? next : d;
    });
  }, [rows]); // eslint-disable-line react-hooks/exhaustive-deps

  const all = useMemo(() => [
    ...rows.map((r) => drafts[rowKey(r)] || r),
    newRow,
  ], [rows, drafts, newRow, rowKey]);

  const focusCell = useCallback((r, c) => {
    requestAnimationFrame(() => {
      const el = wrap.current?.querySelector(`[data-r="${r}"][data-c="${c}"]`);
      if (el) { el.focus(); if (el.select && el.tagName === 'INPUT') el.select(); }
    });
  }, []);

  const setCell = (ri, key, value, extra) => {
    const isNew = ri === all.length - 1;
    if (isNew) { setNewRow((d) => ({ ...d, [key]: value, ...(extra || {}) })); return; }
    const base = rows[ri];
    const k = rowKey(base);
    setDrafts((d) => ({ ...d, [k]: { ...(d[k] || { ...base, __base: base.rowVersion }), [key]: value, ...(extra || {}) } }));
    setStatus((s) => (s[k]?.error ? { ...s, [k]: undefined } : s));
  };

  const commit = useCallback(async (ri) => {
    const isNew = ri === all.length - 1;
    const draft = all[ri];
    if (!draft) return;
    const k = isNew ? draft.id : rowKey(rows[ri]);
    if (saving.current.has(k)) return;
    if (isNew && isEmpty(draft)) return;
    if (!isNew && !drafts[k]) return;           // nothing typed
    const problem = validate(draft);
    if (problem) { setStatus((s) => ({ ...s, [k]: { error: problem } })); return; }
    saving.current.add(k);
    setStatus((s) => ({ ...s, [k]: { saving: true } }));
    try {
      await onSave(draft, isNew ? null : rows[ri]);
      if (isNew) setNewRow(blank(draft));
      else setDrafts((d) => { const n = { ...d }; delete n[k]; return n; });
      setStatus((s) => ({ ...s, [k]: undefined }));
    } catch (err) {
      setStatus((s) => ({ ...s, [k]: { error: err?.message || 'Not saved' } }));
    } finally {
      saving.current.delete(k);
    }
  }, [all, rows, drafts, rowKey, isEmpty, validate, onSave, blank]);

  const revert = (ri) => {
    const isNew = ri === all.length - 1;
    if (isNew) setNewRow(blank());
    else { const k = rowKey(rows[ri]); setDrafts((d) => { const n = { ...d }; delete n[k]; return n; }); setStatus((s) => ({ ...s, [k]: undefined })); }
  };

  // Leaving a row saves it.
  const onRowBlur = (ri) => (e) => {
    const to = e.relatedTarget;
    if (to && e.currentTarget.contains(to)) return;
    setSuggest(null);
    commit(ri);
  };

  // The list floats over the page (position: fixed) so the sheet's scroll box can't clip it.
  const openSuggest = (ri, ci, value, el) => {
    const col = columns[ci];
    if (col.type !== 'auto' || !col.suggest) return;
    const items = col.suggest(value || '', all[ri]) || [];
    if (!items.length) { setSuggest(null); return; }
    const rect = el?.getBoundingClientRect?.();
    let pos = null;
    if (rect) {
      const below = window.innerHeight - rect.bottom;
      const want = Math.min(items.length * 38 + 14, 330);
      pos = below >= want || below > rect.top
        ? { left: rect.left, top: rect.bottom + 2, minWidth: rect.width }
        : { left: rect.left, bottom: window.innerHeight - rect.top + 2, minWidth: rect.width };
    }
    setSuggest({ r: ri, c: ci, items, index: value ? 0 : -1, pos });
  };

  // Scrolling moves the cell away from the floating list: close it.
  useEffect(() => {
    if (!suggest) return undefined;
    const close = () => setSuggest(null);
    const box = wrap.current;
    box?.addEventListener('scroll', close, { passive: true });
    const page = box?.closest('.ct');
    page?.addEventListener('scroll', close, { passive: true });
    window.addEventListener('resize', close);
    return () => { box?.removeEventListener('scroll', close); page?.removeEventListener('scroll', close); window.removeEventListener('resize', close); };
  }, [suggest]);

  const pick = (ri, ci, item) => {
    const col = columns[ci];
    if (item.onPick) item.onPick(all[ri], (patch) => setCell(ri, col.key, patch[col.key] ?? item.value, patch));
    else setCell(ri, col.key, item.value);
    setSuggest(null);
  };

  const onKeyDown = (ri, ci) => (e) => {
    const col = columns[ci];
    const open = suggest && suggest.r === ri && suggest.c === ci;
    if (open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault();
      const n = suggest.items.length;
      setSuggest({ ...suggest, index: (suggest.index + (e.key === 'ArrowDown' ? 1 : -1) + n) % n });
      return;
    }
    if (open && e.key === 'Enter' && suggest.index >= 0) { e.preventDefault(); pick(ri, ci, suggest.items[suggest.index]); return; }
    if (open && e.key === 'Tab' && suggest.index >= 0) { pick(ri, ci, suggest.items[suggest.index]); return; }
    if (e.key === 'Escape') {
      if (open) { setSuggest(null); return; }
      revert(ri); return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      setSuggest(null);
      // After a new row saves, the empty row moves down one: start it at the first box.
      const wasNew = ri === all.length - 1;
      commit(ri).then(() => focusCell(ri + 1, wasNew ? 0 : ci));
      return;
    }
    if ((e.ctrlKey || e.metaKey) && (e.key === 'd' || e.key === 'D')) {
      e.preventDefault();
      if (ri > 0) setCell(ri, col.key, all[ri - 1][col.key]);
      return;
    }
    if (col.type !== 'select' && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault();
      focusCell(Math.max(0, Math.min(all.length - 1, ri + (e.key === 'ArrowDown' ? 1 : -1))), ci);
    }
  };

  const onPaste = (ri, ci) => (e) => {
    if (!onPasteRows || ri !== all.length - 1 || ci !== 0) return;
    const text = e.clipboardData?.getData('text/plain') || '';
    if (!text.includes('\n') && !text.includes('\t')) return;   // a single value pastes normally
    e.preventDefault();
    const lines = text.replace(/\r/g, '').split('\n').filter((l) => l.trim()).map((l) => l.split('\t'));
    onPasteRows(lines);
  };

  return (
    <div className="ct-grid-wrap" ref={wrap}>
      <table className="ct-grid" aria-label={label} style={{ minWidth }}>
        <thead>
          <tr>
            <th className="ct-grid-n" scope="col">#</th>
            {columns.map((c) => <th key={c.key} scope="col" style={{ width: c.width }} className={c.align === 'right' ? 'num' : ''}>{c.label}</th>)}
            {trailing && trailing.map((t) => <th key={t.key} scope="col" style={{ width: t.width }} className={t.align === 'right' ? 'num' : ''}>{t.label}</th>)}
            <th className="ct-grid-x" scope="col"><span className="ct-sr">Delete</span></th>
          </tr>
        </thead>
        <tbody>
          {all.map((row, ri) => {
            const isNew = ri === all.length - 1;
            const k = isNew ? row.id : rowKey(rows[ri]);
            const st = status[k];
            const dirty = !isNew && !!drafts[k];
            return (
              <tr key={k} className={`${isNew ? 'is-new' : ''}${dirty ? ' is-dirty' : ''}${st?.error ? ' is-error' : ''}${busyIds?.has(k) ? ' is-busy' : ''}`}
                onBlur={onRowBlur(ri)} title={!isNew && rowTitle ? rowTitle(row) : undefined}>
                <td className="ct-grid-n">
                  {st?.saving ? <span className="ct-spinner sm" aria-label="Saving" />
                    : st?.error ? <span className="ct-grid-err" title={st.error} aria-label={`Not saved: ${st.error}`}>!</span>
                    : isNew ? <CtIcon name="plus" size={14} stroke="#98A2B3" /> : ri + 1}
                </td>
                {columns.map((c, ci) => {
                  const v = row[c.key] ?? '';
                  const common = {
                    'data-r': ri, 'data-c': ci,
                    'aria-label': `${c.label}, row ${ri + 1}`,
                    onKeyDown: onKeyDown(ri, ci),
                    className: `ct-cell${c.align === 'right' ? ' num' : ''}${c.cellClass ? ` ${c.cellClass(row)}` : ''}`,
                  };
                  const open = suggest && suggest.r === ri && suggest.c === ci;
                  return (
                    <td key={c.key} className={open ? 'has-pop' : ''}>
                      {c.type === 'select' ? (
                        <select {...common} value={v} onChange={(e) => setCell(ri, c.key, e.target.value)}>
                          {c.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                        </select>
                      ) : (
                        <input {...common} value={v} inputMode={c.type === 'number' ? 'decimal' : undefined}
                          placeholder={isNew ? c.placeholder : undefined} autoComplete="off" spellCheck={c.type === 'number' ? 'false' : undefined}
                          onChange={(e) => { setCell(ri, c.key, e.target.value); openSuggest(ri, ci, e.target.value, e.target); }}
                          onFocus={(e) => openSuggest(ri, ci, e.target.value, e.target)}
                          onPaste={onPaste(ri, ci)}
                          aria-expanded={c.type === 'auto' ? !!open : undefined}
                          aria-autocomplete={c.type === 'auto' ? 'list' : undefined} />
                      )}
                      {open && (
                        <div className="ct-pop" role="listbox" aria-label={`${c.label} suggestions`} style={suggest.pos || undefined}>
                          {suggest.items.map((it, i) => (
                            <div key={`${it.value}-${i}`} role="option" aria-selected={i === suggest.index}
                              className={`ct-pop-item${i === suggest.index ? ' on' : ''}${it.action ? ' action' : ''}`}
                              onMouseDown={(e) => { e.preventDefault(); pick(ri, ci, it); }}>
                              <span>{it.label ?? it.value}</span>{it.hint && <small>{it.hint}</small>}
                            </div>
                          ))}
                        </div>
                      )}
                    </td>
                  );
                })}
                {trailing && trailing.map((t) => <td key={t.key} className={`ct-grid-ro${t.align === 'right' ? ' num' : ''}`}>{isNew ? '' : t.render(row)}</td>)}
                <td className="ct-grid-x">
                  {!isNew && (
                    <button type="button" className="ct-icon-btn sm" aria-label={`Delete row ${ri + 1}`} tabIndex={-1} onClick={() => onDelete(rows[ri])}>
                      <CtIcon name="trash" size={15} stroke="#98A2B3" />
                    </button>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
        {footer && <tfoot>{footer}</tfoot>}
      </table>
    </div>
  );
}
