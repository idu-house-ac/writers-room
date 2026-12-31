import { Extension } from '@tiptap/core';
import { Plugin } from '@tiptap/pm/state';
import type { FormatProfile } from '@writers-room/shared';
import { commentMarksPlugin } from '../comments/commentMarks';
import { autocompletePlugin } from './autocomplete';
import { byItselfPlugin } from './byItself';
import { clipboardPlugin, type Pasted } from './clipboard';
import { writingPlugin } from './commands';
import type { Leaving } from './leaving';
import { lineBreaksPlugin } from './lineBreaks';
import { paginationPlugin, type ViewMode } from './pagination';
import { placesPlugin } from './places';
import { remoteCaretsPlugin, type Presence } from './presence';
import { searchPlugin } from './search';
import { hearCaretPlugin } from './steady';
import { scriptSyncPlugin, type ScriptBinding } from './sync/binding';
import { lineIdsPlugin } from './sync/ids';
import type { ScriptUndo } from './sync/undo';

export interface EditorPluginOptions {
  profile: FormatProfile;
  mode: ViewMode;
  binding: ScriptBinding;
  undo: ScriptUndo;
  leaving: Leaving;
  presence: Presence;
  onPasted?: (pasted: Pasted) => void;
}

/**
 * The shared script, page view, autocomplete, find and replace, comments and colleagues' carets as
 * ProseMirror plugins. The priority keeps autocomplete's keys ahead of the keymap. The shared script
 * comes first: the others look things up in it, so it has to be up to date before them.
 */
export const EditorPlugins = Extension.create<EditorPluginOptions>({
  name: 'editorPlugins',
  priority: 1000,
  addOptions() {
    return { profile: undefined, mode: 'page', binding: undefined, undo: undefined, leaving: undefined, presence: undefined, onPasted: undefined } as unknown as EditorPluginOptions;
  },
  addProseMirrorPlugins() {
    const { profile, mode, binding, undo, leaving, presence, onPasted } = this.options;
    const step = () => undo.pause();
    return [
      hearCaretPlugin(),
      lineIdsPlugin(binding.cutState),
      scriptSyncPlugin(binding),
      byItselfPlugin(),
      writingPlugin(),
      autocompletePlugin(profile, undo, leaving),
      paginationPlugin(profile, mode),
      lineBreaksPlugin(),
      placesPlugin(),
      new Plugin({ props: { handleDOMEvents: { compositionend: () => (undo.letterIsDone(), false) } } }),
      searchPlugin(profile),
      commentMarksPlugin(binding.script),
      remoteCaretsPlugin(binding, presence),
      clipboardPlugin(profile, step, onPasted),
    ];
  },
});
