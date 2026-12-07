/* Popup UI controller for Local Keyword & Content Muting rules + Data tab Thread Visit History. */
interface MuteRule {
  id: string;
  kind: string;
  pattern: string;
  matchMode?: string;
  unless?: string;
  targets?: string[];
  scope?: string;
  subreddits?: string[];
  expiresAt: number;
  enabled: boolean;
}
interface MuteStore {
  rules: MuteRule[];
  allowlistSubs?: string[];
}
interface MuteModelApi {
  normalizeStore(raw: unknown): MuteStore;
  reasonLabel(rule: MuteRule): string;
  validateSafeRegex(pattern: string): { ok: boolean; error?: string };
  EXPIRY_PRESETS: readonly { id: string; label: string; ms: number }[];
}
interface MuteReply {
  ok?: boolean;
  error?: string;
  store?: MuteStore;
  duplicate?: boolean;
  rule?: MuteRule;
  added?: number;
  skipped?: number;
}
interface MuteChoiceView {
  key: string;
  trigger: HTMLButtonElement;
  menu: HTMLElement;
  options: HTMLElement[];
  value: string;
  paint(): void;
  setValue(next: string | undefined, options?: { silent?: boolean }): void;
  close(focus?: boolean): void;
  open(): void;
}
interface SubCandidate {
  name: string;
  display: string;
  icon: string;
}
interface RemoteSuggestion {
  name: string;
  key?: string;
  icon: string;
  matched: boolean;
}
interface RemoteItem {
  name?: string;
  key?: string;
  icon?: string;
  matched?: boolean;
}
interface ActiveRedditTab {
  tab: { id: number; url: string };
  url: URL;
}

(() => {
  'use strict';
  const Model = globalThis.RTMuteModel as unknown as MuteModelApi;
  const runtime = globalThis.chrome?.runtime;
  const tabsApi = globalThis.chrome?.tabs;
  if (!Model || !runtime?.sendMessage) return;

  const listEl = document.getElementById('mute-rules-list') as HTMLElement | null;
  const badgeEl = document.getElementById('mute-rules-badge') as HTMLElement | null;
  const statusEl = document.getElementById('mute-rules-status') as HTMLElement | null;
  const patternEl = document.getElementById('mute-pattern') as HTMLInputElement | null;
  const unlessEl = document.getElementById('mute-unless') as HTMLInputElement | null;
  const addBtn = document.getElementById('mute-add-btn') as HTMLButtonElement | null;
  const cancelBtn = document.getElementById('mute-cancel-btn') as HTMLButtonElement | null;
  const importResBtn = document.getElementById('mute-import-res-btn') as HTMLButtonElement | null;
  const importResFile = document.getElementById('mute-import-res-file') as HTMLInputElement | null;
  const openRedditBtn = document.getElementById('mute-open-reddit-btn') as HTMLButtonElement | null;
  const keywordFieldsEl = document.getElementById('mute-keyword-fields') as HTMLElement | null;
  const subsRowEl = document.getElementById('mute-subs-row') as HTMLElement | null;
  const subsPickerBtn = document.getElementById('mute-subs-picker') as HTMLButtonElement | null;
  const subsMenuEl = document.getElementById('mute-subs-menu') as HTMLElement | null;
  const subsChipsEl = document.getElementById('mute-subs-chips') as HTMLElement | null;
  const targetChips = [...document.querySelectorAll<HTMLElement>('.mute-target-chip[data-mute-target]')];

  const isTouch = globalThis.matchMedia?.('(hover: none) and (pointer: coarse)')?.matches === true;
  const REDDIT_HOSTS = ['reddit.com', 'www.reddit.com', 'new.reddit.com', 'sh.reddit.com'];

  let currentStore = Model.normalizeStore(null);
  let editingRuleId: string | null = null;
  let selectedSubs: string[] = [];
  const iconCache = new Map<string, string>();
  const choiceViews = new Map<string, MuteChoiceView>();
  let subMenuOpen = false;
  let subSearchInput: HTMLInputElement | null = null;
  let subListEl: HTMLElement | null = null;
  let subStatusEl: HTMLElement | null = null;
  let subSuggestTimer: ReturnType<typeof setTimeout> | 0 = 0;
  let subSuggestGen = 0;
  let subSearching = false;
  let remoteSuggestions: RemoteSuggestion[] = [];

  function sendMutes(msg: Record<string, unknown>): Promise<MuteReply> {
    return Promise.resolve(runtime.sendMessage({ scope: 'rt-mutes', ...msg })).catch(() => ({
      ok: false,
      error: 'Mute storage unavailable.'
    }));
  }

  function setMuteStatus(text: string, { error = false } = {}) {
    if (!statusEl) return;
    statusEl.classList.toggle('error', error);
    statusEl.textContent = text;
  }

  function positionMenu(trigger: HTMLElement, menu: HTMLElement, desiredWidth: number) {
    const width = Math.max(160, Math.min(desiredWidth, innerWidth - 16));
    const maxHeight = Math.max(120, innerHeight - 16);
    menu.style.width = `${width}px`;
    menu.style.maxHeight = `${maxHeight}px`;
    menu.hidden = false;
    const rect = trigger.getBoundingClientRect();
    const height = Math.min(menu.getBoundingClientRect().height || 160, maxHeight);
    const preferredLeft = rect.left + width <= innerWidth - 8 ? rect.left : rect.right - width;
    menu.style.left = `${Math.max(8, Math.min(preferredLeft, innerWidth - width - 8))}px`;
    const below = rect.bottom + 4;
    const above = (rect.top ?? rect.bottom) - 4 - height;
    const top =
      below + height <= innerHeight - 8 ? below : above >= 8 ? above : Math.max(8, innerHeight - height - 8);
    menu.style.top = `${top}px`;
  }

  function closeSubMenu(focusTrigger = false) {
    if (!subsMenuEl || subsMenuEl.hidden) return;
    subsMenuEl.hidden = true;
    subMenuOpen = false;
    subsPickerBtn?.setAttribute('aria-expanded', 'false');
    if (focusTrigger) subsPickerBtn?.focus({ preventScroll: true });
  }

  function closeAllMuteMenus(except: MuteChoiceView | 'subs' | null = null) {
    for (const view of choiceViews.values()) {
      if (view !== except && !view.menu.hidden) view.close(false);
    }
    if (except !== 'subs' && subMenuOpen) closeSubMenu(false);
  }

  function initMuteChoice(triggerId: string, onChange?: (next: string) => void): MuteChoiceView | null {
    const trigger = document.getElementById(triggerId) as HTMLButtonElement | null;
    const menuId = trigger?.getAttribute('aria-controls');
    const menu = menuId ? document.getElementById(menuId) : null;
    if (!trigger || !menu) return null;
    document.body.append(menu);
    const options = [...menu.querySelectorAll<HTMLElement>('[role="menuitemradio"]')];
    const key = trigger.dataset.muteChoice || triggerId;
    const view = {
      key,
      trigger,
      menu,
      options,
      value: trigger.dataset.value || options[0]?.dataset.value || ''
    } as MuteChoiceView;

    view.paint = () => {
      const chosen = options.find((o) => o.dataset.value === view.value) || options[0];
      if (!chosen) return;
      view.value = chosen.dataset.value!;
      trigger.dataset.value = view.value;
      const valSpan = trigger.querySelector('[data-choice-value]');
      if (valSpan) valSpan.textContent = chosen.dataset.short || chosen.textContent!.trim();
      for (const option of options) {
        option.setAttribute('aria-checked', String(option === chosen));
        option.tabIndex = -1;
      }
    };

    view.setValue = (next, { silent = false } = {}) => {
      if (!options.some((o) => o.dataset.value === next)) return;
      const changed = view.value !== next;
      view.value = next!;
      view.paint();
      if (changed && !silent) onChange?.(next!);
    };

    view.close = (focus = false) => {
      menu.hidden = true;
      trigger.setAttribute('aria-expanded', 'false');
      if (focus) trigger.focus({ preventScroll: true });
    };

    view.open = () => {
      if (trigger.disabled) return;
      globalThis.RTPopupCloseMenus?.('mute');
      closeAllMuteMenus(view);
      view.paint();
      positionMenu(trigger, menu, isTouch ? 280 : 228);
      trigger.setAttribute('aria-expanded', 'true');
      (options.find((o) => o.getAttribute('aria-checked') === 'true') || options[0])?.focus({
        preventScroll: true
      });
    };

    trigger.addEventListener('click', () => (menu.hidden ? view.open() : view.close(false)));
    trigger.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        view.open();
      }
    });
    menu.addEventListener('keydown', (e) => {
      const shown = options.filter((o) => !o.hidden);
      const index = shown.indexOf(document.activeElement as HTMLElement);
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        view.close(true);
      } else if (e.key === 'Tab') {
        view.close(false);
      } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) {
        e.preventDefault();
        const next =
          e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? shown.length - 1
              : (index + (e.key === 'ArrowDown' ? 1 : -1) + shown.length) % shown.length;
        shown[next]?.focus();
      }
    });

    for (const option of options) {
      option.addEventListener('click', () => {
        const next = option.dataset.value;
        view.close(true);
        view.setValue(next);
      });
    }

    document.addEventListener('click', (e) => {
      if (!menu.hidden && !menu.contains(e.target as Node) && !trigger.contains(e.target as Node))
        view.close(false);
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !menu.hidden) view.close(true);
    });
    document.addEventListener(
      'scroll',
      (e) => {
        if (!menu.hidden && !menu.contains(e.target as Node)) view.close(false);
      },
      true
    );

    view.paint();
    choiceViews.set(key, view);
    return view;
  }

  const kindView = initMuteChoice('mute-kind', () => syncFormVisibility());
  const modeView = initMuteChoice('mute-match-mode');
  const scopeView = initMuteChoice('mute-scope', () => syncFormVisibility());
  const expiryView = initMuteChoice('mute-expiry');

  for (const chip of targetChips) {
    chip.addEventListener('click', () => {
      const pressed = chip.getAttribute('aria-pressed') === 'true';
      chip.setAttribute('aria-pressed', String(!pressed));
    });
  }

  function getSelectedTargets() {
    const out: string[] = [];
    for (const chip of targetChips) {
      if (chip.getAttribute('aria-pressed') === 'true') {
        out.push(chip.dataset.muteTarget!);
      }
    }
    return out;
  }

  function setSelectedTargets(targets: string[] | undefined) {
    const set = new Set(Array.isArray(targets) && targets.length ? targets : ['title', 'comment']);
    for (const chip of targetChips) {
      chip.setAttribute('aria-pressed', String(set.has(chip.dataset.muteTarget!)));
    }
  }

  function cleanSubName(raw: unknown) {
    const s = String(raw || '')
      .trim()
      .replace(/^\/?r\//i, '')
      .replace(/\/.*$/, '')
      .toLowerCase();
    return /^[a-z0-9_]{2,21}$/.test(s) ? s : '';
  }

  function knownLocalSubs() {
    const set = new Set(selectedSubs);
    for (const s of currentStore.allowlistSubs || []) set.add(s);
    for (const r of currentStore.rules || []) {
      if (r.kind === 'subreddit') {
        const clean = cleanSubName(r.pattern);
        if (clean) set.add(clean);
      }
      for (const s of r.subreddits || []) set.add(s);
    }
    return [...set];
  }

  // Glyphs for what a rule is about; a community shows its own icon once an open Reddit tab has sent it.
  const KIND_PATHS: Record<string, string> = {
    keyword:
      'M15.5 2.5h-11a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-11a2 2 0 0 0-2-2Zm.2 13a.2.2 0 0 1-.2.2h-11a.2.2 0 0 1-.2-.2v-11c0-.1.1-.2.2-.2h11c.1 0 .2.1.2.2v11ZM6 6.6h8v1.7H6V6.6Zm0 3h8v1.7H6V9.6Zm0 3h5v1.7H6v-1.7Z',
    user: 'M10 10.2a3.9 3.9 0 1 0 0-7.8 3.9 3.9 0 0 0 0 7.8Zm0 1.3c-3.6 0-6.5 2-6.5 4.4 0 .9.7 1.7 1.7 1.7h9.6c1 0 1.7-.8 1.7-1.7 0-2.4-2.9-4.4-6.5-4.4Z',
    domain:
      'M8.3 11.7a3.5 3.5 0 0 0 5 0l2.6-2.6a3.5 3.5 0 0 0-5-5l-1 1 1.2 1.2 1-1a1.8 1.8 0 0 1 2.6 2.6l-2.6 2.6c-.7.7-1.9.7-2.6 0l-1.2 1.2Zm3.4-3.4a3.5 3.5 0 0 0-5 0l-2.6 2.6a3.5 3.5 0 0 0 5 5l1-1-1.2-1.2-1 1a1.8 1.8 0 0 1-2.6-2.6l2.6-2.6c.7-.7 1.9-.7 2.6 0l1.2-1.2Z',
    flair:
      'M9.2 2.5H4a1.5 1.5 0 0 0-1.5 1.5v5.2c0 .4.2.8.4 1.1l6.8 6.8c.6.6 1.5.6 2.1 0l5.3-5.3c.6-.6.6-1.5 0-2.1L10.3 2.9c-.3-.2-.7-.4-1.1-.4ZM6.4 7.7a1.3 1.3 0 1 1 0-2.6 1.3 1.3 0 0 1 0 2.6Z'
  };

  function subIcon(name: string) {
    const span = document.createElement('span');
    span.className = 'mute-sub-icon';
    span.dataset.sub = name;
    span.setAttribute('aria-hidden', 'true');
    const url = iconCache.get(String(name).toLowerCase());
    if (url && /^https:\/\//i.test(url)) {
      const img = document.createElement('img');
      img.referrerPolicy = 'no-referrer';
      img.alt = '';
      img.addEventListener(
        'error',
        () => {
          span.textContent = 'r/';
        },
        { once: true }
      );
      img.src = url;
      span.append(img);
    } else span.textContent = 'r/';
    return span;
  }

  function ruleLead(rule: MuteRule) {
    if (rule.kind === 'subreddit') return subIcon(rule.pattern);
    const lead = document.createElement('span');
    lead.className = 'mute-sub-icon mute-rule-lead';
    lead.dataset.kind = rule.kind;
    lead.setAttribute('aria-hidden', 'true');
    const NS = 'http://www.w3.org/2000/svg',
      svg = document.createElementNS(NS, 'svg'),
      path = document.createElementNS(NS, 'path');
    svg.setAttribute('viewBox', '0 0 20 20');
    path.setAttribute('d', KIND_PATHS[rule.kind] || KIND_PATHS.keyword);
    svg.append(path);
    lead.append(svg);
    return lead;
  }

  // Asked once for each community, of a Reddit tab that is already open; without one the placeholder stays.
  const iconsAsked = new Set<string>();
  async function loadIcons(names: unknown[]) {
    const wanted = [
      ...new Set(
        names
          .map((n) => String(n || '').toLowerCase())
          .filter((n) => n && !iconsAsked.has(n) && !iconCache.has(n))
      )
    ].slice(0, 40);
    if (!wanted.length || !tabsApi?.sendMessage) return;
    const active = await findActiveRedditTab();
    if (!active) return;
    for (const name of wanted) iconsAsked.add(name);
    let icons: Record<string, unknown> | null = null;
    try {
      icons = (
        await tabsApi.sendMessage(
          active.tab.id,
          { scope: 'rt-mutes-page', action: 'community-icons', names: wanted },
          { frameId: 0 }
        )
      )?.icons;
    } catch {}
    for (const [name, url] of Object.entries(icons || {})) {
      if (!wanted.includes(name) || typeof url !== 'string' || !/^https:\/\//i.test(url)) continue;
      iconCache.set(name, url);
      for (const span of document.querySelectorAll<HTMLElement>('.mute-sub-icon[data-sub]'))
        if (span.dataset.sub!.toLowerCase() === name) span.replaceWith(subIcon(name));
    }
  }

  function renderSubChips() {
    if (subsPickerBtn) {
      const span = subsPickerBtn.querySelector('[data-choice-value]');
      const isSubKind = kindView?.value === 'subreddit';
      if (span) {
        span.textContent =
          selectedSubs.length === 0
            ? isSubKind
              ? 'Select communities to mute…'
              : 'Select communities…'
            : selectedSubs.length === 1
              ? `r/${selectedSubs[0]}`
              : `${selectedSubs.length} communities selected`;
      }
      subsPickerBtn.dataset.modified = String(selectedSubs.length > 0);
    }
    if (!subsChipsEl) return;
    if (!selectedSubs.length) {
      subsChipsEl.replaceChildren();
      return;
    }
    const chips = selectedSubs.map((sub) => {
      const chip = document.createElement('span');
      chip.className = 'mute-sub-chip';
      const label = document.createElement('span');
      label.textContent = `r/${sub}`;
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'mute-sub-chip-remove';
      remove.setAttribute('aria-label', `Remove r/${sub}`);
      remove.textContent = '×';
      remove.addEventListener('click', () => {
        selectedSubs = selectedSubs.filter((s) => s !== sub);
        renderSubChips();
        if (subMenuOpen) renderSubOptions();
      });
      chip.append(subIcon(sub), label, remove);
      return chip;
    });
    subsChipsEl.replaceChildren(...chips);
    loadIcons(selectedSubs);
  }

  function toggleSubSelection(sub: string) {
    const clean = cleanSubName(sub);
    if (!clean) return;
    if (selectedSubs.includes(clean)) {
      selectedSubs = selectedSubs.filter((s) => s !== clean);
    } else if (kindView?.value === 'subreddit' && editingRuleId) {
      selectedSubs = [clean];
    } else if (selectedSubs.length < 30) {
      selectedSubs = [...selectedSubs, clean];
    }
    renderSubChips();
    if (subMenuOpen) renderSubOptions();
  }

  async function findActiveRedditTab(): Promise<ActiveRedditTab | null> {
    if (!tabsApi?.query) return null;
    try {
      const [active] = await tabsApi.query({ active: true, currentWindow: true });
      if (active?.id && active.url) {
        const url = new URL(active.url);
        if (url.protocol === 'https:' && REDDIT_HOSTS.includes(url.hostname)) return { tab: active, url };
      }
      const redditTabs = await tabsApi.query({
        url: [
          'https://www.reddit.com/*',
          'https://reddit.com/*',
          'https://sh.reddit.com/*',
          'https://new.reddit.com/*'
        ]
      });
      for (const tab of redditTabs || []) {
        if (!tab?.id || !tab.url) continue;
        try {
          const url = new URL(tab.url);
          if (url.protocol === 'https:' && REDDIT_HOSTS.includes(url.hostname)) return { tab, url };
        } catch {}
      }
    } catch {}
    return null;
  }

  async function fetchRemoteSubSuggestions(query: string) {
    const gen = ++subSuggestGen;
    const cleanQ = String(query || '')
      .trim()
      .replace(/^\/?r\//i, '');
    subSearching = cleanQ.length >= 2;
    if (subStatusEl) {
      subStatusEl.textContent = subSearching ? 'Searching Reddit…' : '';
      subStatusEl.hidden = !subSearching;
    }
    const active = await findActiveRedditTab();
    if (!active || !tabsApi?.sendMessage) {
      if (gen === subSuggestGen) {
        subSearching = false;
        if (subStatusEl) {
          subStatusEl.textContent = '';
          subStatusEl.hidden = true;
        }
      }
      return;
    }
    try {
      const res = await tabsApi.sendMessage(
        active.tab.id,
        { scope: 'rt-mutes-page', action: 'community-suggestions', query: cleanQ },
        { frameId: 0 }
      );
      if (gen !== subSuggestGen) return;
      const list: RemoteItem[] = Array.isArray(res?.items)
        ? res.items
        : Array.isArray(res?.entries)
          ? res.entries
          : [];
      if (res?.ok && list.length) {
        remoteSuggestions = list
          .map((item) => ({
            name: item?.name || item?.key || '',
            icon: item?.icon || '',
            matched: item?.matched === true || cleanQ.length >= 2
          }))
          .filter((it) => it.name);
        for (const item of remoteSuggestions) {
          if (item.icon) iconCache.set(item.name.toLowerCase(), item.icon);
        }
      } else if (cleanQ.length >= 2) {
        remoteSuggestions = [];
      }
    } catch {
    } finally {
      if (gen === subSuggestGen) {
        subSearching = false;
        if (subStatusEl) {
          subStatusEl.textContent = '';
          subStatusEl.hidden = true;
        }
        if (subMenuOpen) renderSubOptions();
      }
    }
  }

  function renderSubOptions() {
    if (!subListEl) return;
    const rawQuery = subSearchInput?.value?.trim() || '';
    const normQuery = rawQuery.replace(/^\/?r\//i, '').toLowerCase();
    const merged = new Map<string, SubCandidate>();

    const addCandidate = (name: unknown, icon = '', { matched = false } = {}) => {
      const clean = cleanSubName(name);
      if (!clean) return;
      if (normQuery && !matched && !clean.includes(normQuery)) return;
      const prev = merged.get(clean);
      merged.set(clean, {
        name: clean,
        display:
          String(name || '')
            .trim()
            .replace(/^\/?r\//i, '') || clean,
        icon: icon || prev?.icon || iconCache.get(clean) || ''
      });
    };

    for (const s of selectedSubs) addCandidate(s);
    for (const item of remoteSuggestions)
      addCandidate(item?.name || item?.key, item?.icon || '', { matched: item?.matched === true });
    for (const s of knownLocalSubs()) addCandidate(s);
    const exactTyped = cleanSubName(rawQuery);
    if (exactTyped && !merged.has(exactTyped)) addCandidate(exactTyped, '', { matched: true });

    const list = [...merged.values()].slice(0, 16);
    if (!list.length) {
      const empty = document.createElement('div');
      empty.className = 'mute-sub-empty';
      empty.textContent = subSearching
        ? 'Searching Reddit…'
        : normQuery
          ? 'Type a valid community name (2–21 letters, numbers, or _).'
          : 'Type a community name to search or add.';
      subListEl.replaceChildren(empty);
      return;
    }

    const makeFallbackGlyph = () => {
      const glyph = document.createElement('span');
      glyph.className = 'mute-sub-icon';
      glyph.setAttribute('aria-hidden', 'true');
      glyph.textContent = 'r/';
      return glyph;
    };

    const nodes = list.map((entry) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'mute-sub-option';
      btn.setAttribute('role', 'menuitemcheckbox');
      btn.setAttribute('aria-checked', String(selectedSubs.includes(entry.name)));
      btn.dataset.sub = entry.name;

      if (entry.icon && /^https:\/\//i.test(entry.icon)) {
        const img = document.createElement('img');
        img.className = 'mute-sub-icon';
        img.referrerPolicy = 'no-referrer';
        img.src = entry.icon;
        img.alt = '';
        img.addEventListener('error', () => img.replaceWith(makeFallbackGlyph()), { once: true });
        btn.append(img);
      } else {
        btn.append(makeFallbackGlyph());
      }

      const nameSpan = document.createElement('span');
      nameSpan.className = 'mute-sub-name';
      nameSpan.textContent = `r/${entry.display || entry.name}`;
      btn.append(nameSpan);

      btn.addEventListener('click', () => {
        toggleSubSelection(entry.name);
        if (kindView?.value === 'subreddit' && editingRuleId) closeSubMenu(true);
      });
      return btn;
    });
    subListEl.replaceChildren(...nodes);
  }

  function initSubPicker() {
    if (!subsPickerBtn || !subsMenuEl) return;
    document.body.append(subsMenuEl);

    const searchWrap = document.createElement('div');
    searchWrap.className = 'mute-sub-search-wrap';
    subSearchInput = document.createElement('input');
    subSearchInput.type = 'search';
    subSearchInput.className = 'mute-sub-search';
    subSearchInput.placeholder = 'Search or enter r/community…';
    subSearchInput.setAttribute('aria-label', 'Search communities');
    subSearchInput.autocomplete = 'off';
    subSearchInput.spellcheck = false;
    searchWrap.append(subSearchInput);

    subStatusEl = document.createElement('div');
    subStatusEl.className = 'mute-sub-empty';
    subStatusEl.setAttribute('role', 'status');
    subStatusEl.hidden = true;

    subListEl = document.createElement('div');
    subListEl.className = 'mute-sub-list';

    subsMenuEl.replaceChildren(searchWrap, subListEl, subStatusEl);

    subSearchInput.addEventListener('input', () => {
      const q = subSearchInput!.value.trim().replace(/^\/?r\//i, '');
      if (q.length >= 2) remoteSuggestions = [];
      renderSubOptions();
      clearTimeout(subSuggestTimer);
      subSuggestTimer = setTimeout(() => fetchRemoteSubSuggestions(q), 150);
    });

    subSearchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeSubMenu(true);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const exact = cleanSubName(subSearchInput!.value);
        const firstBtn = subListEl!.querySelector<HTMLElement>('.mute-sub-option');
        const pick = exact || firstBtn?.dataset?.sub || '';
        if (pick) {
          toggleSubSelection(pick);
          subSearchInput!.value = '';
          renderSubOptions();
        }
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        subListEl!.querySelector<HTMLElement>('.mute-sub-option')?.focus();
      }
    });

    subListEl.addEventListener('keydown', (e) => {
      const opts = [...subListEl!.querySelectorAll<HTMLElement>('.mute-sub-option')];
      const idx = opts.indexOf(document.activeElement as HTMLElement);
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeSubMenu(true);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        opts[(idx + 1) % Math.max(1, opts.length)]?.focus();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (idx <= 0) subSearchInput!.focus();
        else opts[idx - 1]?.focus();
      }
    });

    subsPickerBtn.addEventListener('click', () => {
      if (subMenuOpen) {
        closeSubMenu(false);
        return;
      }
      globalThis.RTPopupCloseMenus?.('mute');
      closeAllMuteMenus('subs');
      subMenuOpen = true;
      renderSubOptions();
      positionMenu(subsPickerBtn, subsMenuEl, isTouch ? 300 : 272);
      subsPickerBtn.setAttribute('aria-expanded', 'true');
      subSearchInput!.focus({ preventScroll: true });
      fetchRemoteSubSuggestions(subSearchInput!.value.trim().replace(/^\/?r\//i, ''));
    });

    document.addEventListener('click', (e) => {
      if (
        subMenuOpen &&
        !subsMenuEl.contains(e.target as Node) &&
        !subsPickerBtn.contains(e.target as Node)
      ) {
        closeSubMenu(false);
      }
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && subMenuOpen) closeSubMenu(true);
    });
    document.addEventListener(
      'scroll',
      (e) => {
        if (subMenuOpen && !subsMenuEl.contains(e.target as Node)) closeSubMenu(false);
      },
      true
    );
  }

  function syncFormVisibility() {
    const kind = kindView?.value || 'keyword';
    const isTextKind = kind === 'keyword' || kind === 'flair';
    const isSubKind = kind === 'subreddit';
    if (keywordFieldsEl) keywordFieldsEl.hidden = !isTextKind;
    if (patternEl) {
      patternEl.hidden = isSubKind;
      patternEl.placeholder =
        kind === 'user'
          ? 'Username (without u/)'
          : kind === 'domain'
            ? 'Domain, e.g. example.com'
            : kind === 'flair'
              ? 'Flair text or /regex/'
              : 'Word, phrase, or /regex/';
    }
    if (scopeView) {
      scopeView.trigger.hidden = isSubKind;
    }
    const needSubs = isSubKind || (scopeView && scopeView.value !== 'everywhere');
    if (subsRowEl) subsRowEl.hidden = !needSubs;
    renderSubChips();
  }

  function resetForm() {
    editingRuleId = null;
    if (patternEl) patternEl.value = '';
    if (unlessEl) unlessEl.value = '';
    selectedSubs = [];
    kindView?.setValue('keyword', { silent: true });
    modeView?.setValue('word', { silent: true });
    scopeView?.setValue('everywhere', { silent: true });
    setExpiry(0);
    setSelectedTargets(['title', 'comment']);
    if (addBtn) addBtn.textContent = 'Add';
    if (cancelBtn) cancelBtn.hidden = true;
    syncFormVisibility();
    renderRules();
  }

  // Editing a timed rule keeps its end date unless another duration is picked.
  let editingExpiresAt = 0;
  function setExpiry(expiresAt: number) {
    editingExpiresAt = expiresAt > 0 ? expiresAt : 0;
    const keep = expiryView?.options.find((o) => o.dataset.value === 'keep');
    if (keep) keep.hidden = !editingExpiresAt;
    expiryView?.setValue(editingExpiresAt ? 'keep' : 'never', { silent: true });
  }

  function loadRuleIntoForm(rule: MuteRule) {
    editingRuleId = rule.id;
    kindView?.setValue(rule.kind || 'keyword', { silent: true });
    modeView?.setValue(rule.matchMode || 'word', { silent: true });
    scopeView?.setValue(rule.scope || 'everywhere', { silent: true });
    setExpiry(rule.expiresAt);
    if (patternEl) patternEl.value = rule.kind === 'subreddit' ? '' : rule.pattern || '';
    if (unlessEl) unlessEl.value = rule.unless || '';
    selectedSubs =
      rule.kind === 'subreddit'
        ? cleanSubName(rule.pattern)
          ? [cleanSubName(rule.pattern)]
          : []
        : [...(rule.subreddits || [])];
    setSelectedTargets(rule.targets);
    if (addBtn) addBtn.textContent = 'Save';
    if (cancelBtn) cancelBtn.hidden = false;
    syncFormVisibility();
    renderRules();
    if (rule.kind === 'subreddit') subsPickerBtn?.focus({ preventScroll: true });
    else patternEl?.focus({ preventScroll: true });
  }

  function ruleSummary(rule: MuteRule) {
    const parts: string[] = [];
    if (rule.kind === 'keyword' || rule.kind === 'flair') {
      parts.push(
        rule.matchMode === 'word' ? 'whole word' : rule.matchMode === 'regex' ? 'regex' : 'contains'
      );
    } else {
      parts.push(rule.kind === 'subreddit' ? 'community' : rule.kind);
    }
    if (rule.kind === 'keyword' && rule.targets?.length) {
      const labels: Record<string, string> = { title: 'titles', comment: 'comments', body: 'post text' };
      parts.push(rule.targets.map((t) => labels[t] || t).join(' + '));
    }
    if (rule.unless) parts.push(`unless “${rule.unless}”`);
    if (rule.scope === 'onlyOn' && rule.subreddits?.length)
      parts.push(`only r/${rule.subreddits.join(', r/')}`);
    if (rule.scope === 'everywhereBut' && rule.subreddits?.length)
      parts.push(`except r/${rule.subreddits.join(', r/')}`);
    if (rule.expiresAt > 0) {
      const remHrs = Math.max(1, Math.round((rule.expiresAt - Date.now()) / 3600000));
      parts.push(remHrs >= 24 ? `${Math.round(remHrs / 24)}d left` : `${remHrs}h left`);
    }
    return parts.join(' · ');
  }

  function renderRules() {
    if (!listEl) return;
    const rules = currentStore.rules || [];
    const activeCount = rules.filter((r) => r.enabled).length;
    if (badgeEl) {
      badgeEl.textContent = String(activeCount);
      badgeEl.hidden = activeCount === 0;
    }

    if (!rules.length) {
      const empty = document.createElement('li');
      empty.className = 'mute-rule-empty';
      empty.textContent = 'No mute rules yet. Add a word, user, community, domain, or flair above.';
      listEl.replaceChildren(empty);
      return;
    }

    const items = rules.map((rule) => {
      const li = document.createElement('li');
      li.className = 'mute-rule-item';
      li.dataset.enabled = String(rule.enabled);
      if (editingRuleId === rule.id) li.dataset.editing = 'true';

      const toggle = document.createElement('input');
      toggle.type = 'checkbox';
      toggle.className = 'mute-rule-check';
      toggle.checked = rule.enabled;
      toggle.setAttribute('aria-label', `Enable mute rule ${Model.reasonLabel(rule)}`);
      toggle.addEventListener('change', async () => {
        toggle.disabled = true;
        const res = await sendMutes({ action: 'toggle-rule', id: rule.id, enabled: toggle.checked });
        if (res?.ok && res.store) {
          currentStore = res.store;
          renderRules();
        } else {
          toggle.checked = !toggle.checked;
          setMuteStatus(res?.error || 'Could not update rule.', { error: true });
        }
        toggle.disabled = false;
      });

      const copy = document.createElement('div');
      copy.className = 'mute-rule-copy';
      const title = document.createElement('span');
      title.className = 'mute-rule-pattern';
      title.textContent = Model.reasonLabel(rule);
      const meta = document.createElement('span');
      meta.className = 'mute-rule-meta';
      meta.textContent = ruleSummary(rule);
      copy.append(title, meta);

      const actions = document.createElement('div');
      actions.className = 'mute-rule-actions';

      const edit = document.createElement('button');
      edit.type = 'button';
      edit.className = 'mute-rule-edit';
      edit.textContent = editingRuleId === rule.id ? 'Editing' : 'Edit';
      edit.setAttribute('aria-label', `Edit mute rule ${Model.reasonLabel(rule)}`);
      edit.addEventListener('click', () => loadRuleIntoForm(rule));

      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'mute-rule-delete';
      del.setAttribute('aria-label', `Delete mute rule ${Model.reasonLabel(rule)}`);
      del.textContent = '×';
      del.addEventListener('click', async () => {
        del.disabled = true;
        const res = await sendMutes({ action: 'remove-rule', id: rule.id });
        if (res?.ok && res.store) {
          currentStore = res.store;
          if (editingRuleId === rule.id) resetForm();
          else renderRules();
          setMuteStatus('Rule removed.');
        } else {
          setMuteStatus(res?.error || 'Could not remove rule.', { error: true });
          del.disabled = false;
        }
      });

      actions.append(edit, del);
      li.append(toggle, ruleLead(rule), copy, actions);
      return li;
    });
    listEl.replaceChildren(...items);
    loadIcons(rules.filter((rule) => rule.kind === 'subreddit').map((rule) => rule.pattern));
  }

  let ready: Promise<void> | null | undefined;
  async function loadRules() {
    if (!listEl) return;
    const res = await sendMutes({ action: 'get' });
    if (res?.ok && res.store) {
      currentStore = res.store;
      renderRules();
      return true;
    }
    return false;
  }

  const open = () =>
    (ready ||= loadRules().then((loaded) => {
      if (!loaded) ready = null;
    }));

  async function handleSaveRule() {
    const kind = kindView?.value || 'keyword';
    const isSubKind = kind === 'subreddit';
    const rawPattern = isSubKind ? selectedSubs[0] || '' : patternEl?.value?.trim() || '';
    if (isSubKind && !selectedSubs.length) {
      setMuteStatus('Select at least one community to mute.', { error: true });
      subsPickerBtn?.focus();
      return;
    }
    if (!isSubKind && !rawPattern) {
      setMuteStatus('Enter a word, phrase, or filter value first.', { error: true });
      patternEl?.focus();
      return;
    }

    const matchMode = modeView?.value || 'word';
    if ((kind === 'keyword' || kind === 'flair') && matchMode === 'regex') {
      const check = Model.validateSafeRegex(rawPattern);
      if (!check.ok) {
        setMuteStatus(check.error!, { error: true });
        patternEl?.focus();
        return;
      }
    }

    const targets = getSelectedTargets();
    const scope = isSubKind ? 'everywhere' : scopeView?.value || 'everywhere';
    const subreddits = isSubKind ? [] : scope === 'everywhere' ? [] : [...selectedSubs];
    if (!isSubKind && scope !== 'everywhere' && !subreddits.length) {
      setMuteStatus('Select at least one community for this scope.', { error: true });
      subsPickerBtn?.focus();
      return;
    }

    const expPreset = Model.EXPIRY_PRESETS.find((p) => p.id === (expiryView?.value || 'never'));
    const expiresAt =
      expiryView?.value === 'keep'
        ? editingExpiresAt
        : expPreset && expPreset.ms > 0
          ? Date.now() + expPreset.ms
          : 0;

    if (addBtn) addBtn.disabled = true;

    if (editingRuleId) {
      const res = await sendMutes({
        action: 'update-rule',
        id: editingRuleId,
        patch: {
          kind,
          pattern: rawPattern,
          matchMode,
          unless: unlessEl?.value?.trim() || '',
          targets: targets.length ? targets : ['title', 'comment'],
          scope,
          subreddits,
          expiresAt
        }
      });
      if (addBtn) addBtn.disabled = false;
      if (!res?.ok) {
        setMuteStatus(res?.error || 'Could not save mute rule.', { error: true });
        return;
      }
      currentStore = res.store || currentStore;
      resetForm();
      setMuteStatus('Rule updated.');
      return;
    }

    if (isSubKind && selectedSubs.length > 1) {
      let added = 0;
      for (const sub of selectedSubs) {
        const res = await sendMutes({
          action: 'add-rule',
          rule: {
            kind: 'subreddit',
            pattern: sub,
            matchMode: 'word',
            targets: ['title', 'comment'],
            scope: 'everywhere',
            subreddits: [],
            expiresAt
          }
        });
        if (res?.ok && res.store) {
          currentStore = res.store;
          if (!res.duplicate) added++;
        }
      }
      if (addBtn) addBtn.disabled = false;
      resetForm();
      setMuteStatus(
        added
          ? `Added ${added} community mute rule${added === 1 ? '' : 's'}.`
          : 'Selected communities are already muted.'
      );
      return;
    }

    const res = await sendMutes({
      action: 'add-rule',
      rule: {
        kind,
        pattern: rawPattern,
        matchMode,
        unless: unlessEl?.value?.trim() || '',
        targets: targets.length ? targets : ['title', 'comment'],
        scope,
        subreddits,
        expiresAt
      }
    });
    if (addBtn) addBtn.disabled = false;

    if (!res?.ok) {
      setMuteStatus(res?.error || 'Could not add mute rule.', { error: true });
      return;
    }
    currentStore = res.store || currentStore;
    resetForm();
    setMuteStatus(
      res.duplicate ? 'Rule already exists (enabled).' : `Added ${Model.reasonLabel(res.rule!)}.`
    );
  }

  addBtn?.addEventListener('click', handleSaveRule);
  cancelBtn?.addEventListener('click', () => {
    resetForm();
    setMuteStatus('');
  });
  patternEl?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleSaveRule();
    }
  });

  importResBtn?.addEventListener('click', () => {
    if (importResFile) {
      importResFile.value = '';
      importResFile.click();
    }
  });

  importResFile?.addEventListener('change', async () => {
    const file = importResFile.files?.[0];
    if (!file) return;
    let text = '';
    try {
      text = typeof file.text === 'function' ? await file.text() : '';
    } catch {
      setMuteStatus('Could not read the selected RES file.', { error: true });
      return;
    }
    const res = await sendMutes({ action: 'import-res', text });
    if (!res?.ok) {
      setMuteStatus(res?.error || 'Could not import RES rules.', { error: true });
      return;
    }
    currentStore = res.store || currentStore;
    renderRules();
    const skippedNote = res.skipped ? ` (${res.skipped} unsupported/unsafe skipped)` : '';
    setMuteStatus(`Imported ${res.added} RES mute rule${res.added === 1 ? '' : 's'}${skippedNote}.`);
  });

  openRedditBtn?.addEventListener('click', async () => {
    openRedditBtn.disabled = true;
    try {
      const active = await findActiveRedditTab();
      if (active) {
        let opened = false;
        try {
          opened =
            (
              await tabsApi!.sendMessage(
                active.tab.id,
                { scope: 'rt-mutes-page', action: 'open-manager' },
                { frameId: 0 }
              )
            )?.opened === true;
        } catch {}
        if (!opened && tabsApi?.update) {
          active.url.hash = 'rt-mutes';
          await tabsApi.update(active.tab.id, { url: active.url.href });
        }
      } else if (tabsApi?.create) {
        await tabsApi.create({ url: 'https://www.reddit.com/#rt-mutes' });
      }
      window.close?.();
    } catch {
      openRedditBtn.disabled = false;
      setMuteStatus('Couldn’t open on Reddit. Open a Reddit tab and try again.', { error: true });
    }
  });

  globalThis.RTPopupMutes = Object.freeze({ open, reload: loadRules, closeMenus: closeAllMuteMenus });

  initSubPicker();
  syncFormVisibility();
  if (document.getElementById('mute-rules-drawer')?.dataset.open === 'true') open();
})();
