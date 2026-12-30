import { describe, expect, it } from 'vitest';
import { characterName, extractCharacters, extractLocations, extractScenes, extractTimes, parseSceneHeading } from '../src/format/script';

describe('script helpers', () => {
  it('parses scene headings', () => {
    expect(parseSceneHeading('INT. KITCHEN - NIGHT')).toEqual({ prefix: 'INT.', location: 'KITCHEN', time: 'NIGHT' });
    expect(parseSceneHeading('ext. beach – later')).toEqual({ prefix: 'EXT.', location: 'beach', time: 'later' });
    expect(parseSceneHeading('INT./EXT. CAR - CONTINUOUS')).toEqual({ prefix: 'INT./EXT.', location: 'CAR', time: 'CONTINUOUS' });
    expect(parseSceneHeading('I/E TRAIN')).toEqual({ prefix: 'I/E', location: 'TRAIN', time: '' });
  });
  it.each([
    ['INT KITCHEN - DAY', 'INT', 'KITCHEN', 'DAY'],
    ['int/ext car - night', 'INT/EXT', 'car', 'night'],
    ['EXT./INT. CAR', 'EXT./INT.', 'CAR', ''],
    ['INT. / EXT. CAR', 'INT. / EXT.', 'CAR', ''],
    ['INT.KITCHEN', 'INT.', 'KITCHEN', ''],
    ['Ext', 'EXT', '', ''],
    ['EST. PARIS - DAWN', 'EST.', 'PARIS', 'DAWN'],
    ['INTERIOR CAR', '', 'INTERIOR CAR', ''],
    ['EXTERNAL VIEW', '', 'EXTERNAL VIEW', ''],
    ['INTÉRIEUR', '', 'INTÉRIEUR', ''],
    ['MONTAGE - ANNA PACKS', '', 'MONTAGE', 'ANNA PACKS'],
  ])('knows how "%s" begins', (text, prefix, location, time) => {
    expect(parseSceneHeading(text)).toEqual({ prefix, location, time });
  });
  it('a heading without words is no scene', () => {
    const heading = (text: string) => ({ type: 'sceneHeading' as const, text });
    expect(extractScenes([heading(''), heading('INT. A'), heading('  '), heading('I')])).toEqual([
      { block: 1, number: 1, heading: 'INT. A' },
      { block: 3, number: 2, heading: 'I' },
    ]);
  });
  it('offers the times that the script uses before the others, each once', () => {
    const times = extractTimes(['INT. A - THREE DAYS LATER', 'INT. B - NIGHT', 'EXT. C - night', 'EXT. D'].map((text) => ({ type: 'sceneHeading' as const, text })));
    expect(times.slice(0, 4)).toEqual(['NIGHT', 'THREE DAYS LATER', 'DAY', 'CONTINUOUS']);
    expect(times.filter((time) => time === 'NIGHT')).toHaveLength(1);
    expect(times).toContain('SAME');
  });
  it('strips extensions from character names', () => {
    expect(characterName("BOB (V.O.)")).toBe('BOB');
    expect(characterName("ANNA (CONT'D)")).toBe('ANNA');
    expect(characterName('MRS. PARK')).toBe('MRS. PARK');
  });
  it('builds scene, character and location lists', () => {
    const blocks = [
      { type: 'sceneHeading' as const, text: 'INT. KITCHEN - DAY' },
      { type: 'character' as const, text: 'ANNA' },
      { type: 'dialogue' as const, text: 'Hi.' },
      { type: 'character' as const, text: 'Bob (V.O.)' },
      { type: 'dialogue' as const, text: 'Hey.' },
      { type: 'sceneHeading' as const, text: 'Int. kitchen - night' },
      { type: 'character' as const, text: 'Anna' },
      { type: 'dialogue' as const, text: 'Still here.' },
    ];
    expect(extractScenes(blocks)).toEqual([
      { block: 0, number: 1, heading: 'INT. KITCHEN - DAY' },
      { block: 5, number: 2, heading: 'INT. KITCHEN - NIGHT' },
    ]);
    expect(extractCharacters(blocks)).toEqual([
      { name: 'ANNA', cues: 2 },
      { name: 'BOB', cues: 1 },
    ]);
    expect(extractLocations(blocks)).toEqual([{ location: 'KITCHEN', scenes: 2 }]);
  });
});
