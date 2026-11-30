import { Extension } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { lookupAutoCorrect } from '../data/autoCorrectMap';

/**
 * AutoCorrect — a small set of typing fixes fired on Space or Enter, and
 * NEVER silent: every change is announced (the editor's status bar shows
 * "Changed X to Y · Undo · Never change this"), can be taken back with one
 * press, and can be switched off for good per item.
 *
 * What it changes:
 *   --  → —      ...  → …      ->  → →      <-  → ←      <->  → ↔
 *   <=  → ≤      >=   → ≥      !=  → ≠
 *   2.3x1.8cm → 2.3 × 1.8 cm   (measurement house style)
 *   typing slips from data/autoCorrectMap.js (pnuemonia → pneumonia)
 *
 * What it deliberately does NOT change any more:
 *   (c) (r) (tm) → © ® ™ and 1/2 1/4 3/4 → ½ ¼ ¾  — in a report these are
 *   list markers, side labels and ratios far more often than symbols.
 *   British ↔ American spelling (oedema stays oedema).
 */

const RULES = [
  { pattern: /--$/,        replacement: '\u2014' },  // em dash
  { pattern: /\.\.\.$/,    replacement: '\u2026' },  // ellipsis
  { pattern: /<->$/,       replacement: '\u2194' },  // ↔ (must come before <- and ->)
  { pattern: /->$/,        replacement: '\u2192' },  // →
  { pattern: /<-$/,        replacement: '\u2190' },  // ←
  { pattern: /!=$/,        replacement: '\u2260' },  // ≠
  { pattern: /<=$/,        replacement: '\u2264' },  // ≤
  { pattern: />=$/,        replacement: '\u2265' },  // ≥
];

// ── "Never change this" — remembered on this computer ──────────────────────
const OFF_KEY = 'narrative-editor:autocorrect-off';
export const MEASURE_KEY = '#measurement';
const readOff = () => {
  try { const v = JSON.parse(window.localStorage.getItem(OFF_KEY) || '[]'); return new Set(Array.isArray(v) ? v : []); }
  catch { return new Set(); }
};
const isOff = (key) => readOff().has(String(key).toLowerCase());
export function neverAutoCorrect(key) {
  try {
    const set = readOff(); set.add(String(key).toLowerCase());
    window.localStorage.setItem(OFF_KEY, JSON.stringify([...set]));
  } catch { /* storage unavailable — the choice lasts for nothing, harmless */ }
}

export const autoCorrectKey = new PluginKey('autoCorrect');

// Apply one correction: replace, remember where it is (so Undo can find it
// even after more typing), and tell the editor chrome so it can show it.
function applyCorrection(view, from, to, replacement, offKey) {
  const original = view.state.doc.textBetween(from, to, undefined, '\x00');
  view.dispatch(
    view.state.tr
      .replaceWith(from, to, view.state.schema.text(replacement))
      .setMeta('addToHistory', true)
      .setMeta(autoCorrectKey, { set: { from, to: from + replacement.length, original, replacement, offKey } })
  );
  try {
    window.dispatchEvent(new CustomEvent('narrative-editor:autocorrected', {
      detail: { dom: view.dom, original, replacement, offKey },
    }));
  } catch { /* no window (tests) */ }
}

/** Put back what the doctor typed. Returns true when something was restored. */
export function undoLastAutoCorrect(editor) {
  const view = editor?.view;
  const last = view && autoCorrectKey.getState(view.state);
  if (!last) return false;
  const now = view.state.doc.textBetween(last.from, last.to, undefined, '\x00');
  if (now !== last.replacement) return false; // edited since — leave it alone
  view.dispatch(
    view.state.tr
      .replaceWith(last.from, last.to, view.state.schema.text(last.original))
      .setMeta(autoCorrectKey, { clear: true })
  );
  return true;
}

const TRIGGER_KEYS = new Set([' ', 'Enter']);

export const AutoCorrect = Extension.create({
  name: 'autoCorrect',

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: autoCorrectKey,

        // The last correction and where it now sits (mapped through later edits).
        state: {
          init: () => null,
          apply(tr, last) {
            const meta = tr.getMeta(autoCorrectKey);
            if (meta?.set) return meta.set;
            if (meta?.clear) return null;
            if (!last || !tr.docChanged) return last;
            const from = tr.mapping.map(last.from, 1);
            const to = tr.mapping.map(last.to, -1);
            return to > from ? { ...last, from, to } : null;
          },
        },

        props: {
          handleKeyDown(view, event) {
            if (!TRIGGER_KEYS.has(event.key)) return false;

            const { state } = view;
            const { $from, empty } = state.selection;
            if (!empty) return false;

            // Text in the current block before the cursor. The '\x00' leaf
            // separator makes inline atoms (images, hard breaks) occupy one
            // char each so the string length stays aligned with document
            // positions — otherwise `$from.pos - matchLength` could land
            // mid-atom when a paragraph mixes text and inline nodes. \x00 is
            // not a word/typography char, so it also correctly terminates a
            // match at an atom boundary.
            const textBefore = $from.parent.textBetween(0, $from.parentOffset, undefined, '\x00');
            if (!textBefore) return false;

            // URL auto-linkify — wrap a typed URL in a link mark before the trigger key inserts
            const urlMatch = textBefore.match(/(https?:\/\/[^\s<>'"()]+)$/);
            if (urlMatch) {
              const url = urlMatch[1];
              const linkMarkType = state.schema.marks['link'];
              if (linkMarkType) {
                const from = $from.pos - url.length;
                const to   = $from.pos;
                // Only linkify if there's no link mark already
                if (!state.doc.rangeHasMark(from, to, linkMarkType)) {
                  view.dispatch(
                    state.tr.addMark(from, to, linkMarkType.create({ href: url, target: '_blank' }))
                  );
                }
              }
              return false; // let trigger key insert normally
            }

            for (const { pattern, replacement } of RULES) {
              const m = textBefore.match(pattern);
              if (m) {
                if (isOff(m[0])) return false;
                const from = $from.pos - m[0].length;
                const to   = $from.pos;
                // Replace the matched text; return false so Tiptap inserts
                // the trigger character (space/newline) normally afterwards.
                applyCorrection(view, from, to, replacement, m[0]);
                return false;
              }
            }

            // ── Measurement auto-format (house style) ─────────────────────
            // "2.3x1.8cm" / "12mm" / "2.3 x 1.8 x 1.5 cm" → "2.3 × 1.8 cm" etc.
            // U+00D7 × separator with single spaces + one space before the unit,
            // matching MeasurementDialog's output — so typed/dictated measurements
            // come out in house style WITHOUT opening the dialog. Fires only when
            // an mm/cm unit closes the token (and the leading number isn't glued
            // to letters), so ordinary "2 x 3" prose is never touched.
            const measMatch = /(?<![A-Za-z])(\d+(?:\.\d+)?(?:\s*[x×]\s*\d+(?:\.\d+)?){0,2})\s*(mm|cm)$/i.exec(textBefore);
            if (measMatch) {
              const dims = measMatch[1].split(/\s*[x×]\s*/).map((s) => s.trim()).filter(Boolean);
              const unit = measMatch[2].toLowerCase();
              const formatted = `${dims.join(' × ')} ${unit}`;
              if (formatted !== measMatch[0] && !isOff(MEASURE_KEY)) {
                const from = $from.pos - measMatch[0].length;
                const to   = $from.pos;
                applyCorrection(view, from, to, formatted, MEASURE_KEY);
              }
              return false; // trigger key (space/Enter) inserts normally after
            }

            // ── Medical / English typo correction ────────────────────────
            // Pull the LAST word in textBefore (alphabetic + apostrophe /
            // hyphen). If that word is in AUTOCORRECT_MAP, swap it in-place
            // with case preservation. Skip ALL-CAPS short words (acronyms
            // like CT, MR, FLAIR, LV — we never want to "correct" those).
            const wordMatch = /([A-Za-z][A-Za-z'-]*)$/.exec(textBefore);
            if (wordMatch) {
              const word = wordMatch[1];
              const isAllCapsShort = word.length <= 6 && word === word.toUpperCase();
              if (!isAllCapsShort && word.length >= 2) {
                const corrected = lookupAutoCorrect(word);
                if (corrected && corrected !== word && !isOff(word)) {
                  const from = $from.pos - word.length;
                  const to   = $from.pos;
                  applyCorrection(view, from, to, corrected, word);
                  // fall through to return false so the trigger key inserts
                  return false;
                }
              }
            }

            return false;
          },
        },
      }),
    ];
  },
});
