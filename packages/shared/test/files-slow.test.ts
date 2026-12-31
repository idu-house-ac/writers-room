import { expect, it } from 'vitest';
import { readScriptFile, UnreadableFile } from '../src/files/in';
import { readPlainText } from '../src/files/plainText';
import { toFdx, toFountain, toText } from '../src/files/index';

// Files made to keep a browser busy. Each is read and written again in much less than a second; whatever goes over them again and
// again would need minutes. The time allowed is long, because other tests run beside this one.
const MOST_MS = 5_000;
const N = 100_000;
const many = (text: string, n = N) => text.repeat(Math.ceil(n / text.length));
const SIGNS = [
  '*', '_', '*a ', '_a ', '_*a', '**a ', '/*', '[[', '[[a]]', '/**/', '~a\n', '> a <\n', '#1#', '#1# ', '(', '()', '(a', '\\', '\\*', ' ', ' \n', '\n', '\t', 'ANNA\nHi.\n\n', 'ANNA ^\nHi.\n\n', 'a: ', 'Title: ', 'TO:', '<', '>', '=', '.', '!', '@', 'A', 'İ',
];
const FOUNTAIN = SIGNS.flatMap((one) => [many(one), `a${many(one)}a`, `INT. A${many(one)}a`, `ANNA\n${many(one)}`, `${many(one)}\n\n]]*/`, `Title: ${many(one)}\n\nx`]);
const TEXT = [' ', '\n', 'A', 'ANNA\n', 'ANNA\n(a\n', '1  ', 'INT. ', '\f a 1\n', '* ', '(', '-\n', 'a-\n', '(MORE)\nANNA\n', 'INT. A - B\n', '1\n', '1.\n\n', '1\n2\n3\n', 'a 1\n', 'A 1\n', '1 1\n', '(a)\n1\n', 'a   1\n', '\f1\na\n'].flatMap((one) => [many(one), `a${many(one)}a`, `INT. A - B\n\nANNA\n${many(one)}`]);
const XML = ['<a/>', '<a>', '&amp;', '&a;', '&#1;', ' ', ']', '<!--', '<Paragraph/>', '<Paragraph><Text>a</Text></Paragraph>', '<Paragraph><DualDialogue>'].map((one) => `<FinalDraft><Content>${many(one)}</Content></FinalDraft>`);

const slowest = (files: readonly string[], work: (file: string) => void) => {
  const times = files.map((file) => {
    const start = performance.now();
    try {
      work(file);
    } catch (error) {
      if (!(error instanceof UnreadableFile)) throw error;
    }
    return { ms: performance.now() - start, file: JSON.stringify(file.slice(0, 40)) };
  });
  return times.reduce((a, b) => (b.ms > a.ms ? b : a));
};
const encoder = new TextEncoder();
const read = (name: string) => (file: string) => {
  const { lines, titlePage } = readScriptFile(name, encoder.encode(file));
  for (const write of [toFountain, toFdx, toText]) write({ title: 'x', lines, titlePage, setup: { formatProfile: 'feature', headingSpace: 2 } });
};

it.each([
  ['Fountain', FOUNTAIN, read('a.fountain')],
  ['text', TEXT, readPlainText],
  ['Final Draft', XML, read('a.fdx')],
])('%s', (_: string, files: string[], work: (file: string) => void) => {
  const { ms, file } = slowest(files, work);
  expect(ms, file).toBeLessThan(MOST_MS);
}, 60_000);

it('one line break and 400 spaces, again and again', () => {
  const file = `INT. A - DAY\n\nx${`\n${' '.repeat(400)}`.repeat(7000)}y`;
  for (const name of ['a.fountain', 'a.txt', 'a.fdx']) expect(slowest([name === 'a.fdx' ? `<FinalDraft><Content><Paragraph><Text>${file}</Text></Paragraph></Content></FinalDraft>` : file], read(name)).ms, name).toBeLessThan(MOST_MS);
});
