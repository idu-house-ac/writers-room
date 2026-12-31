import { getProfile, MOST_PAGES, sheets, titleOf, type ScriptFile } from '@writers-room/shared';
import { badRequest, HttpError } from '../errors';
import { canDraw } from './fonts';
import { writePdf } from './write';

export { Press } from './press';

export interface PdfChoices {
  sceneNumbers?: boolean;
  watermark?: string | null;
}

/** A name across the pages says whose copy it is, so it must not be a row of boxes. */
export function checkWatermark(name: string | null | undefined): void {
  if (name && !canDraw(name)) throw badRequest('The PDF has no typeface for some letters of the name across the pages. Write it in Latin letters.');
}

export async function makePdf(script: ScriptFile, { sceneNumbers, watermark }: PdfChoices = {}): Promise<Buffer> {
  const profile = getProfile(script.setup);
  const title = titleOf(script);
  const { sheets: pages, result } = sheets(script.lines, profile, { title: script.title, titlePage: script.titlePage, sceneNumbers });
  if (result.pages.length > MOST_PAGES) throw new HttpError(422, 'too_long', `A PDF has room for ${MOST_PAGES.toLocaleString('en-US')} pages, and this script has ${result.pages.length.toLocaleString('en-US')}.`);
  return writePdf(pages, profile, { title, author: script.titlePage?.authors.split('\n').filter(Boolean).join(', '), watermark });
}
