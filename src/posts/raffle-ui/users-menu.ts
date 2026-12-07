import type { Entry, SuggestedPerson, ThreadPage, UsersPopup } from '../raffle-ui-types';
import { nameOK } from './constants';
import type { Raffle } from './controller';
import { env } from './env';
import { make, n, safePicture } from './helpers';

export const usersMenuMethods = {
  // Commenters to suggest for Exclude users: from the comments already read, else from the thread read.
  commenters(this: Raffle) {
    const state = this.dialog!,
      rules = this.rules(),
      author = String(state.post.author || '').toLowerCase(),
      people = new Map<string, SuggestedPerson>();
    const source = state.entries.size
      ? [...state.entries.values()]
      : [...this.pageCommenters(), ...(state.suggestEntries || [])];
    for (const entry of source) {
      const name = entry?.author;
      if (
        !nameOK.test(name || '') ||
        name === 'AutoModerator' ||
        (rules.excludeAuthor && name!.toLowerCase() === author)
      )
        continue;
      const key = name!.toLowerCase(),
        seen = people.get(key);
      if (seen) {
        seen.count++;
        if (!seen.avatar && entry.avatar) seen.avatar = entry.avatar;
      } else people.set(key, { author: name!, avatar: entry.avatar || '', count: 1 });
    }
    for (const person of people.values())
      if (!person.avatar) person.avatar = state.pictures?.get(person.author.toLowerCase()) || '';
    return [...people.values()];
  },
  /* Pictures for commenters the page hasn't drawn (rows the comments partial gave no picture): looked up only for rows that are shown,
     with the extension's cached avatar read, at most 60 per dialog and kept for the dialog. */
  loadPicture(this: Raffle, name: string) {
    const state = this.dialog,
      key = name!.toLowerCase();
    if (!state) return;
    state.pictures ||= new Map();
    state.picturePending ||= new Set();
    if (
      state.pictures.has(key) ||
      state.picturePending.has(key) ||
      state.picturePending.size + state.pictures.size >= 60
    )
      return;
    state.picturePending.add(key);
    this.read({ action: 'user-avatar', username: name }, { signal: state.controller.signal, timeout: 10000 })
      .then(
        (result) => safePicture(result?.avatar),
        () => ''
      )
      .then((url) => {
        if (this.dialog !== state) return;
        state.picturePending!.delete(key);
        state.pictures!.set(key, url);
        if (!url) return;
        for (const img of state.dialog.querySelectorAll<HTMLImageElement>(
          '[data-rt-avatar-for="' + CSS.escape(name) + '"] img'
        ))
          img.src = url;
      });
  },
  // Commenters Reddit has already drawn on this page for this post (no request): top-level ones unless replies count.
  pageCommenters(this: Raffle) {
    const state = this.dialog!,
      topLevelOnly = state.form.elements.topLevelOnly.checked,
      out = [];
    for (const el of document.querySelectorAll('shreddit-comment[author]')) {
      const post = String(el.getAttribute('postid') || '')
        .replace(/^t3_/i, '')
        .toLowerCase();
      if (post && post !== state.post.id) continue;
      if (topLevelOnly && Number(el.getAttribute('depth') || 0) !== 0) continue;
      out.push({ author: el.getAttribute('author'), avatar: safePicture(el.getAttribute('avatar')) });
    }
    return out;
  },
  async loadCommenters(this: Raffle) {
    const state = this.dialog;
    if (!state || state.entries.size || state.suggestEntries || state.suggestLoading) return;
    state.suggestLoading = true;
    state.suggestFailed = false;
    state.popup?.render?.();
    try {
      let thread: ThreadPage;
      try {
        thread = await this.thread(state.form.elements.topLevelOnly.checked);
      } catch (error) {
        if (
          this.dialog === state &&
          /\bHTTP (?:403|410)\b/i.test((error as Error | undefined)?.message || '') &&
          state.post.subreddit
        ) {
          thread = await this.read(
            { action: 'raffle-tree', postId: state.post.id, subreddit: state.post.subreddit, loader: null },
            { signal: state.controller.signal, timeout: 45000 }
          );
        } else throw error;
      }
      if (this.dialog !== state) return;
      state.suggestEntries = (thread.entries || [])
        .map((raw) => env.R.entry(raw, { postId: state.post.id }))
        .filter(Boolean) as Entry[];
    } catch {
      if (this.dialog === state) state.suggestFailed = true;
    } finally {
      if (this.dialog === state) {
        state.suggestLoading = false;
        state.popup?.render?.();
      }
    }
  },
  syncUsersCaption(this: Raffle) {
    const state = this.dialog!,
      names = String(state.form.elements.excludeUsers.value || '')
        .split(/\s+/)
        .filter(Boolean);
    state.usersCaption.textContent = !names.length
      ? 'No one excluded'
      : names.length === 1
        ? 'u/' + names[0]
        : n(names.length) + ' users';
    if (names.length) state.usersControl.title = names.map((name) => 'u/' + name).join(', ');
    else state.usersControl.removeAttribute('title');
  },
  /* Exclude users menu, built like the redaction dialog's community menus (same popover, search field and rows):
     picked names first, then the post's commenters; an exact username can be added from the search field. */
  openUsers(this: Raffle) {
    const state = this.dialog;
    if (!state) return;
    if (state.popup) {
      this.closeUsers();
      return;
    }
    const button = state.usersControl,
      input = state.form.elements.excludeUsers;
    const menu = make('div', 'rt-redact-popover rt-raffle-users');
    menu.dataset.rtRaffleUsers = '';
    menu.setAttribute('data-rt-feed-options', '');
    menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-label', 'Exclude users');
    menu.id = 'rt-raffle-users';
    const ctx = env.F.plainContext((kind) => env.F.svgIcon(kind), { role: 'menuitemcheckbox' });
    const head = make('div', 'rt-sub-head'),
      field = make('div', 'rt-filter-field'),
      search = make('input', 'rt-filter-search'),
      clear = make('button', 'rt-filter-search-clear');
    search.type = 'search';
    search.placeholder = 'Search or enter u/name';
    search.autocomplete = 'off';
    search.maxLength = 24;
    search.setAttribute('aria-label', 'Search commenters or enter a username');
    clear.type = 'button';
    clear.hidden = true;
    clear.setAttribute('aria-label', 'Clear user search');
    clear.append(env.F.svgIcon('close', 14)!);
    field.append(env.F.svgIcon('search', 18)!, search, clear);
    head.append(field);
    const list = make('div', 'rt-sub-list');
    list.setAttribute('role', 'group');
    list.setAttribute('aria-label', 'Commenters');
    const note = make('p', 'rt-redact-suggestion-status text-12 text-neutral-content-weak');
    note.setAttribute('role', 'status');
    menu.append(head, list, note);
    const picked = () =>
      String(input.value || '')
        .split(/\s+/)
        .filter(Boolean);
    const term = () => search.value.trim().replace(/^\/?u\//i, '');
    const toggle = (name: string) => {
      const names = picked(),
        at = names.findIndex((v) => v.toLowerCase() === name!.toLowerCase());
      if (at >= 0) names.splice(at, 1);
      else names.push(name);
      input.value = names.join(' ');
      input.dispatchEvent(new Event('input', { bubbles: true }));
      this.syncUsersCaption();
      render();
      search.focus({ preventScroll: true });
    };
    const render = () => {
      const people = this.commenters(),
        byKey = new Map(people.map((p) => [p.author.toLowerCase(), p])),
        chosen = picked(),
        chosenKeys = new Set(chosen.map((v) => v.toLowerCase())),
        q = term(),
        ql = q.toLowerCase();
      const rows: SuggestedPerson[] = chosen.map(
        (name) => byKey.get(name!.toLowerCase()) || { author: name!, avatar: '', count: 0 }
      );
      if (nameOK.test(q) && !chosenKeys.has(ql) && !byKey.has(ql))
        rows.push({ author: q, avatar: '', count: 0, typed: true });
      rows.push(
        ...people.filter(
          (p) => !chosenKeys.has(p.author.toLowerCase()) && (!ql || p.author.toLowerCase().includes(ql))
        )
      );
      clear.hidden = !search.value;
      const keep = list.scrollTop;
      list.replaceChildren();
      popup.watch?.disconnect();
      // Rows without a picture ask for one as they come into view (the first rows at once where that can't be watched).
      popup.watch =
        typeof IntersectionObserver === 'function'
          ? new IntersectionObserver(
              (seen) => {
                for (const item of seen)
                  if (item.isIntersecting) {
                    popup.watch!.unobserve(item.target);
                    this.loadPicture((item.target as HTMLElement).dataset.rtUserRow!);
                  }
              },
              { root: list, rootMargin: '40px' }
            )
          : null;
      let shown = 0;
      for (const person of rows.slice(0, 200)) {
        const avatar = this.avatarEl(person, 24);
        avatar.classList.add('rt-sub-icon-box');
        const row = env.F.menuOption(ctx, {
          label: 'u/' + person.author,
          icon: avatar,
          checked: chosenKeys.has(person.author.toLowerCase()),
          value: person.author,
          tail: person.typed ? 'Add' : person.count > 1 ? n(person.count) : '',
          slot: true,
          onSelect: () => toggle(person.author)
        });
        row.dataset.rtUserRow = person.author;
        if (person.count > 1) row.title = n(person.count) + ' comments';
        list.append(row);
        if (!person.avatar) {
          if (popup.watch) popup.watch.observe(row);
          else if (shown < 8) this.loadPicture(person.author);
        }
        shown++;
      }
      if (!rows.length)
        list.append(
          make(
            'div',
            'rt-sub-empty',
            ql ? 'No commenters match. Enter a full username to add it.' : 'No commenters to suggest yet'
          )
        );
      list.scrollTop = keep;
      const first = list.querySelector<HTMLElement>('[role^=menuitem]');
      if (first) first.tabIndex = 0;
      note.textContent = state.suggestLoading
        ? rows.length
          ? 'Loading more commenters…'
          : 'Loading commenters…'
        : state.suggestFailed
          ? 'Couldn’t load commenters. Enter a username.'
          : '';
      note.hidden = !note.textContent;
      this.placeUsers();
    };
    search.addEventListener('input', () => {
      list.scrollTop = 0;
      render();
    });
    clear.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      search.value = '';
      render();
      search.focus({ preventScroll: true });
    });
    menu.addEventListener(
      'keydown',
      (event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          this.closeUsers();
          return;
        }
        if (event.key === 'Enter' && event.target === search) {
          event.preventDefault();
          event.stopPropagation();
          const q = term().toLowerCase(),
            row = [...list.querySelectorAll<HTMLElement>('[data-rt-user-row]')].find(
              (r) => r.dataset.rtUserRow!.toLowerCase() === q
            );
          if (row) row.click();
          return;
        }
        if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return;
        const rows = [...list.querySelectorAll<HTMLElement>('[role^=menuitem]')];
        if (!rows.length) return;
        event.preventDefault();
        event.stopPropagation();
        const at = rows.indexOf(document.activeElement as HTMLElement),
          next =
            at < 0
              ? event.key === 'ArrowUp'
                ? rows.length - 1
                : 0
              : (at + (event.key === 'ArrowUp' ? -1 : 1) + rows.length) % rows.length;
        for (const r of rows) r.tabIndex = -1;
        rows[next].tabIndex = 0;
        rows[next].focus({ preventScroll: true });
      },
      true
    );
    const popup: UsersPopup = (state.popup = {
      name: 'excludeUsers',
      el: menu,
      button,
      render,
      watch: null
    });
    popup.place = () => this.placeUsers();
    popup.outside = (event) => {
      const path = event.composedPath();
      if (!path.includes(menu) && !path.includes(button)) this.closeUsers(false);
    };
    // Reddit's scrollbox scrolls inside the card's shadow root, where scroll events don't reach the page: follow wheel and touch too.
    popup.follow = () => {
      popup.frame ||= requestAnimationFrame(() => {
        popup.frame = 0;
        popup.place!();
      });
    };
    document.addEventListener('pointerdown', popup.outside, true);
    window.addEventListener('resize', popup.follow);
    window.addEventListener('scroll', popup.follow, true);
    state.dialog.addEventListener('wheel', popup.follow, { passive: true });
    state.dialog.addEventListener('touchmove', popup.follow, { passive: true });
    state.dialog.append(menu);
    button.setAttribute('aria-controls', menu.id);
    button.setAttribute('aria-expanded', 'true');
    render();
    search.focus({ preventScroll: true });
    this.loadCommenters();
  },
  placeUsers(this: Raffle) {
    const p = this.dialog?.popup;
    if (!p) return;
    if (!p.button.isConnected) {
      this.closeUsers(false);
      return;
    }
    const a = p.button.getBoundingClientRect(),
      width = Math.min(256, innerWidth - 16),
      below = innerHeight - a.bottom - 12,
      above = a.top - 12,
      up = below < 200 && above > below,
      size = Math.min(260, Math.max(120, up ? above : below));
    p.el.style.width = width + 'px';
    p.el.style.maxHeight = size + 'px';
    p.el.style.left = Math.max(8, Math.min(a.left, innerWidth - width - 8)) + 'px';
    p.el.style.top =
      (up
        ? Math.max(8, a.top - Math.min(p.el.getBoundingClientRect().height || size, size) - 4)
        : a.bottom + 4) + 'px';
  },
  closeUsers(this: Raffle, restore = true) {
    const state = this.dialog,
      p = state?.popup;
    if (!p) return;
    state!.popup = null;
    document.removeEventListener('pointerdown', p.outside!, true);
    window.removeEventListener('resize', p.follow!);
    window.removeEventListener('scroll', p.follow!, true);
    state.dialog.removeEventListener('wheel', p.follow!);
    state.dialog.removeEventListener('touchmove', p.follow!);
    if (p.frame) cancelAnimationFrame(p.frame);
    p.frame = 0;
    p.watch?.disconnect();
    p.button.setAttribute('aria-expanded', 'false');
    p.el.remove();
    if (restore && p.button.isConnected) p.button.focus({ preventScroll: true });
  }
};
