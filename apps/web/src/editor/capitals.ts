// Word processors and web pages can show small letters as capitals. Whoever copies such a line has seen capitals.

const TRANSFORM = /(?:^|[;\s])text-transform\s*:\s*([a-z-]+)/i;

/** The same HTML, with capitals where its look (`text-transform: uppercase`) shows some. Small capitals stay: there both kinds of letters can be seen. */
export function withShownCapitals(html: string): string {
  if (!/text-transform\s*:\s*uppercase/i.test(html)) return html;
  const page = new DOMParser().parseFromString(html, 'text/html');
  const looks = new Map<Element, string>();
  const note = (el: Element, style: string) => {
    const look = TRANSFORM.exec(style)?.[1]?.toLowerCase();
    if (look && look !== 'inherit') looks.set(el, look);
  };
  for (const { textContent } of page.querySelectorAll('style')) {
    const rules = (textContent ?? '').split('*/').map((part) => part.split('/*')[0]).join('').replace(/<!--|-->/g, '');
    for (const rule of rules.split('}')) {
      const [style = '', names = ''] = rule.split('{').reverse();
      if (!TRANSFORM.test(style)) continue;
      try {
        page.querySelectorAll(names.trim()).forEach((el) => note(el, style));
      } catch {
        // Not every program writes names that a browser understands.
      }
    }
  }
  page.querySelectorAll('[style]').forEach((el) => note(el, el.getAttribute('style')!));
  const texts = page.createTreeWalker(page.body, NodeFilter.SHOW_TEXT);
  while (texts.nextNode()) {
    const text = texts.currentNode as Text;
    let el = text.parentElement;
    while (el && !looks.has(el)) el = el.parentElement;
    if (el && looks.get(el) === 'uppercase') text.data = text.data.toUpperCase();
  }
  return page.body.innerHTML;
}
