import type { Discovery } from './controller';
import { FEED_TRIGGER } from './constants';
import { make } from './dom-helpers';
import { redditIcon } from './icons';
import type { DropdownHost, InlineFilterButton, MenuRow, SubmenuRow, Timer } from './types';

type H = HTMLElement;

export const inlineMenuMethods = {
  // Profile search: Reddit's own row already holds "Relevance", "All time" and "Safe Search". Our Sort & filter
  // items sit to their right as the same plain dropdown buttons; each opens its own submenu under itself.
  // The separate Sort & filter pill stays in the DOM (it hosts the menus) but is hidden and used as the anchor.
  syncSearchInlineFilters(this: Discovery) {
    const dropdown = this.activityDropdown,
      main = this.activityMain,
      trigger = dropdown?.querySelector<H>(FEED_TRIGGER);
    // Desktop shows search-sort-dropdown-menu; the mobile site a scrolling strip of filter-drawer buttons that open
    // bottom sheets. Our filters join whichever row Reddit drew, and open the same kind of menu.
    const sortHost = document.querySelector<DropdownHost>(
        'search-sort-dropdown-menu:not([hidden]),filter-drawer#search_modifier_post_sort,filter-drawer[id^="search_modifier"]'
      ),
      row = sortHost?.closest('div.flex.items-center');
    if (!dropdown || !main || !trigger || !row) return;
    this.searchInlineSheet = sortHost!.matches('filter-drawer');
    let bar = this.searchInlineBar;
    if (!bar) {
      bar = this.searchInlineBar = make('div', 'contents');
      bar.dataset.rtUi = 'search-inline-filters';
    }
    if (bar.parentElement !== row) row.append(bar);
    this.searchInlineButtons ||= new Map();
    trigger.classList.add('rt-feed-trigger-anchor');
    // Reddit's own sort button is already in this row: our Sort row would duplicate it, so its extra entry (Old)
    // goes into Reddit's sort menu instead.
    this.hookSearchSortMenu(sortHost!);
    const rows = [...main.querySelectorAll<MenuRow>('*')].filter(
      (el) => el.rtSubmenu && el.rtLabel && el.rtLabel !== 'Sort' && !el.hidden && !el.closest('[hidden]')
    );
    const keep = new Set<string>();
    for (const menuRow of rows) {
      const key = menuRow.rtLabel!;
      let button: InlineFilterButton | undefined = this.searchInlineButtons.get(key);
      if (!button) {
        button = make(
          'button',
          'border-0 text-12 font-semibold text-secondary-plain button-small px-[calc(var(--rem10)-var(--button-border-width,0px))] button-plain items-center justify-center button inline-flex rt-search-inline-filter'
        );
        button.type = 'button';
        button.setAttribute('aria-haspopup', 'true');
        const text = make('span', 'flex items-center gap-xs'),
          caret = make('span', 'flex ms-2xs me-[-2px]');
        caret.append(redditIcon('caret', 16));
        button.append(text, caret);
        button.rtText = text;
        button.setAttribute('aria-expanded', 'false');
        button.addEventListener('click', (event) => {
          event.preventDefault();
          event.stopPropagation();
          this.toggleInlineMenu(button!, button!.rtMenuRow!);
        });
        this.searchInlineButtons.set(key, button);
      }
      button.rtMenuRow = menuRow;
      // Like Reddit's Relevance / All time buttons: the current value only (the name when nothing is set).
      // Reddit's own buttons show a value (Relevance, All time). A default value alone (All, Any time, Card) says
      // nothing, so a row at its default shows its name (Date, Post type, Subreddit) and its value once set.
      const value = (menuRow.querySelector('[data-rt-menu-value]')?.textContent || '').trim(),
        label = !value || /^(?:all|any|any time|card|everything)$/i.test(value) ? menuRow.rtLabel! : value;
      if (button.rtText!.textContent !== label) {
        button.rtText!.textContent = label;
        button.setAttribute('aria-label', label);
      }
      if (button.parentNode !== bar || [...bar.children].indexOf(button) !== [...keep].length)
        bar.append(button);
      keep.add(key);
    }
    for (const [key, button] of this.searchInlineButtons)
      if (!keep.has(key)) {
        button.remove();
        this.searchInlineButtons.delete(key);
      }
    // Reddit spaces this row with space-x-* (a margin on each direct child), which never reaches our buttons inside a
    // display:contents wrapper. Copy the gap Reddit actually draws between its own first two buttons.
    const native = [...row.children].filter(
      (child) =>
        child !== bar &&
        !child.matches('faceplate-loader,script,style') &&
        child.getBoundingClientRect().width > 0
    );
    if (native.length >= 2) {
      const a = native[0].getBoundingClientRect(),
        b = native[1].getBoundingClientRect(),
        flexGap = parseFloat(getComputedStyle(row).columnGap) || 0,
        gap = Math.round(Math.max(0, b.left - a.right - flexGap));
      if (gap !== this.searchInlineGap) {
        this.searchInlineGap = gap;
        bar.style.setProperty('--rt-inline-gap', gap + 'px');
      }
    }
  },

  // Each inline search filter opens its own menu drawn like Reddit's search dropdowns (radio rows, the current
  // choice highlighted; checkbox rows and a search box for subreddits). Choosing a row clicks the matching
  // Sort & filter entry, so the filter logic and state stay in one place.
  toggleInlineMenu(this: Discovery, button: HTMLElement, menuRow: MenuRow) {
    if (this.inlineMenu?.button === button) {
      this.closeInlineMenu();
      return;
    }
    this.closeInlineMenu();
    let sub: SubmenuRow | undefined = menuRow.rtSubmenu;
    if (!sub) return;
    // Choosing a filter can rebuild the Sort & filter menu; always read (and watch) the current copy of this submenu.
    const key = sub.dataset.rtSubKey,
      liveSub = () => {
        if (!sub!.isConnected && key) {
          const next = this.activityMain?.parentElement?.querySelector('[data-rt-sub-key="' + key + '"]');
          if (next && next !== sub) {
            sub = next as SubmenuRow;
            observer?.disconnect();
            observer?.observe(sub, {
              subtree: true,
              childList: true,
              attributes: true,
              attributeFilter: ['aria-checked', 'hidden']
            });
          }
        }
        return sub!;
      };
    let observer: MutationObserver | null = null;
    menuRow.rtOnOpen?.();
    const sheet = Boolean(this.searchInlineSheet),
      multi = sub.dataset.rtSubKey === 'sub',
      panel = make('div', 'rt-inline-menu' + (sheet ? ' rt-inline-sheet' : ''));
    panel.dataset.rtUi = 'search-inline-menu';
    let scrim: HTMLElement | null = null;
    // Mobile: Reddit's filter bottom sheet (a 60% scrim, a sheet with 12px top corners, a 48px bold title row and a
    // round close button).
    if (sheet) {
      scrim = make('div', 'rt-inline-sheet-scrim');
      scrim.setAttribute('aria-hidden', 'true');
      scrim.addEventListener('click', () => this.closeInlineMenu());
      panel.setAttribute('role', 'dialog');
      panel.setAttribute('aria-modal', 'true');
      panel.setAttribute('aria-label', menuRow.rtLabel!);
      const head = make('div', 'flex items-center min-w-0 rt-inline-sheet-head'),
        title = make('span', 'grow min-w-0 truncate');
      title.append(make('span', 'text-16 text-neutral-content-strong font-bold', menuRow.rtLabel));
      head.append(title);
      const close = make(
        'button',
        'appearance-none h-xl w-xl border-0 rounded-full bg-secondary-background button-medium items-center justify-center button inline-flex rt-inline-sheet-close'
      );
      close.type = 'button';
      close.setAttribute('aria-label', 'Close');
      close.append(redditIcon('close', 16));
      close.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        this.closeInlineMenu();
        button.focus();
      });
      panel.append(close, head);
    }
    const list = make('ul', 'rt-inline-menu-list');
    list.setAttribute('role', 'menu');
    list.setAttribute('aria-label', menuRow.rtLabel!);
    let search: HTMLInputElement | null = null,
      source: HTMLInputElement | null = null;
    if (multi) {
      source = sub.querySelector('input');
      if (source) {
        const box = make('div', 'rt-inline-menu-search');
        search = make('input');
        search.type = 'search';
        search.placeholder = source.placeholder || 'Search subreddits';
        search.setAttribute('aria-label', search.placeholder);
        search.value = source.value || '';
        search.addEventListener('input', () => {
          source!.value = search!.value;
          source!.dispatchEvent(new Event('input', { bubbles: true }));
        });
        box.append(search);
        panel.append(box);
      }
    }
    panel.append(list);
    const items = () =>
      [...liveSub().querySelectorAll<H>('rpl-menu-item')].filter(
        (el) => !el.hidden && !el.closest('[hidden],.rt-sub-head')
      );
    const labelOf = (el: Element) =>
      (
        el.getAttribute('aria-label') ||
        el.querySelector('.rt-sub-name,.rt-menu-caption')?.textContent ||
        el.textContent ||
        ''
      ).trim();
    const checkedOf = (el: Element) =>
      el.getAttribute('aria-checked') === 'true' ||
      Boolean(el.querySelector('[data-rt-check],[icon-name="checkmark"]'));
    const iconWatch =
      multi && typeof IntersectionObserver === 'function'
        ? new IntersectionObserver(
            (entries) => {
              for (const entry of entries)
                if (entry.isIntersecting) {
                  iconWatch!.unobserve(entry.target);
                  globalThis.RTFeedFilters?.loadIcon?.(entry.target);
                }
            },
            { root: list, rootMargin: '200px 0px' }
          )
        : null;
    // Rows copy Reddit's search dropdown item (li > a, 32px icon box with a 16px radio, body-2 label).
    const render = () => {
      const rowsNow = [...list.querySelectorAll<H>('.rt-inline-menu-item')],
        focused = rowsNow.indexOf(document.activeElement as H),
        all = items();
      list.replaceChildren();
      if (!all.length) {
        const li = make(
          'li',
          'rt-inline-menu-empty text-body-2 text-secondary-plain-weak',
          multi ? 'No subreddits found' : 'No options'
        );
        li.setAttribute('role', 'presentation');
        list.append(li);
      }
      for (const item of all) {
        const label = labelOf(item),
          checked = checkedOf(item),
          opens = item.hasAttribute('aria-haspopup') || /^custom/i.test(label);
        const li = make('li', 'relative list-none mt-0');
        li.setAttribute('role', 'presentation');
        const row = make(
          'div',
          'flex justify-between relative px-md gap-xs text-secondary-plain hover:bg-neutral-background-hover cursor-pointer py-xs -outline-offset-1 no-underline rt-inline-menu-item' +
            (checked ? ' bg-neutral-background-selected' : '')
        );
        row.tabIndex = -1;
        row.setAttribute('role', multi ? 'menuitemcheckbox' : 'menuitemradio');
        row.setAttribute('aria-checked', String(checked));
        const lead = make('span', 'flex items-center gap-xs min-w-0 shrink'),
          mark = make(
            'span',
            'flex shrink-0 items-center justify-center h-xl w-xl text-20 leading-4 rt-inline-mark'
          );
        if (multi) mark.append(make('span', 'rt-inline-check'));
        else mark.append(redditIcon(checked ? 'radio-button-fill' : 'radio-button', sheet ? 20 : 16));
        lead.append(mark);
        // Our own icon (not a copy of the hidden list's placeholder), fetched once its row scrolls into view.
        if (multi) {
          const source = item.querySelector<H>('.rt-community-icon'),
            name = source?.dataset.rtCommunity,
            f = globalThis.RTFeedFilters;
          if (source) {
            const icon = (
              name && f?.communityIcon
                ? f.communityIcon(name, 24, source.dataset.rtPlaceholder)
                : source.cloneNode(true)
            ) as H;
            icon.classList.add('rt-inline-community');
            icon.removeAttribute('style');
            lead.append(icon);
            if (name && !icon.dataset.rtIconApplied)
              iconWatch ? iconWatch.observe(icon) : f?.loadIcon?.(icon);
          }
        }
        const text = make('span', 'flex flex-col justify-center min-w-0 shrink py-[0.375rem]'),
          body = make('span', 'text-body-2 rt-inline-menu-label');
        body.append(make('span', 'text-secondary-onBackground', label));
        text.append(body);
        lead.append(text);
        const end = make('span', 'flex items-center shrink-0'),
          slot = make(
            'span',
            'flex items-center justify-center h-lg text-12 text-secondary-plain-weak rt-inline-menu-tail'
          ),
          tail = item.querySelector('[data-rt-option-tail]')?.textContent;
        if (tail) slot.textContent = tail;
        end.append(slot);
        row.append(lead, end);
        li.append(row);
        const choose = (event: Event) => {
          event.preventDefault();
          event.stopPropagation();
          // A choice that needs more input (a custom date range) continues in the full Sort & filter menu.
          if (opens) {
            this.closeInlineMenu();
            this.openInFeedOptions(menuRow, button, item);
            return;
          }
          item.click();
          if (!multi) {
            this.closeInlineMenu();
            button.focus();
          } else
            for (const wait of [60, 300])
              setTimeout(() => {
                if (this.inlineMenu?.panel === panel) render();
              }, wait);
        };
        row.addEventListener('click', choose);
        row.addEventListener('keydown', (event) => {
          if (event.key === 'Enter' || event.key === ' ') choose(event);
        });
        list.append(li);
      }
      if (focused >= 0) list.querySelectorAll<H>('.rt-inline-menu-item')[focused]?.focus();
    };
    render();
    let pending: Timer | number = 0;
    observer = new MutationObserver(() => {
      if (!pending)
        pending = setTimeout(() => {
          pending = 0;
          if (this.inlineMenu?.panel === panel) render();
        }, 0);
    });
    observer.observe(sub, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['aria-checked', 'hidden']
    });
    if (scrim) document.body.append(scrim);
    document.body.append(panel);
    // A sheet covers the page like Reddit's: the page behind it doesn't scroll.
    const lock = sheet ? document.documentElement.style.getPropertyValue('overflow') : null;
    if (sheet) document.documentElement.style.setProperty('overflow', 'hidden');
    // Like Reddit's popper: centred under the button, 8px below it, kept inside the window.
    const place = () => {
      if (sheet) return;
      const r = button.getBoundingClientRect(),
        w = panel.offsetWidth;
      let left = r.left + r.width / 2 - w / 2;
      left = Math.min(left, innerWidth - 8 - w);
      panel.style.left = Math.max(8, Math.round(left)) + 'px';
      panel.style.top = Math.round(r.bottom + 8) + 'px';
    };
    place();
    // The scrim closes on its own click, so a tap on it never falls through to the post underneath.
    const outside = (event: PointerEvent) => {
      const path = event.composedPath();
      if (!path.includes(panel) && !path.includes(button) && !(scrim && path.includes(scrim)))
        this.closeInlineMenu();
    };
    const keys = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        this.closeInlineMenu();
        button.focus();
        return;
      }
      if (!['ArrowDown', 'ArrowUp'].includes(event.key) || !panel.contains(document.activeElement)) return;
      const rows = [...list.querySelectorAll<H>('.rt-inline-menu-item')],
        i = rows.indexOf(document.activeElement as H);
      event.preventDefault();
      rows[(i + (event.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length]?.focus();
    };
    addEventListener('pointerdown', outside, true);
    addEventListener('keydown', keys, true);
    addEventListener('resize', place);
    addEventListener('scroll', place, { passive: true });
    button.setAttribute('aria-expanded', 'true');
    this.inlineMenu = {
      button,
      panel,
      scrim,
      cleanup: () => {
        iconWatch?.disconnect();
        if (sheet) {
          if (lock) document.documentElement.style.setProperty('overflow', lock);
          else document.documentElement.style.removeProperty('overflow');
        }
        observer!.disconnect();
        clearTimeout(pending as Timer);
        removeEventListener('pointerdown', outside, true);
        removeEventListener('keydown', keys, true);
        removeEventListener('resize', place);
        removeEventListener('scroll', place);
      }
    };
    (
      search ||
      list.querySelector<H>('[aria-checked="true"]') ||
      list.querySelector<H>('.rt-inline-menu-item')
    )?.focus({ preventScroll: true });
  },

  closeInlineMenu(this: Discovery) {
    const m = this.inlineMenu;
    if (!m) return;
    this.inlineMenu = null;
    m.cleanup();
    m.panel.remove();
    m.scrim?.remove();
    m.button.setAttribute('aria-expanded', 'false');
  },

  // The full Sort & filter menu, opened at one submenu under an inline button (for choices that need more input).
  openInFeedOptions(this: Discovery, menuRow: HTMLElement, button: HTMLElement, item?: HTMLElement | null) {
    const dropdown = this.activityDropdown,
      main = this.activityMain,
      trigger = dropdown?.querySelector<H>(FEED_TRIGGER);
    if (!dropdown || !main || !trigger) return;
    const box = button.getBoundingClientRect();
    trigger.style.left = Math.round(box.left) + 'px';
    trigger.style.top = Math.round(box.top) + 'px';
    trigger.style.width = Math.round(box.width) + 'px';
    trigger.style.height = Math.round(box.height) + 'px';
    // Opening the dropdown resets it to its main list; open this item's submenu (and the item) right after that.
    dropdown.setAttribute('open', '');
    setTimeout(() => {
      if (!dropdown.hasAttribute('open')) return;
      main.classList.remove('hidden');
      menuRow.click();
      item?.click();
    }, 60);
  },

  // Adds our archive-backed Old sort to Reddit's search sort menu (its items render when the menu opens).
  hookSearchSortMenu(this: Discovery, host?: DropdownHost | null) {
    if (!host) return;
    const inject = () => {
      const roots = [host, host.shadowRoot].filter(Boolean);
      if (roots.some((r) => r!.querySelector('[data-rt-sort-old]'))) return;
      const items = roots
        .flatMap((r) => [
          ...r!.querySelectorAll(
            '[role="menuitem"],[role="menuitemradio"],li:has(a[href*="sort="]),a[href*="sort="]'
          )
        ])
        .filter(
          (el) =>
            !el.parentElement?.closest('[role="menuitem"],[role="menuitemradio"],li:has(a[href*="sort="])')
        );
      const base = items.at(-1);
      if (!base || !this.rtMenu?.old) return;
      const item = base.cloneNode(true) as H;
      item.dataset.rtSortOld = 'true';
      item.removeAttribute('aria-checked');
      item.removeAttribute('aria-selected');
      for (const a of [item, ...item.querySelectorAll('a[href]')]) a.removeAttribute?.('href');
      const leaf =
        [...item.querySelectorAll('*')]
          .reverse()
          .find((el) => !el.children.length && el.textContent!.trim()) || item;
      leaf.textContent = 'Old';
      item.addEventListener(
        'click',
        (event) => {
          event.preventDefault();
          event.stopPropagation();
          host.removeAttribute('open');
          host.querySelector('[open]')?.removeAttribute('open');
          if (this.rtFilters?.sort !== 'old') this.rtMenu!.old!.click();
        },
        true
      );
      base.after(item);
    };
    inject();
    if (host.rtSortHooked) return;
    host.rtSortHooked = true;
    host.addEventListener(
      'click',
      () => {
        setTimeout(inject, 0);
        setTimeout(inject, 120);
      },
      true
    );
  }
};
