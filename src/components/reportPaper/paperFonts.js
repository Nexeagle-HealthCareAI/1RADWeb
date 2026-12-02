// The two report fonts, carried inside the app as data. A printed report must
// not depend on the internet: when the fonts came from Google and arrived late
// (or never, at a centre with a poor line), the page was measured with one font
// and printed with another, and the last lines of a page were cut.
import inter400 from '@fontsource/inter/files/inter-latin-400-normal.woff2?inline';
import inter600 from '@fontsource/inter/files/inter-latin-600-normal.woff2?inline';
import inter700 from '@fontsource/inter/files/inter-latin-700-normal.woff2?inline';
import inter800 from '@fontsource/inter/files/inter-latin-800-normal.woff2?inline';
import serif400 from '@fontsource/source-serif-4/files/source-serif-4-latin-400-normal.woff2?inline';
import serif600 from '@fontsource/source-serif-4/files/source-serif-4-latin-600-normal.woff2?inline';
import serif700 from '@fontsource/source-serif-4/files/source-serif-4-latin-700-normal.woff2?inline';
import serif400i from '@fontsource/source-serif-4/files/source-serif-4-latin-400-italic.woff2?inline';

const face = (family, weight, style, url) =>
  `@font-face{font-family:'${family}';font-style:${style};font-weight:${weight};font-display:block;src:url(${url}) format('woff2');}`;

export const PAPER_FONT_CSS = [
  face('Inter', 400, 'normal', inter400), face('Inter', 600, 'normal', inter600),
  face('Inter', 700, 'normal', inter700), face('Inter', 800, 'normal', inter800),
  face('Source Serif 4', 400, 'normal', serif400), face('Source Serif 4', 600, 'normal', serif600),
  face('Source Serif 4', 700, 'normal', serif700), face('Source Serif 4', 400, 'italic', serif400i),
].join('\n');
