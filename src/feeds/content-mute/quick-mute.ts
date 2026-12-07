import type { Controller } from './controller';
import { env } from './env';
import { extractPostMeta } from './dom';
import { MENU_ROW_CLS, isPhone, muteIconSvg } from './presentation';

export const quickMuteMethods = {
  handleMenuOpen(this: Controller, event: Event) {
    if (this.dead || !this.settings.contentMuting) return;
    const path = (event.composedPath?.() || []) as Element[];
    const menu = path.find((n) => n?.tagName === 'SHREDDIT-POST-OVERFLOW-MENU');
    if (!menu) return;
    const post =
      menu.closest('shreddit-post') ||
      this.doc.querySelector(`shreddit-post[id="${menu.getAttribute('post-id') || ''}"]`);
    if (!post) return;
    const meta = extractPostMeta(post, false);
    if (!meta.author && !meta.subreddit) return;

    const author = env.Model.normalizeUsername(meta.author);
    // The community too where it is the one being browsed, or the post's own page: its rule applies everywhere else.
    const sub = meta.subreddit || '';
    // One row; its list offers the person, the community and the rest.
    const inject = () => {
      const portal = this.doc.querySelector('#post-overflow-menu-bottom-sheet') || menu;
      const slot = portal.querySelector('[slot="devvit-context-actions"]');
      if (!slot) return;
      // On phones every post shares one sheet: a row left from another post would mute that post's author.
      for (const item of slot.querySelectorAll<HTMLElement>('[data-rt-ui="mute-menu-action"]'))
        if (item.dataset.rtMutePost !== meta.id) item.remove();
      if (
        portal.querySelector('[data-rt-menu-action="mute"]') ||
        globalThis.RTPostMenuDOM?.holds?.(menu, '[data-rt-menu-action="mute"]')
      )
        return;
      const item = this.buildMenuAction('mute', 'Mute…', () =>
        this.openMuteChoices(menu, post, { author, sub })
      );
      item.dataset.rtMutePost = meta.id;
      slot.append(item);
      globalThis.RTPostMenuDOM?.reconcile?.(slot);
    };

    inject();
    this.win.setTimeout(inject, 120);
  },

  // After Reddit's menu closes (during the press it would keep itself open): a list at its ⋯ button, a sheet on phones.
  openMuteChoices(
    this: Controller,
    menu: Element,
    post: Element,
    { author, sub }: { author: string; sub: string }
  ) {
    const at = globalThis.RTPostMenuDOM?.panelRect?.(menu);
    interface ChoiceRow {
      label: string;
      name?: string;
      icon: string;
      run: () => unknown;
    }
    const rows: ChoiceRow[] = [];
    if (author)
      rows.push({
        label: 'u/' + author,
        name: 'Mute u/' + author + '’s posts and comments',
        icon: 'user',
        run: () => this.quickMute({ kind: 'user', pattern: author, targets: ['title', 'comment'] })
      });
    if (sub)
      rows.push({
        label: 'r/' + sub,
        name: 'Mute posts in r/' + sub,
        icon: 'sub',
        run: () => this.quickMute({ kind: 'subreddit', pattern: sub, targets: ['title'] })
      });
    rows.push({ label: 'Words & filters…', icon: 'more', run: () => this.openMuteManager() });
    const F = this.win.RTFeedFilters || globalThis.RTFeedFilters,
      Sheet = this.win.RTFeedSheet || globalThis.RTFeedSheet;
    // The person's and the community's own pictures (from the page, or their hover cards), placeholders until then.
    const picture = (name: string) => {
      const s = F!.communityIcon(name, 20);
      F!.loadIcon?.(s);
      return s;
    };
    const lead = (row: ChoiceRow) =>
      row.icon === 'sub' && F?.communityIcon
        ? picture(sub)
        : row.icon === 'user' && F?.communityIcon
          ? picture('u_' + author)
          : F?.svgIcon?.(row.icon === 'user' ? 'profile-fill' : 'filter', 20) || muteIconSvg(this.doc, 20);
    this.win.setTimeout(() => {
      const button = menu.querySelector('button[aria-expanded="true"]') as HTMLElement | null;
      if (button) button.click();
      else
        this.doc
          .querySelector<HTMLElement>('#post-overflow-menu-bottom-sheet button[aria-label^="Close" i]')
          ?.click();
      if (isPhone(this.win) && Sheet) {
        Sheet.open({
          title: 'Mute',
          returnFocus: menu,
          build: (body, ui) => {
            for (const row of rows) {
              const el = ui.row({ label: row.label, icon: lead(row), onSelect: row.run });
              if (row.name) el?.setAttribute?.('aria-label', row.name);
            }
          }
        });
        return;
      }
      this.closeMuteChoices();
      const list = this.doc.createElement('div');
      list.className = 'rt-inline-menu rt-reverse-menu';
      list.dataset.rtUi = 'mute-choices';
      list.setAttribute('role', 'menu');
      list.setAttribute('aria-label', 'Mute');
      const ul = this.doc.createElement('ul');
      ul.className = 'rt-inline-menu-list';
      ul.setAttribute('role', 'presentation');
      for (const row of rows) {
        const li = this.doc.createElement('li');
        li.className = 'rt-inline-menu-item';
        li.setAttribute('role', 'menuitem');
        li.tabIndex = -1;
        const left = this.doc.createElement('span');
        left.className = 'rt-reverse-lead';
        const label = this.doc.createElement('span');
        label.className = 'rt-inline-menu-label';
        label.textContent = row.label;
        left.append(lead(row), label);
        li.append(left);
        // What each choice mutes is said to screen readers and on hover, not as text in the list.
        if (row.name) {
          li.setAttribute('aria-label', row.name);
          li.title = row.name;
        }
        const run = (event: Event) => {
          event.preventDefault();
          event.stopPropagation();
          this.closeMuteChoices();
          row.run();
        };
        li.addEventListener('click', run);
        li.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') run(e);
          const step = ({ ArrowDown: 1, ArrowUp: -1 } as Record<string, number>)[e.key];
          if (step) {
            e.preventDefault();
            const all = [...ul.children] as HTMLElement[];
            all[(all.indexOf(li) + step + all.length) % all.length].focus({ preventScroll: true });
          }
        });
        ul.append(li);
      }
      list.append(ul);
      (this.doc.body || this.doc.documentElement).append(list);
      const box = menu.getBoundingClientRect(),
        vw = this.win.innerWidth || 1024,
        vh = this.win.innerHeight || 768;
      const w = list.offsetWidth || 240,
        h = list.offsetHeight || 140;
      // Where Reddit's menu stood, as a submenu replacing it.
      if (at && globalThis.RTPostMenuDOM?.placeAt) globalThis.RTPostMenuDOM.placeAt(list, at, w, h);
      else {
        list.style.left = Math.max(8, Math.min(box.right - w, vw - w - 8)) + 'px';
        list.style.top =
          (box.bottom + 4 + h <= vh - 8 ? box.bottom + 4 : Math.max(8, box.top - h - 4)) + 'px';
      }
      const outside = (event: Event) => {
        const path = event.composedPath?.() || [];
        if (path.includes(list)) return;
        // ⋯ pressed again: the list closes, and Reddit's menu does not open in its place.
        if (path.includes(menu)) globalThis.RTPostMenuDOM?.swallowPress?.(event, menu);
        this.closeMuteChoices();
      };
      const keys = (event: KeyboardEvent) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          this.closeMuteChoices();
          menu.querySelector('button')?.focus({ preventScroll: true });
        }
      };
      const gone = () => this.closeMuteChoices();
      this.doc.addEventListener('pointerdown', outside, true);
      list.addEventListener('keydown', keys);
      this.win.addEventListener('scroll', gone, { passive: true, capture: true });
      this.muteChoices = {
        list,
        undo: () => {
          this.doc.removeEventListener('pointerdown', outside, true);
          this.win.removeEventListener('scroll', gone, { capture: true });
        }
      };
      (ul.firstElementChild as HTMLElement | null)?.focus({ preventScroll: true });
    }, 0);
  },

  closeMuteChoices(this: Controller) {
    const open = this.muteChoices;
    if (!open) return;
    this.muteChoices = null;
    open.undo();
    open.list.remove();
  },

  buildMenuAction(this: Controller, key: string, labelText: string, onClick: () => void) {
    const li = this.doc.createElement('li');
    li.className = 'relative list-none mt-0';
    li.setAttribute('role', 'presentation');
    li.dataset.rtMenuAction = key;
    li.dataset.rtUi = 'mute-menu-action';
    const row = this.doc.createElement('div');
    row.className = MENU_ROW_CLS;
    row.setAttribute('role', 'menuitem');
    row.tabIndex = -1;
    const lead = this.doc.createElement('span');
    lead.className = 'flex items-center gap-xs min-w-0 shrink';
    const iconBox = this.doc.createElement('span');
    iconBox.className = 'flex shrink-0 items-center justify-center h-xl w-xl text-20 leading-4';
    iconBox.append(globalThis.RTPostMenuDOM?.glyph?.('mute') || muteIconSvg(this.doc));
    const textWrap = this.doc.createElement('span');
    textWrap.className = 'flex items-center min-w-0 shrink py-[0.375rem]';
    const span = this.doc.createElement('span');
    span.className = 'text-body-2';
    span.textContent = labelText;
    textWrap.append(span);
    lead.append(iconBox, textWrap);
    row.append(lead);
    li.append(row);
    const run = (event: Event) => {
      event.preventDefault();
      event.stopPropagation();
      globalThis.RTPostMenuDOM?.closeSubmenu?.(false);
      onClick();
    };
    row.addEventListener('click', run);
    row.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') run(e);
    });
    return li;
  },

  async quickMute(this: Controller, ruleInput: Partial<RTMuteRule>) {
    const res = await this.send({ action: 'add-rule', rule: ruleInput });
    if (!res?.ok || !res.rule) {
      this.showToast(res?.error || 'That could not be muted. Try again.');
      return false;
    }
    if (res.store) this.setStore(res.store, { scan: true });
    this.showUndoToast(res.rule, { duplicate: res.duplicate === true });
    return true;
  }
};
