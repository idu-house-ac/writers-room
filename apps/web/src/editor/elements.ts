// One Tiptap node, `line`, for every line of the script. `element` says which screenplay element it
// is; `id` is its permanent identity in the shared script (see @writers-room/shared/script). The
// element is a property and not a node type of its own, so changing it leaves the line, its text
// and everybody's place in it alone. The look (indent, width, capitals) comes from the format
// profile at render time (see pageStyles.ts), never from here.
import { Node, type Extensions } from '@tiptap/core';
import Bold from '@tiptap/extension-bold';
import Italic from '@tiptap/extension-italic';
import Underline from '@tiptap/extension-underline';
import { Fragment, type Node as PmNode, type Schema } from '@tiptap/pm/model';
import { ELEMENT_TYPES, type ElementType } from '@writers-room/shared';

export const LINE = 'line';

const Document = Node.create({
  name: 'doc',
  topNode: true,
  content: 'line+',
});

const Text = Node.create({
  name: 'text',
  group: 'inline',
});

export function isElementType(name: unknown): name is ElementType {
  return typeof name === 'string' && (ELEMENT_TYPES as readonly string[]).includes(name);
}

/** The screenplay element of a line. Anything unknown is shown as action. */
export function elementOf(node: PmNode): ElementType {
  return isElementType(node.attrs.element) ? node.attrs.element : 'action';
}

/** The content of a pasted line that brings along what was typed (see clipboard.ts). */
function typedContent(dom: globalThis.Node, schema: Schema): Fragment {
  const plain = () => Fragment.from(dom.textContent ? schema.text(dom.textContent) : null);
  try {
    const content = Fragment.fromJSON(schema, JSON.parse((dom as HTMLElement).dataset.typed!));
    content.forEach((node) => node.check());
    return schema.nodes[LINE]!.validContent(content) ? content : plain();
  } catch {
    return plain();
  }
}

const Line = Node.create({
  name: LINE,
  content: 'inline*',
  // Ctrl+click would otherwise select the line as a thing instead of its words.
  selectable: false,
  addAttributes() {
    return {
      element: {
        default: 'action',
        parseHTML: (el: HTMLElement) => (isElementType(el.dataset.element) ? el.dataset.element : 'action'),
        renderHTML: ({ element }: Record<string, unknown>) => ({ 'data-element': element, class: `el el-${String(element)}` }),
      },
      id: {
        default: null,
        // Other editors have ids as well. Those are not ours.
        parseHTML: (el: HTMLElement) => (isElementType(el.dataset.element) && el.dataset.id) || null,
        renderHTML: ({ id }: Record<string, unknown>) => (id ? { 'data-id': id } : {}),
      },
    };
  },
  parseHTML() {
    return [{ tag: 'p[data-typed]', priority: 60, getContent: typedContent }, { tag: 'p' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['p', HTMLAttributes, 0];
  },
});

/** Signs in pasted words are only signs: "*69*" is not 69 in italics. */
const withItsSigns = { addPasteRules: () => [] };

export const baseExtensions: Extensions = [Document, Text, Line, Bold.extend(withItsSigns), Italic.extend(withItsSigns), Underline];
