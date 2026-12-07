import type { Discovery } from './controller';
import { env } from './env';
import { FEED_TRIGGER } from './constants';
import { button, make } from './dom-helpers';
import { glyph, nativeMenuIcons, redditIcon } from './icons';
import { listLabel, pageRoute } from './route-identity';
import type { MenuRow, NativeMenuGroup, ProfileRoute, SubmenuRow } from './types';

type E = Element;
type H = HTMLElement;
type K = KeyboardEvent;

export const activityMenuMethods = {
  ensureActivityMenu(this: Discovery) {
    if (this.context?.kind !== 'profile' || !this.toolbar) return;
    if (this.context.section) {
      this.clearActivityMenu();
      this.syncRemovedChrome();
      this.syncSectionFilters();
      return;
    }
    const main = this.feed?.closest<H>('main'),
      dropdown = this.findDropdown(main);
    const menu = dropdown?.querySelector<H>('.main-menu-container') || dropdown?.querySelector<H>('rpl-menu');
    if (dropdown && this.controlsTarget?.isConnected && !this.controlsTarget.contains(dropdown)) {
      this.controlsTarget.remove();
      this.controlsTarget = null;
    }
    if (!menu) {
      if ((!this.autoDiscover && !this.isSearch()) || this.controlsTarget?.isConnected) return;
      const target = (this.controlsTarget = make('div', 'flex items-center gap-xs my-md'));
      target.id = 'rt-controls-' + crypto.randomUUID();
      target.dataset.rtUi = 'profile-controls';
      if (!this.isSearch()) target.dataset.rtNativeInset = 'true';
      const sort = this.context.view === 'comments' ? main?.querySelector('shreddit-sort-dropdown') : null,
        view = main?.querySelector(
          '[aria-label="View"],[data-testid="feed-view-toggle"],shreddit-layout-switcher'
        );
      const divider = main?.querySelector(':scope > [data-rt-ui="profile-feed-rule"]');
      if (divider) divider.before(target);
      else if (sort) {
        target.className = 'contents';
        sort.before(target);
      } else if (view && !view.closest('shreddit-feed')) {
        target.className = 'contents';
        view.after(target);
      } else this.host!.before(target);
      const generation = this.generation;
      this.request({ action: 'render-controls', username: this.context.username, target: target.id })
        .then((result) => {
          if (generation !== this.generation) return;
          if (!result?.rendered) throw Error('Native controls are not ready.');
          this.ensureActivityMenu();
        })
        .catch(() => {
          if (generation !== this.generation) return;
          const retry = button('Retry feed options', () => {
            target.remove();
            this.controlsTarget = null;
            this.ensureActivityMenu();
          });
          retry.className = 'button button-small button-plain';
          target.replaceChildren(retry);
        });
      return;
    }
    this.syncSearchLayout();
    if (this.context.view === 'comments') {
      const sort = main?.querySelector<H>('shreddit-sort-dropdown');
      if (this.commentSort && this.commentSort.node !== sort) {
        this.commentSort.node.hidden = this.commentSort.hidden;
        this.commentSort.node.removeAttribute('data-rt-comment-sort-suppressed');
        this.commentSort = null;
      }
      if (sort && !this.commentSort) {
        this.commentSort = { node: sort, hidden: sort.hidden };
        sort.hidden = true;
        sort.dataset.rtCommentSortSuppressed = 'true';
      }
    }
    // Our fetched copy of Reddit's control (Comments, unavailable accounts)
    // doesn't get Reddit's popover positioning, so the open menu painted
    // under the feed. Lift it, keeping its static position.
    if (
      this.controlsTarget?.contains(dropdown!) &&
      dropdown!.shadowRoot &&
      ![...this.nativeLoadingStyles].some((style) => style.parentNode === dropdown!.shadowRoot)
    ) {
      const style = make('style');
      style.dataset.rtUi = 'controls-style';
      style.textContent = '#hovercard{position:absolute!important;z-index:20!important}';
      dropdown!.shadowRoot.append(style);
      this.nativeLoadingStyles.add(style);
    }
    // Reddit's dropdown popup sits at z-index 1, so card buttons (z-10) and our chips painted over the open menu. Lift it.
    const popper = dropdown!.shadowRoot?.querySelector('rpl-popper')?.shadowRoot;
    if (popper && ![...this.nativeLoadingStyles].some((style) => style.parentNode === popper)) {
      const style = make('style');
      style.dataset.rtUi = 'popup-style';
      style.textContent =
        '.popup{z-index:1000!important}@media (max-width:767.98px){:host([data-rt-sheet]) .popup{position:fixed!important;left:0!important;right:0!important;top:auto!important;bottom:0!important;transform:none!important;width:auto!important;max-height:85vh;overflow-y:auto;z-index:1001!important}:host([data-rt-sheet]) .popup-safe-area{display:none!important}}';
      popper.append(style);
      this.nativeLoadingStyles.add(style);
    }
    // Phones: Sort & filter on the profile feed opens as Reddit's bottom sheet (search builds its own sheets).
    if (popper) popper.host.toggleAttribute('data-rt-sheet', !this.isSearch());
    this.syncFeedSheet(dropdown!);
    this.hookPhoneSheet(dropdown!);
    const nativeOwner =
      !this.archiveOnly &&
      !this.blockedProfile &&
      ['overview', 'posts', 'comments'].includes(this.context.view)
        ? globalThis.RTNativeRemoval?.identity(document)
        : null;
    const removalOwner =
      nativeOwner?.username.toLowerCase() === this.context.username.toLowerCase() ? nativeOwner.owner : '';
    if (this.activityMain === menu && (this.activityMenu?.dataset.rtRemovalOwner || '') !== removalOwner)
      this.clearActivityMenu();
    if (this.activityMain !== menu) {
      this.clearActivityMenu();
      this.activityMain = menu;
      this.activityDropdown = dropdown!;
      this.relabelTrigger(dropdown!);
      // Chips drawn before this button existed had no badge to put the count on (filters from the address, Back).
      queueMicrotask(() => {
        if (this.rtChips) this.renderFilterChips();
        else this.placeFilterChips();
      });
      const content = menu.parentElement!,
        subs: SubmenuRow[] = [],
        polished = true;
      if (polished) {
        menu.dataset.rtFeedOptions = 'true';
        content.dataset.rtFeedOptionsHost = 'true';
      }
      const row = (label: string, icon: string | Node | null, tail?: string) => {
        const el: MenuRow = make('rpl-menu-item', 'cursor-pointer'),
          body = make('div', 'flex justify-between items-center w-full'),
          caption = make('div', 'flex items-center gap-xs rt-menu-caption');
        for (const [k, v] of Object.entries({
          size: 'medium',
          appearance: 'default',
          truncate: 'both',
          'aria-label': label,
          'prevent-auto-close': ''
        }))
          el.setAttribute(k, v);
        const lead = typeof icon === 'string' ? glyph(icon) : icon;
        (lead as E)?.classList?.add('rt-menu-lead');
        caption.append(lead!, document.createTextNode(label));
        body.append(caption);
        if (tail) body.append(glyph(tail));
        el.tabIndex = -1;
        el.append(body);
        return el;
      };
      const activate = (el: HTMLElement, fn: (event: Event) => void) => {
        el.addEventListener('click', fn);
        el.addEventListener(
          'keydown',
          (event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              event.stopImmediatePropagation();
              fn(event);
            }
          },
          true
        );
      };
      const submenu = (key?: string) => {
        const el: SubmenuRow = make('rpl-menu', 'rt-activity-submenu hidden');
        el.dataset.rtUi = 'activity-filter-option';
        if (key) el.dataset.rtSubKey = key;
        if (polished) el.dataset.rtFeedOptions = 'true';
        el.setAttribute('wrap', '');
        el.setAttribute('role', 'menu');
        subs.push(el);
        return el;
      };
      // Top-style navigation: one submenu open at a time, inside the same dropdown.
      // Search-page submenus keep the main menu's height; profile Sort & filter submenus size to their own content (see CSS).
      const open = (target: SubmenuRow | null, focus?: HTMLElement | null) => {
        if (target && !menu.classList.contains('hidden')) {
          const height = menu.getBoundingClientRect().height;
          if (height > 0) target.style.setProperty('--rt-menu-height', Math.round(height) + 'px');
        }
        this.openSubmenu = target || null;
        this.activityOpen = target === this.activityMenu;
        menu.classList.toggle('hidden', Boolean(target));
        for (const sub of subs) sub.classList.toggle('hidden', sub !== target);
        for (const entry of this.activityMenuRows)
          if (entry.matches?.('rpl-menu-item'))
            entry.setAttribute('aria-expanded', String(entry.rtSubmenu === target));
        (
          focus ||
          (target
            ? target.querySelector<H>(polished ? '.rt-sub-back,rpl-menu-item' : 'rpl-menu-item')
            : this.lastSubmenuRow)
        )?.focus({ preventScroll: true });
      };
      this.openFeedSubmenu = open;
      const entry = (label: string, icon: string | Node | null, sub: SubmenuRow, { back = true } = {}) => {
        const el = row(label, icon, 'chevron-right');
        el.setAttribute('aria-haspopup', 'menu');
        el.rtSubmenu = sub;
        el.rtLabel = label;
        const value = make('span', 'rt-menu-value text-12 text-neutral-content-weak ms-auto me-xs');
        value.dataset.rtMenuValue = 'true';
        el.firstElementChild!.insertBefore(value, el.firstElementChild!.lastElementChild);
        activate(el, () => {
          this.lastSubmenuRow = el;
          open(sub);
          el.rtOnOpen?.();
        });
        if (back) {
          if (polished && globalThis.RTFeedFilters?.submenuHeader) {
            const header = globalThis.RTFeedFilters.submenuHeader(label, () => open(null));
            header.head.dataset.rtUi = 'submenu-back';
            sub.append(header.head);
          } else {
            const backRow = row('Back', 'arrow-back');
            backRow.dataset.rtUi = 'submenu-back';
            activate(backRow, () => open(null));
            sub.append(backRow);
          }
        }
        return el;
      };
      this.activityMenuRows = [];
      this.purgeStaleMenu(content, menu);
      // Group Reddit's own sections (sort, view) into Top-style submenus so the
      // menu stays short. Its rows move (keeping their handlers) and are put back on teardown.
      const groups: NativeMenuGroup[] = [];
      let current: NativeMenuGroup | null = null;
      for (const node of [...menu.children] as MenuRow[]) {
        if (node.dataset?.rtUi) continue;
        if (node.matches('rpl-menu-item')) {
          if (!current) groups.push((current = { header: null, items: [] }));
          current.items.push(node);
        } else if (node.tagName === 'DIV') groups.push((current = { header: node, items: [] }));
      }
      const native = groups.filter((group) => group.items.length);
      // Comments has no View section, so its single Sort group is grouped too.
      if (native.length >= (this.context.view === 'comments' || this.isSearch() ? 1 : 2))
        for (const [index, group] of native.entries()) {
          const label = index === 0 ? 'Sort' : group.header?.textContent!.trim() || 'View',
            sub = submenu(index === 0 ? 'sort' : 'view'),
            anchor = document.createComment('rt-menu-group');
          group.items[0].before(anchor);
          if (polished) {
            group.rtIconRestores = [];
            for (const item of group.items) {
              const original = item.querySelector('svg[icon-name]:not([icon-name="checkmark"])'),
                name = original?.getAttribute('icon-name'),
                label = (item.getAttribute('aria-label') || item.textContent!).trim().toLowerCase(),
                fallback = index === 0 ? 'sort' : 'classic';
              const icon = globalThis.RTFeedFilters?.svgIcon?.(
                nativeMenuIcons[label] || name?.replace(/-fill$/, '') || fallback,
                16
              );
              if (!icon) continue;
              icon.classList.add('rt-menu-lead');
              const tabIndex = item.getAttribute('tabindex');
              item.tabIndex = -1;
              group.rtIconRestores.push(() => {
                if (tabIndex == null) item.removeAttribute('tabindex');
                else item.setAttribute('tabindex', tabIndex);
              });
              if (original) {
                original.replaceWith(icon);
                group.rtIconRestores.push(() => icon.replaceWith(original));
              } else {
                const nodes = [...item.childNodes],
                  body = make('div', 'flex justify-between items-center w-full'),
                  caption = make('div', 'flex items-center gap-xs rt-menu-caption');
                caption.append(icon, ...nodes);
                body.append(caption);
                item.append(body);
                group.rtIconRestores.push(() => item.replaceChildren(...nodes));
              }
            }
          }
          const el = entry(label, polished ? (index === 0 ? 'sort' : 'card') : 'activity', sub);
          el.dataset.rtUi = 'menu-group';
          el.rtGroup = { anchor, group };
          anchor.before(el);
          for (const item of group.items) sub.append(item);
          content.append(sub);
          if (index > 0 && group.header) {
            group.headerHidden = group.header.hidden;
            group.header.hidden = true;
          }
          this.menuGroups.push({ ...group, anchor, row: el, sub });
          this.activityMenuRows.push(el, sub);
          if (index === 0 && !this.isSearch()) {
            const top = group.items.find((item) => item.matches('[aria-label="Top"]:not([href])'));
            const times = [
              ...(content.querySelector('.submenu-container')?.querySelectorAll('rpl-menu-item[href]') || [])
            ];
            if (top && times.length) {
              // The native Top handler expects its row in the native main menu.
              // Keep the time links and use the same panel switch as the other filters.
              const time = submenu('top'),
                back = () => open(sub, top);
              const header =
                globalThis.RTFeedFilters?.submenuHeader?.('Time range', back)?.head || button('Back', back);
              header.dataset.rtUi = 'submenu-back';
              time.append(header, ...times.map((item) => item.cloneNode(true)));
              content.append(time);
              this.activityMenuRows.push(time);
              const openTime = (event: Event) => {
                if (event.type === 'keydown' && !['Enter', ' '].includes((event as K).key)) return;
                if (!event.composedPath().includes(top)) return;
                event.preventDefault();
                event.stopImmediatePropagation();
                open(time);
              };
              for (const type of ['click', 'keydown']) dropdown!.addEventListener(type, openTime, true);
              group.rtIconRestores!.push(() => {
                for (const type of ['click', 'keydown']) dropdown!.removeEventListener(type, openTime, true);
              });
              time.rtBack = back;
            }
          }
        }
      const sub = (this.activityMenu = submenu('activity')),
        activity = entry(this.isOwnList() ? 'List' : 'Activity', 'activity', sub);
      activity.dataset.rtActivity = 'true';
      activity.dataset.rtUi = 'activity-filter-option';
      activity.querySelector<H>('[data-rt-menu-value]')!.dataset.rtActivityValue = 'true';
      menu.append(activity);
      for (const [value, label, icon] of this.isOwnList()
        ? []
        : [
            ['all', 'All activity', 'show'],
            ['hidden', 'Hidden', 'hidden'],
            ['deleted', 'Deleted', 'deleted']
          ]) {
        const option = row(label, icon);
        option.dataset.rtActivityFilter = value;
        activate(option, () => this.setActivityFilter(value, () => this.closeFeedMenu(dropdown!, open)));
        sub.append(option);
      }
      sub.dataset.rtRemovalOwner = removalOwner;
      // Your own profile's search: switch between all activity and your lists (Saved, History, …) in place.
      if (
        this.context?.view === 'search' &&
        !this.archiveOnly &&
        !this.blockedProfile &&
        env.signedInName &&
        this.context.username.toLowerCase() === env.signedInName.toLowerCase()
      ) {
        let listSub = sub,
          listEntry = activity;
        if (!this.isOwnList()) {
          listSub = submenu('list');
          listEntry = entry('List', 'list-bulleted', listSub);
          listEntry.dataset.rtUi = 'own-list-switch';
          menu.append(listEntry);
          content.append(listSub);
          this.activityMenuRows.push(listEntry, listSub);
        }
        const current = this.context.list || '';
        for (const [value, label] of [
          ['', 'All activity'],
          ['saved', 'Saved'],
          ['history', 'History'],
          ['hidden', 'Hidden'],
          ['upvoted', 'Upvoted'],
          ['downvoted', 'Downvoted'],
          ['removed', 'Removed']
        ]) {
          const option = row(
            label,
            value === 'removed' ? 'removed' : value ? redditIcon(env.listIcons[value], 16) : 'show'
          );
          option.dataset.rtListSwitch = value || 'all';
          option.setAttribute('aria-current', String(value === current));
          if (value === current) {
            const mark = glyph('checkmark');
            mark.dataset.rtCheck = 'true';
            option.firstElementChild!.append(mark);
          }
          activate(option, () => {
            this.closeFeedMenu(dropdown!, open);
            if (value === current) return;
            const route = pageRoute();
            if (route)
              this.navigateProfileSearch(
                { ...route, list: value || undefined } as ProfileRoute,
                route.q || '',
                Boolean(value)
              );
          });
          listSub.append(option);
        }
        const shown = listEntry.querySelector('[data-rt-menu-value]');
        if (shown && !this.isOwnList()) shown.textContent = current ? listLabel(current) : 'All';
      }
      // Refresh sits at the end of the Activity submenu.
      const divider = make('div', 'my-xs border-0 border-t-sm border-solid border-neutral-border-weak');
      divider.setAttribute('role', 'separator');
      const refresh = row(this.isOwnList() ? 'Refresh list' : 'Refresh activity', 'refresh');
      refresh.dataset.rtUi = 'activity-refresh';
      activate(refresh, () => {
        this.closeFeedMenu(dropdown!, open);
        if (!this.discover!.disabled) this.discover!.click();
      });
      sub.append(divider, refresh);
      content.append(sub);
      this.activityMenuRows.push(activity, sub);
      this.buildFilterMenu({ row, activate, submenu, entry, open, content, menu, dropdown: dropdown! });
      if (polished)
        for (const sub of subs) {
          if (sub.hasAttribute('data-rt-panel')) continue;
          const list = make('div', 'rt-sub-list');
          list.dataset.rtMenuList = 'true';
          for (const node of [...sub.children]) if (!node.matches('.rt-sub-head')) list.append(node);
          sub.append(list);
        }
      this.host?.setAttribute('data-rt-menu-ready', '');
      menu.setAttribute('data-rt-menu-ready', '');
      this.activityKeydown = (event: KeyboardEvent) => {
        if (event.key === 'Escape' && this.openSubmenu) {
          event.preventDefault();
          event.stopImmediatePropagation();
          if (this.openSubmenu.rtBack) this.openSubmenu.rtBack();
          else open(null);
          return;
        }
        // The list wrapper is not an rpl-menu-item. Navigate its rows explicitly,
        // keeping the header reachable and leaving text-field editing alone.
        if (
          !polished ||
          !this.openSubmenu ||
          (event.target as E).matches('input') ||
          !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)
        )
          return;
        const choices = [...this.openSubmenu.querySelectorAll<H>('.rt-sub-back,rpl-menu-item')].filter(
          (el) => !el.hidden && el.getAttribute('aria-disabled') !== 'true' && !el.hasAttribute('disabled')
        );
        if (!choices.length) return;
        const at = choices.indexOf((event.target as E).closest<H>('.rt-sub-back,rpl-menu-item')!),
          next =
            event.key === 'Home'
              ? 0
              : event.key === 'End'
                ? choices.length - 1
                : (at + (event.key === 'ArrowUp' ? -1 : 1) + choices.length) % choices.length;
        event.preventDefault();
        event.stopImmediatePropagation();
        const choice = choices[next];
        choice.focus({ preventScroll: true });
        const list = choice.closest('.rt-sub-list');
        if (list) {
          const bounds = list.getBoundingClientRect(),
            item = choice.getBoundingClientRect();
          if (item.top < bounds.top) list.scrollTop -= bounds.top - item.top;
          else if (item.bottom > bounds.bottom) list.scrollTop += item.bottom - bounds.bottom;
        }
      };
      dropdown!.addEventListener('keydown', this.activityKeydown, true);
      // Opening Sort & filter always starts at the main menu; closing it resets too.
      this.activityTriggerClick = (event: Event) => {
        if ((event.target as E)?.closest?.(FEED_TRIGGER)) open(null);
      };
      dropdown!.addEventListener('click', this.activityTriggerClick, true);
      // Close ours when the dropdown closes, or when Reddit opens its own submenu (Top) from ours.
      let wasOpen = dropdown!.hasAttribute('open');
      this.activityMenuObserver = new MutationObserver(() => {
        const isOpen = dropdown!.hasAttribute('open');
        if (isOpen !== wasOpen) {
          wasOpen = isOpen;
          if (isOpen && this.searchRestoringMenu) {
            this.searchRestoringMenu = false;
            return;
          }
          if (this.openSubmenu || menu.classList.contains('hidden')) open(null);
          return;
        }
        if (!this.openSubmenu) return;
        if (!isOpen) {
          open(null);
          return;
        }
        const nativeOpen = [...content.children].some(
          (node) =>
            node !== menu &&
            !subs.includes(node as SubmenuRow) &&
            node.matches('rpl-menu') &&
            !node.classList.contains('hidden')
        );
        if (nativeOpen) {
          this.openSubmenu.classList.add('hidden');
          this.openSubmenu = null;
          this.activityOpen = false;
        }
      });
      this.activityMenuObserver.observe(dropdown!, {
        attributes: true,
        attributeFilter: ['open', 'class'],
        subtree: true
      });
      // Reddit re-rendering its menu while ours was open (a filter just changed): come back to the same submenu.
      const resume = this.resumeSubmenu;
      this.resumeSubmenu = null;
      if (resume && Date.now() - resume.at < 2000 && dropdown!.hasAttribute('open')) {
        const target = subs.find((el) => el.dataset.rtSubKey === resume.key);
        if (target) open(target);
      }
    }
    // Current choice from Reddit's checkmarks. Group rows keep their own stable icon on every page.
    for (const group of this.menuGroups || []) {
      const checked = group.items.find(
        (item) =>
          item.querySelector('svg[icon-name="checkmark"],[icon-name="checkmark"]') ||
          item.getAttribute('aria-checked') === 'true' ||
          item.matches('[aria-current="true"],[aria-current="page"]')
      );
      const label = checked?.getAttribute('aria-label') || '';
      const value = group.row.querySelector('[data-rt-menu-value]')!;
      if (value.textContent !== label) value.textContent = label;
    }
    if (this.searchResumeMenu && this.isSearch()) {
      const saved = this.searchResumeMenu,
        sub = [...this.activityDropdown!.querySelectorAll<SubmenuRow>('[data-rt-sub-key]')].find(
          (el) => el.dataset.rtSubKey === saved.key
        );
      this.searchResumeMenu = null;
      if (sub) {
        this.searchRestoringMenu = !this.activityDropdown!.hasAttribute('open');
        this.activityDropdown!.setAttribute('open', '');
        this.activityMain!.classList.remove('hidden');
        this.openFeedSubmenu!(sub);
        if (saved.height) sub.style.setProperty('--rt-menu-height', saved.height);
      }
    }
    const value = this.activityMain?.querySelector('[data-rt-activity-value]'),
      labels: Record<string, string> = { all: 'All', hidden: 'Hidden', deleted: 'Deleted' };
    if (value && value.textContent !== labels[this.activityFilter])
      value.textContent = labels[this.activityFilter];
    for (const row of this.activityMenu!.querySelectorAll<H>('[data-rt-activity-filter]')) {
      const checked = row.dataset.rtActivityFilter === this.activityFilter;
      if (row.getAttribute('aria-current') !== String(checked))
        row.setAttribute('aria-current', String(checked));
      let mark = row.querySelector('[data-rt-check]');
      if (checked && !mark) {
        mark = glyph('checkmark');
        (mark as H).dataset.rtCheck = 'true';
        row.firstElementChild!.append(mark);
      } else if (!checked) mark?.remove();
    }
    this.syncFilterMenu();
    if (this.isSearch()) this.syncSearchInlineFilters();
    else this.closeInlineMenu();
  }
};
