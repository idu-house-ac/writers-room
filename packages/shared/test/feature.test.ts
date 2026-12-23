// The table "Feature screenplay profile" in BRIEF.md, written out here: these numbers decide what every page looks like.
import { describe, expect, it } from 'vitest';
import { ELEMENT_TYPES, FEATURE_PROFILE } from '../src';

const TABLE = {
  // Left edge and width in inches, the side the text is on, its letters, blank lines before it, what Enter and Tab add behind it.
  sceneHeading: [1.5, 6.0, 'left', 'upper', 1, 'action', 'action'],
  action: [1.5, 6.0, 'left', 'asTyped', 1, 'action', 'character'],
  character: [3.7, 3.0, 'left', 'upper', 1, 'dialogue', 'action'],
  parenthetical: [3.1, 2.0, 'left', 'lower', 0, 'dialogue', 'dialogue'],
  dialogue: [2.5, 3.5, 'left', 'asTyped', 0, 'action', 'parenthetical'],
  // It ends at 7.5 inches.
  transition: [5.5, 2.0, 'right', 'upper', 1, 'sceneHeading', 'sceneHeading'],
  shot: [1.5, 6.0, 'left', 'upper', 1, 'action', 'action'],
  centered: [1.5, 6.0, 'center', 'asTyped', 1, 'action', 'action'],
};

describe('the feature profile is the table in the brief', () => {
  it.each(ELEMENT_TYPES)('%s', (type) => {
    const { leftIn, widthIn, align, textCase, blankLinesBefore, enterTo, tabTo } = FEATURE_PROFILE.elements[type];
    expect([leftIn, widthIn, align, textCase, blankLinesBefore, enterTo, tabTo]).toEqual(TABLE[type]);
  });

  it('on US Letter, with 1.5 inches on the left and 1 inch everywhere else, in 12 point type', () => {
    const { widthIn, heightIn, leftIn, rightIn, topIn, bottomIn, fontSizePt, charsPerInch, linesPerInch } = FEATURE_PROFILE.page;
    expect([widthIn, heightIn, leftIn, rightIn, topIn, bottomIn, fontSizePt, charsPerInch, linesPerInch]).toEqual([8.5, 11, 1.5, 1, 1, 1, 12, 10, 6]);
  });
});
