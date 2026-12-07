import { iconsApi } from './communities';
import { svgIcon } from './glyphs';

function chipIcon(chip: RTFeedPillChip) {
  const holder = document.createElement('span');
  holder.className = 'rt-filter-chip-icon';
  holder.setAttribute('aria-hidden', 'true');
  const glyph = () => svgIcon(chip.icon!, 16);
  if (chip.community) {
    // Fixed 16px round slot: the glyph now, the community's own icon swapped in when known, without moving the label.
    holder.dataset.rtCommunity = chip.community;
    holder.classList.add('rt-filter-chip-icon-community');
    const show = (url: string) => {
      const img = document.createElement('img');
      img.className = 'rt-community-img';
      img.alt = '';
      img.decoding = 'async';
      img.referrerPolicy = 'no-referrer';
      img.src = url;
      img.addEventListener(
        'error',
        () => {
          const g = glyph();
          if (g) img.replaceWith(g);
          else img.remove();
        },
        { once: true }
      );
      holder.replaceChildren(img);
    };
    const known = iconsApi()?.peek?.(chip.community);
    if (known) {
      show(known);
      return holder;
    }
    const g = glyph();
    if (g) holder.append(g);
    Promise.resolve(iconsApi()?.get?.(chip.community)).then(
      (url) => {
        if (url && holder.isConnected !== false) show(url);
      },
      () => {}
    );
    return holder;
  }
  const icon = glyph();
  if (icon) holder.append(icon);
  return holder;
}
// One filter as Reddit's own scope pill (rpl-input-chip, as for u/name in the header search):
// leading icon, label, trailing close; a click anywhere on it removes the filter.
// Reddit's custom elements may set attributes in their constructor, which document.createElement
// rejects ("The result must not have attributes"). Parsed elements are upgraded later, which is allowed.
export function parsedElement(tag: string, cls?: string): HTMLElement {
  if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)+$/.test(tag)) throw Error('Invalid custom element name.');
  const el = document.adoptNode(
    globalThis.RTRuntime.parseElement(document, '<' + tag + '></' + tag + '>')!
  ) as HTMLElement;
  if (cls) el.className = cls;
  return el;
}
export function pill(chip: RTFeedPillChip, { make, glyph, onRemove }: RTFeedPillOptions): HTMLElement {
  const el = parsedElement('rpl-input-chip', 'rt-filter-chip');
  el.dataset.rtChip = chip.id;
  for (const [key, value] of [
    ['appearance', 'bordered'],
    ['type', 'standalone']
  ])
    el.setAttribute(key, value);
  el.setAttribute('aria-label', 'Remove filter ' + chip.label);
  const lead = make('span', 'rt-filter-chip-lead');
  lead.slot = 'leading';
  lead.style.cssText = 'display:flex;align-items:center';
  lead.append(chipIcon(chip));
  const text = make(
    'span',
    'rt-filter-chip-label whitespace-nowrap overflow-hidden text-ellipsis text-label-2',
    chip.label
  );
  const remove = make('button', 'rt-filter-chip-remove') as HTMLButtonElement;
  remove.type = 'button';
  remove.setAttribute('aria-label', 'Remove filter ' + chip.label);
  remove.dataset.rtChipRemove = chip.id;
  remove.append(glyph('close')!);
  const trail = make('span', 'flex items-center ms-2xs');
  trail.slot = 'trailing';
  trail.append(remove);
  el.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    onRemove();
  });
  el.append(lead, text, trail);
  return el;
}
