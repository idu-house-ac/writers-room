import type { ScriptBlock } from './pagination';

export interface SceneInfo {
  /** Index of the scene heading block. */
  block: number;
  number: number;
  /** In capitals, whatever was typed. */
  heading: string;
}

export function extractScenes(blocks: ScriptBlock[]): SceneInfo[] {
  const scenes: SceneInfo[] = [];
  blocks.forEach((b, i) => {
    // An empty heading is a line that somebody is about to write in, not a scene.
    if (b.type === 'sceneHeading' && b.text.trim()) scenes.push({ block: i, number: scenes.length + 1, heading: b.text.toUpperCase() });
  });
  return scenes;
}

/** What a scene heading begins with, with or without the dots, but not the beginning of a word such as "INTERIOR". */
export const SCENE_PREFIX = /^((?:INT\.?\s?\/\s?EXT|EXT\.?\s?\/\s?INT|I\/E|INT|EXT|EST)(?:\.|(?![\p{L}\p{N}])))\s*/iu;
/** What stands between the parts of a heading. */
const HEADING_DASH = /\s+[-–—]\s+/;
export const TIMES_OF_DAY = ['DAY', 'NIGHT', 'CONTINUOUS', 'LATER', 'MORNING', 'EVENING', 'AFTERNOON', 'DAWN', 'DUSK', 'SAME', 'SAME TIME', 'MOMENTS LATER'];
export const EXTENSIONS = ["(V.O.)", "(O.S.)", "(O.C.)", "(CONT'D)"];

export interface ParsedHeading {
  prefix: string;
  location: string;
  time: string;
}

/** "INT. KITCHEN - NIGHT" → { prefix: "INT.", location: "KITCHEN", time: "NIGHT" } */
export function parseSceneHeading(text: string): ParsedHeading {
  const m = text.match(SCENE_PREFIX);
  const prefix = m ? m[1]!.toUpperCase() : '';
  const rest = m ? text.slice(m[0].length) : text;
  // A dash with nothing behind it yet is not a part of the place.
  const parts = rest.replace(/\s+[-–—]\s*$/, '').split(HEADING_DASH);
  const location = (parts[0] ?? '').trim();
  const time = parts.length > 1 ? parts[parts.length - 1]!.trim() : '';
  return { prefix, location, time };
}

/** Character name without its extension: "BOB (V.O.)" → "BOB". */
export function characterName(cueText: string): string {
  return cueText.replace(/\s*\(.*?\)\s*$/, '').trim();
}

export function extractCharacters(blocks: ScriptBlock[]): { name: string; cues: number }[] {
  const counts = new Map<string, number>();
  for (const b of blocks) {
    if (b.type !== 'character') continue;
    const name = characterName(b.text).toUpperCase();
    if (!name) continue;
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return [...counts.entries()].map(([name, cues]) => ({ name, cues })).sort((a, b) => b.cues - a.cues || a.name.localeCompare(b.name));
}

export function extractLocations(blocks: ScriptBlock[]): { location: string; scenes: number }[] {
  const counts = new Map<string, number>();
  for (const b of blocks) {
    if (b.type !== 'sceneHeading') continue;
    const { location } = parseSceneHeading(b.text);
    const key = location.toUpperCase();
    if (!key) continue;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts.entries()].map(([location, scenes]) => ({ location, scenes })).sort((a, b) => b.scenes - a.scenes || a.location.localeCompare(b.location));
}

const TIME_WORD = new RegExp(`(?<![\\p{L}\\p{N}])(?:${[...TIMES_OF_DAY, 'NOON', 'MIDNIGHT', 'SUNRISE', 'SUNSET', 'MAGIC HOUR'].join('|')})(?![\\p{L}\\p{N}])`, 'iu');

/** Whether a heading says when it is: "KITCHEN - THREE DAYS LATER" does, "HOUSE - KITCHEN" does not. */
export const hasTime = (heading: string) => TIME_WORD.test(parseSceneHeading(heading).time);

/** What the headings of this script end with, the most frequent first, and then the other times of day that are usual. */
export function extractTimes(blocks: ScriptBlock[]): string[] {
  const counts = new Map<string, number>();
  for (const b of blocks) {
    if (b.type !== 'sceneHeading' || !(hasTime(b.text) || b.text.split(HEADING_DASH).length > 2)) continue;
    const time = parseSceneHeading(b.text).time.toUpperCase();
    counts.set(time, (counts.get(time) ?? 0) + 1);
  }
  const used = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([time]) => time);
  return [...used, ...TIMES_OF_DAY.filter((time) => !counts.has(time))];
}

/** Plain-text rendering of a script, one block per paragraph. Used by tests and the text export (M6). */
export function blocksToText(blocks: ScriptBlock[]): string {
  return blocks.map((b) => b.text).join('\n\n');
}
