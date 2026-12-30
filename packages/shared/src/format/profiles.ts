import type { FormatProfileId } from '../index';
import type { FormatProfile } from './elements';
import { FEATURE_PROFILE } from './feature';

/** Blank lines above a scene heading. Most scripts have two. */
export const HEADING_SPACES = [2, 1] as const;
export type HeadingSpace = (typeof HEADING_SPACES)[number];
export const USUAL_HEADING_SPACE: HeadingSpace = 2;

/** What the pages of a project look like. The projects themselves have both of these. */
export interface PageSetup {
  formatProfile: FormatProfileId;
  /** Missing in what browsers have kept since before Stage 4. */
  headingSpace?: HeadingSpace;
}

const known = new Map<string, FormatProfile>();

/** The profile for a project; always the same object for the same setup. TV profiles arrive in M7: until then every project is laid out as a feature. */
export function getProfile({ formatProfile, headingSpace = USUAL_HEADING_SPACE }: PageSetup): FormatProfile {
  const key = `${formatProfile} ${headingSpace}`;
  let profile = known.get(key);
  if (!profile) {
    const { elements } = FEATURE_PROFILE;
    profile = { ...FEATURE_PROFILE, elements: { ...elements, sceneHeading: { ...elements.sceneHeading, blankLinesBefore: headingSpace } } };
    known.set(key, profile);
  }
  return profile;
}

/**
 * Goes up when the same script comes out with other pages than before. The numbers of pages that are stored say what they were
 * counted with, and the server counts those anew that were counted differently.
 */
export const PAGE_RULES = 4;

export const countedAs = ({ formatProfile, headingSpace = USUAL_HEADING_SPACE }: PageSetup): string => `${PAGE_RULES} ${formatProfile} ${headingSpace}`;
