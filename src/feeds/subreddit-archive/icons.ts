import { make } from './dom';

export const redditCaret = () => {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [k, v] of Object.entries({
    fill: 'currentColor',
    height: '16',
    width: '16',
    viewBox: '0 0 20 20',
    'aria-hidden': 'true',
    'icon-name': 'caret-down'
  }))
    svg.setAttribute(k, v);
  const path = document.createElementNS(svg.namespaceURI, 'path');
  path.setAttribute(
    'd',
    'M10 13.7a.897.897 0 01-.636-.264l-4.6-4.6a.9.9 0 111.272-1.273L10 11.526l3.964-3.963a.9.9 0 011.272 1.273l-4.6 4.6A.897.897 0 0110 13.7Z'
  );
  svg.append(path);
  return svg;
};
export const arcticLink = (label: string) => {
  const a = make('a', '', label);
  a.href = 'https://arctic-shift.photon-reddit.com/';
  a.rel = 'noopener noreferrer';
  a.target = '_blank';
  return a;
};
export const addCircle = () => {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [k, v] of Object.entries({
    fill: 'currentColor',
    height: '16',
    width: '16',
    viewBox: '0 0 20 20',
    'aria-hidden': 'true',
    'icon-name': 'add-circle'
  }))
    svg.setAttribute(k, v);
  const path = document.createElementNS(svg.namespaceURI, 'path');
  path.setAttribute(
    'd',
    'M10 1a9 9 0 100 18 9 9 0 000-18Zm0 16.2a7.2 7.2 0 117.2-7.2 7.208 7.208 0 01-7.2 7.2Zm.9-8.1H14v1.8h-3.1V14H9.1v-3.1H6V9.1h3.1V6h1.8v3.1Z'
  );
  svg.append(path);
  return svg;
};
export const redditSearchIcon = () => {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [k, v] of Object.entries({
    fill: 'currentColor',
    height: '16',
    width: '16',
    viewBox: '0 0 20 20',
    'aria-hidden': 'true',
    'icon-name': 'search'
  }))
    svg.setAttribute(k, v);
  const path = document.createElementNS(svg.namespaceURI, 'path');
  path.setAttribute(
    'd',
    'M19.5 18.616 14.985 14.1a8.528 8.528 0 1 0-.884.884l4.515 4.515.884-.884ZM1.301 8.553a7.253 7.253 0 1 1 7.252 7.253 7.261 7.261 0 0 1-7.252-7.253Z'
  );
  svg.append(path);
  return svg;
};
// Reddit's current 20px-grid icons as its comment search draws them (16px).
export const pdpPaths = {
  search:
    'm18.736 17.464-3.483-3.483A7.961 7.961 0 0016.999 9 8 8 0 109 17a7.961 7.961 0 004.981-1.746l3.483 3.483a.9.9 0 101.272-1.273ZM9 15.2A6.207 6.207 0 012.8 9c0-3.419 2.781-6.2 6.2-6.2s6.2 2.781 6.2 6.2-2.781 6.2-6.2 6.2Z',
  clear: [
    'M10 1a9 9 0 10.001 18.001A9 9 0 0010 1Zm0 16.2c-3.97 0-7.2-3.23-7.2-7.2S6.03 2.8 10 2.8s7.2 3.23 7.2 7.2-3.23 7.2-7.2 7.2Z',
    'M12.66 6.06 10 8.73 7.34 6.06 6.06 7.34 8.73 10l-2.67 2.66 1.28 1.28L10 11.27l2.66 2.67 1.28-1.28L11.27 10l2.67-2.66-1.28-1.28Z'
  ],
  'arrow-back':
    'M17.5 9.1H4.679l5.487-5.462a.898.898 0 00.003-1.272.898.898 0 00-1.272-.003l-7.032 7a.898.898 0 000 1.275l7.03 7a.896.896 0 001.273-.003.898.898 0 00-.002-1.272l-5.487-5.462h12.82a.9.9 0 000-1.8Z'
};
export const pdpIcon = (name: keyof typeof pdpPaths) => {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [k, v] of Object.entries({
    fill: 'currentColor',
    height: '16',
    width: '16',
    viewBox: '0 0 20 20',
    'aria-hidden': 'true',
    'icon-name': name,
    rpl: ''
  }))
    svg.setAttribute(k, v);
  if (name === 'arrow-back') svg.setAttribute('class', 'rpl-rtl-icon');
  for (const d of ([] as string[]).concat(pdpPaths[name])) {
    const path = document.createElementNS(svg.namespaceURI, 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
  return svg;
};
