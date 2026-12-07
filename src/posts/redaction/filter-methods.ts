/* Filter menus, community paging and the calendar picker of the redaction dialog. */
import type { Redaction } from '../redaction-ui';
import { env } from './env';
import { PAGES_PER_LIST, SOURCES, make, n, operationIcons, operations } from './helpers';
import type { FilterChoiceRow, FilterMenuElement, RedactionPopup, RedactionState } from './types';

export const filterMethods = {
  closeFilter(this: Redaction, restore = true) {
    const s = this.state,
      p = s?.popup;
    if (!p) return;
    s.popup = null;
    clearTimeout(p.searchTimer);
    if (p.outside) document.removeEventListener('pointerdown', p.outside, true);
    if (p.focus) document.removeEventListener('focusin', p.focus);
    if (p.place) {
      window.removeEventListener('resize', p.place);
      window.removeEventListener('scroll', p.place, true);
    }
    if (p.follow) {
      s.dialog.removeEventListener('wheel', p.follow);
      s.dialog.removeEventListener('touchmove', p.follow);
    }
    p.button.setAttribute('aria-expanded', 'false');
    if (p.name === 'date') {
      s.picker?.close(false);
      if (restore && p.button.isConnected) p.button.focus({ preventScroll: true });
      return;
    }
    // The sheet gives the focus back itself.
    if (p.sheet) {
      p.sheet.close();
      return;
    }
    p.el.remove();
    if (restore && p.button.isConnected) p.button.focus({ preventScroll: true });
  },
  attachFilter(this: Redaction, name: string, el: HTMLElement) {
    const s = this.state!,
      button = s.controls[name]!.button;
    el.hidden = false;
    el.id = 'rt-redact-filter-' + name;
    button.setAttribute('aria-controls', el.id);
    button.setAttribute('aria-expanded', 'true');
    const p: RedactionPopup = (s.popup = { name, el, button });
    p.place = () => this.positionFilter();
    p.outside = (event: Event) => {
      const path = event.composedPath();
      if (!path.includes(el) && !path.includes(button)) this.closeFilter(false);
    };
    p.focus = (event: Event) => {
      const path = event.composedPath();
      if (!path.includes(el) && !path.includes(button)) this.closeFilter(false);
    };
    document.addEventListener('pointerdown', p.outside, true);
    document.addEventListener('focusin', p.focus);
    window.addEventListener('resize', p.place);
    window.addEventListener('scroll', p.place, true);
    // The card scrolls inside Reddit's scrollbox (a shadow root), whose scroll events don't reach the page.
    p.follow = () => requestAnimationFrame(p.place!);
    s.dialog.addEventListener('wheel', p.follow, { passive: true });
    s.dialog.addEventListener('touchmove', p.follow, { passive: true });
    el.addEventListener(
      'keydown',
      (event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          this.closeFilter();
          return;
        }
        if (event.key === 'Enter' && (event.target as Element).matches('input[type=search]')) {
          this.pickTyped(event, el);
          return;
        }
        if (
          !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key) ||
          ((event.target as Element).matches('input') && !['ArrowDown', 'ArrowUp'].includes(event.key))
        )
          return;
        const rows = [...el.querySelectorAll<HTMLElement>('[role^=menuitem]:not([aria-disabled=true])')];
        if (!rows.length) return;
        event.preventDefault();
        event.stopPropagation();
        const at = rows.indexOf(document.activeElement as HTMLElement),
          next =
            event.key === 'Home'
              ? 0
              : event.key === 'End'
                ? rows.length - 1
                : at < 0
                  ? event.key === 'ArrowUp'
                    ? rows.length - 1
                    : 0
                  : (at + (event.key === 'ArrowUp' ? -1 : 1) + rows.length) % rows.length;
        for (const row of rows) row.tabIndex = -1;
        rows[next]!.tabIndex = 0;
        rows[next]!.focus({ preventScroll: true });
      },
      true
    );
    this.positionFilter();
  },
  // Enter (a phone keyboard's Go) picks the community whose name was typed.
  pickTyped(this: Redaction, event: KeyboardEvent, el: Element) {
    const term = (event.target as HTMLInputElement).value
        .trim()
        .replace(/^\/?r\//i, '')
        .toLowerCase(),
      row = [...el.querySelectorAll<HTMLElement>('[data-rt-sub-row]')].find(
        (row) => row.dataset.rtSubRow!.toLowerCase() === term
      );
    if (row) {
      event.preventDefault();
      event.stopPropagation();
      row.click();
    }
  },
  positionFilter(this: Redaction) {
    const p = this.state?.popup;
    if (!p) return;
    if (!p.button.isConnected) {
      this.closeFilter(false);
      return;
    }
    const a = p.button.getBoundingClientRect(),
      width = Math.min(256, innerWidth - 16),
      height = 240;
    const below = innerHeight - a.bottom - 12,
      above = a.top - 12,
      up = below < Math.min(height, 240) && above > below,
      available = Math.max(80, up ? above : below),
      size = Math.min(height, available);
    p.el.style.width = width + 'px';
    p.el.style.maxHeight = size + 'px';
    p.el.style.left = Math.max(8, Math.min(a.left, innerWidth - width - 8)) + 'px';
    p.el.style.top =
      (up
        ? Math.max(8, a.top - Math.min(p.el.getBoundingClientRect().height || size, size) - 4)
        : a.bottom + 4) + 'px';
  },
  loadCommunityHistory(this: Redaction, s: RedactionState) {
    if (s.historyPromise) return s.historyPromise;
    const refresh = () => {
      if (this.state === s) s.popup?.el!.rtRefresh?.();
    };
    const merge = (entries: RTSubredditCount[] | undefined) => {
      s.historyEntries ||= new Map();
      for (const entry of entries || []) {
        const name = env.X!.normalizeRules({ onlyIn: entry.key }).onlyIn[0];
        if (!name) continue;
        const old = s.historyEntries.get(name);
        s.historyEntries.set(name, {
          key: name,
          count: Math.max(old?.count || 0, Number(entry.count) || 0)
        });
      }
      refresh();
    };
    s.historyPromise = (async () => {
      const [base, settings] = await Promise.all([
        this.read(
          { action: 'community-suggestions', query: '' },
          { signal: s.controller.signal, timeout: 12000 }
        ),
        this.readSettings().catch(() => ({}) as Partial<RTSettings>)
      ]);
      if (this.state !== s) return;
      s.suggestionUsername = base.username;
      s.historyReady = true;
      s.historyFailed = Boolean(base.unavailable);
      merge(base.entries);
      const discovery = globalThis.RTDiscoveryDebug as
        | { context?: { username?: string }; subredditCounts?: () => { entries?: RTSubredditCount[] } }
        | undefined;
      if (discovery?.context?.username?.toLowerCase() === base.username?.toLowerCase())
        merge(discovery!.subredditCounts?.().entries);
      if (settings.archiveDiscovery && base.username) {
        const answers = await Promise.allSettled(
          ['post', 'comment'].map((kind) =>
            this.aggregate({ kind, author: base.username!, by: 'subreddit' })
          )
        );
        if (this.state !== s) return;
        const counts = new Map<string, number>();
        for (const answer of answers)
          if (answer.status === 'fulfilled' && answer.value?.ok)
            for (const bucket of answer.value.buckets || [])
              counts.set(bucket.key, (counts.get(bucket.key) || 0) + Number(bucket.count || 0));
        if (counts.size) s.historyFailed = false;
        merge([...counts].map(([key, count]) => ({ key, count })));
      }
    })().catch(() => {
      s.historyPromise = null;
      s.historyReady = true;
      s.historyFailed = true;
      refresh();
    });
    return s.historyPromise;
  },
  openFilter(this: Redaction, name: string) {
    const s = this.state;
    if (!s) return;
    if (s.popup?.name === name) {
      this.closeFilter();
      return;
    }
    this.closeFilter(false);
    const menu = make('div', 'rt-redact-popover') as FilterMenuElement;
    menu.setAttribute('data-rt-feed-options', '');
    menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-label', s.controls[name]!.button.getAttribute('aria-label')!);
    const phone = this.phone(),
      rows: FilterChoiceRow[] = [],
      radio = ['kinds', 'operation', 'confirmationOperation'].includes(name),
      ctx = env.F!.plainContext((kind) => env.F!.svgIcon(kind), {
        role: radio ? 'menuitemradio' : 'menuitemcheckbox'
      });
    const change = (value: string) => {
      s.controls[name]!.input.value = value;
      s.controls[name]!.input.dispatchEvent(new Event('input', { bubbles: true }));
    };
    if (radio) {
      const choices =
        name === 'kinds'
          ? [
              ['both', 'Posts and comments', 'collection'],
              ['posts', 'Posts only', 'text-post'],
              ['comments', 'Comments only', 'comment']
            ]
          : Object.keys(operations).map((value) => [value, operations[value]!, operationIcons[value]!]);
      for (const [value, label, icon] of choices) {
        const choose = () => {
          // Step 3: switch the action in place (the selection stays reviewed); the control is rebuilt, so focus the new one.
          if (name === 'confirmationOperation') {
            this.closeFilter(false);
            this.changeConfirmationOperation(value!);
            return;
          }
          change(value!);
          s.controls[name]!.caption.textContent = label!;
          this.syncControlIcon(name, icon!);
          this.closeFilter();
        };
        rows.push({ label: label!, icon: icon!, value: value!, choose });
        menu.append(
          env.F!.menuOption(ctx, {
            label: label!,
            icon: icon!,
            value: value!,
            checked: s.controls[name]!.input.value === value,
            onSelect: choose
          })
        );
      }
    } else {
      const picked = () => env.X!.normalizeRules({ onlyIn: s.controls[name]!.input.value }).onlyIn;
      const note = make('p', 'rt-redact-suggestion-status text-12 text-neutral-content-weak');
      note.setAttribute('role', 'status');
      const sync = () => {
        const counts = new Map<string, number>();
        for (const item of s.items.values())
          if (item.subreddit) counts.set(item.subreddit, (counts.get(item.subreddit) || 0) + 1);
        for (const entry of s.historyEntries?.values() || [])
          counts.set(entry.key, Math.max(counts.get(entry.key) || 0, entry.count));
        const entries: (RTSubredditCount & { matched?: boolean })[] = [...counts]
          .map(([key, count]) => ({ key, count }))
          .sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));
        for (const entry of menu.rtRemote || []) {
          const old = entries.find((e) => e.key.toLowerCase() === entry.key.toLowerCase());
          if (old) old.matched = true;
          else entries.push({ key: entry.key, count: 0, matched: true });
        }
        const term = panel.input.value.trim().replace(/^\/?r\//i, '');
        if (
          /^[a-z0-9_]{2,21}$/i.test(term) &&
          ![...counts.keys()].some((n) => n.toLowerCase() === term.toLowerCase())
        )
          counts.set(term, 0);
        if (counts.has(term) && !entries.some((e) => e.key.toLowerCase() === term.toLowerCase()))
          entries.push({ key: term, count: 0 });
        panel.render({ entries, picked: picked(), source: 'loaded' });
        note.textContent = menu.rtSearching
          ? 'Searching Reddit…'
          : !s.historyReady
            ? 'Loading your communities…'
            : s.historyFailed
              ? 'Activity suggestions unavailable. Search Reddit or enter a name.'
              : '';
        note.hidden = !note.textContent;
        s.controls[name]!.caption.textContent = picked().length
          ? picked().length === 1
            ? env.F!.subLabel(picked()[0]!)
            : n(picked().length) + ' communities'
          : name === 'onlyIn'
            ? 'All communities'
            : 'None excluded';
        const row = panel.list.querySelector<HTMLElement>('[role^=menuitem]');
        if (row) row.tabIndex = 0;
      };
      const panel = env.F!.subredditPanel({
        ctx,
        nativeHeader: true,
        clearLabel: name === 'neverIn' ? 'None excluded' : 'All communities',
        onClear: () => {
          change('');
          sync();
        },
        onToggle: (key) => {
          const next = picked(),
            at = next.findIndex((n) => n.toLowerCase() === key.toLowerCase());
          if (at >= 0) next.splice(at, 1);
          else next.push(key);
          change(next.join(','));
          sync();
          if (!phone) panel.input.focus({ preventScroll: true });
        }
      });
      panel.input.placeholder = 'Search or enter r/name';
      panel.input.title = 'Search communities or enter an exact r/name';
      panel.input.maxLength = 50;
      panel.input.addEventListener('input', () => {
        const p = s.popup;
        if (p?.el !== menu) return;
        clearTimeout(p.searchTimer);
        const query = panel.input.value.trim().replace(/^\/?r\//i, '');
        const generation = (p.queryGeneration = (p.queryGeneration || 0) + 1);
        menu.rtRemote = [];
        menu.rtSearching = query.length >= 2;
        sync();
        if (query.length < 2) return;
        p.searchTimer = setTimeout(async () => {
          try {
            const result = await this.read(
              { action: 'community-suggestions', query },
              { signal: s.controller.signal, timeout: 10000 }
            );
            if (this.state !== s || s.popup !== p || p.queryGeneration !== generation) return;
            menu.rtRemote = result.entries || [];
          } catch {
          } finally {
            if (this.state === s && s.popup === p && p.queryGeneration === generation) {
              menu.rtSearching = false;
              sync();
              this.positionFilter();
            }
          }
        }, 250);
      });
      menu.append(panel.el, note);
      sync();
      menu.rtCommunityPanel = panel;
      menu.rtNote = note;
      menu.rtRefresh = sync;
    }
    if (phone) {
      this.openSheet(name, menu, rows);
      if (menu.rtCommunityPanel) this.loadCommunityHistory(s);
      return;
    }
    s.dialog.append(menu);
    this.attachFilter(name, menu);
    const focus =
      menu.rtCommunityPanel?.input ||
      menu.querySelector<HTMLElement>('[aria-checked=true]') ||
      menu.querySelector<HTMLElement>('[role^=menuitem]');
    if (focus) {
      focus.tabIndex = 0;
      focus.focus({ preventScroll: true });
    }
    if (menu.rtCommunityPanel) this.loadCommunityHistory(s);
  },
  // Phones: the pull-up sheet the rest of the extension uses, in place of a menu beside the control.
  phone(this: Redaction) {
    return Boolean(globalThis.RTFeedSheet && globalThis.matchMedia?.('(max-width: 767.98px)')?.matches);
  },
  openSheet(this: Redaction, name: string, menu: FilterMenuElement, rows: FilterChoiceRow[]) {
    const s = this.state!,
      button = s.controls[name]!.button,
      p: RedactionPopup = (s.popup = { name, el: menu, button }),
      panel = menu.rtCommunityPanel;
    button.setAttribute('aria-expanded', 'true');
    p.sheet = globalThis.RTFeedSheet!.open({
      title: button.getAttribute('aria-label')!,
      modal: true,
      returnFocus: button,
      className: panel ? 'rt-redact-sheet-tall' : '',
      build: (body, ui) => {
        if (!panel) {
          for (const row of rows)
            ui.row({
              label: row.label,
              icon: env.F!.svgIcon(row.icon, 20),
              selected: s.controls[name]!.input.value === row.value,
              onSelect: row.choose
            });
          return;
        }
        // Several can be picked, so the sheet stays until Done; every choice is applied as it is made.
        const done = make('button', 'rt-fsheet-done', 'Done');
        done.type = 'button';
        done.addEventListener('click', () => this.closeFilter());
        panel.input.addEventListener('keydown', (event) => {
          if (event.key === 'Enter') this.pickTyped(event, panel.el);
        });
        panel.el.setAttribute('data-rt-feed-options', ''); // The menu's own row styles; the menu element stays behind.
        ui.lend(panel.el, () => {});
        body.append(menu.rtNote!, done);
      },
      onClose: () => {
        button.setAttribute('aria-expanded', 'false');
        clearTimeout(p.searchTimer);
        if (s.popup === p) s.popup = null;
      }
    });
  },
  openCalendar(this: Redaction) {
    const state = this.state,
      Picker = globalThis.RCSDatePicker;
    if (!state || !Picker) return;
    if (state.picker?.open) {
      this.closeFilter();
      return;
    }
    this.closeFilter(false);
    const picker = (state.picker ||= Picker.hosted({
      label: 'Filter your posts and comments by date',
      anchor: () => state.dateButton,
      toggles: true,
      parent: () => state.dialog,
      onChange: (bounds) => {
        state.from.value = bounds!.from || '';
        state.to.value = bounds!.to || '';
        state.controls.date.caption.textContent = picker.applied.start ? picker.summary() : 'Any date';
        state.from.dispatchEvent(new Event('input', { bubbles: true }));
      },
      onClose: () => {
        state.dateButton.setAttribute('aria-expanded', 'false');
        if (state.popup?.name === 'date') state.popup = null;
      }
    }));
    state.popup = { name: 'date', el: picker.host!, button: state.dateButton };
    state.dateButton.setAttribute('aria-expanded', 'true');
    picker.show();
  },
  rules(this: Redaction) {
    const state = this.state!;
    return env.X!.normalizeRules(Object.fromEntries(new FormData(state.form).entries()));
  }
};
