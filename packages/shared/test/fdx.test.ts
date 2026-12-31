import { XmlElement, parseXml } from '@rgrove/parse-xml';
import { describe, expect, it } from 'vitest';
import type { HeadingSpace } from '../src/format/profiles';
import { EMPTY_TITLE_PAGE, titlePageOf, type TitlePage } from '../src/format/titlePage';
import { withoutLooseMarks } from '../src/files/emphasis';
import { readFdx } from '../src/files/fdxRead';
import { toFdx, type ScriptFile } from '../src/files/index';
import { readFountain } from '../src/files/fountainRead';
import { leftOut } from '../src/files/leftOut';
import { tidyLines, tidyValue, type FileLine } from '../src/files/script';
import { UnreadableFile } from '../src/files/unreadable';
import { awkwardScript, cameBack, numbers } from './awkward';

const script = (lines: readonly FileLine[], titlePage: TitlePage | null = null, headingSpace: HeadingSpace = 2): ScriptFile => ({ title: 'Lighthouse', lines, titlePage, setup: { formatProfile: 'feature', headingSpace } });

it('gives back every awkward script', () => {
  for (let seed = 1; seed <= 2000; seed++) {
    const random = numbers(seed);
    const { lines, titlePage } = awkwardScript(random);
    const mine = script(lines, titlePage, random() < 0.5 ? 2 : 1);
    const file = toFdx(mine);
    const read = readFdx(file);
    expect(read.lines, `seed ${seed}\n${file}`).toEqual(tidyLines(lines).map((line) => ({ ...line, runs: withoutLooseMarks(line.runs) })));
    expect(read.headingSpace).toBe(mine.setup.headingSpace);
    // The words of a title page are sorted by what they look like, so of such ones only the number is certain.
    const words = (parts: readonly string[]) => parts.map((value) => tidyValue(value).replace(/\s+/g, ' ')).join(' ').split(' ').filter(Boolean).sort().join(' ');
    const wanted = cameBack(mine);
    const found = [...Object.values(read.titlePage ?? {}), ...read.left.map(({ what, text }) => (what === 'titlePage' ? text.replace(/^[^:]*: /, '') : `${what}?`))];
    if (!wanted) expect(found).toEqual([]);
    else expect(words(found), `seed ${seed}\n${file}`).toBe(words(Object.values({ ...wanted, credit: wanted.authors && wanted.credit })));
  }
});

describe('the title page', () => {
  const full: TitlePage = { title: 'THE LONG WAY\nHOME', credit: 'Screenplay by', authors: 'Ann Other\n&\nA. N. Body', basedOn: 'Based on the novel by\nNo One', draft: 'Second draft', date: '3 May 2026', contact: 'Ann Other\n1 Some Street\n\nann@example.org' };
  it.each<[string, Partial<TitlePage>]>([
    ['all of it', full],
    ['a title', { title: 'Story by the Sea' }],
    ['a title and names', { title: 'Story by the Sea', authors: 'Ann Other' }],
    ['another credit', { title: 'Lighthouse', credit: 'Ein Film von', authors: 'Ann Other', basedOn: 'A true story' }],
    ['no names', { title: 'Lighthouse', basedOn: 'Based on a true story', contact: 'Ann Other' }],
    ['a title whose last line could be the one above the names', { title: 'Knock at\nthe door' }],
    ['the same in another language', { title: 'Der Mann,\nden sie rief von' }],
    ['a draft', { title: 'Lighthouse', draft: 'Blue' }],
    ['a draft of two lines', { title: 'Lighthouse', draft: 'Blue\nfor the read-through', date: 'Spring 2026' }],
    ['a day', { title: 'Lighthouse', authors: 'Ann Other', date: '12. März 2026' }],
    ['an address that sounds like a draft', { title: 'Lighthouse', contact: 'Version Films\n12 Street\nann@example.org' }],
    ['the same beside a draft', { title: 'Lighthouse', draft: 'First', contact: 'Final Draft Bar\nJune 2026\nTable 4' }],
  ])('comes back: %s', (_: string, fields: Partial<TitlePage>) => {
    const page = { ...EMPTY_TITLE_PAGE, ...fields };
    const read = readFdx(toFdx(script([], page)));
    expect(read.titlePage).toEqual(page);
    expect(read.left).toEqual([]);
  });

  const paragraph = (words: string, side = 'Center') => `<Paragraph Alignment="${side}"><Text>${words}</Text></Paragraph>`;
  const page = (...paragraphs: string[]) => readFdx(wrap('<Paragraph Type="Action"><Text>x</Text></Paragraph>', `<TitlePage><Content>${paragraphs.map((one) => one || paragraph('')).join('')}</Content></TitlePage>`));
  it.each<[string, string[], Partial<TitlePage>]>([
    ['as Final Draft lays it out', [paragraph('LIGHTHOUSE'), '', paragraph('Written by'), '', paragraph('Ann Other'), '', '', paragraph('Based on, If Any'), '', paragraph('Address', 'Left'), paragraph('Phone Number', 'Left')], { title: 'LIGHTHOUSE', authors: 'Ann Other' }],
    ['the draft on the left', [paragraph('LIGHTHOUSE'), paragraph('by'), paragraph('Ann Other'), '', paragraph('Second Draft', 'Left'), paragraph('3/4/2026', 'Left')], { title: 'LIGHTHOUSE', credit: 'by', authors: 'Ann Other', draft: 'Second Draft', date: '3/4/2026' }],
    ['the draft in one block with an address', [paragraph('LIGHTHOUSE'), '', paragraph('March 3, 2026', 'Left'), paragraph('Ann Other', 'Left'), paragraph('1 Some Street', 'Left'), paragraph('555 010 0199', 'Left')], { title: 'LIGHTHOUSE', date: 'March 3, 2026', contact: 'Ann Other\n1 Some Street\n555 010 0199' }],
    ['the day on the left, the draft on the right', [paragraph('LIGHTHOUSE'), '', paragraph('3/4/26', 'Left'), paragraph('Blue', 'Right')], { title: 'LIGHTHOUSE', draft: 'Blue', date: '3/4/26' }],
    ['nothing but what Final Draft puts there', ['', paragraph('Written by'), '', paragraph('Name of First Writer')], {}],
    ['credit and name in one line', [paragraph('LIGHTHOUSE'), '', paragraph('Teleplay by Ann Other'), '', paragraph('Inspired by the sea')], { title: 'LIGHTHOUSE', credit: 'Teleplay by', authors: 'Ann Other', basedOn: 'Inspired by the sea' }],
    ['a line above the names in another language', [paragraph('LIGHTHOUSE'), '', paragraph('Drehbuch'), '', paragraph('Ann Other'), '', paragraph('Based on the sea')], { title: 'LIGHTHOUSE', credit: 'Drehbuch', authors: 'Ann Other', basedOn: 'Based on the sea' }],
    ['the name, and then its draft', [paragraph('LIGHTHOUSE'), '', paragraph('Ann Other'), '', paragraph('Second draft')], { title: 'LIGHTHOUSE', authors: 'Ann Other', draft: 'Second draft' }],
    ['names one by one', [paragraph('LIGHTHOUSE'), '', paragraph('Written by'), '', paragraph('Ann Other'), '', paragraph('&amp;'), '', paragraph('A. N. Body')], { title: 'LIGHTHOUSE', authors: 'Ann Other\n&\nA. N. Body' }],
  ])('sorts %s', (_: string, paragraphs: string[], wanted: Partial<TitlePage>) => {
    expect(page(...paragraphs).titlePage).toEqual(Object.keys(wanted).length ? { ...EMPTY_TITLE_PAGE, ...wanted } : null);
  });
  it('says a line above the names that has no names, unless Final Draft has put it there', () => {
    const without = (credit: string) => page(paragraph('LIGHTHOUSE'), '', paragraph(credit), '', paragraph('Based on the sea'));
    expect(without('Teleplay by')).toMatchObject({ titlePage: { title: 'LIGHTHOUSE', credit: '', basedOn: 'Based on the sea' }, left: [{ what: 'titlePage', text: 'Line above the names: Teleplay by' }] });
    expect(without('Written by').left).toEqual([]);
  });
  it('says which words have no room on ours', () => {
    const { titlePage, left } = page(paragraph('LIGHTHOUSE'), '', ...Array.from({ length: 60 }, (_, i) => paragraph(`Line ${i + 1}, Some Street`, 'Left')));
    expect(titlePage).toEqual(titlePageOf(titlePage!));
    expect(left).toHaveLength(1);
    expect(`Contact: ${titlePage!.contact}\n${left[0]!.text.replace('Contact: ', '')}`).toBe(`Contact: ${Array.from({ length: 60 }, (_, i) => `Line ${i + 1}, Some Street`).join('\n')}`);
  });
});

const wrap = (content: string, rest = '') => `<?xml version="1.0"?><FinalDraft DocumentType="Script"><Content>${content}</Content>${rest}</FinalDraft>`;
const texts = (file: string) => readFdx(file).lines.map(({ element, runs }) => [element, ...runs.map((run) => run.text)]);

it('says what has no place here', () => {
  const file = wrap(
    `<Paragraph Type="Scene Heading" Number="7A"><SceneProperties Title="The storm"/><Text>INT. LIGHTHOUSE - NIGHT</Text><ScriptNote><Paragraph><Text>Too dark?</Text></Paragraph></ScriptNote></Paragraph>
     <Paragraph><DualDialogue><Paragraph Type="Character"><Text>MARTHA</Text></Paragraph><Paragraph Type="Dialogue"><Text>No.</Text></Paragraph><Paragraph Type="Character"><Text>TOMAS</Text></Paragraph><Paragraph Type="Dialogue"><Text Style="Strikeout">Yes.</Text></Paragraph></DualDialogue></Paragraph>
     <Paragraph Type="Lyrics"><Text>The sea, the sea</Text></Paragraph>
     <Paragraph Type="Action" StartsNewPage="Yes"><Text RevisionID="2">She goes.</Text></Paragraph>`,
    '<HeaderAndFooter><Header><Paragraph><Text>Lighthouse, blue pages</Text></Paragraph></Header></HeaderAndFooter>',
  );
  const { lines, left } = readFdx(file);
  expect(lines.map(({ element }) => element)).toEqual(['sceneHeading', 'character', 'dialogue', 'character', 'dialogue', 'dialogue', 'action']);
  expect(lines[5]!.runs).toEqual([{ text: 'The sea, the sea', marks: ['italic'] }]);
  expect(left.map(({ what, line, text }) => [what, line, text])).toEqual([
    ['note', 0, 'Too dark?'], ['sceneNumber', 0, '7A'], ['synopsis', 0, 'The storm'], ['look', 4, 'Yes.'], ['dual', 4, 'MARTHA and TOMAS'], ['song', 5, 'The sea, the sea'],
    ['pageBreak', 5, ''], ['revision', 6, 'She goes.'], ['header', null, 'Lighthouse, blue pages'],
  ]);
});

it('takes over or lists every word, wherever some program has put it', () => {
  const file = wrap(
    `<Paragraph Type="Scene Heading"><SceneProperties><Summary>A storm comes.</Summary><SceneArcBeats><CharacterArcBeat Name="MARTHA">She gives up.</CharacterArcBeat><CharacterArcBeat Name="TOMAS"/></SceneArcBeats></SceneProperties><Text>INT. LIGHTHOUSE</Text></Paragraph>
     <Paragraph Type="Character"><Text>MARTHA <Paragraph Type="Dialogue"><Text>Not <Marked>tonight</Marked>.</Text></Paragraph></Text></Paragraph>
     <Paragraph Type="Action"><Alts Current="0"><AltId>a1</AltId></Alts><Text>She waits.
The lamp goes out.</Text><Aside>Which lamp?</Aside></Paragraph>
     <Paragraph Type="Action">Loose <Text Color="#FFFF00000000">red</Text></Paragraph>
     <Outline><Text>Act two</Text></Outline>`,
    `<AltCollection><Alt Id="a1"><Paragraph><Text>She waits. The lamp goes out.</Text></Paragraph></Alt><Alt Id="a2"><Paragraph><Text>She sleeps.</Text></Paragraph></Alt></AltCollection>
     <ScriptNotes><ScriptNote Range="1,5"><Paragraph><Text>Shorter?</Text></Paragraph></ScriptNote></ScriptNotes><UnanchoredScriptNotes><ScriptNote><Paragraph><Text/></Paragraph></ScriptNote><ScriptNote><Paragraph><Text>Call Ann</Text></Paragraph></ScriptNote></UnanchoredScriptNotes>
     <ListItems><ListItem Title="Act 1"><Content><Paragraph><Text>The boat.</Text></Paragraph></Content></ListItem></ListItems>`,
  );
  expect(texts(file)).toEqual([['sceneHeading', 'INT. LIGHTHOUSE'], ['character', 'MARTHA'], ['dialogue', 'Not tonight.'], ['action', 'She waits.'], ['action', 'The lamp goes out.'], ['action', 'Loose red']]);
  const { left, lines } = readFdx(file);
  expect(left.map(({ what, line, text }) => [what, line, text])).toEqual([
    ['synopsis', 0, 'A storm comes.'], ['outline', 0, 'MARTHA: She gives up.'], ['tight', 4, 'The lamp goes out.'], ['note', 4, 'Which lamp?'], ['look', 5, 'Loose red'], ['note', 5, 'Act two'],
    ['boards', null, 'Act 1\nThe boat.'], ['note', 0, 'Shorter?'], ['note', null, 'Call Ann'], ['alternative', null, 'She sleeps.'],
  ]);
  expect(leftOut(left, lines).find(({ what }) => what === 'note')).toMatchObject({ count: 4, items: [{ words: 'Which lamp?', scene: 'INT. LIGHTHOUSE', line: 4 }, { line: 5 }, { words: 'Shorter?', scene: 'INT. LIGHTHOUSE', line: 0 }, { words: 'Call Ann', scene: '', line: null }] });
});

it('finds the lines that the notes of newer files are about', () => {
  // The words of the paragraphs, and one for the end of each: the letters are counted like this.
  const content = ['INT. LIGHTHOUSE', '', 'Rain.', 'MARTHA', 'Not tonight.'];
  const note = (from: number | string, words: string) => `<ScriptNote Name="" Range="${from},${from}"><Paragraph><Text>${words}</Text></Paragraph></ScriptNote>`;
  const at = (words: string) => content.join('\n').indexOf(words);
  const file = wrap(content.map((text, i) => `<Paragraph Type="${['Scene Heading', 'Action', 'Action', 'Character', 'Dialogue'][i]}"><Text>${text}</Text></Paragraph>`).join(''), `<ScriptNotes>${[note(at('tonight'), 'when?'), note(0, 'top'), note(at('Rain'), 'wet'), note(at('MARTHA') + 6, 'who?'), note(9000, 'far'), note('x', 'odd')].join('')}</ScriptNotes>`);
  expect(texts(file)).toHaveLength(4);
  expect(readFdx(file).left.map(({ line, text }) => [line, text])).toEqual([[0, 'top'], [1, 'wet'], [2, 'who?'], [3, 'when?'], [null, 'far'], [null, 'odd']]);
});

it('takes a name with a space at which no line may end for the same name', () => {
  const runs = (element: 'character' | 'dialogue', text: string) => tidyLines([{ element, runs: [{ text }] }])[0]!.runs[0]!.text;
  expect([runs('character', 'MR.\u00a0SMITH'), runs('dialogue', 'At 10\u00a0pm, light\u00adhouse.')]).toEqual(['MR. SMITH', 'At 10\u00a0pm, lighthouse.']);
  expect(readFountain('MR.\u00a0SMITH\nAt 10\u00a0pm.').lines.map(({ runs }) => runs[0]!.text)).toEqual(['MR. SMITH', 'At 10\u00a0pm.']);
});

it('is not led astray', () => {
  const bomb = `<?xml version="1.0"?><!DOCTYPE x [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;"><!ENTITY f SYSTEM "file:///etc/passwd">]><FinalDraft><Content><Paragraph Type="Action"><Text>&b;&f;</Text></Paragraph></Content></FinalDraft>`;
  expect(texts(bomb)).toEqual([['action', '&b;&f;']]);
  expect(() => readFdx('<html></html>')).toThrow(UnreadableFile);
  expect(() => readFdx(wrap('<Paragraph>'))).toThrow(UnreadableFile);
  expect(() => readFdx(wrap('<a>'.repeat(5000) + '</a>'.repeat(5000)))).toThrow(UnreadableFile);
  expect(texts(wrap('<Paragraph Type="__proto__"><Text>a\u0001&#1;&#xFFFF;b</Text></Paragraph><Paragraph Type="constructor"><Text>c</Text></Paragraph>'))).toEqual([['action', 'ab'], ['action', 'c']]);
});

it('writes XML that says what it should', () => {
  const file = toFdx(script([{ element: 'centered', runs: [{ text: ' <A> & "B" ', marks: ['bold'] }] }, { element: 'sceneHeading', runs: [{ text: 'int. x', marks: ['italic'] }] }]));
  const content = parseXml(file).root!.children.find((node): node is XmlElement => node instanceof XmlElement)!;
  const [first, second] = content.children.filter((node): node is XmlElement => node instanceof XmlElement);
  expect(first!.attributes).toMatchObject({ Type: 'Action', Alignment: 'Center' });
  expect(first!.text).toBe('<A> & "B"');
  // The letters are those that were typed. Final Draft shows them as the page does.
  expect(second!.text).toBe('int. x');
  expect((second!.children[0] as XmlElement).attributes['Style']).toBe('Italic+AllCaps');
});
