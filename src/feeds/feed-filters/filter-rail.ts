import { svgIcon } from './glyphs';

// Applied filters (docs/feed-controls-ux-plan.md, 5): the pills stay in the container as the source of every filter
// and its remove handler, but are not shown in the row. The owner's button (badgeFor) carries the count; computers add
// one summary chip in the row's leftover width ("Videos · r/pics"), truncated, then "N filters", then nothing. The
// chip opens the Applied filters list (popover on computers, the Sort & filter sheet on phones); its × clears all.
interface Rail {
  badgeFor: Element | null;
  frame: number;
  observer: ResizeObserver | null;
}
const rails = new WeakMap<Element, Rail>();
export function fitRail(container: Element | null | undefined, options?: { badgeFor?: Element | null }) {
  if (!container?.hasAttribute('data-rt-rail')) return;
  let rail: Rail | undefined = rails.get(container);
  if (!rail) {
    rail = { badgeFor: null, frame: 0, observer: null };
    rails.set(container, rail);
    if (typeof ResizeObserver === 'function') {
      rail.observer = new ResizeObserver(() => {
        if (!container.isConnected) {
          releaseRail(container);
          return;
        }
        if (!rail!.frame)
          rail!.frame = requestAnimationFrame(() => {
            rail!.frame = 0;
            layoutRail(container as HTMLElement);
          });
      });
      rail.observer.observe(container);
    }
  }
  if (options && 'badgeFor' in options) rail.badgeFor = options.badgeFor || null;
  layoutRail(container as HTMLElement);
}
export function releaseRail(container: Element | null | undefined) {
  const rail = rails.get(container!);
  if (!rail) return;
  rail.observer?.disconnect();
  if (rail.frame) cancelAnimationFrame(rail.frame);
  rail.frame = 0;
  rails.delete(container!);
}
function railBadge(container: Element, count: number) {
  const button = rails.get(container)?.badgeFor;
  if (!button?.isConnected) return;
  let badge: HTMLElement | null = button.querySelector(':scope>.rt-filter-count');
  if (!count) {
    badge?.remove();
    button.removeAttribute('data-rt-filter-count');
    return;
  }
  if (!badge) {
    badge = document.createElement('span');
    badge.className = 'rt-filter-count';
    badge.setAttribute('aria-hidden', 'true');
    button.append(badge);
  }
  badge.textContent = String(count);
  button.setAttribute('data-rt-filter-count', String(count));
}
const chipLabel = (node: HTMLElement) =>
  node.querySelector('.rt-filter-chip-label')?.textContent!.trim() || node.dataset.rtChip || 'Filter';
export const appliedPills = (container: Element | null | undefined) =>
  container
    ? ([...container.children] as HTMLElement[]).filter((node) => node.matches('.rt-filter-chip'))
    : [];
function clearAllPills(container: Element) {
  const clear = container.querySelector<HTMLElement>(':scope>.rt-filter-clear');
  if (clear) clear.click();
  else for (const node of appliedPills(container).reverse()) node.click();
}
function layoutRail(container: HTMLElement) {
  if (!container.isConnected || !container.hasAttribute('data-rt-rail')) return;
  for (const node of container.querySelectorAll(':scope>.rt-filter-summary,:scope>.rt-filter-more'))
    node.remove();
  const pills = appliedPills(container),
    clear = container.querySelector<HTMLElement>(':scope>.rt-filter-clear');
  for (const node of [...pills, clear]) if (node) node.hidden = true;
  container.removeAttribute('data-rt-collapsed');
  railBadge(container, pills.length);
  if (!pills.length || container.hidden) return;
  if (globalThis.matchMedia?.('(max-width: 767.98px)')?.matches) {
    container.setAttribute('data-rt-collapsed', '');
    return;
  }
  const labels = pills.map(chipLabel),
    count = labels.length === 1 ? '1 filter' : labels.length + ' filters';
  const chip = document.createElement('span');
  chip.className = 'rt-filter-summary';
  const open = document.createElement('button');
  open.type = 'button';
  open.className = 'rt-filter-summary-open';
  open.setAttribute('aria-haspopup', 'dialog');
  open.setAttribute('aria-expanded', 'false');
  open.setAttribute('aria-label', count + ' applied: ' + labels.join(', ') + '. Show applied filters');
  open.title = labels.join(', ');
  const text = document.createElement('span');
  text.className = 'rt-filter-summary-text';
  text.textContent = labels.join(' · ');
  open.append(svgIcon('filter', 16) || document.createTextNode(''), text);
  open.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    openRailList(container, open);
  });
  const x = document.createElement('button');
  x.type = 'button';
  x.className = 'rt-filter-summary-clear';
  x.setAttribute('aria-label', 'Clear all filters');
  x.append(svgIcon('close', 16) || document.createTextNode('×'));
  x.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    clearAllPills(container);
  });
  chip.append(open, x);
  container.append(chip);
  // Truncated names say less than the count does.
  if (labels.length > 1 && text.scrollWidth > text.clientWidth + 1) text.textContent = count;
  if (container.scrollWidth > container.clientWidth + 1 || (text.clientWidth && text.clientWidth < 24)) {
    chip.remove();
    container.setAttribute('data-rt-collapsed', '');
  }
}
// A phone Sort & filter sheet's first row: every applied filter on its own page, each removable, with Clear all.
export function appliedRow(ui: RTFeedSheetUi, container: Element | null | undefined): HTMLElement | null {
  const pills = container
    ? ([...container.children] as HTMLElement[]).filter((node) => node.matches('.rt-filter-chip'))
    : [];
  if (!pills.length) return null;
  const clear = container!.querySelector<HTMLElement>(':scope>.rt-filter-clear');
  const page = (_body: HTMLElement, list: RTFeedSheetUi) => {
    for (const node of pills) {
      const label = node.querySelector('.rt-filter-chip-label')?.textContent!.trim() || 'Filter';
      list.row({
        label,
        icon: node.querySelector('[slot="leading"] svg,[slot="leading"] img')?.cloneNode(true) || null,
        action: {
          label: 'Remove filter ' + label,
          icon: svgIcon('close', 16) || null,
          onSelect: () => node.click()
        },
        onSelect: () => node.click()
      });
    }
    list.divider();
    list.row({
      label: 'Clear all filters',
      onSelect: () => {
        if (clear) clear.click();
        else for (const node of [...pills].reverse()) node.click();
      }
    });
  };
  const row = ui.row({
    label: 'Applied filters',
    icon: svgIcon('filter', 20),
    subtitle: pills.length === 1 ? '1 filter' : pills.length + ' filters',
    chevron: true,
    keepOpen: true,
    onSelect: () => {
      ui.push({ title: 'Applied filters', build: page });
      return { stay: true };
    }
  });
  ui.divider();
  return row;
}
// Every applied filter, each removable by its own pill's handler, plus Clear all.
let railList: { close(): void } | null = null;
function closeRailList() {
  const list = railList;
  railList = null;
  list?.close();
}
export function openRailList(container: HTMLElement, anchor: HTMLElement) {
  closeRailList();
  const entries = appliedPills(container).map((node) => ({
    node,
    label: chipLabel(node),
    icon: node.querySelector('[slot="leading"] svg,[slot="leading"] img')?.cloneNode(true) || null
  }));
  const clearAll = () => clearAllPills(container);
  const phone = globalThis.matchMedia?.('(max-width: 767.98px)')?.matches && globalThis.RTFeedSheet;
  anchor.setAttribute('aria-expanded', 'true');
  if (phone) {
    const sheet = globalThis.RTFeedSheet!.open({
      title: 'Applied filters',
      returnFocus: anchor,
      onClose: () => anchor.setAttribute('aria-expanded', 'false'),
      build: (_body, ui) => {
        for (const entry of entries)
          ui.row({
            label: entry.label,
            icon: entry.icon?.cloneNode(true) || null,
            action: {
              label: 'Remove filter ' + entry.label,
              icon: svgIcon('close', 16) || null,
              onSelect: () => entry.node.click()
            },
            onSelect: () => entry.node.click()
          });
        ui.divider();
        ui.row({ label: 'Clear all filters', onSelect: clearAll });
      }
    });
    railList = { close: () => sheet.close?.() };
    return;
  }
  const pop = document.createElement('div');
  pop.className = 'rt-filter-list';
  pop.dataset.rtUi = 'applied-filters';
  pop.setAttribute('role', 'dialog');
  pop.setAttribute('aria-label', 'Applied filters');
  const head = document.createElement('div');
  head.className = 'rt-filter-list-head';
  const title = document.createElement('span');
  title.textContent = 'Applied filters';
  const all = document.createElement('button');
  all.type = 'button';
  all.className = 'rt-filter-list-clear';
  all.textContent = 'Clear all';
  all.addEventListener('click', (event) => {
    event.preventDefault();
    closeRailList();
    clearAll();
  });
  head.append(title, all);
  pop.append(head);
  for (const entry of entries) {
    const row = document.createElement('div');
    row.className = 'rt-filter-list-row';
    const text = document.createElement('span');
    text.className = 'rt-filter-list-label';
    if (entry.icon) row.append(entry.icon);
    text.textContent = entry.label;
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'rt-filter-list-remove';
    remove.setAttribute('aria-label', 'Remove filter ' + entry.label);
    remove.append(svgIcon('close', 16) || document.createTextNode('×'));
    remove.addEventListener('click', (event) => {
      event.preventDefault();
      closeRailList();
      entry.node.click();
    });
    row.append(text, remove);
    pop.append(row);
  }
  const box = anchor.getBoundingClientRect(),
    width = 280,
    left = Math.max(8, Math.min(box.left, (document.documentElement.clientWidth || innerWidth) - width - 8));
  pop.style.cssText = `position:fixed;z-index:2147483000;top:${Math.round(box.bottom + 4)}px;left:${Math.round(left)}px;width:${width}px`;
  const away = (event: Event) => {
    if (!event.composedPath().includes(pop) && !event.composedPath().includes(anchor)) closeRailList();
  };
  const keys = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      closeRailList();
      anchor.focus({ preventScroll: true });
    }
  };
  document.addEventListener('pointerdown', away, true);
  document.addEventListener('keydown', keys, true);
  addEventListener('scroll', closeRailList, { passive: true, once: true });
  document.body.append(pop);
  pop.querySelector('button')?.focus({ preventScroll: true });
  railList = {
    close: () => {
      document.removeEventListener('pointerdown', away, true);
      document.removeEventListener('keydown', keys, true);
      removeEventListener('scroll', closeRailList);
      pop.remove();
      anchor.setAttribute('aria-expanded', 'false');
    }
  };
}
// Menu rows in the caller's own style: ctx supplies row(label,icon), activate(el,fn), glyph(kind).
// icon: a glyph name, a node, or false for no icon. tail: right-aligned muted text. slot: reserve the checkmark column.
