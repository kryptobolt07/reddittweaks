const SVG_NS = 'http://www.w3.org/2000/svg';
export const MENU_ROW_CLS =
  'flex justify-between relative px-md gap-xs text-secondary-plain hover:text-secondary-plain-hover active:bg-interactive-pressed hover:bg-neutral-background-hover hover:no-underline cursor-pointer py-2xs -outline-offset-1';

export const isPhone = (win: Window | null | undefined) =>
  Boolean(win?.matchMedia?.('(max-width: 767.98px)')?.matches ?? (win?.innerWidth || 1024) <= 767);

export function muteIconSvg(doc: Document, size = 20) {
  const svg = doc.createElementNS(SVG_NS, 'svg');
  for (const [k, v] of Object.entries({
    fill: 'currentColor',
    height: String(size),
    width: String(size),
    viewBox: '0 0 20 20',
    'aria-hidden': 'true'
  })) {
    svg.setAttribute(k, v);
  }
  const p = doc.createElementNS(SVG_NS, 'path');
  p.setAttribute(
    'd',
    'M10 2a8 8 0 1 0 0 16 8 8 0 0 0 0-16Zm0 1.8a6.2 6.2 0 0 1 3.74 1.26l-8.68 8.68A6.2 6.2 0 0 1 10 3.8Zm0 12.4a6.2 6.2 0 0 1-3.74-1.26l8.68-8.68A6.2 6.2 0 0 1 10 16.2Z'
  );
  svg.append(p);
  return svg;
}

export function closeIconSvg(doc: Document, size = 16) {
  const svg = doc.createElementNS(SVG_NS, 'svg');
  for (const [k, v] of Object.entries({
    fill: 'currentColor',
    height: String(size),
    width: String(size),
    viewBox: '0 0 20 20',
    'aria-hidden': 'true'
  })) {
    svg.setAttribute(k, v);
  }
  const p = doc.createElementNS(SVG_NS, 'path');
  p.setAttribute(
    'd',
    'm11.273 10 5.363-5.363a.9.9 0 10-1.273-1.273L10 8.727 4.637 3.364a.9.9 0 10-1.273 1.273L8.727 10l-5.363 5.363a.9.9 0 101.274 1.273L10 11.273l5.363 5.363a.897.897 0 001.274 0 .9.9 0 000-1.273L11.275 10Z'
  );
  svg.append(p);
  return svg;
}

const GLYPHS: Record<'edit' | 'remove' | 'plus', string> = {
  edit: 'M13.6 2.7a2 2 0 0 1 2.83 0l.87.87a2 2 0 0 1 0 2.83l-9.9 9.9-4.2 1a.75.75 0 0 1-.9-.9l1-4.2 10.3-9.5Zm1.27 1.27-9.9 9.9-.46 1.92 1.92-.46 9.9-9.9-.06-.23-.87-.87a.2.2 0 0 0-.28 0l-.25-.36Z',
  remove:
    'M8.2 2.2h3.6c.8 0 1.4.6 1.4 1.4v.7h3.3a.9.9 0 1 1 0 1.8h-.7l-.7 9.7a2.1 2.1 0 0 1-2.1 2H7a2.1 2.1 0 0 1-2.1-2l-.7-9.7h-.7a.9.9 0 0 1 0-1.8h3.3v-.7c0-.8.6-1.4 1.4-1.4Zm.4 2.1h2.8V4H8.6v.3ZM6 6.1l.68 9.55c.01.2.16.35.32.35h6c.16 0 .31-.15.32-.35L14 6.1H6Z',
  plus: 'M10 3.2c.5 0 .9.4.9.9v5h5a.9.9 0 1 1 0 1.8h-5v5a.9.9 0 0 1-1.8 0v-5h-5a.9.9 0 1 1 0-1.8h5v-5c0-.5.4-.9.9-.9Z'
};

export type MuteGlyph = keyof typeof GLYPHS;

export function glyphSvg(doc: Document, name: MuteGlyph, size = 16) {
  const svg = doc.createElementNS(SVG_NS, 'svg');
  for (const [k, v] of Object.entries({
    fill: 'currentColor',
    height: String(size),
    width: String(size),
    viewBox: '0 0 20 20',
    'aria-hidden': 'true'
  }))
    svg.setAttribute(k, v);
  const path = doc.createElementNS(SVG_NS, 'path');
  path.setAttribute('fill-rule', 'evenodd');
  path.setAttribute('d', GLYPHS[name]);
  svg.append(path);
  return svg;
}
