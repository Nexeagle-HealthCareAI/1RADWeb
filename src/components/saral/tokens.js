/** The 1Rad style for JavaScript: the same values as src/styles/tokens.css (decided 7 Dec 2026). */

export const C = {
  ground: '#F6F7F9', surface: '#FFFFFF', ink: '#16212B', muted: '#55626E', faint: '#55626E',
  line: '#DFE4E8', lineStrong: '#B9C3CC',
  primary: '#0F52BA', primarySoft: '#EDF3FC', primaryDark: '#0B3F91',
  due: '#B0410A', dueSoft: '#FDF3E4', dueInk: '#6B3905',
  ok: '#1B6B3A', okSoft: '#EAF5EE', danger: '#A3261D', dangerSoft: '#FBECEB',
};

export const FONT = "'Inter', 'Noto Sans Devanagari', 'Noto Sans Bengali', system-ui, sans-serif";

export const inr = (n) => `₹${Math.round(Number(n) || 0).toLocaleString('en-IN')}`;
