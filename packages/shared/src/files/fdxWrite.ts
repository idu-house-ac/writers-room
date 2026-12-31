// Final Draft's own files (.fdx), written. Only the parts that say something about the script; which ones and in which order
// was taken from files that Final Draft and other programs wrote. All measurements come from the profile. The letters are
// those that were typed: Final Draft shows headings and names in capitals because the file says so (`AllCaps`).
import { linesPerPage, type ElementType, type FormatProfile } from '../format/elements';
import { getProfile } from '../format/profiles';
import type { TitlePage } from '../format/titlePage';
import type { TextRun } from '../script/runs';
import { withoutLooseMarks } from './emphasis';
import type { ScriptFile } from './index';
import { plainCharacters, tidyLines } from './script';
import { titlePageForFile } from './titlePages';

const TYPE: Record<ElementType, string> = {
  sceneHeading: 'Scene Heading', action: 'Action', character: 'Character', parenthetical: 'Parenthetical',
  dialogue: 'Dialogue', transition: 'Transition', shot: 'Shot', centered: 'Action',
};
/** What Enter and Tab make of a line there; the page breaks go by `PaginateAs`. */
const BEHAVIOR: [ElementType, next: ElementType, tab: ElementType][] = [
  ['sceneHeading', 'action', 'action'], ['action', 'action', 'character'], ['character', 'dialogue', 'parenthetical'], ['parenthetical', 'dialogue', 'dialogue'],
  ['dialogue', 'action', 'parenthetical'], ['transition', 'sceneHeading', 'sceneHeading'], ['shot', 'action', 'character'],
];

const escapeXml = (text: string) =>
  plainCharacters(text).replace(/[&<>"\n\t]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\n': '&#xA;', '\t': '&#x9;' })[char]!);

const inches = (value: number) => value.toFixed(2);
const points = (value: number) => String(Math.round(value * 72));
const FONT = 'AdornmentStyle="0" Background="#FFFFFFFFFFFF" Color="#000000000000" Font="Courier Final Draft" RevisionID="0"';

export function toFdx(script: ScriptFile): string {
  const profile = getProfile(script.setup);
  const { page, elements, continuation } = profile;
  const fontSize = page.fontSizePt;
  const font = (style = '') => `<FontSpec ${FONT} Size="${fontSize}" Style="${style}"/>`;
  const upper = (element: ElementType) => elements[element].textCase === 'upper';
  /** One empty line, in points. */
  const line = 72 / page.linesPerInch;
  const place = (element: ElementType) => {
    const { leftIn, widthIn, align, blankLinesBefore } = elements[element];
    const side = align === 'center' ? 'Center' : align === 'right' ? 'Right' : 'Left';
    return `Alignment="${side}" FirstIndent="0.00" Leading="Regular" LeftIndent="${inches(leftIn)}" RightIndent="${inches(leftIn + widthIn)}" SpaceBefore="${blankLinesBefore * line}" Spacing="1" StartsNewPage="No"`;
  };
  const text = ({ text: words, marks }: TextRun, element?: ElementType) => {
    // A style names everything that these words are, also what the kind of line would give them.
    const names = [...(marks ?? []).map((mark) => mark[0]!.toUpperCase() + mark.slice(1)), ...(marks?.length && element && upper(element) ? ['AllCaps'] : [])];
    return `<Text${names.length ? ` Style="${names.join('+')}"` : ''}>${escapeXml(words)}</Text>`;
  };

  const content = tidyLines(script.lines).map(({ element, runs }) => {
    const own = element === 'centered' ? ` ${place(element)}` : '';
    return `    <Paragraph${own} Type="${TYPE[element]}">${withoutLooseMarks(runs).map((run) => text(run, element)).join('') || '<Text></Text>'}</Paragraph>`;
  });
  if (!content.length) content.push(`    <Paragraph Type="${TYPE.sceneHeading}"><Text></Text></Paragraph>`);

  const settings = (type: string, style: string, at: string, behavior: string) =>
    `  <ElementSettings Type="${type}">\n    ${font(style)}\n    <ParagraphSpec ${at}/>\n    <Behavior ${behavior}/>\n  </ElementSettings>`;
  const kinds = [
    settings('General', '', place('action').replace(/SpaceBefore="[^"]*"/, 'SpaceBefore="0"'), 'PaginateAs="General" ReturnKey="General" Shortcut="0"'),
    ...BEHAVIOR.map(([element, next, tab], i) =>
      settings(TYPE[element], upper(element) ? 'AllCaps' : '', place(element), `PaginateAs="${element === 'shot' ? TYPE.sceneHeading : TYPE[element]}" ReturnKey="${TYPE[next]}" Shortcut="${i + 1}" TabKey="${TYPE[tab]}"`),
    ),
  ];

  const pageNumber = `      <Paragraph Alignment="Right" FirstIndent="0.00" Leading="Regular" LeftIndent="1.25" RightIndent="-1.00" SpaceBefore="0" Spacing="1" StartsNewPage="No"><DynamicLabel Type="Page #"/><Text>.</Text></Paragraph>`;
  const nothing = pageNumber.replace(/<DynamicLabel.*<\/Text>/, '<Text></Text>');
  const headerAndFooter = (visible: boolean) =>
    `<HeaderAndFooter FooterFirstPage="No" FooterVisible="No" HeaderFirstPage="No" HeaderVisible="${visible ? 'Yes' : 'No'}" StartingPage="1">\n    <Header>\n${visible ? pageNumber : nothing}\n    </Header>\n    <Footer>\n${nothing}\n    </Footer>\n  </HeaderAndFooter>`;

  const titles = titlePageForFile(script);
  return [
    '<?xml version="1.0" encoding="UTF-8" standalone="no" ?>',
    '<FinalDraft DocumentType="Script" Template="No" Version="1">',
    '  <Content>',
    ...content,
    '  </Content>',
    `  ${headerAndFooter(true)}`,
    `  <PageLayout BackgroundColor="#FFFFFFFFFFFF" BottomMargin="${points(page.bottomIn)}" BreakDialogueAndActionAtSentences="Yes" DocumentLeading="Normal" FooterMargin="${points(page.pageNumberTopIn)}" ForegroundColor="#000000000000" HeaderMargin="${points(page.pageNumberTopIn)}" InvisiblesColor="#808080808080" TopMargin="${points(page.topIn)}" UsesSmartQuotes="No">`,
    `    <PageSize Height="${inches(page.heightIn)}" Width="${inches(page.widthIn)}"/>`,
    '  </PageLayout>',
    ...kinds,
    ...(titles ? [`  <TitlePage>\n  ${headerAndFooter(false)}\n  <Content>`, ...titlePage(titles, profile), '  </Content>\n  </TitlePage>'] : []),
    '  <MoresAndContinueds>',
    `    ${font()}`,
    // "Automatic" would put (CONT'D) behind names that stand here without it.
    `    <DialogueBreaks AutomaticCharacterContinueds="No" BottomOfPage="Yes" DialogueBottom="${escapeXml(continuation.more)}" DialogueTop="${escapeXml(continuation.contd)}" TopOfNext="Yes"/>`,
    '    <SceneBreaks ContinuedNumber="No" SceneBottom="(CONTINUED)" SceneBottomOfPage="No" SceneTop="CONTINUED:" SceneTopOfNext="No"/>',
    '  </MoresAndContinueds>',
    '</FinalDraft>',
    '',
  ].join('\n');
}

/** How many lines there are above the title, and then between it, the line above the names, the names, and what it is based on. */
const TITLE_LINES = 17;
const GAPS = { credit: 3, authors: 1, basedOn: 3 };

/** One paragraph for each line, and empty ones to push the rest down: that is how Final Draft makes these pages. */
function titlePage(page: TitlePage, profile: FormatProfile): string[] {
  const { leftIn, rightIn, widthIn } = profile.page;
  // Centred on the paper, as on our own sheet.
  const paragraph = (side: 'Center' | 'Left' | 'Right', words = '') =>
    `    <Paragraph Alignment="${side}" FirstIndent="0.00" Leading="Regular" LeftIndent="${inches(leftIn)}" RightIndent="${inches(widthIn - (side === 'Center' ? leftIn : rightIn))}" SpaceBefore="0" Spacing="1" StartsNewPage="No"><Text>${escapeXml(words)}</Text></Paragraph>`;
  const block = (side: 'Center' | 'Left' | 'Right', ...fields: string[]) => fields.filter(Boolean).flatMap((text) => text.split('\n').map((words) => paragraph(side, words)));
  const empty = (count: number) => Array<string>(Math.max(0, count)).fill(paragraph('Left'));
  const middle = block('Center', page.title);
  for (const field of ['credit', 'authors', 'basedOn'] as const) if (page[field]) middle.push(...empty(GAPS[field]), ...block('Center', page[field]));
  // The draft and its day stand on the right as on our sheet, but above the contact and not beside it: that has no place in one column.
  const [draft, contact] = [block('Right', page.draft, page.date), block('Left', page.contact)];
  const bottom = [...draft, ...empty(draft.length && contact.length ? 1 : 0), ...contact];
  const free = linesPerPage(profile) - middle.length - bottom.length;
  const above = Math.min(TITLE_LINES, Math.max(0, free - 2));
  return [...empty(above), ...middle, ...(bottom.length ? [...empty(Math.max(2, free - above - 1)), ...bottom] : [])];
}
