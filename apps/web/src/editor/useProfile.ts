import { useLayoutEffect, useRef, type RefObject } from 'react';
import type { Editor } from '@tiptap/react';
import type { FormatProfile } from '@writers-room/shared';
import { profileOf, setProfile } from './pagination';
import { profileCss } from './pageStyles';
import { hearCaret, keepSteady } from './steady';

/**
 * The style sheet for the page view goes into the element that this gives back. When a colleague changes how the pages are laid
 * out, the script stays open as it is, and what somebody is looking at stays where it is.
 */
export function useProfile(editor: Editor | null, profile: FormatProfile): RefObject<HTMLStyleElement | null> {
  const style = useRef<HTMLStyleElement>(null);
  useLayoutEffect(() => {
    const write = () => void (style.current!.textContent = profileCss(profile));
    if (!editor || editor.isDestroyed || profileOf(editor.state) === profile) return write();
    const { view } = editor;
    hearCaret(view);
    keepSteady(view, () => {
      write();
      view.dispatch(setProfile(view.state.tr, profile));
    });
  }, [editor, profile]);
  return style;
}
