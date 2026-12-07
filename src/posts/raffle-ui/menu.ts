import type { RafflePost } from '../raffle-ui-types';
import { TICKET } from './constants';
import type { Raffle } from './controller';
import { icon, make } from './helpers';

export const menuMethods = {
  // One item per post menu, in the menu's own action slot (B1).
  sync(this: Raffle) {
    if (this.dead) return;
    for (const menu of document.querySelectorAll('shreddit-post-overflow-menu')) this.syncMenu(menu);
    this.dedupe();
    if (!this.enabled) this.close(true);
  },
  syncMenu(this: Raffle, menu: Element) {
    if (!menu.isConnected) return;
    const existing = menu.querySelector(':scope > [slot="devvit-context-actions"] [data-rt-raffle="item"]');
    if (!this.enabled) {
      if (existing) {
        const slot = existing.closest?.('[slot="devvit-context-actions"]');
        existing.remove();
        globalThis.RTPostMenuDOM?.reconcile?.(slot || menu);
      }
      return;
    }
    if (
      existing ||
      globalThis.RTPostMenuDOM?.holds?.(menu, '[data-rt-raffle="item"]') ||
      !/^t3_[a-z0-9]{1,10}$/i.test(menu.getAttribute('post-id') || '')
    )
      return;
    let slot = menu.querySelector(':scope > [slot="devvit-context-actions"]');
    if (!slot) {
      slot = make('div');
      slot.setAttribute('slot', 'devvit-context-actions');
      menu.append(slot);
    }
    slot.append(this.menuItem(menu));
    globalThis.RTPostMenuDOM?.reconcile?.(slot);
  },
  dedupe(this: Raffle) {
    const portal = document.getElementById('post-overflow-menu-bottom-sheet');
    if (!portal) return;
    if (!this.enabled) {
      const slots = new Set<Element>();
      for (const item of portal.querySelectorAll<HTMLElement>('[data-rt-raffle="item"]')) {
        const slot = item.closest?.('[slot="devvit-context-actions"]');
        if (slot) slots.add(slot);
        item.remove();
      }
      for (const slot of slots) globalThis.RTPostMenuDOM?.reconcile?.(slot);
      return;
    }
    globalThis.RTPostMenuDOM?.retainAction(portal, '[data-rt-raffle="item"]');
  },
  statusItems(this: Raffle, menu: Element) {
    const id = String(menu.getAttribute('post-id') || '')
      .replace(/^t3_/i, '')
      .toLowerCase();
    const items = [...menu.querySelectorAll<HTMLElement>('[data-rt-raffle="item"]')];
    const portal = document.getElementById('post-overflow-menu-bottom-sheet');
    if (portal)
      items.push(
        ...[...portal.querySelectorAll<HTMLElement>('[data-rt-raffle="item"]')].filter(
          (item) => item.dataset.rtPostId === id
        )
      );
    for (const flyout of document.querySelectorAll('[data-rt-menu-group="flyout"]'))
      items.push(
        ...[...flyout.querySelectorAll<HTMLElement>('[data-rt-raffle="item"]')].filter(
          (item) => item.dataset.rtPostId === id
        )
      );
    return items;
  },
  menuItem(this: Raffle, menu: Element) {
    // Reddit's own single-line menu-item markup: li[role=presentation] > div[role=menuitem].
    const li = make('li', 'relative list-none mt-0');
    li.setAttribute('role', 'presentation');
    li.dataset.rtRaffle = 'item';
    li.dataset.rtMenuAction = 'raffle';
    li.dataset.rtUi = 'raffle-menu-item';
    li.dataset.rtPostId = String(menu.getAttribute('post-id') || '')
      .replace(/^t3_/i, '')
      .toLowerCase();
    const row = make(
      'div',
      'flex justify-between relative px-md gap-xs text-secondary-plain hover:text-secondary-plain-hover active:bg-interactive-pressed hover:bg-neutral-background-hover hover:no-underline cursor-pointer py-2xs -outline-offset-1'
    );
    row.setAttribute('role', 'menuitem');
    row.tabIndex = -1;
    row.style.paddingInlineEnd = '16px';
    const lead = make('span', 'flex items-center gap-xs min-w-0 shrink'),
      box = make('span', 'flex shrink-0 items-center justify-center h-xl w-xl text-20 leading-4');
    box.append(globalThis.RTPostMenuDOM?.glyph?.('raffle') || icon(TICKET));
    // Strictly single-line label matching native Reddit menu row height (skeleton covers the line while loading).
    const text = make('span', 'flex items-center min-w-0 shrink py-[0.375rem]');
    text.append(make('span', 'text-body-2', 'Run a raffle'));
    const tail = make('span', 'flex items-center shrink-0');
    tail.append(make('span', 'flex items-center justify-center h-lg'));
    lead.append(box, text);
    row.append(lead, tail);
    li.append(row);
    li.dataset.rtRaffleState = 'loading';
    row.setAttribute('aria-busy', 'true');
    const id = String(menu.getAttribute('post-id') || '')
      .replace(/^t3_/i, '')
      .toLowerCase();
    this.applyStatus(li, this.raffleStatus?.get(id)?.status);
    const choose = (event: Event) => {
      event.preventDefault();
      event.stopPropagation();
      const trigger = menu.querySelector<HTMLButtonElement>('button[aria-haspopup]');
      this.openFromMenu(this.postOf(menu), trigger, li);
    };
    row.addEventListener('click', choose);
    row.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') choose(event);
    });
    return li;
  },
  /* A post's Reddit Raffler status: "View raffle results" when a public raffle exists, otherwise "Run a raffle".
     Checked as ⋯ is hovered, focused or pressed, at most once per post every 5 minutes; a failed check shows "Run a raffle". */
  async menuStatus(this: Raffle, menu: Element) {
    if (!this.enabled) return;
    const id = String(menu.getAttribute('post-id') || '')
      .replace(/^t3_/i, '')
      .toLowerCase();
    if (!/^[a-z0-9]{1,10}$/.test(id)) return;
    this.raffleStatus ||= new Map();
    const cached = this.raffleStatus.get(id);
    if (cached && Date.now() - cached.at <= 300000) {
      if (cached.status) for (const item of this.statusItems(menu)) this.applyStatus(item, cached.status);
      else cached.menus.add(menu);
      return;
    }
    const entry: NonNullable<Raffle['raffleStatus']> extends Map<string, infer Status> ? Status : never = {
      at: Date.now(),
      status: null,
      menus: new Set([menu])
    };
    if (this.raffleStatus.size >= 200) this.raffleStatus.delete(this.raffleStatus.keys().next().value!);
    this.raffleStatus.set(id, entry);
    let status;
    try {
      const response = await this.raffler({ action: 'status', postId: id });
      status = { exists: Boolean(response?.exists), verified: Boolean(response?.raffle?.verified) };
    } catch {}
    if (this.raffleStatus.get(id) !== entry || this.dead) return;
    entry.status = status;
    if (!status) this.raffleStatus.delete(id);
    const items = new Set([...entry.menus].flatMap((source) => this.statusItems(source)));
    entry.menus.clear();
    for (const item of items) this.applyStatus(item, status || { exists: false });
  },
  applyStatus(this: Raffle, item: HTMLElement, status?: { exists: boolean; verified?: boolean } | null) {
    if (!item || !status) return;
    const drawn = Boolean(status.exists);
    const label = drawn ? 'View raffle results' : 'Run a raffle';
    const title = item.querySelector('.text-body-2'),
      row = item.querySelector<HTMLElement>('[role="menuitem"]');
    if (title && title.textContent !== label) title.textContent = label;
    if (row) {
      if (drawn) row.title = 'Drawn on Reddit Raffler' + (status.verified ? ' · verified' : '');
      else row.removeAttribute('title');
      row.removeAttribute('aria-busy');
    }
    const state = drawn ? 'drawn' : 'none';
    if (item.dataset.rtRaffleState !== state) item.dataset.rtRaffleState = state;
  },
  postOf(this: Raffle, menu: Element): RafflePost {
    const card = menu.closest('shreddit-post');
    return {
      id: menu.getAttribute('post-id')!.replace(/^t3_/i, '').toLowerCase(),
      author: menu.getAttribute('author-name') || card?.getAttribute('author') || '',
      subreddit: String(
        menu.getAttribute('subreddit-prefixed-name') || card?.getAttribute('subreddit-prefixed-name') || ''
      ).replace(/^r\//i, ''),
      title: card?.getAttribute('post-title') || '',
      permalink: menu.getAttribute('permalink') || card?.getAttribute('permalink') || ''
    };
  }
};
