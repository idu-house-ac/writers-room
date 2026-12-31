// Fountain, written. It forces an element whenever our own reader, or a less careful one, could take the line for something
// else. Capitals are written as the page shows them, because that is what other programs recognise names and headings by.
import type { ElementType, FormatProfile } from '../format/elements';
import { getProfile } from '../format/profiles';
import { TITLE_PAGE_FIELDS } from '../format/titlePage';
import { joinRuns, runsText } from '../script/runs';
import { isMarked, withoutLooseMarks, writeMarks } from './emphasis';
import { isParenthetical, kindOf, TITLE_KEYS, titlePageEnd } from './fountain';
import type { ScriptFile } from './index';
import { isSpeech, shownRuns, TAB, tidyLines, tidyValue, type FileLine } from './script';
import { titlePageForFile } from './titlePages';

/** What less careful programs take for a heading or a transition. */
const LOOKS_LIKE_ANOTHER = /^\W*(?:INT|EXT|EST|I\.?\/E|E\.?\/I)[\W]|\bTO:\W*$|^\W*(?:FADE OUT|(?:FADE|CUT) TO BLACK)\W*$/i;
/** The headings of the Fountain page, and nothing that only we know. */
const PLAIN_HEADING = /^(?:INT\.?\/EXT|I\/E|INT|EXT|EST)[. ].*[\p{L}\p{N}]/iu;
const PLAIN_TRANSITION = /^[\p{Lu}\p{N}][^\p{Ll}<>]* TO:$/u;

/**
 * Inside a speech these signs mean nothing to us (only ~ does), but some programs look for them in every
 * line: the space makes . ! @ and > harmless there, the backslash ~ # and =.
 */
const safeInSpeech = (line: string) => line.replace(/^(?=[.!@>])/, ' ').replace(/^(?=[~#=])/, '\\');

/** What makes a line this element, whatever it says. */
const SIGN: Record<ElementType, string> = { sceneHeading: '.', action: '!', shot: '!', character: '@', parenthetical: '', dialogue: '', transition: '> ', centered: '> ' };

/**
 * The lines as Fountain can say them: a shot is action in capitals, a parenthetical has its brackets, and words that nobody
 * says (no name above them) are action. Reading what `toFountain` wrote gives exactly these.
 */
export function fountainLines(lines: readonly FileLine[], profile: FormatProfile): FileLine[] {
  const out: FileLine[] = [];
  for (const line of tidyLines(lines)) {
    const shown = withoutLooseMarks(shownRuns(profile, line));
    const said = isSpeech(out[out.length - 1]?.element);
    let { element } = line;
    if (element === 'shot' || ((element === 'dialogue' || element === 'parenthetical') && !said)) element = 'action';
    if (!shown.length && element !== 'dialogue') continue;
    const words = runsText(shown);
    const open = element === 'parenthetical' && !(words.startsWith('(') && words.endsWith(')') && words.length > 1);
    out.push({ element, runs: open ? joinRuns([{ runs: [{ text: '(' }] }, { runs: shown }, { runs: [{ text: ')' }] }]) : shown });
  }
  return out;
}

function writeTitlePage(script: ScriptFile): string {
  const shown = titlePageForFile(script);
  if (!shown) return '';
  // This one also has a place for a credit without names.
  const page = { ...shown, credit: shown.credit || tidyValue(script.titlePage!.credit) };
  return TITLE_PAGE_FIELDS.flatMap((field) => {
    // An empty line would end the title page.
    const lines = page[field].split('\n').filter(Boolean).map((text) => writeMarks([{ text }]));
    const [key] = TITLE_KEYS[field];
    return lines.length > 1 ? [`${key}:`, ...lines.map((line) => TAB + line)] : lines.map((line) => `${key}: ${line}`);
  }).join('\n');
}

export function toFountain(script: ScriptFile): string {
  const profile = getProfile(script.setup);
  const lines = fountainLines(script.lines, profile);
  const head = writeTitlePage(script);
  const out: string[] = [];
  lines.forEach(({ element, runs }, i) => {
    const text = runsText(runs);
    const line = writeMarks(runs);
    // One empty line means that something new begins. Only above headings a second one means something to us.
    if (out.length && element !== 'dialogue' && element !== 'parenthetical') out.push(...Array<string>(element === 'sceneHeading' ? profile.elements.sceneHeading.blankLinesBefore : 1).fill(''));
    const next = lines[i + 1]?.element;
    const said = next === 'dialogue' || next === 'parenthetical';
    const force = /^\s*(?:[!@>~#=]|\.[^.\s])/.test(line) || kindOf(line, true, !said) !== element;
    switch (element) {
      case 'sceneHeading':
        out.push((force || isMarked(runs) || !PLAIN_HEADING.test(text) ? SIGN.sceneHeading : '') + line.replace(/#$/, '\\#').replace(/^\./, '\\.'));
        break;
      case 'character':
        out.push((force || LOOKS_LIKE_ANOTHER.test(text) || !said ? SIGN.character : '') + line.replace(/\^$/, '\\^'));
        break;
      case 'parenthetical':
        out.push(line);
        break;
      case 'dialogue':
        out.push(!text ? '  ' : isParenthetical(line) ? line.replace('(', '\\(') : safeInSpeech(line));
        break;
      case 'transition':
        out.push(force || isMarked(runs) || !PLAIN_TRANSITION.test(text) ? SIGN.transition + line.replace(/<$/, '\\<') : line);
        break;
      case 'centered':
        out.push(`${SIGN.centered}${line} <`);
        break;
      default:
        out.push((force || LOOKS_LIKE_ANOTHER.test(text) ? SIGN.action : '') + line);
    }
  });
  // At the very top "Title: …" would be read as a title page. Only a line that is not forced yet can look like one.
  if (!head && lines[0] && titlePageEnd([out[0]!.trimStart(), ...out.slice(1)]) > 0) out[0] = SIGN[lines[0].element] + out[0]!;
  return `${[head, out.join('\n')].filter(Boolean).join('\n\n')}\n`;
}
