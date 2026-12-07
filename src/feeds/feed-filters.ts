/* Shared feed filters (date, post type, subreddit, extra sort) for profile and subreddit archive feeds.
   Pure state, URL sync, predicate, and menu/chip builders; no page logic lives here. */
import { communityIcon, loadIcon, maxSubreddits, subLabel, subName } from './feed-filters/communities';
import { appliedPills, appliedRow, fitRail, openRailList, releaseRail } from './feed-filters/filter-rail';
import { iconPaths, svgIcon } from './feed-filters/glyphs';
import {
  markChecked,
  menuOption,
  plainContext,
  sectionLabel,
  submenuHeader,
  subredditPanel
} from './feed-filters/menu';
import { createPagerPacer, keepFeedStart, pastFeedStart, toFeedStart } from './feed-filters/paging';
import { parsedElement, pill } from './feed-filters/pills';

(() => {
  'use strict';
  const params = { date: 'rt_date', types: 'rt_type', subreddits: 'rt_sub', sort: 'rt_sort' };
  type DayRange = Extract<RTFeedFilterDate, { from: string }>;
  interface Preset {
    id: string;
    label: string;
    seconds: number;
  }
  // Post types, grouped in the menu's sections. Icons are Reddit's own (see iconPaths); GIF is a text tag.
  const typeDefs = Object.freeze([
    { id: 'text', label: 'Text', icon: 'text-post', section: 'Text' },
    { id: 'textmedia', label: 'Text with media', icon: 'collection', section: 'Text' },
    { id: 'poll', label: 'Polls', icon: 'list-bulleted', section: 'Text' },
    { id: 'image', label: 'Images', icon: 'image', section: 'Media' },
    { id: 'gif', label: 'GIFs', icon: 'gif', section: 'Media' },
    { id: 'video', label: 'Videos', icon: 'video', section: 'Media' },
    { id: 'gallery', label: 'Galleries', icon: 'gallery', section: 'Media' },
    { id: 'link', label: 'Links', icon: 'link', section: 'Links' },
    { id: 'embed', label: 'Embedded media', icon: 'browser', section: 'Links' },
    { id: 'crosspost', label: 'Crossposts', icon: 'rotate', section: 'Links' }
  ]);
  const types: readonly string[] = Object.freeze(typeDefs.map((t) => t.id));
  const typeLabels: Readonly<Record<string, string>> = Object.freeze(
    Object.fromEntries(typeDefs.map((t) => [t.id, t.label]))
  );
  const typeIcons: Readonly<Record<string, string>> = Object.freeze(
    Object.fromEntries(typeDefs.map((t) => [t.id, t.icon]))
  );
  const typeSections = Object.freeze(
    ['Text', 'Media', 'Links'].map((label) =>
      Object.freeze({
        label,
        types: Object.freeze(typeDefs.filter((t) => t.section === label).map((t) => t.id))
      })
    )
  );
  const hourPreset: Preset = Object.freeze({ id: 'hour', label: 'Past hour', seconds: 3600 });
  const presets: readonly Preset[] = Object.freeze([
    Object.freeze({ id: '24h', label: 'Past 24 hours', seconds: 86400 }),
    Object.freeze({ id: 'week', label: 'Past week', seconds: 604800 }),
    Object.freeze({ id: 'month', label: 'Past month', seconds: 2592000 }),
    Object.freeze({ id: 'year', label: 'Past year', seconds: 31536000 })
  ]);
  const allPresets: readonly Preset[] = Object.freeze([hourPreset, ...presets]);
  const findPreset = (id: string | null | undefined) => allPresets.find((x) => x.id === id) || null;
  const sorts: readonly string[] = Object.freeze(['old', 'comments']);
  const isoDay = /^(\d{4})-(\d{2})-(\d{2})$/;
  const validDay = (value: string | null | undefined) => {
    const m = isoDay.exec(value || '');
    if (!m) return false;
    const d = new Date(+m[1], +m[2] - 1, +m[3]);
    return d.getFullYear() === +m[1] && d.getMonth() === +m[2] - 1 && d.getDate() === +m[3];
  };
  const empty = (): RTFeedFilterState => ({ date: null, types: [], subreddits: [], sort: null });
  const clone = (state: RTFeedFilterState): RTFeedFilterState => ({
    date: state.date ? { ...state.date } : null,
    types: [...state.types],
    subreddits: [...state.subreddits],
    sort: state.sort
  });
  const typeAliases: Record<string, string> = {
    self: 'text',
    rtjson: 'text',
    richtext: 'text',
    text_only: 'text',
    multi_media: 'textmedia',
    text_media: 'textmedia',
    polls: 'poll',
    gifs: 'gif',
    images: 'image',
    videos: 'video',
    galleries: 'gallery',
    links: 'link',
    crossposts: 'crosspost',
    embedded: 'embed',
    'hosted:video': 'video',
    video_link: 'video',
    reddit_video: 'video',
    hosted_video: 'video',
    'rich:video': 'embed',
    multi_image: 'gallery',
    gallery_post: 'gallery',
    image_link: 'image',
    hosted_image: 'image',
    article: 'link',
    external: 'link',
    article_link: 'link'
  };
  function normalizeType(value: unknown): string {
    const v = String(value || '')
      .trim()
      .toLowerCase();
    if (types.includes(v)) return v;
    return typeAliases[v] || '';
  }
  function parse(search?: string): RTFeedFilterState {
    const p = new URLSearchParams(search || ''),
      state = empty(),
      date = p.get(params.date);
    if (findPreset(date)) state.date = { preset: date! };
    else {
      const m = /^(\d{4}-\d{2}-\d{2})\.\.(\d{4}-\d{2}-\d{2})$/.exec(date || '');
      if (m && validDay(m[1]) && validDay(m[2]))
        state.date = m[1] <= m[2] ? { from: m[1], to: m[2] } : { from: m[2], to: m[1] };
    }
    for (const raw of (p.get(params.types) || '').split(',')) {
      const t = normalizeType(raw);
      if (t && !state.types.includes(t)) state.types.push(t);
    }
    for (const s of (p.get(params.subreddits) || '').split(',')) {
      const n = subName(s);
      if (
        n &&
        state.subreddits.length < maxSubreddits &&
        !state.subreddits.some((x) => x.toLowerCase() === n.toLowerCase())
      )
        state.subreddits.push(n);
    }
    const sort = p.get(params.sort);
    if (sorts.includes(sort!)) state.sort = sort;
    return state;
  }
  function dateParam(date: { preset?: string; from?: string; to?: string } | null | undefined): string {
    return date?.preset ? date.preset : date?.from && date?.to ? date.from + '..' + date.to : '';
  }
  // Only the rt_* values for a state, in a stable order.
  function serialize(state: RTFeedFilterState): Record<string, string> {
    const out: Record<string, string> = {},
      date = dateParam(state.date);
    if (date) out[params.date] = date;
    if (state.types.length) out[params.types] = state.types.join(',');
    if (state.subreddits.length) out[params.subreddits] = state.subreddits.join(',');
    if (state.sort) out[params.sort] = state.sort;
    return out;
  }
  const isActive = (state: RTFeedFilterState) =>
    Boolean(state.date || state.types.length || state.subreddits.length || state.sort);
  const equal = (a: RTFeedFilterState, b: RTFeedFilterState) =>
    JSON.stringify(serialize(a)) === JSON.stringify(serialize(b));
  // Search string with our params replaced and everything else kept as-is.
  function applyToSearch(search: string | undefined, state: RTFeedFilterState): string {
    const p = new URLSearchParams(search || '');
    for (const name of Object.values(params)) p.delete(name);
    for (const [name, value] of Object.entries(serialize(state))) p.set(name, value);
    const text = p.toString().replace(/%2C/gi, ',');
    return text ? '?' + text : '';
  }
  // history.replaceState keeps history.state; no navigation, no popstate.
  function write(
    state: RTFeedFilterState,
    {
      location: loc = globalThis.location,
      history: hist = globalThis.history
    }: { location?: Pick<Location, 'search' | 'pathname' | 'hash'>; history?: History } = {}
  ) {
    const search = applyToSearch(loc.search, state);
    if (search === loc.search) return false;
    try {
      hist.replaceState(hist.state, '', loc.pathname + search + loc.hash);
      return true;
    } catch {
      return false;
    }
  }
  const read = (loc: Pick<Location, 'search'> = globalThis.location) => parse(loc.search);
  // Inclusive seconds range {after,before}: after is the start, before is exclusive. Null when no date filter.
  function dateRange(
    state: Pick<RTFeedFilterState, 'date'>,
    now = Date.now() / 1000
  ): { after: number; before: number | null } | null {
    const date = state.date;
    if (!date) return null;
    if (date.preset) {
      const preset = findPreset(date.preset);
      return preset ? { after: Math.floor(now - preset.seconds), before: null } : null;
    }
    const [fy, fm, fd] = (date as DayRange).from.split('-').map(Number),
      [ty, tm, td] = (date as DayRange).to.split('-').map(Number);
    return {
      after: Math.floor(new Date(fy, fm - 1, fd).getTime() / 1000),
      before: Math.floor(new Date(ty, tm - 1, td + 1).getTime() / 1000)
    };
  }
  // item: {created (seconds), postType, subreddit, kind}. Comments carry no post type, so a type filter excludes them.
  function predicate(state: RTFeedFilterState, now = Date.now() / 1000) {
    const range = dateRange(state, now),
      wanted = new Set(state.types),
      subs = new Set(state.subreddits.map((s) => s.toLowerCase()));
    return (item: RTFeedFilterItem) => {
      if (range) {
        const t = Number(item.created);
        if (!Number.isFinite(t) || t < range.after || (range.before != null && t >= range.before))
          return false;
      }
      if (wanted.size && (item.kind === 'comment' || !wanted.has(normalizeType(item.postType)))) return false;
      if (subs.size && !subs.has(subName(item.subreddit).toLowerCase())) return false;
      return true;
    };
  }
  // Hosts whose links play inside Reddit as embeds.
  const embedHosts =
    /(^|\.)(youtube\.com|youtu\.be|vimeo\.com|streamable\.com|twitch\.tv|dailymotion\.com|dai\.ly|gfycat\.com|redgifs\.com|tiktok\.com|rumble\.com|soundcloud\.com|spotify\.com)$/i;
  const hostOf = (value: unknown) => {
    try {
      return new URL(String(value || ''), 'https://www.reddit.com').hostname.toLowerCase();
    } catch {
      return '';
    }
  };
  const gifHref = (value: unknown) => {
    try {
      return /\.gif$/i.test(new URL(String(value || ''), 'https://www.reddit.com').pathname);
    } catch {
      return false;
    }
  };
  // A native shreddit-post card: its post-type attribute plus markers inside it. Unknown values stay ''.
  function nativeType(node: Element): string {
    const attr = (name: string) => String(node.getAttribute(name) || '').trim(),
      has = (sel: string) => {
        try {
          return Boolean(node.querySelector(sel));
        } catch {
          return false;
        }
      };
    const kind = attr('post-type').toLowerCase().replace(/-/g, '_'),
      href = attr('content-href') || attr('url') || attr('href'),
      host = hostOf(href),
      domain = attr('domain').toLowerCase();
    if (
      kind === 'crosspost' ||
      node.hasAttribute('crosspost-parent-id') ||
      node.hasAttribute('is-crosspost') ||
      has('[slot="crosspost-content"],shreddit-crosspost-embed,[data-testid="crosspost"]')
    )
      return 'crosspost';
    if (kind === 'poll' || has('shreddit-poll,shreddit-poll-post')) return 'poll';
    if (gifHref(href) && ['image', 'link', 'gif', 'multi_media', ''].includes(kind)) return 'gif';
    if (kind === 'gif') return 'gif';
    if (
      (has('shreddit-embed,iframe[src],iframe[data-src]') &&
        ['link', 'embed', 'rich:video', 'rich_video', ''].includes(kind)) ||
      (['link', 'rich:video', 'rich_video', 'embed'].includes(kind) &&
        (embedHosts.test(host) || embedHosts.test(domain)))
    )
      return 'embed';
    if (kind === 'video' || kind === 'hosted:video' || has('shreddit-player,shreddit-player-2'))
      return 'video';
    if (kind === 'image') return 'image';
    if (kind === 'gallery') return 'gallery';
    if (kind === 'multi_media') return 'textmedia';
    if (kind === 'text') return 'text';
    if (kind === 'link') return 'link';
    return normalizeType(kind);
  }
  // Best-effort type for an item (archive/post object) or a native card element; shared by every feed filter.
  interface InferablePost extends Partial<Element> {
    kind?: string;
    postType?: string;
    media?: { url?: string; kind?: string }[];
    url?: string;
    permalink?: string;
  }
  function inferType(post: InferablePost | null | undefined): string {
    if (post && typeof post.getAttribute === 'function' && post.nodeType === 1) {
      if (post.matches?.('shreddit-profile-comment')) return '';
      return nativeType(post as Element);
    }
    if (!post || post.kind === 'comment') return '';
    const known = normalizeType(post.postType);
    if (known) return known;
    const media = Array.isArray(post.media) ? post.media : [];
    if (media.some((m) => gifHref(m?.url)) || gifHref(post.url)) return 'gif';
    if (media.length > 1) return 'gallery';
    if (media[0]) return media[0].kind === 'video' ? 'video' : 'image';
    try {
      const url = new URL(post.url!),
        permalink = post.permalink ? new URL(post.permalink) : null;
      if (
        post.url &&
        !/(^|\.)reddit\.com$/i.test(url.hostname) &&
        (!permalink || url.href !== permalink.href)
      )
        return embedHosts.test(url.hostname) ? 'embed' : 'link';
    } catch {}
    return 'text';
  }
  function countSubreddits(items: Iterable<{ subreddit?: string }>) {
    const counts = new Map<string, RTSubredditCount>();
    for (const item of items) {
      const n = subName(item.subreddit);
      if (!n) continue;
      const key = n.toLowerCase(),
        entry = counts.get(key);
      if (entry) entry.count++;
      else counts.set(key, { key: n, count: 1 });
    }
    return counts;
  }
  // Archive buckets plus loaded items not already counted by the archive, as sorted [{key,count}].
  function mergeCounts(
    buckets: Iterable<{ key: string; count?: number | string }> | null | undefined,
    loaded: Iterable<{ subreddit?: string }> = []
  ): RTSubredditCount[] {
    const counts = new Map<string, RTSubredditCount>();
    for (const bucket of buckets || []) {
      const n = subName(bucket.key);
      if (!n) continue;
      const k = n.toLowerCase(),
        e = counts.get(k);
      if (e) e.count += Number(bucket.count) || 0;
      else counts.set(k, { key: n, count: Number(bucket.count) || 0 });
    }
    // Loaded items are mostly already inside the archive totals: take the larger count, never the sum.
    const seen = new Map<string, RTSubredditCount>();
    for (const item of loaded) {
      const n = subName(item.subreddit);
      if (!n) continue;
      const k = n.toLowerCase(),
        e = seen.get(k);
      if (e) e.count++;
      else seen.set(k, { key: n, count: 1 });
    }
    for (const [k, v] of seen) {
      const e = counts.get(k);
      if (e) e.count = Math.max(e.count, v.count);
      else counts.set(k, v);
    }
    return [...counts.values()].sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));
  }
  const dayLabel = (value: string) => {
    const [y, m, d] = value.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric'
    });
  };
  function dateLabel(date: RTFeedFilterDate | null): string {
    if (!date) return '';
    if (date.preset) return findPreset(date.preset)?.label || '';
    return (date as DayRange).from === (date as DayRange).to
      ? dayLabel((date as DayRange).from)
      : dayLabel((date as DayRange).from) + ' – ' + dayLabel((date as DayRange).to);
  }
  // Short value for the main menu row: "Any time", "Past year", "Oct 1 – Oct 20" (years only when not this year).
  function dateShort(date: RTFeedFilterDate | null, now = new Date()): string {
    if (!date) return 'Any time';
    if (date.preset) return findPreset(date.preset)?.label || 'Any time';
    const day = (value: string) => {
      const [y, m, d] = value.split('-').map(Number);
      return new Date(y, m - 1, d).toLocaleDateString(
        undefined,
        y === now.getFullYear()
          ? { month: 'short', day: 'numeric' }
          : { month: 'short', day: 'numeric', year: 'numeric' }
      );
    };
    return (date as DayRange).from === (date as DayRange).to
      ? day((date as DayRange).from)
      : day((date as DayRange).from) + ' – ' + day((date as DayRange).to);
  }
  // Current value shown beside each main-menu row.
  function valueLabels(state: RTFeedFilterState, now?: Date) {
    return {
      date: dateShort(state.date, now),
      type:
        state.types.length > 1
          ? state.types.length + ' types'
          : state.types.length
            ? typeLabels[state.types[0]]
            : 'All',
      sub:
        state.subreddits.length > 1
          ? state.subreddits.length + ' communities'
          : state.subreddits.length
            ? subLabel(state.subreddits[0])
            : 'All'
    };
  }
  // Chips to show, each with the state that removes it and the icon of its menu row.
  function chipList(state: RTFeedFilterState): RTFeedFilterChip[] {
    const chips: RTFeedFilterChip[] = [];
    if (state.sort === 'old')
      chips.push({
        id: 'sort',
        label: 'Oldest first',
        icon: 'archive',
        remove: (s) => ({ ...s, sort: null })
      });
    if (state.sort === 'comments')
      chips.push({
        id: 'sort',
        label: 'Most commented',
        icon: 'archive',
        remove: (s) => ({ ...s, sort: null })
      });
    if (state.date)
      chips.push({
        id: 'date',
        label: dateLabel(state.date),
        icon: 'calendar',
        remove: (s) => ({ ...s, date: null })
      });
    for (const t of state.types)
      chips.push({
        id: 'type:' + t,
        label: typeLabels[t],
        icon: typeIcons[t],
        remove: (s) => ({ ...s, types: s.types.filter((x) => x !== t) })
      });
    for (const sub of state.subreddits)
      chips.push({
        id: 'sub:' + sub.toLowerCase(),
        label: subLabel(sub),
        icon: 'community-fill',
        community: sub,
        remove: (s) => ({ ...s, subreddits: s.subreddits.filter((x) => x !== sub) })
      });
    return chips;
  }
  function renderChips(
    container: HTMLElement,
    state: RTFeedFilterState,
    {
      onChange,
      make,
      glyph
    }: {
      onChange: (next: RTFeedFilterState) => void;
      make: RTFeedPillOptions['make'];
      glyph: (kind?: string) => Element;
    }
  ) {
    const chips = chipList(state);
    container.replaceChildren();
    container.hidden = !chips.length;
    for (const chip of chips)
      container.append(
        pill(chip, {
          make,
          glyph: glyph as RTFeedPillOptions['glyph'],
          onRemove: () => onChange(chip.remove(clone(state)))
        })
      );
    if (chips.length) {
      const clear = make('button', 'rt-filter-clear', 'Clear filters') as HTMLButtonElement;
      clear.type = 'button';
      clear.dataset.rtFilterClear = 'true';
      clear.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        onChange(empty());
      });
      container.append(clear);
    }
    fitRail(container);
  }
  // Post type list: "All types" then the Text / Media / Links sections. Multi-select; append(el) places each element.
  function typeOptions(
    ctx: RTFeedMenuContext,
    { append, onToggle, onClear, iconSize = 20, allIcon = false, outline = false }: RTFeedTypeOptionsOptions
  ): RTTypeOptions {
    const rows = new Map<string, HTMLElement>(),
      elements: HTMLElement[] = [],
      add = (el: HTMLElement) => {
        el.dataset.rtUi = 'filter-option';
        append(el);
        elements.push(el);
        return el;
      };
    const all = add(
      menuOption(ctx, { label: 'All types', icon: allIcon, value: 'all', onSelect: () => onClear() })
    );
    for (const section of typeSections) {
      add(sectionLabel(section.label));
      for (const id of section.types)
        rows.set(
          id,
          add(
            menuOption(ctx, {
              label: typeLabels[id],
              icon: svgIcon(outline && id === 'gif' ? 'gif-post-outline' : typeIcons[id], iconSize),
              value: id,
              onSelect: () => onToggle(id)
            })
          )
        );
    }
    return {
      all,
      rows,
      elements,
      sync(selected: readonly string[]) {
        markChecked(ctx, all, !selected.length);
        for (const [id, el] of rows) markChecked(ctx, el, selected.includes(id));
      }
    };
  }
  const iconNames = Object.freeze([...Object.keys(iconPaths), 'gif']);
  globalThis.RTFeedFilters = Object.freeze({
    createPagerPacer,
    params: Object.freeze({ ...params }),
    types,
    typeLabels,
    typeIcons,
    typeSections,
    presets,
    hourPreset,
    allPresets,
    sorts,
    maxSubreddits,
    empty,
    clone,
    parse,
    serialize,
    isActive,
    equal,
    applyToSearch,
    write,
    read,
    dateRange,
    predicate,
    normalizeType,
    inferType,
    countSubreddits,
    mergeCounts,
    dateLabel,
    dateShort,
    subLabel,
    valueLabels,
    chipList,
    renderChips,
    fitRail,
    releaseRail,
    appliedRow,
    openApplied: openRailList,
    appliedCount: (container: HTMLElement) => appliedPills(container).length,
    pill,
    parsedElement,
    menuOption,
    markChecked,
    plainContext,
    sectionLabel,
    typeOptions,
    submenuHeader,
    subredditPanel,
    communityIcon,
    loadIcon,
    svgIcon,
    iconNames,
    subName,
    pastFeedStart,
    toFeedStart,
    keepFeedStart
  });
})();
