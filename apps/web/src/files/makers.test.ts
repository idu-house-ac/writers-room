import { expect, it } from 'vitest';
import { EMPTY_TITLE_PAGE } from '@writers-room/shared';
import { makeFile } from './save';

it('makes the kind of file that was asked for', async () => {
  const script = { title: 'Lighthouse', lines: [{ element: 'sceneHeading' as const, runs: [{ text: 'int. shed - day' }] }], titlePage: { ...EMPTY_TITLE_PAGE, authors: 'Ann Other' }, setup: { formatProfile: 'feature' as const } };
  expect(await makeFile('fountain', script).text()).toBe('Title: Lighthouse\nCredit: Written by\nAuthor: Ann Other\n\nINT. SHED - DAY\n');
  expect(await makeFile('fdx', script).text()).toContain('<Paragraph Type="Scene Heading"><Text>int. shed - day</Text></Paragraph>');
  expect(await makeFile('txt', script).text()).toMatch(/^ {25}Lighthouse\n/);
});
