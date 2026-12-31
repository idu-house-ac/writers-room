// Turns a format profile into the CSS the page view needs. Nothing about indents or page size is
// written in a stylesheet by hand; this is the only place that knows the numbers, and it reads them
// from the profile.
import { ELEMENT_TYPES, type FormatProfile } from '@writers-room/shared';

/**
 * So much wider than its letters is every column, in letters: browsers round widths at some sizes of the page, and letters
 * that come from another typeface are a hair wider. Without it, a full row now and then loses its last word.
 */
const ROOM = 0.25;

export function profileCss(profile: FormatProfile): string {
  const p = profile.page;
  const room = ROOM / p.charsPerInch;
  const inches = (n: number) => `${+n.toFixed(4)}in`;
  const lines: string[] = [];
  lines.push(`.paper {
  --page-width: ${p.widthIn}in; --page-height: ${p.heightIn}in; --page-top: ${p.topIn}in; --page-bottom: ${p.bottomIn}in;
  --page-left: ${p.leftIn}in; --page-right: ${p.rightIn}in; --page-number-top: ${p.pageNumberTopIn}in;
  --line: calc(1in / ${p.linesPerInch}); --char: calc(1in / ${p.charsPerInch});
  font-size: ${p.fontSizePt}pt; line-height: var(--line);
  width: var(--page-width); padding: var(--page-top) 0 var(--page-bottom);
}`);
  // (MORE) and the name at the top of the next page stand where names stand, between two lines of the script or inside one.
  const cue = profile.elements.character;
  lines.push(`.paper :is(.pb-more, .pb-contd) { margin-left: ${cue.leftIn}in; }`);
  for (const type of ELEMENT_TYPES) {
    const r = profile.elements[type];
    const left = r.leftIn - (r.align === 'right' ? room : r.align === 'center' ? room / 2 : 0);
    lines.push(`.paper .el-${type} { margin-left: ${inches(left)}; width: ${inches(r.widthIn + room)}; text-align: ${r.align}; margin-top: calc(${r.blankLinesBefore} * var(--line));${r.textCase === 'upper' ? ' text-transform: uppercase;' : ''} }`);
    // Page gaps inside a block must span the full paper width; (MORE) and the name too.
    // Capitals are shown, not stored: see shownText() in the shared package, which measures them.
    lines.push(`.paper .el-${type} .pb-gap { margin-left: ${inches(-left)}; width: var(--page-width); }`);
    lines.push(`.paper .el-${type} :is(.pb-more, .pb-contd) { margin-left: ${inches(cue.leftIn - left)}; }`);
  }
  lines.push(`.paper .el:first-child, .paper .el.page-start { margin-top: 0; }`);
  return lines.join('\n');
}
