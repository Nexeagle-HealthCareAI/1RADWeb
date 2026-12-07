import React, { useState } from 'react';
import { t } from '../../i18n';

/**
 * Simple tools — the editor's toolbar for people who are not at home in
 * software. A few large named buttons, and behind "More tools" the rest as
 * picture tiles (a symbol in a tinted square with a short name), grouped in
 * five colour-coded tabs. Nothing is lost: the last tile opens the classic
 * ribbon with every tool.
 *
 * Tiles call the same editor commands and dialogs the ribbon does.
 */

const INK = '#111827';
const LINE = '#E5E7EB';

const P = (d) => (
  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>
);
const G = (glyph, style) => <span aria-hidden="true" style={{ fontSize: 17, fontWeight: 700, lineHeight: 1, ...style }}>{glyph}</span>;

const fire = (name) => window.dispatchEvent(new CustomEvent(name));

function buildSets({ editor, on }) {
  const run = (fn) => () => { try { fn(editor.chain().focus()).run(); } catch { /* command not available in this build */ } };
  return [
    { id: 'text', label: t('et.text'), tint: '#EDF3FC', ink: '#0F52BA', groups: [
      { name: t('et.letters'), items: [
        { label: t('et.font'), icon: G('Aa', { fontFamily: 'Georgia, serif' }), act: () => fire('narrative-editor:open-font-dialog') },
        { label: t('et.bold'), icon: G('B', { fontWeight: 800 }), act: run(c => c.toggleBold()), on: editor.isActive('bold') },
        { label: t('et.italic'), icon: G('I', { fontStyle: 'italic', fontFamily: 'Georgia, serif' }), act: run(c => c.toggleItalic()), on: editor.isActive('italic') },
        { label: t('et.underline'), icon: G('U', { textDecoration: 'underline' }), act: run(c => c.toggleUnderline()), on: editor.isActive('underline') },
      ] },
      { name: t('et.lines'), items: [
        { label: t('et.left'), icon: P('M4 6h16M4 10h10M4 14h16M4 18h10'), act: run(c => c.setTextAlign('left')) },
        { label: t('et.centre'), icon: P('M4 6h16M7 10h10M4 14h16M7 18h10'), act: run(c => c.setTextAlign('center')) },
        { label: t('et.justify'), icon: P('M4 6h16M4 10h16M4 14h16M4 18h16'), act: run(c => c.setTextAlign('justify')) },
        { label: t('et.dots'), icon: P('M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01'), act: run(c => c.toggleBulletList()), on: editor.isActive('bulletList') },
        { label: t('et.numbers'), icon: P('M10 6h11M10 12h11M10 18h11M4 5h1v4M4 9h2M4 15h2l-2 3h2'), act: run(c => c.toggleOrderedList()), on: editor.isActive('orderedList') },
        { label: t('et.spacing'), icon: P('M11 6h9M11 12h9M11 18h9M5 5v14M3 7l2-2 2 2M3 17l2 2 2-2'), act: () => fire('narrative-editor:open-paragraph-dialog') },
      ] },
      { name: t('et.search'), items: [
        { label: t('et.find'), icon: P('M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-3.5-3.5'), act: () => fire('narrative-editor:open-find-replace') },
      ] },
    ] },
    { id: 'add', label: t('et.add'), tint: '#ECFDF5', ink: '#065F46', groups: [
      { name: t('et.intoReport'), items: [
        { label: t('et.table'), icon: P('M3 5h18v14H3zM3 10h18M3 15h18M10 5v14'), act: run(c => c.insertTable({ rows: 3, cols: 3, withHeaderRow: true })) },
        { label: t('et.measure'), icon: P('M4 18 18 4M4 18v-4M4 18h4M18 4h-4M18 4v4'), act: on.measurement },
        { label: t('et.normal'), icon: P('M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6zM8.5 12l2.5 2.5 4.5-5'), act: on.normalFindings },
        { label: t('et.symbol'), icon: G('± °', { fontSize: 15 }), act: () => fire('narrative-editor:open-symbol-picker') },
        { label: t('et.newPage'), icon: P('M6 3h9l4 4v14H6zM14 3v5h5M12 11v6M9 14h6'), act: run(c => c.insertPageBreak()) },
      ] },
      { name: t('et.scores'), items: [
        { label: t('et.scoresBtn'), icon: G('BI·TI', { fontSize: 12 }), act: on.rads },
      ] },
    ] },
    { id: 'tpl', label: t('et.templates'), tint: '#FFF7ED', ink: '#9A3412', groups: [
      { name: t('et.templates'), items: [
        { label: t('et.openTpl'), icon: P('M3 7h6l2 2h10v10H3z'), act: on.templates },
        { label: t('et.mySentences'), icon: P('M5 7h5v5H7c0 2 1 3 3 3M14 7h5v5h-3c0 2 1 3 3 3'), act: on.snippets },
      ] },
      { name: t('et.build'), items: [
        { label: t('et.emptyBox'), icon: P('M4 8h16v8H4zM8 12h.01M12 12h.01M16 12h.01'), act: run(c => c.insertContent('[type here] ')) },
        { label: t('et.section'), icon: P('M4 6h9M4 11h16M4 15h16M4 19h12'), act: run(c => c.insertContent('<h2>Section name</h2><p></p>')) },
        { label: t('et.headFoot'), icon: P('M4 4h16v16H4zM4 8h16M4 16h16'), act: () => fire('narrative-editor:open-header-footer') },
      ] },
    ] },
    { id: 'check', label: t('et.check'), tint: '#F0FDF4', ink: '#166534', groups: [
      { name: t('et.beforeSign'), items: [
        { label: t('et.checkReport'), icon: P('M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6zM8.5 12l2.5 2.5 4.5-5'), act: on.qualityCheck },
        { label: t('et.tidy'), icon: P('M12 3l1.8 4.7L18.5 9.5l-4.700 1.800L12 16l-1.800-4.700L5.500 9.500l4.700-1.800zM18 15l.900 2.100L21 18l-2.100.900L18 21l-.900-2.100L15 18l2.100-.900z'), act: on.tidy },
        { label: t('et.spelling'), icon: G('abc', { fontSize: 14, textDecoration: 'underline wavy #DC2626' }), act: on.toggleSpellcheck, on: on.spellcheckOn },
        { label: t('et.olderCopies'), icon: P('M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 8v4l3 2'), act: on.versions },
      ] },
      { name: t('et.notes'), items: [
        { label: t('et.addNote'), icon: P('M4 5h16v11H9l-5 4zM12 8v5M9.5 10.5h5'), act: on.addComment },
        { label: t('et.showNotes'), icon: P('M4 5h16v11H9l-5 4zM8 9h8M8 12h5'), act: on.comments },
      ] },
    ] },
    { id: 'screen', label: t('et.screen'), tint: '#F3F4F6', ink: INK, groups: [
      { name: t('et.page'), items: [
        { label: t('et.bigger'), icon: G('A+'), act: on.zoomIn },
        { label: t('et.smaller'), icon: G('A−', { fontSize: 14 }), act: on.zoomOut },
        { label: t('et.onlyPage'), icon: P('M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5'), act: on.fullscreen },
        { label: t('et.allTools'), icon: P('M4 6h16M4 12h16M4 18h16M8 4v4M15 10v4M10 16v4'), act: on.classic },
      ] },
    ] },
  ];
}

const bigBtn = (kind) => ({
  minHeight: 44, padding: '0 12px', borderRadius: 12, fontSize: 15, fontWeight: 700, fontFamily: 'inherit', cursor: 'pointer',
  display: 'inline-flex', alignItems: 'center', gap: 8, whiteSpace: 'nowrap',
  border: kind === 'soft' ? '1.5px solid #BCD2F2' : kind === 'live' ? 'none' : `1.5px solid #D1D5DB`,
  background: kind === 'soft' ? '#EDF3FC' : kind === 'live' ? '#B91C1C' : 'white',
  color: kind === 'soft' ? '#0F52BA' : kind === 'live' ? 'white' : INK,
});

export default function SimpleTools({ editor, start, voice, on, disabled }) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState('text');
  // Re-read active marks (bold on/off…) as the selection moves.
  const [, bump] = useState(0);
  React.useEffect(() => {
    if (!editor || !open) return undefined;
    const f = () => bump(n => n + 1);
    editor.on('selectionUpdate', f); editor.on('transaction', f);
    return () => { editor.off('selectionUpdate', f); editor.off('transaction', f); };
  }, [editor, open]);
  if (!editor) return null;
  const sets = open ? buildSets({ editor, on }) : [];
  const set = sets.find(s => s.id === tab);

  return (
    <div data-testid="simple-tools" style={{ background: 'white', borderBottom: `1px solid ${LINE}`, fontFamily: "'Inter', system-ui, sans-serif", opacity: disabled ? 0.55 : 1, pointerEvents: disabled ? 'none' : 'auto' }}>
      <div role="toolbar" aria-label={t('et.tools')} style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 10px', flexWrap: 'wrap' }}>
        {start}
        {voice?.supported && (
          <button type="button" onClick={voice.toggle} aria-pressed={!!voice.active} style={bigBtn(voice.active ? 'live' : 'soft')}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></svg>
            {voice.active ? t('et.stopSpeak') : t('et.speak')}
          </button>
        )}
        <button type="button" onMouseDown={e => e.preventDefault()} onClick={() => { try { editor.chain().focus().undo().run(); } catch { /* nothing to undo */ } }} style={bigBtn()}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 14 4 9l5-5" /><path d="M4 9h11a5 5 0 0 1 0 10h-3" /></svg>
          {t('et.undo')}
        </button>
        <button type="button" aria-expanded={open} onClick={() => setOpen(o => !o)} style={{ ...bigBtn(), background: open ? '#F3F4F6' : 'white' }}>
          {open ? t('et.hideMore') : t('et.more')}
        </button>
      </div>

      {open && set && (
        <div data-testid="extra-tools" style={{ borderTop: `1px solid ${LINE}` }}>
          <div role="tablist" aria-label={t('et.more')} style={{ display: 'flex', gap: 2, padding: '6px 10px 0', flexWrap: 'wrap', borderBottom: `1px solid ${LINE}` }}>
            {sets.map(s => (
              <button key={s.id} type="button" role="tab" aria-selected={tab === s.id} onClick={() => setTab(s.id)}
                style={{ minHeight: 40, padding: '0 14px', border: 'none', borderRadius: '8px 8px 0 0', fontSize: 14, fontFamily: 'inherit', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 8,
                  background: tab === s.id ? s.tint : 'transparent', color: tab === s.id ? s.ink : '#4B5563', fontWeight: tab === s.id ? 700 : 500, boxShadow: tab === s.id ? `inset 0 -2px 0 ${s.ink}` : 'none' }}>
                <span aria-hidden="true" style={{ width: 10, height: 10, borderRadius: 3, background: s.ink }} />{s.label}
              </button>
            ))}
          </div>
          <div style={{ display: 'flex', alignItems: 'stretch', padding: '8px 6px', overflowX: 'auto' }}>
            {set.groups.map(g => (
              <div key={g.name} style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', padding: '0 10px', borderRight: '1px solid #F1F2F4', gap: 6, flex: 'none' }}>
                <div style={{ display: 'flex', gap: 6 }}>
                  {g.items.filter(it => typeof it.act === 'function').map(it => (
                    <button key={it.label} type="button" title={it.label} aria-pressed={it.on ? true : undefined}
                      onMouseDown={e => e.preventDefault()} onClick={it.act}
                      style={{ width: 72, minHeight: 64, padding: '6px 4px 4px', borderRadius: 12, cursor: 'pointer', fontFamily: 'inherit',
                        border: it.on ? `2px solid ${set.ink}` : `1px solid ${LINE}`, background: it.on ? set.tint : 'white', color: INK,
                        display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6 }}>
                      <span style={{ width: 38, height: 30, borderRadius: 8, background: set.tint, color: set.ink, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{it.icon}</span>
                      <span style={{ fontSize: 12, lineHeight: 1.2, textAlign: 'center', color: '#374151' }}>{it.label}</span>
                    </button>
                  ))}
                </div>
                <div style={{ fontSize: 12, fontWeight: 600, color: '#6B7280', textAlign: 'center' }}>{g.name}</div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
