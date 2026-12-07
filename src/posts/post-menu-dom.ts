interface MenuBounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface PostMenuPlacement extends MenuBounds {
  width: number;
  height: number;
  button?: MenuBounds | null;
}

interface MenuSubmenu {
  trigger: HTMLElement;
  row: HTMLElement;
  bucket: Element;
  panel: HTMLElement;
  hidden: { node: HTMLElement; display: string }[];
  onOutside: (event: PointerEvent) => void;
  onKeydown: (event: KeyboardEvent) => void;
  onReposition: () => void;
  hoverTimer: number;
  frame?: number;
}

/* Reddit's inline post menu and its phone portal mutate independently of the feed.
   Also coordinates single-line overflow rows, viewport clamping, placement recalculation,
   and collapsing >2 extension actions into a single "Reddit Tweaks ›" submenu. */
(() => {
  'use strict';
  const inline = 'shreddit-post-overflow-menu',
    sheet = '#post-overflow-menu-bottom-sheet';
  const overlay =
    sheet + ',dialog[data-rt-raffle="dialog"],[data-rt-download="panel"],[data-rt-menu-group="flyout"]';
  const surface = inline + ',' + overlay;
  const ROW =
    'flex justify-between relative px-md gap-xs text-secondary-plain hover:text-secondary-plain-hover active:bg-interactive-pressed hover:bg-neutral-background-hover hover:no-underline cursor-pointer py-2xs -outline-offset-1';
  const SVG = 'http://www.w3.org/2000/svg';
  const PATHS: Record<string, string[]> = {
    // Our menu rows, drawn like Reddit's own 20 px outline icons.
    'search-image': [
      'M4.6 2.5h10.8a2.1 2.1 0 0 1 2.1 2.1v4.1h-1.8V4.6a.3.3 0 0 0-.3-.3H4.6a.3.3 0 0 0-.3.3v10.8c0 .17.13.3.3.3h4.1v1.8H4.6a2.1 2.1 0 0 1-2.1-2.1V4.6a2.1 2.1 0 0 1 2.1-2.1Z',
      'M6.3 12.9 8.6 10l1.6 2 .1-.1a4.9 4.9 0 0 0-.5 1.9H6.3v-.9ZM12.75 6.6a1.35 1.35 0 1 1-2.7 0 1.35 1.35 0 0 1 2.7 0Z',
      'M14.1 10a3.6 3.6 0 0 1 3.01 5.58l1.63 1.63a.9.9 0 1 1-1.27 1.27l-1.63-1.63A3.6 3.6 0 1 1 14.1 10Zm0 1.8a1.8 1.8 0 1 0 0 3.6 1.8 1.8 0 0 0 0-3.6Z'
    ],
    mute: [
      'M9.24 3.12A.9.9 0 0 1 10.7 3.8v12.4a.9.9 0 0 1-1.46.7L5.69 13.6H3.4A1.4 1.4 0 0 1 2 12.2V7.8c0-.77.63-1.4 1.4-1.4h2.29l3.55-3.28ZM8.9 5.86 6.6 7.96a.9.9 0 0 1-.6.24H3.8v3.6H6c.22 0 .44.08.6.24l2.3 2.1V5.86Zm4.32 1.54a.9.9 0 0 1 1.27 0L15.9 8.8l1.41-1.4a.9.9 0 1 1 1.27 1.27L17.18 10.1l1.4 1.41a.9.9 0 1 1-1.27 1.27l-1.41-1.4-1.41 1.4a.9.9 0 1 1-1.27-1.27l1.4-1.41-1.4-1.41a.9.9 0 0 1 0-1.27Z'
    ],
    raffle: [
      'M3.4 4h13.2c.77 0 1.4.63 1.4 1.4v2.35a.9.9 0 0 1-.68.87 1.4 1.4 0 0 0 0 2.76.9.9 0 0 1 .68.87v2.35c0 .77-.63 1.4-1.4 1.4H3.4A1.4 1.4 0 0 1 2 14.6v-2.35c0-.42.28-.78.68-.87a1.4 1.4 0 0 0 0-2.76.9.9 0 0 1-.68-.87V5.4C2 4.63 2.63 4 3.4 4Zm.4 1.8v1.4a3.2 3.2 0 0 1 0 5.6v1.4h12.4v-1.4a3.2 3.2 0 0 1 0-5.6V5.8H3.8Zm8.3 1h1.6v1.6h-1.6V6.8Zm0 2.4h1.6v1.6h-1.6V9.2Zm0 2.4h1.6v1.6h-1.6v-1.6Z'
    ],
    tweaks: ['M4 6.2h12v1.6H4V6.2Zm0 6h12v1.6H4v-1.6Z', 'M7.2 4.5h1.6v5H7.2v-5Zm4 6h1.6v5h-1.6v-5Z'],
    'chevron-right': [
      'M7.5 17.9a.9.9 0 0 1-.64-1.54L13.23 10 6.86 3.64a.9.9 0 0 1 1.28-1.28l7 7a.9.9 0 0 1 0 1.28l-7 7a.9.9 0 0 1-.64.26Z'
    ],
    'arrow-back': [
      'M17.5 9.1H4.68l5.49-5.46a.9.9 0 0 0-1.27-1.28l-7.03 7a.9.9 0 0 0 0 1.28l7.03 7a.9.9 0 0 0 1.27-1.28L4.68 10.9H17.5a.9.9 0 0 0 0-1.8Z'
    ]
  };
  function glyph(name: string, size = 20) {
    const svg = document.createElementNS(SVG, 'svg');
    for (const [k, v] of Object.entries({
      fill: 'currentColor',
      height: String(size),
      width: String(size),
      viewBox: '0 0 20 20',
      'aria-hidden': 'true'
    }))
      svg.setAttribute(k, v);
    for (const d of PATHS[name] || []) {
      const p = document.createElementNS(SVG, 'path');
      p.setAttribute('d', d);
      svg.append(p);
    }
    return svg;
  }
  function make<Tag extends keyof HTMLElementTagNameMap>(tag: Tag, cls?: string, text?: string) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text != null) el.textContent = text;
    return el;
  }
  function isMenuMutation(record: MutationRecord) {
    if ((record.target as Element).closest?.(surface)) return true;
    // Mounting a new inline menu can make a post ready for its extension actions.
    // Mounting or removing an overlay does not change any post.
    const { addedNodes, removedNodes } = record;
    return (
      (addedNodes.length > 0 || removedNodes.length > 0) &&
      Array.prototype.every.call(addedNodes, (node: Element) => node.matches?.(overlay)) &&
      Array.prototype.every.call(removedNodes, (node: Element) => node.matches?.(overlay))
    );
  }

  const clampCss =
    'faceplate-menu, rpl-dropdown [slot="content"], [role="menu"] { max-height: calc(100vh - 80px) !important; overflow-y: auto !important; overscroll-behavior: contain; }';
  let clampSheet: CSSStyleSheet | undefined;
  function clampMenu(menu?: Element | null) {
    const root = menu?.shadowRoot;
    if (!root) return;
    try {
      if (
        typeof CSSStyleSheet?.prototype.replaceSync === 'function' &&
        Array.isArray(root.adoptedStyleSheets)
      ) {
        if (!clampSheet) {
          clampSheet = new CSSStyleSheet();
          clampSheet.replaceSync(clampCss);
        }
        if (!root.adoptedStyleSheets.includes(clampSheet))
          root.adoptedStyleSheets = [...root.adoptedStyleSheets, clampSheet];
        return;
      }
    } catch {}
    if (root.querySelector('style[data-rt-menu-clamp]')) return;
    const style = document.createElement('style');
    style.dataset.rtMenuClamp = 'true';
    style.textContent = clampCss;
    root.append(style);
  }
  function menuIsOpen(menu: Element) {
    return Boolean(
      menu.querySelector('button[aria-expanded="true"]') ||
        menu.shadowRoot?.querySelector('[open], [aria-expanded="true"]')
    );
  }
  function prepareOpen(menu?: Element | null) {
    if (menu?.querySelector('[data-rt-menu-action], [data-rt-menu-group="trigger"]')) clampMenu(menu);
  }

  // Where Reddit's open ⋯ menu stands (its panel, in the button's shadow root), read before it closes: a list that
  // replaces it opens in the same place.
  // Reddit's open menu, and the ⋯ button it hangs from: a list that takes its place grows from the same point.
  function panelRect(menu?: Element | null): PostMenuPlacement | null {
    const r = menu?.shadowRoot?.querySelector('faceplate-menu')?.getBoundingClientRect?.();
    if (!(r && r.width && r.height)) return null;
    const b = [menu!.shadowRoot, menu]
      .map((root) => root?.querySelector?.('button[aria-haspopup], button[aria-expanded], button'))
      .find(Boolean)
      ?.getBoundingClientRect?.();
    return {
      left: r.left,
      top: r.top,
      right: r.right,
      bottom: r.bottom,
      width: r.width,
      height: r.height,
      button: b && b.width ? { left: b.left, top: b.top, right: b.right, bottom: b.bottom } : null
    };
  }

  // A press on ⋯ that only closes a list of ours. Reddit must not see any of it, or its menu opens again.
  function swallowPress(event: Event, target?: Element | null) {
    event.preventDefault();
    event.stopImmediatePropagation();
    const types = ['mousedown', 'pointerup', 'mouseup', 'click'];
    const done = () => {
      clearTimeout(timer);
      for (const type of types) window.removeEventListener(type, stop, true);
    };
    const stop = (e: Event) => {
      if (!(e.composedPath?.() || []).includes(target!)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (e.type === 'click') done();
    };
    for (const type of types) window.addEventListener(type, stop, true);
    const timer = setTimeout(done, 800);
  }
  // Where a list replacing the menu goes: at its panel, kept inside the window.
  // The list stands where Reddit's menu met its ⋯ button and opens the way that menu did: down from its top edge when
  // it opened below the button, up from its bottom edge when above; on the button's side, left or right.
  function placeAt(el: HTMLElement, at: PostMenuPlacement, width: number, height: number) {
    const b = at.button,
      mid = (lo: number, hi: number) => (lo + hi) / 2;
    const down = !b || mid(at.top, at.bottom) >= mid(b.top, b.bottom);
    const right = !b || Math.abs(at.right - b.right) <= Math.abs(at.left - b.left);
    const left = Math.max(8, Math.min(right ? at.right - width : at.left, innerWidth - width - 8));
    const top = Math.max(8, Math.min(down ? at.top : at.bottom - height, innerHeight - height - 8));
    el.style.left = Math.round(left) + 'px';
    el.style.top = Math.round(top) + 'px';
  }

  // Active flyout/sheet state for collapsed ">2 actions" Reddit Tweaks submenu.
  let activeSubmenu: MenuSubmenu | null = null;
  // Up to this many of our rows stand in the menu itself.
  const MAX_ROWS = 4;
  const ORDER = ['visual-similar', 'reverse-search', 'mute', 'raffle', 'download'];
  // Whether a post's menu already has a row, wherever it is: while the submenu is open its rows live outside the menu.
  // A feature that only looked in the menu added its row again, the extra one was removed, and that change made it look
  // again: without end, with the page frozen.
  function holds(menu: Element | null | undefined, selector: string) {
    if (!menu) return false;
    if (menu.querySelector(selector)) return true;
    return Boolean(
      activeSubmenu?.panel &&
        menu.contains(activeSubmenu.trigger) &&
        activeSubmenu.panel.querySelector(selector)
    );
  }
  function closeSubmenu(focusTrigger = false) {
    const current = activeSubmenu;
    if (!current) return;
    activeSubmenu = null;
    clearTimeout(current.hoverTimer);
    if (current.frame) cancelAnimationFrame(current.frame);
    current.frame = 0;
    document.removeEventListener('pointerdown', current.onOutside, true);
    document.removeEventListener('keydown', current.onKeydown, true);
    window.removeEventListener('scroll', current.onReposition, true);
    window.removeEventListener('resize', current.onReposition);
    if (current.bucket && current.panel) {
      for (const item of [...current.panel.querySelectorAll<HTMLElement>(':scope > [data-rt-menu-action]')])
        current.bucket.append(item);
    }
    for (const entry of current.hidden || [])
      if (entry.node.isConnected) entry.node.style.display = entry.display;
    current.panel?.remove();
    current.row?.setAttribute('aria-expanded', 'false');
    if (focusTrigger && current.row?.isConnected) current.row.focus({ preventScroll: true });
  }

  function positionFlyout(row: HTMLElement, panel: HTMLElement) {
    const rect = row.getBoundingClientRect?.();
    if (!rect || (!rect.width && !rect.height)) return;
    const vw = window.innerWidth || 1024,
      vh = window.innerHeight || 768;
    const width = panel.offsetWidth || 220,
      height = Math.min(panel.offsetHeight || 180, Math.max(120, vh - 80));
    const spaceRight = vw - rect.right - 8,
      spaceLeft = rect.left - 8;
    let left = spaceRight >= width || spaceRight >= spaceLeft ? rect.right + 4 : rect.left - width - 4;
    left = Math.max(8, Math.min(left, vw - width - 8));
    let top = rect.top;
    if (top + height > vh - 16) top = Math.max(16, vh - height - 16);
    panel.style.left = Math.round(left) + 'px';
    panel.style.top = Math.round(top) + 'px';
  }

  function openSubmenu(trigger: HTMLElement, row: HTMLElement, bucket: Element) {
    if (activeSubmenu?.trigger === trigger) {
      closeSubmenu(true);
      return;
    }
    closeSubmenu(false);
    const inSheet = trigger.closest?.('.post-overflow-menu-bottom-sheet');
    const items = [...bucket.querySelectorAll<HTMLElement>(':scope > [data-rt-menu-action]')];
    if (!items.length) return;
    row.setAttribute('aria-expanded', 'true');
    if (inSheet) {
      const slot = trigger.closest?.('[slot="devvit-context-actions"]');
      const host = slot?.parentElement || inSheet;
      const hidden = [];
      for (const node of [...host.children] as HTMLElement[]) {
        hidden.push({ node, display: node.style.display });
        node.style.display = 'none';
      }
      const panel = make('div', 'rt-menu-sheet-panel');
      panel.dataset.rtMenuGroup = 'panel';
      panel.setAttribute('role', 'menu');
      panel.setAttribute('aria-label', 'Reddit Tweaks');
      const backLi = make('li', 'relative list-none mt-0');
      backLi.setAttribute('role', 'presentation');
      backLi.dataset.rtMenuGroup = 'back';
      const backRow = make('div', ROW);
      backRow.setAttribute('role', 'menuitem');
      backRow.tabIndex = -1;
      backRow.style.paddingInlineEnd = '16px';
      const lead = make('span', 'flex items-center gap-xs min-w-0 shrink'),
        box = make('span', 'flex shrink-0 items-center justify-center h-xl w-xl text-20 leading-4');
      box.append(glyph('arrow-back'));
      const text = make('span', 'flex items-center min-w-0 shrink py-[0.375rem]');
      text.append(make('span', 'text-body-2', 'Back'));
      lead.append(box, text);
      backRow.append(lead);
      backLi.append(backRow);
      const goBack = (event: Event) => {
        event.preventDefault();
        event.stopImmediatePropagation();
        closeSubmenu(true);
      };
      backRow.addEventListener('click', goBack, true);
      backRow.addEventListener(
        'keydown',
        (event) => {
          if (event.key === 'Enter' || event.key === ' ' || event.key === 'ArrowLeft') {
            goBack(event);
          }
        },
        true
      );
      panel.append(backLi, ...items);
      host.append(panel);
      const onOutside = (event: PointerEvent) => {
        if (!inSheet.isConnected) {
          closeSubmenu(false);
          return;
        }
        const path = event.composedPath?.() || [];
        if (!path.includes(panel) && !path.includes(inSheet)) closeSubmenu(false);
      };
      const onKeydown = (event: KeyboardEvent) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopImmediatePropagation();
          closeSubmenu(true);
        }
      };
      const onReposition = () => {
        if (!inSheet.isConnected) closeSubmenu(false);
      };
      activeSubmenu = {
        trigger,
        row,
        bucket,
        panel,
        hidden,
        onOutside,
        onKeydown,
        onReposition,
        hoverTimer: 0
      };
      document.addEventListener('pointerdown', onOutside, true);
      document.addEventListener('keydown', onKeydown, true);
      backRow.focus({ preventScroll: true });
      return;
    }
    const panel = make('ul', 'rt-menu-flyout');
    panel.dataset.rtMenuGroup = 'flyout';
    panel.setAttribute('role', 'menu');
    panel.setAttribute('aria-label', 'Reddit Tweaks');
    for (const item of items) panel.append(item);
    document.body.append(panel);
    positionFlyout(row, panel);
    const focusItems = () => [
      ...panel.querySelectorAll<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])')
    ];
    const onOutside = (event: PointerEvent) => {
      const path = event.composedPath?.() || [];
      if (path.includes(panel) || path.includes(trigger)) return;
      closeSubmenu(false);
    };
    const onKeydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' || event.key === 'ArrowLeft') {
        event.preventDefault();
        event.stopImmediatePropagation();
        closeSubmenu(true);
        return;
      }
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
      const list = focusItems();
      if (!list.length) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      const i = list.indexOf(document.activeElement as HTMLElement);
      const next =
        event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? list.length - 1
            : i < 0
              ? event.key === 'ArrowUp'
                ? list.length - 1
                : 0
              : (i + (event.key === 'ArrowUp' ? -1 : 1) + list.length) % list.length;
      list[next]?.focus({ preventScroll: true });
    };
    const onReposition = () => {
      const state = activeSubmenu;
      if (state?.panel !== panel || state.frame) return;
      state.frame = requestAnimationFrame(() => {
        state.frame = 0;
        if (activeSubmenu !== state) return;
        if (!trigger.isConnected) closeSubmenu(false);
        else positionFlyout(row, panel);
      });
    };
    panel.addEventListener('pointerenter', () => {
      if (activeSubmenu?.panel === panel) clearTimeout(activeSubmenu.hoverTimer);
    });
    panel.addEventListener('pointerleave', () => {
      if (activeSubmenu?.panel === panel)
        activeSubmenu.hoverTimer = setTimeout(() => closeSubmenu(false), 220);
    });
    activeSubmenu = {
      trigger,
      row,
      bucket,
      panel,
      hidden: [],
      onOutside,
      onKeydown,
      onReposition,
      hoverTimer: 0
    };
    document.addEventListener('pointerdown', onOutside, true);
    document.addEventListener('keydown', onKeydown, true);
    window.addEventListener('scroll', onReposition, true);
    window.addEventListener('resize', onReposition);
    focusItems()[0]?.focus({ preventScroll: true });
  }

  function buildGroupTrigger() {
    const li = make('li', 'relative list-none mt-0');
    li.setAttribute('role', 'presentation');
    li.dataset.rtMenuGroup = 'trigger';
    li.dataset.rtUi = 'tweaks-menu-group';
    const row = make('div', ROW);
    row.setAttribute('role', 'menuitem');
    row.setAttribute('aria-haspopup', 'menu');
    row.setAttribute('aria-expanded', 'false');
    row.tabIndex = -1;
    row.style.paddingInlineEnd = '16px';
    const lead = make('span', 'flex items-center gap-xs min-w-0 shrink'),
      box = make('span', 'flex shrink-0 items-center justify-center h-xl w-xl text-20 leading-4');
    box.append(glyph('tweaks'));
    const text = make('span', 'flex items-center min-w-0 shrink py-[0.375rem]');
    text.append(make('span', 'text-body-2', 'Reddit Tweaks'));
    const tail = make('span', 'flex items-center shrink-0');
    tail.append(glyph('chevron-right'));
    lead.append(box, text);
    row.append(lead, tail);
    const bucket = make('ul');
    bucket.dataset.rtMenuGroup = 'items';
    bucket.hidden = true;
    li.append(row, bucket);
    const activate = (event: Event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      openSubmenu(li, row, bucket);
    };
    row.addEventListener('click', activate, true);
    row.addEventListener(
      'keydown',
      (event) => {
        if (['Enter', ' ', 'ArrowRight'].includes(event.key)) activate(event);
      },
      true
    );
    row.addEventListener('pointerenter', () => {
      if (li.closest?.('.post-overflow-menu-bottom-sheet')) return;
      if (activeSubmenu?.trigger === li) {
        clearTimeout(activeSubmenu.hoverTimer);
        return;
      }
      openSubmenu(li, row, bucket);
    });
    row.addEventListener('pointerleave', () => {
      if (activeSubmenu?.trigger === li && !li.closest?.('.post-overflow-menu-bottom-sheet')) {
        activeSubmenu.hoverTimer = setTimeout(() => closeSubmenu(false), 220);
      }
    });
    return li;
  }

  function collectActions(slot: Element) {
    const trigger = slot.querySelector(':scope > [data-rt-menu-group="trigger"]');
    const direct = [...slot.querySelectorAll<HTMLElement>(':scope > [data-rt-menu-action]')];
    const bucket = trigger?.querySelector(':scope > [data-rt-menu-group="items"]');
    const collapsed = bucket
      ? [...bucket.querySelectorAll<HTMLElement>(':scope > [data-rt-menu-action]')]
      : [];
    const flying =
      activeSubmenu?.trigger === trigger && activeSubmenu!.panel
        ? [...activeSubmenu.panel.querySelectorAll<HTMLElement>(':scope > [data-rt-menu-action]')]
        : [];
    const seen = new Set(),
      ordered = [];
    for (const item of [...collapsed, ...flying, ...direct]) {
      const key = item.dataset.rtMenuAction || '';
      if (key && seen.has(key)) {
        item.remove();
        continue;
      }
      if (key) seen.add(key);
      ordered.push(item);
    }
    return { trigger, bucket, ordered };
  }

  function reconcile(target?: Element | null) {
    if (!target) return;
    const slot = target.matches?.('[slot="devvit-context-actions"]')
      ? target
      : target.querySelector?.(':scope > [slot="devvit-context-actions"]');
    if (!slot) return;
    const menu = slot.closest?.(inline);
    const { trigger, bucket, ordered: found } = collectActions(slot);
    // Always the same order, whichever feature added its row first.
    const rank = (item: HTMLElement) => {
      const at = ORDER.indexOf(item.dataset.rtMenuAction || '');
      return at < 0 ? ORDER.length : at;
    };
    const ordered = [...found].sort((a, b) => rank(a) - rank(b));
    if (!trigger && ordered.some((item, i) => item !== found[i]))
      for (const item of ordered) slot.append(item);
    if (ordered.length > MAX_ROWS) {
      const group = trigger || buildGroupTrigger();
      const targetBucket = group.querySelector(':scope > [data-rt-menu-group="items"]');
      const openHere = activeSubmenu?.trigger === group && activeSubmenu.panel;
      for (const item of ordered) {
        const dest = openHere ? activeSubmenu!.panel : targetBucket!;
        if (item.parentElement !== dest) dest.append(item);
      }
      if (group.parentElement !== slot) slot.append(group);
    } else if (trigger) {
      if (activeSubmenu?.trigger === trigger) closeSubmenu(false);
      for (const item of ordered) slot.append(item);
      trigger.remove();
    }
    if (menu && ordered.length && menuIsOpen(menu)) clampMenu(menu);
  }

  function retainAction(portal: Element, selector: string) {
    const slots = [...portal.querySelectorAll('[slot="devvit-context-actions"]')];
    const keep =
      slots.find((slot) =>
        slot.querySelector(
          'shreddit-async-loader,hr,li:not([data-rt-raffle],[data-rt-download],[data-rt-menu-action],[data-rt-menu-group])'
        )
      ) || slots[0];
    if (!keep) return;
    const items = [...new Set(slots.flatMap((slot) => [...slot.querySelectorAll(selector)]))];
    const survivor = keep.querySelector(selector) || items[0];
    if (survivor) {
      // Reddit can add its own loader after projecting the extension-only slot.
      // Move the live row before removing duplicates so a late native slot cannot erase it.
      if (!keep.contains(survivor)) {
        if (keep.moveBefore) keep.moveBefore(survivor, null);
        else keep.append(survivor);
      }
      for (const item of items) if (item !== survivor) item.remove();
    }
    for (const slot of slots)
      if (slot !== keep) slot.querySelector(':scope > [data-rt-menu-group="trigger"]')?.remove();
    reconcile(keep);
  }

  function prepareFromEvent(event: Event) {
    if (
      event.type === 'keydown' &&
      (event as KeyboardEvent).key !== 'Enter' &&
      (event as KeyboardEvent).key !== ' '
    )
      return;
    const menu = event
      .composedPath?.()
      .find((node): node is Element => (node as Element)?.tagName === 'SHREDDIT-POST-OVERFLOW-MENU');
    if (menu) prepareOpen(menu);
  }
  document.addEventListener('pointerdown', prepareFromEvent, true);
  document.addEventListener('keydown', prepareFromEvent, true);

  globalThis.RTPostMenuDOM = Object.freeze({
    inline,
    sheet,
    holds,
    glyph,
    panelRect,
    swallowPress,
    placeAt,
    isMenuMutation,
    retainAction,
    reconcile,
    clampMenu,
    prepareOpen,
    closeSubmenu,
    onlyMenuChanges: (records: MutationRecord[]) => records.length > 0 && records.every(isMenuMutation)
  });
})();
