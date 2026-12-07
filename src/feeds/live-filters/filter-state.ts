import type { Controller } from './controller';
import type { CommunityCount, CommunityState, FlairPaint, FlairPanelOptions, PanelParts } from './types';
import {
  flairKey,
  flairPaint,
  flairPill,
  hideParam,
  make,
  mediaTypes,
  nsfwGlyph,
  scopedElements,
  subList,
  subParam
} from './helpers';
import { fold, route, scopeKey } from '../feed-routes';
import { cardCommunity, cardFlair } from '../feed-card-facts';
import { feedFlair, nsfwParam, searchParts, withFlair, withNsfw } from '../feed-url-filters';
import { env } from './env';

export const filterStateMethods = {
  hasCommunities(this: Controller): boolean {
    return Boolean(this.feed && (this.scope?.global || this.scope?.owner));
  },

  communityState(this: Controller): CommunityState {
    if (!this.hasCommunities()) return { mode: 'show', names: [] };
    const show = subList(this.url!.searchParams.get(subParam)),
      hide = subList(this.url!.searchParams.get(hideParam));
    if (show.length) return { mode: 'show', names: show };
    if (hide.length) return { mode: 'hide', names: hide };
    return { mode: this.communityMode || 'show', names: [] };
  },

  communitySummary(this: Controller): string {
    const { mode, names } = this.communityState();
    if (!names.length) return '';
    const text = names.length === 1 ? 'r/' + names[0] : names.length + ' communities';
    return mode === 'hide' ? 'Hiding ' + text : text;
  },

  applyCommunities(this: Controller, mode: CommunityState['mode'], names: string[]): void {
    this.communityMode = mode;
    const url = new URL(location.href);
    url.searchParams.delete(subParam);
    url.searchParams.delete(hideParam);
    if (names.length) url.searchParams.set(mode === 'hide' ? hideParam : subParam, names.join(','));
    this.replaceLocalUrl(url);
  },

  toggleCommunity(this: Controller, name: string): void {
    const { mode, names } = this.communityState();
    const has = names.some((value) => fold(value) === fold(name));
    this.applyCommunities(
      mode,
      has ? names.filter((value) => fold(value) !== fold(name)) : [...names, name].slice(0, 20)
    );
  },

  seenCommunities(this: Controller): CommunityCount[] {
    const counts = new Map();
    // Parked and released cards are out of the document but still part of this feed.
    const parked = [...this.parked].map(([, entry]) => entry.card).filter(Boolean);
    for (const card of [...(this.feed?.querySelectorAll('shreddit-post') || []), ...parked]) {
      const name = cardCommunity(card);
      if (!/^(?:u_)?[a-z0-9_-]{2,21}$/i.test(name)) continue;
      const key = fold(name),
        entry = counts.get(key) || { name, count: 0 };
      entry.count++;
      counts.set(key, entry);
    }
    for (const [key, released] of this.releasedCommunities) {
      const entry = counts.get(key) || { name: released.name, count: 0 };
      entry.count += released.count;
      counts.set(key, entry);
    }
    for (const name of this.communityState().names)
      if (!counts.has(fold(name))) counts.set(fold(name), { name, count: 0 });
    return [...counts.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  },

  communityPanel(this: Controller, { onBack = null }: { onBack?: (() => void) | null } = {}): PanelParts {
    const panel = make('div', 'rt-sub-panel');
    panel.dataset.rtUi = 'community-panel';
    if (onBack) panel.append(env.filters.submenuHeader('Community', onBack).head);
    const head = make('div', 'rt-sub-head');
    const field = make('div', 'rt-filter-field');
    const search = make('input', 'rt-filter-search');
    search.type = 'search';
    search.placeholder = 'Search communities';
    search.autocomplete = 'off';
    search.setAttribute('aria-label', 'Search communities');
    field.append(env.filters.svgIcon('search', 16)!, search);
    head.append(field);
    const list = make('div', 'rt-sub-list');
    list.dataset.rtSubList = 'true';
    list.setAttribute('role', 'group');
    list.setAttribute('aria-label', 'Communities');
    panel.append(head, list);
    const radio = env.filters.plainContext((name) => env.filters.svgIcon(name, 16)!, {
      role: 'menuitemradio'
    });
    const toggle = env.filters.plainContext((name) => env.filters.svgIcon(name, 16)!, {
      role: 'menuitemcheckbox'
    });
    const render = () => {
      const term = search.value.trim().replace(/^r\//i, ''),
        wanted = fold(term);
      const { mode, names } = this.communityState(),
        picked = new Set(names.map(fold));
      list.replaceChildren();
      list.append(
        env.filters.menuOption(radio, {
          label: 'Show only selected',
          icon: 'show',
          checked: mode === 'show',
          slot: true,
          value: 'show',
          onSelect: () => {
            this.applyCommunities('show', names);
            render();
          }
        })
      );
      list.append(
        env.filters.menuOption(radio, {
          label: 'Hide selected',
          icon: 'close',
          checked: mode === 'hide',
          slot: true,
          value: 'hide',
          onSelect: () => {
            this.applyCommunities('hide', names);
            render();
          }
        })
      );
      list.append(
        env.filters.menuOption(radio, {
          label: 'All communities',
          icon: 'community',
          checked: !names.length,
          slot: true,
          value: 'all',
          onSelect: () => {
            this.applyCommunities(mode, []);
            render();
          }
        })
      );
      const seen = this.seenCommunities();
      for (const { name, count } of seen) {
        if (wanted && !fold(name).includes(wanted)) continue;
        const row = env.filters.menuOption(toggle, {
          label: 'r/' + name,
          icon: env.filters.communityIcon?.(name, 16) || 'community',
          checked: picked.has(fold(name)),
          tail: count ? String(count) : '',
          slot: true,
          value: 'r/' + name,
          onSelect: () => {
            this.toggleCommunity(name);
            render();
          }
        });
        row.dataset.rtCommunityRow = name;
        list.append(row);
      }
      if (term && /^[a-z0-9_]{2,21}$/i.test(term) && !seen.some((entry) => fold(entry.name) === wanted)) {
        list.append(
          env.filters.menuOption(toggle, {
            label: 'Use r/' + term,
            icon: 'search',
            slot: true,
            value: 'custom',
            onSelect: () => {
              search.value = '';
              this.toggleCommunity(term);
              render();
            }
          })
        );
      }
    };
    search.addEventListener('input', render);
    search.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') event.stopPropagation();
    });
    render();
    return { panel, list, search, render };
  },

  isMedia(this: Controller): boolean {
    return !this.feed && this.url!.searchParams.get('type') === 'media';
  },

  selectedTypes(this: Controller): string[] {
    const types = env.filters.parse(this.url!.search).types;
    if (this.feed) return types;
    return this.isMedia() ? types.filter((type) => mediaTypes.has(type)) : [];
  },

  typeLabel(this: Controller): string | undefined {
    const types = this.selectedTypes();
    if (types.length > 1) return types.length + ' types';
    return this.feed ? env.filters.typeLabels[types[0]] : mediaTypes.get(types[0]);
  },

  activeFlair(this: Controller): string {
    if (this.scope?.global) return '';
    return this.feed ? feedFlair(this.url!) : searchParts(this.url!).flair;
  },

  activeNsfw(this: Controller): boolean {
    if (this.scope?.global) return false;
    return this.feed ? this.url!.searchParams.get(nsfwParam) === '1' : searchParts(this.url!).nsfw;
  },

  flairStyle(this: Controller, label: string): FlairPaint | null | undefined {
    return this.flairs.get(scopeKey(this.scope))?.get(label);
  },

  flairSummary(this: Controller): string | HTMLElement {
    const label = this.activeFlair(),
      paint = this.flairStyle(label),
      nsfw = this.activeNsfw();
    if (!paint && !nsfw) return label;
    const summary = make('span', 'rt-community-flair-summary');
    if (label) summary.append(paint ? flairPill(label, paint) : label);
    if (nsfw) {
      const tag = make('span', 'rt-community-nsfw-tag', 'NSFW');
      tag.prepend(env.filters.svgIcon(nsfwGlyph, 12)!);
      summary.append(tag);
    }
    return summary;
  },

  toggleType(this: Controller, type: string): void {
    const current = this.selectedTypes();
    this.applyTypes(current.includes(type) ? current.filter((value) => value !== type) : [...current, type]);
  },

  collectFlairs(this: Controller, roots?: Iterable<Element>): void {
    if (this.scope?.global) return;
    const key = scopeKey(this.scope);
    const labels = new Map(this.flairs.get(key)),
      seen = new Set();
    const remember = (value: string | null | undefined, paint: FlairPaint | null) => {
      if (!value || seen.has(value) || (!labels.has(value) && labels.size >= 40)) return;
      if (paint || !labels.has(value)) labels.set(value, paint);
      if (paint) seen.add(value);
    };
    const links = [...scopedElements(document, 'a[href*="flair_name"]', roots)] as HTMLAnchorElement[];
    // Prefer the community's flair directory when it supplies a label also on individual posts.
    // The booleans subtract by coercion, as the original comparator did.
    links.sort(
      (a, b) =>
        (Boolean(a.closest('shreddit-post')) as unknown as number) -
        (Boolean(b.closest('shreddit-post')) as unknown as number)
    );
    for (const link of links) {
      const url = new URL(link.href);
      if (url.origin !== location.origin || scopeKey(route(url)) !== key) continue;
      remember(feedFlair(url), flairPaint(link.querySelector('.flair-content,span[style]') || link));
    }
    if (this.feed)
      for (const node of scopedElements(this.feed, 'shreddit-post [slot="post-flair"]', roots)) {
        const content = node.querySelector('.flair-content');
        const link = node.querySelector('a[href*="flair_name"]');
        remember(cardFlair(node), flairPaint(content || link?.querySelector('span[style]')));
      }
    if (JSON.stringify([...labels]) === JSON.stringify([...(this.flairs.get(key) || [])])) return;
    this.flairs.delete(key);
    this.flairs.set(key, labels);
    while (this.flairs.size > 8) this.flairs.delete(this.flairs.keys().next().value!);
    try {
      sessionStorage.setItem(
        flairKey,
        JSON.stringify([...this.flairs].map(([name, entries]) => [name, [...entries]]))
      );
    } catch {}
  },

  clearFilters(this: Controller): void {
    const url = new URL(location.href);
    for (const key of ['rt_type', subParam, hideParam, nsfwParam]) url.searchParams.delete(key);
    if (this.feed && this.scope?.owner) url.searchParams.delete('f');
    const awaiting = this.awaitingOption();
    if (awaiting?.active) awaiting.toggle();
    if (this.feed) this.replaceLocalUrl(url);
    else if (url.href !== location.href) this.go(url);
  },

  applyTypes(this: Controller, types: string[]): void {
    const url = new URL(location.href);
    if (types.length) url.searchParams.set('rt_type', types.join(','));
    else url.searchParams.delete('rt_type');
    this.replaceLocalUrl(url);
  },

  applyNsfw(this: Controller, enabled: boolean): void {
    const url = withNsfw(this.url!, enabled);
    if (this.feed) this.replaceLocalUrl(url);
    else {
      this.go(url);
      this.panel?.close();
    }
  },

  applyFlair(this: Controller, label: string): void {
    const url = withFlair(this.url!, label);
    if (this.feed && this.scope!.owner) this.replaceLocalUrl(url);
    else this.go(url);
  },

  flairPanel(this: Controller, { active, onBack = null, onChoose }: FlairPanelOptions): PanelParts {
    const panel = make('div', 'rt-sub-panel');
    panel.dataset.rtUi = 'flair-panel';
    if (onBack) panel.append(env.filters.submenuHeader('Flair', onBack).head);
    const head = make('div', 'rt-sub-head');
    const field = make('div', 'rt-filter-field');
    const search = make('input', 'rt-filter-search');
    search.type = 'search';
    search.placeholder = 'Search flairs';
    search.setAttribute('aria-label', 'Search flairs');
    search.autocomplete = 'off';
    const clear = make('button', 'rt-filter-search-clear');
    clear.type = 'button';
    clear.setAttribute('aria-label', 'Clear flair search');
    clear.hidden = true;
    clear.append(env.filters.svgIcon('close', 14)!);
    field.append(env.filters.svgIcon('search', 16)!, search, clear);
    head.append(field);
    const list = make('div', 'rt-sub-list');
    list.dataset.rtSubList = 'true';
    list.setAttribute('role', 'group');
    list.setAttribute('aria-label', 'Flairs');
    panel.append(head, list);
    const ctx = env.filters.plainContext((name) => env.filters.svgIcon(name, 16)!, { role: 'menuitemradio' });
    const toggle = env.filters.plainContext((name) => env.filters.svgIcon(name, 16)!, {
      role: 'menuitemcheckbox'
    });
    const labels = new Map<string, FlairPaint | null>(this.flairs.get(scopeKey(this.scope)));
    if (active && !labels.has(active)) labels.set(active, null);
    const choices = [...labels.keys()].sort((a, b) => a.localeCompare(b));
    const render = () => {
      const term = search.value.trim();
      const wanted = fold(term);
      clear.hidden = !term;
      list.replaceChildren();
      const add = (
        label: string,
        selected: boolean,
        icon: string | false,
        value: string,
        onSelect: () => void
      ) => {
        const row = env.filters.menuOption(ctx, {
          label,
          icon,
          checked: selected,
          value,
          slot: true,
          onSelect
        });
        row.dataset.rtUi = 'filter-option';
        row.dataset.rtFlairRow = label;
        list.append(row);
        return row;
      };
      add('All flairs', !active, 'show', 'all', () => onChoose(''));
      if (!wanted || 'nsfw'.includes(wanted))
        list.append(
          env.filters.menuOption(toggle, {
            label: 'NSFW',
            icon: nsfwGlyph,
            checked: this.activeNsfw(),
            slot: true,
            onSelect: () => {
              this.applyNsfw(!this.activeNsfw());
              if (this.feed) render();
            }
          })
        );
      for (const label of choices) {
        if (wanted && !fold(label).includes(wanted)) continue;
        const paint = labels.get(label);
        const row = add(label, label === active, paint ? false : 'tag', label, () => onChoose(label));
        if (paint) row.querySelector('.rt-menu-caption')!.replaceChildren(flairPill(label, paint));
      }
      if (term && !choices.some((label) => fold(label) === wanted)) {
        add('Use “' + term + '”', false, 'search', 'custom', () => onChoose(term));
      }
      if (!list.querySelector('[data-rt-flair-row]:not([data-rt-option="all"])') && !term) {
        list.append(
          make(
            'div',
            'rt-sub-empty text-12 text-neutral-content-weak',
            'No flairs seen yet. Search for the exact flair name to apply it.'
          )
        );
      }
    };
    search.addEventListener('input', render);
    search.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') event.stopPropagation();
    });
    clear.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      search.value = '';
      render();
      search.focus({ preventScroll: true });
    });
    render();
    return { panel, list, search, render };
  }
};
