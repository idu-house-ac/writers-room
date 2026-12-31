// What a file had and the script does not have now, in words for whoever brought it.
import { runsText } from '../script/runs';
import { isHeader } from './paper';
import type { FileLine, Left, What } from './script';

export interface LeftOut {
  what: What;
  count: number;
  /** One sentence or two. */
  text: string;
  /** The words themselves, so that nothing is lost without a chance to copy it. `line`: see `Left`. */
  items: { words: string; scene: string; line: number | null }[];
}

const times = (n: number) => (n === 1 ? 'Once' : n === 2 ? 'Twice' : `${n} times`);
const of = (n: number, one: string, many: string) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
/** The first few different ones, the beginning of each. */
const some = (all: readonly Left[], n = 3) => {
  const words = [...new Set(all.map((one) => one.text.split('\n')[0]!.trim()).filter(Boolean))].map((text) => (text.length > 60 ? `${text.slice(0, 58).trimEnd()} …` : text));
  return words.slice(0, n).join(', ') + (words.length > n ? ' …' : '');
};

/** One of each kind, those with the most words first. */
const kindsOf = (all: readonly Left[]) => [...new Map([...all].reverse().map((one) => [one.text.replace(/\d+/g, ''), one])).values()].sort((a, b) => lettersOnly(b.text) - lettersOnly(a.text));
const lettersOnly = (text: string) => (isHeader(text) ? text.replace(/\P{L}+/gu, '').length : 0);

/** In the order of importance. */
const SENTENCE: Record<What, (all: readonly Left[]) => string> = {
  omittedText: (all) => `${of(all.length, 'passage was', 'passages were')} switched off in the file, between /* and */. ${all.length === 1 ? 'It was' : 'They were'} left out.`,
  omittedScene: (all) => `${of(all.length, 'omitted scene was', 'omitted scenes were')} left out. Only the word OMITTED is still there.`,
  titlePage: (all) => `${of(all.length, 'part of the title page has', 'parts of the title page have')} no place here: ${some(all)}`,
  otherKind: (all) => `${of(all.length, 'line is', 'lines are')} of a kind that does not exist here (${some(all.map((one) => ({ ...one, text: one.text.split(':')[0]! })))}). ${all.length === 1 ? 'It looks' : 'They look'} as much as possible like before.`,
  dual: (all) => `${times(all.length)}, two people speak at the same moment, side by side. Here their speeches stand one below the other.`,
  note: (all) => `${of(all.length, 'note was', 'notes were')} left out. Copy ${all.length === 1 ? 'it' : 'them'} from here if you still need ${all.length === 1 ? 'it' : 'them'}.`,
  alternative: (all) => `${of(all.length, 'other version of a line was', 'other versions of lines were')} left out. Copy ${all.length === 1 ? 'it' : 'them'} from here if you still need ${all.length === 1 ? 'it' : 'them'}.`,
  section: (all) => `${of(all.length, 'heading of an act or a part was', 'headings of acts and parts were')} left out, because ${all.length === 1 ? 'it is' : 'they are'} not printed: ${some(all)}`,
  synopsis: (all) => `${of(all.length, 'summary of a scene was', 'summaries of scenes were')} left out, because ${all.length === 1 ? 'it is' : 'they are'} not printed.`,
  outline: (all) => `${of(all.length, 'line of the outline was', 'lines of the outline were')} left out, because ${all.length === 1 ? 'it is' : 'they are'} not printed.`,
  boards: (all) => `${of(all.length, 'card of the Beat Board was', 'cards of the Beat Board were')} left out.`,
  picture: (all) => `${of(all.length, 'picture was', 'pictures were')} left out.`,
  header: (all) => `The text at the top or bottom of each page was left out: ${some(all)}`,
  paper: (all) => `${of(all.length, 'line that looks like a page number, the header of a page or (MORE) was', 'lines that look like page numbers, headers of pages or (MORE) were')} left out: ${some(kindsOf(all))}`,
  sceneNumber: (all) => `The file has its own scene numbers (${some(all)}). Here the scenes are counted from the first to the last.`,
  continued: (all) => `${times(all.length)}, Final Draft shows (CONT’D) behind a name by itself. It is not in the file, so it is not here.`,
  song: (all) => `${of(all.length, 'sung line is', 'sung lines are')} in italics now.`,
  tight: (all) => `${of(all.length, 'line of action', 'lines of action')} stood directly below another line. Now there is an empty line between them.`,
  emptyLines: (all) => `${times(all.length)}, there was more than one empty line. One is left.`,
  pageBreak: (all) => `${of(all.length, 'page break was', 'page breaks were')} left out. Pages fill up from top to bottom here.`,
  look: (all) => `Some looks of letters have no place here and were left out: ${some(all)}`,
  tag: (all) => `Marks for the production, such as props and costumes, were left out in ${of(all.length, 'line', 'lines')}.`,
  revision: (all) => `Marks of changed lines were left out in ${of(all.length, 'line', 'lines')}. The words are as they were last.`,
};

/** What to say about a file after reading it. Nothing: everything was taken over. */
export function leftOut(left: readonly Left[], lines: readonly FileLine[]): LeftOut[] {
  let scene = '';
  const scenes = lines.map(({ element, runs }) => (element === 'sceneHeading' ? (scene = runsText(runs)) : scene));
  return (Object.keys(SENTENCE) as What[]).flatMap((what) => {
    const all = left.filter((one) => one.what === what);
    if (!all.length) return [];
    // Nobody wants to look up an empty line.
    const items = what === 'emptyLines' ? [] : all.map(({ text, line }) => ({ words: text, scene: scenes[line ?? -1] ?? '', line }));
    return [{ what, count: all.length, text: SENTENCE[what](all), items }];
  });
}
