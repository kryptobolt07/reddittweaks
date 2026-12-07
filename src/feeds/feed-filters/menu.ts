import { communityIcon, loadIcon, maxSubreddits, subLabel, subName } from './communities';
import { svgIcon } from './glyphs';

export function menuOption(
  ctx: RTFeedMenuContext,
  {
    label,
    subtitle = '',
    icon = null,
    checked = false,
    onSelect,
    value = '',
    tail = '',
    slot = false
  }: RTFeedMenuOption
): HTMLElement {
  const el = ctx.row(label, icon === false ? document.createDocumentFragment() : icon || 'filter'),
    body = el.firstElementChild as HTMLElement;
  if (icon !== false) {
    const lead = body.firstElementChild?.firstElementChild;
    if (lead?.nodeType === 1) lead.classList.add('rt-menu-lead');
  }
  if (subtitle) {
    const sub = document.createElement('span');
    sub.className = 'text-12 text-neutral-content-weak ms-xs';
    sub.dataset.rtOptionSubtitle = 'true';
    sub.textContent = subtitle;
    body.firstElementChild!.append(sub);
  }
  if (tail) {
    const t = document.createElement('span');
    t.className = 'rt-opt-tail text-12 text-neutral-content-weak';
    t.dataset.rtOptionTail = 'true';
    t.textContent = tail;
    body.append(t);
  }
  if (slot) {
    const s = document.createElement('span');
    s.className = 'rt-check-slot';
    s.dataset.rtCheckSlot = 'true';
    body.append(s);
  }
  if (value) el.dataset.rtOption = value;
  ctx.activate(el, onSelect!);
  markChecked(ctx, el, checked);
  return el;
}
export function markChecked(ctx: RTFeedMenuContext, el: HTMLElement, checked: boolean) {
  if (el.getAttribute('aria-checked') !== String(checked)) el.setAttribute('aria-checked', String(checked));
  let mark: Element | null = el.querySelector('[data-rt-check]');
  if (checked && !mark) {
    mark = ctx.glyph('checkmark')!;
    (mark as HTMLElement).dataset.rtCheck = 'true';
    (el.querySelector('[data-rt-check-slot]') || el.firstElementChild)!.append(mark);
  } else if (!checked) mark?.remove();
}
// Menu rows for hosts without Reddit's rpl-menu-item (profile search page, subreddit archive popover): same structure, same CSS.
export function plainContext(
  glyph: (name: string) => Element | null,
  { role = 'menuitemcheckbox' }: { role?: string } = {}
): RTFeedMenuContext {
  const mk = (cls: string) => {
    const el = document.createElement('div');
    el.className = cls;
    return el;
  };
  const row = (label: string, icon?: Node | string | null) => {
    const el = mk('rt-menu-row cursor-pointer'),
      body = mk('flex justify-between items-center w-full'),
      caption = mk('flex items-center gap-xs rt-menu-caption');
    el.setAttribute('role', role);
    el.tabIndex = -1;
    el.setAttribute('aria-label', label);
    const lead = typeof icon === 'string' ? svgIcon(icon, 20) || glyph(icon) : icon;
    (lead as Element | null | undefined)?.classList?.add('rt-menu-lead');
    caption.append(lead as Node, document.createTextNode(label));
    body.append(caption);
    el.append(body);
    return el;
  };
  const activate = (el: HTMLElement, fn: (event: Event) => void) => {
    el.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      fn(event);
    });
    el.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        fn(event);
      }
    });
  };
  return { row, activate, glyph: (name: string) => svgIcon(name, 20) || glyph(name) };
}
// Small non-interactive section title inside a menu (Reddit's menu-section-title style).
export function sectionLabel(text: string): HTMLElement {
  const el = document.createElement('div');
  el.className = 'rt-menu-section text-12 font-semibold text-neutral-content-weak';
  el.setAttribute('role', 'presentation');
  el.dataset.rtUi = 'filter-option';
  el.dataset.rtSection = text;
  el.textContent = text;
  return el;
}
export function submenuHeader(
  label: string,
  onBack: () => void
): { head: HTMLElement; back: HTMLButtonElement } {
  const head = document.createElement('div');
  head.className = 'rt-sub-head';
  const back = document.createElement('button');
  back.className = 'rt-sub-back';
  back.type = 'button';
  back.dataset.rtSubBack = 'true';
  back.setAttribute('aria-label', 'Back');
  back.title = 'Back';
  back.append(svgIcon('arrow-back', 16)!);
  back.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    onBack();
  });
  head.append(back);
  if (label) {
    const title = document.createElement('span');
    title.className = 'rt-sub-title';
    title.textContent = label;
    head.append(title);
  }
  return { head, back };
}
const sourceNotes: Record<string, string> = {
  archive: 'Counts from the archive',
  loaded: 'Counts from loaded items',
  loading: 'Loading counts…',
  none: ''
};
// Subreddit list: optional Back plus a pill search in one header row, then a scrolling list of
// community icon / name / count / check rows (picked rows pinned first), then a (hidden) source note.
export function subredditPanel({
  ctx,
  onBack = null,
  onToggle,
  max = maxSubreddits,
  limit = 200,
  nativeHeader = false,
  onClear = null,
  clearLabel = 'All communities'
}: Parameters<RTFeedFiltersApi['subredditPanel']>[0]): RTSubredditPanel {
  const mk = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string | null) => {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text != null) el.textContent = text;
    return el;
  };
  const header = nativeHeader && onBack ? submenuHeader('', onBack) : null;
  const el = mk('div', 'rt-sub-panel'),
    head = header?.head || mk('div', 'rt-sub-head'),
    list = mk('div', 'rt-sub-list'),
    note = mk('div', 'rt-filter-note text-12 text-neutral-content-weak'),
    input = mk('input', 'rt-filter-search');
  el.dataset.rtUi = 'filter-option';
  el.dataset.rtSubPanel = 'true';
  list.dataset.rtSubList = 'true';
  list.setAttribute('role', 'group');
  list.setAttribute('aria-label', 'Communities');
  note.dataset.rtSubNote = 'true';
  head.dataset.rtSubHead = 'true';
  let back: HTMLButtonElement | null = header?.back || null;
  if (onBack && !header) {
    back = mk('button', 'rt-sub-back');
    back.type = 'button';
    back.dataset.rtSubBack = 'true';
    back.setAttribute('aria-label', 'Back');
    back.title = 'Back';
    const arrow = svgIcon('arrow-back', 20);
    back.append(arrow!);
    back.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      onBack();
    });
    head.append(back);
  }
  input.type = 'search';
  input.placeholder = 'Search communities';
  input.setAttribute('aria-label', 'Search communities');
  input.autocomplete = 'off';
  // Typing must not trigger the host menu's own keyboard handling.
  input.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') event.stopPropagation();
  });
  let field: HTMLElement | null = null,
    clear: HTMLButtonElement | null = null;
  if (nativeHeader) {
    field = mk('div', 'rt-filter-field');
    clear = mk('button', 'rt-filter-search-clear');
    clear.type = 'button';
    clear.setAttribute('aria-label', 'Clear community search');
    clear.hidden = true;
    clear.append(svgIcon('close', 14)!);
    field.append(svgIcon('search', 18)!, input, clear);
    head.append(field);
    clear.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      input.value = '';
      list.scrollTop = 0;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.focus({ preventScroll: true });
    });
  } else head.append(input);
  el.append(head, list, note);
  let observer: IntersectionObserver | null = null,
    last: RTSubredditPanelData = { entries: [], picked: [], source: 'none' };
  const render = (data: RTSubredditPanelData = last) => {
    if (clear) clear.hidden = !input.value;
    last = data;
    const picked = data.picked || [],
      pickedKeys = new Set(picked.map((n) => n.toLowerCase())),
      term = subName(input.value).toLowerCase(),
      entries = data.entries || [],
      byKey = new Map(entries.map((e) => [e.key.toLowerCase(), e]));
    const full = picked.length >= max,
      rows = [
        ...picked.map((n) => byKey.get(n.toLowerCase()) || { key: n, count: 0 }),
        ...entries.filter(
          (e) =>
            !pickedKeys.has(e.key.toLowerCase()) &&
            (!term ||
              (e as { matched?: boolean }).matched === true ||
              e.key.toLowerCase().includes(term) ||
              subLabel(e.key).toLowerCase().includes(input.value.trim().toLowerCase()))
        )
      ].slice(0, limit);
    observer?.disconnect();
    observer = null;
    const keepTop = list.scrollTop;
    list.replaceChildren();
    const watch =
      typeof IntersectionObserver === 'function'
        ? (observer = new IntersectionObserver(
            (items) => {
              for (const item of items)
                if (item.isIntersecting) {
                  observer?.unobserve(item.target);
                  loadIcon(item.target as HTMLElement);
                }
            },
            { root: list, rootMargin: '48px' }
          ))
        : null;
    if (onClear) {
      const all = menuOption(ctx, {
        label: clearLabel,
        icon: svgIcon('show', 16),
        checked: !picked.length,
        value: 'all',
        onSelect: onClear
      });
      all.dataset.rtUi = 'filter-option';
      all.dataset.rtSubAll = 'true';
      list.append(all);
    }
    let index = 0;
    for (const entry of rows) {
      const on = pickedKeys.has(entry.key.toLowerCase()),
        icon = communityIcon(
          entry.key,
          24,
          nativeHeader ? (/^u_./i.test(entry.key) ? 'author' : 'community') : undefined
        );
      const row = menuOption(ctx, {
        label: subLabel(entry.key),
        icon,
        checked: on,
        value: entry.key,
        tail: entry.count ? String(entry.count) : '',
        slot: true,
        onSelect: () => {
          if (row.getAttribute('aria-disabled') === 'true') return;
          onToggle(entry.key);
        }
      });
      if (nativeHeader) {
        icon.classList.add('rt-sub-icon-box');
        const caption = row.firstElementChild!.firstElementChild!,
          text = caption.lastChild!,
          name = mk('span', 'rt-sub-name', text.textContent);
        (text as ChildNode).replaceWith(name);
      }
      row.dataset.rtUi = 'filter-option';
      row.dataset.rtSubRow = entry.key;
      row.dataset.rtSubOption = entry.key;
      if (full && !on) {
        row.setAttribute('aria-disabled', 'true');
        row.setAttribute('disabled', '');
        row.title = 'Up to ' + max + ' communities';
      }
      list.append(row);
      if (watch) watch.observe(icon);
      else if (index++ < 16) loadIcon(icon);
    }
    if (!rows.length) {
      const empty = mk(
        'div',
        'rt-sub-empty text-12 text-neutral-content-weak',
        term ? (nativeHeader ? 'No communities match' : 'No matching communities') : 'No communities yet'
      );
      list.append(empty);
    }
    list.scrollTop = keepTop;
    // The source label stays on the element for tests and diagnostics; it is not shown in the menu.
    const text = sourceNotes[data.source] ?? '';
    note.dataset.rtSource = text;
    note.textContent = '';
    note.hidden = true;
  };
  input.addEventListener('input', () => {
    list.scrollTop = 0;
    render();
  });
  return {
    el,
    list,
    note,
    input,
    back,
    head,
    render,
    reset() {
      input.value = '';
      if (clear) clear.hidden = true;
      list.scrollTop = 0;
    },
    get data() {
      return last;
    }
  };
}
// A filter change makes a different list. A reader who had scrolled past its start goes back to the start, as a
// fresh load of that list would, instead of staying beside whichever card was on screen: keeping that card in place
// put a reader who cleared a filter deep inside the unfiltered feed, with every card above it filled back in.
// `start` is the feed's control row (or the feed itself); it sits above the cards, so their changes never move it.
