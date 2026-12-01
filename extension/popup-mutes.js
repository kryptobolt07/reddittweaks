/* Popup UI controller for Local Keyword & Content Muting rules + Data tab Thread Visit History. */
(() => {
  'use strict';
  const Model = globalThis.RTMuteModel;
  const runtime = globalThis.chrome?.runtime;
  const tabsApi = globalThis.chrome?.tabs;
  if (!Model || !runtime?.sendMessage) return;

  const listEl = document.getElementById('mute-rules-list');
  const badgeEl = document.getElementById('mute-rules-badge');
  const statusEl = document.getElementById('mute-rules-status');
  const patternEl = document.getElementById('mute-pattern');
  const unlessEl = document.getElementById('mute-unless');
  const addBtn = document.getElementById('mute-add-btn');
  const cancelBtn = document.getElementById('mute-cancel-btn');
  const importResBtn = document.getElementById('mute-import-res-btn');
  const importResFile = document.getElementById('mute-import-res-file');
  const openRedditBtn = document.getElementById('mute-open-reddit-btn');
  const keywordFieldsEl = document.getElementById('mute-keyword-fields');
  const subsRowEl = document.getElementById('mute-subs-row');
  const subsPickerBtn = document.getElementById('mute-subs-picker');
  const subsMenuEl = document.getElementById('mute-subs-menu');
  const subsChipsEl = document.getElementById('mute-subs-chips');
  const targetChips = [...document.querySelectorAll('.mute-target-chip[data-mute-target]')];

  const visitsStatsEl = document.getElementById('thread-visits-stats');
  const clearVisitsBtn = document.getElementById('clear-thread-visits');
  const visitsStatusEl = document.getElementById('thread-visits-status');

  const isTouch = globalThis.matchMedia?.('(hover: none) and (pointer: coarse)')?.matches === true;
  const REDDIT_HOSTS = ['reddit.com', 'www.reddit.com', 'new.reddit.com', 'sh.reddit.com'];

  let currentStore = Model.normalizeStore(null);
  let editingRuleId = null;
  let selectedSubs = [];
  const iconCache = new Map();
  const choiceViews = new Map();
  let subMenuOpen = false;
  let subSearchInput = null;
  let subListEl = null;
  let subStatusEl = null;
  let subSuggestTimer = 0;
  let subSuggestGen = 0;
  let subSearching = false;
  let remoteSuggestions = [];

  function sendMutes(msg) {
    return Promise.resolve(runtime.sendMessage({ scope: 'rt-mutes', ...msg })).catch(() => ({ ok: false, error: 'Mute storage unavailable.' }));
  }

  function setMuteStatus(text, { error = false } = {}) {
    if (!statusEl) return;
    statusEl.classList.toggle('error', error);
    statusEl.textContent = text;
  }

  function positionMenu(trigger, menu, desiredWidth) {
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
    const top = below + height <= innerHeight - 8 ? below : above >= 8 ? above : Math.max(8, innerHeight - height - 8);
    menu.style.top = `${top}px`;
  }

  function closeSubMenu(focusTrigger = false) {
    if (!subsMenuEl || subsMenuEl.hidden) return;
    subsMenuEl.hidden = true;
    subMenuOpen = false;
    subsPickerBtn?.setAttribute('aria-expanded', 'false');
    if (focusTrigger) subsPickerBtn?.focus({ preventScroll: true });
  }

  function closeAllMuteMenus(except = null) {
    for (const view of choiceViews.values()) {
      if (view !== except && !view.menu.hidden) view.close(false);
    }
    if (except !== 'subs' && subMenuOpen) closeSubMenu(false);
  }

  function initMuteChoice(triggerId, onChange) {
    const trigger = document.getElementById(triggerId);
    const menuId = trigger?.getAttribute('aria-controls');
    const menu = menuId ? document.getElementById(menuId) : null;
    if (!trigger || !menu) return null;
    document.body.append(menu);
    const options = [...menu.querySelectorAll('[role="menuitemradio"]')];
    const key = trigger.dataset.muteChoice || triggerId;
    const view = {
      key,
      trigger,
      menu,
      options,
      value: trigger.dataset.value || options[0]?.dataset.value || ''
    };

    view.paint = () => {
      const chosen = options.find(o => o.dataset.value === view.value) || options[0];
      if (!chosen) return;
      view.value = chosen.dataset.value;
      trigger.dataset.value = view.value;
      const valSpan = trigger.querySelector('[data-choice-value]');
      if (valSpan) valSpan.textContent = chosen.dataset.short || chosen.textContent.trim();
      for (const option of options) {
        option.setAttribute('aria-checked', String(option === chosen));
        option.tabIndex = -1;
      }
    };

    view.setValue = (next, { silent = false } = {}) => {
      if (!options.some(o => o.dataset.value === next)) return;
      const changed = view.value !== next;
      view.value = next;
      view.paint();
      if (changed && !silent) onChange?.(next);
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
      (options.find(o => o.getAttribute('aria-checked') === 'true') || options[0])?.focus({ preventScroll: true });
    };

    trigger.addEventListener('click', () => (menu.hidden ? view.open() : view.close(false)));
    trigger.addEventListener('keydown', e => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        view.open();
      }
    });
    menu.addEventListener('keydown', e => {
      const index = options.indexOf(document.activeElement);
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        view.close(true);
      } else if (e.key === 'Tab') {
        view.close(false);
      } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) {
        e.preventDefault();
        const next = e.key === 'Home' ? 0
          : e.key === 'End' ? options.length - 1
          : (index + (e.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length;
        options[next]?.focus();
      }
    });

    for (const option of options) {
      option.addEventListener('click', () => {
        const next = option.dataset.value;
        view.close(true);
        view.setValue(next);
      });
    }

    document.addEventListener('click', e => {
      if (!menu.hidden && !menu.contains(e.target) && !trigger.contains(e.target)) view.close(false);
    });
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && !menu.hidden) view.close(true);
    });
    document.addEventListener('scroll', e => {
      if (!menu.hidden && !menu.contains(e.target)) view.close(false);
    }, true);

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
    const out = [];
    for (const chip of targetChips) {
      if (chip.getAttribute('aria-pressed') === 'true') {
        out.push(chip.dataset.muteTarget);
      }
    }
    return out;
  }

  function setSelectedTargets(targets) {
    const set = new Set(Array.isArray(targets) && targets.length ? targets : ['title', 'comment']);
    for (const chip of targetChips) {
      chip.setAttribute('aria-pressed', String(set.has(chip.dataset.muteTarget)));
    }
  }

  function cleanSubName(raw) {
    const s = String(raw || '').trim().replace(/^\/?r\//i, '').replace(/\/.*$/, '').toLowerCase();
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

  function renderSubChips() {
    if (subsPickerBtn) {
      const span = subsPickerBtn.querySelector('[data-choice-value]');
      const isSubKind = kindView?.value === 'subreddit';
      if (span) {
        span.textContent = selectedSubs.length === 0
          ? (isSubKind ? 'Select communities to mute…' : 'Select communities…')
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
    const chips = selectedSubs.map(sub => {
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
        selectedSubs = selectedSubs.filter(s => s !== sub);
        renderSubChips();
        if (subMenuOpen) renderSubOptions();
      });
      chip.append(label, remove);
      return chip;
    });
    subsChipsEl.replaceChildren(...chips);
  }

  function toggleSubSelection(sub) {
    const clean = cleanSubName(sub);
    if (!clean) return;
    if (selectedSubs.includes(clean)) {
      selectedSubs = selectedSubs.filter(s => s !== clean);
    } else if (kindView?.value === 'subreddit' && editingRuleId) {
      selectedSubs = [clean];
    } else if (selectedSubs.length < 30) {
      selectedSubs = [...selectedSubs, clean];
    }
    renderSubChips();
    if (subMenuOpen) renderSubOptions();
  }

  async function findActiveRedditTab() {
    if (!tabsApi?.query) return null;
    try {
      const [active] = await tabsApi.query({ active: true, currentWindow: true });
      if (active?.id && active.url) {
        const url = new URL(active.url);
        if (url.protocol === 'https:' && REDDIT_HOSTS.includes(url.hostname)) return { tab: active, url };
      }
      const redditTabs = await tabsApi.query({
        url: ['https://www.reddit.com/*', 'https://reddit.com/*', 'https://sh.reddit.com/*', 'https://new.reddit.com/*']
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

  async function fetchRemoteSubSuggestions(query) {
    const gen = ++subSuggestGen;
    const cleanQ = String(query || '').trim().replace(/^\/?r\//i, '');
    subSearching = cleanQ.length >= 2;
    if (subStatusEl) {
      subStatusEl.textContent = subSearching ? 'Searching Reddit…' : '';
      subStatusEl.hidden = !subSearching;
    }
    const active = await findActiveRedditTab();
    if (!active || !tabsApi?.sendMessage) {
      if (gen === subSuggestGen) {
        subSearching = false;
        if (subStatusEl) { subStatusEl.textContent = ''; subStatusEl.hidden = true; }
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
      const list = Array.isArray(res?.items) ? res.items : Array.isArray(res?.entries) ? res.entries : [];
      if (res?.ok && list.length) {
        remoteSuggestions = list.map(item => ({
          name: item?.name || item?.key || '',
          icon: item?.icon || '',
          matched: item?.matched === true || cleanQ.length >= 2
        })).filter(it => it.name);
        for (const item of remoteSuggestions) {
          if (item.icon) iconCache.set(item.name.toLowerCase(), item.icon);
        }
      } else if (cleanQ.length >= 2) {
        remoteSuggestions = [];
      }
    } catch {} finally {
      if (gen === subSuggestGen) {
        subSearching = false;
        if (subStatusEl) { subStatusEl.textContent = ''; subStatusEl.hidden = true; }
        if (subMenuOpen) renderSubOptions();
      }
    }
  }

  function renderSubOptions() {
    if (!subListEl) return;
    const rawQuery = subSearchInput?.value?.trim() || '';
    const normQuery = rawQuery.replace(/^\/?r\//i, '').toLowerCase();
    const merged = new Map();

    const addCandidate = (name, icon = '', { matched = false } = {}) => {
      const clean = cleanSubName(name);
      if (!clean) return;
      if (normQuery && !matched && !clean.includes(normQuery)) return;
      const prev = merged.get(clean);
      merged.set(clean, {
        name: clean,
        display: String(name || '').trim().replace(/^\/?r\//i, '') || clean,
        icon: icon || prev?.icon || iconCache.get(clean) || ''
      });
    };

    for (const s of selectedSubs) addCandidate(s);
    for (const item of remoteSuggestions) addCandidate(item?.name || item?.key, item?.icon || '', { matched: item?.matched === true });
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

    const nodes = list.map(entry => {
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
      const q = subSearchInput.value.trim().replace(/^\/?r\//i, '');
      if (q.length >= 2) remoteSuggestions = [];
      renderSubOptions();
      clearTimeout(subSuggestTimer);
      subSuggestTimer = setTimeout(() => fetchRemoteSubSuggestions(q), 150);
    });

    subSearchInput.addEventListener('keydown', e => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeSubMenu(true);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const exact = cleanSubName(subSearchInput.value);
        const firstBtn = subListEl.querySelector('.mute-sub-option');
        const pick = exact || firstBtn?.dataset?.sub || '';
        if (pick) {
          toggleSubSelection(pick);
          subSearchInput.value = '';
          renderSubOptions();
        }
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        subListEl.querySelector('.mute-sub-option')?.focus();
      }
    });

    subListEl.addEventListener('keydown', e => {
      const opts = [...subListEl.querySelectorAll('.mute-sub-option')];
      const idx = opts.indexOf(document.activeElement);
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeSubMenu(true);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        opts[(idx + 1) % Math.max(1, opts.length)]?.focus();
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (idx <= 0) subSearchInput.focus();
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
      subSearchInput.focus({ preventScroll: true });
      fetchRemoteSubSuggestions(subSearchInput.value.trim().replace(/^\/?r\//i, ''));
    });

    document.addEventListener('click', e => {
      if (subMenuOpen && !subsMenuEl.contains(e.target) && !subsPickerBtn.contains(e.target)) {
        closeSubMenu(false);
      }
    });
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && subMenuOpen) closeSubMenu(true);
    });
    document.addEventListener('scroll', e => {
      if (subMenuOpen && !subsMenuEl.contains(e.target)) closeSubMenu(false);
    }, true);
  }

  function syncFormVisibility() {
    const kind = kindView?.value || 'keyword';
    const isTextKind = kind === 'keyword' || kind === 'flair';
    const isSubKind = kind === 'subreddit';
    if (keywordFieldsEl) keywordFieldsEl.hidden = !isTextKind;
    if (patternEl) {
      patternEl.hidden = isSubKind;
      patternEl.placeholder = kind === 'user' ? 'Username (without u/)'
        : kind === 'domain' ? 'Domain, e.g. example.com'
        : kind === 'flair' ? 'Flair text or /regex/'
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
    expiryView?.setValue('never', { silent: true });
    setSelectedTargets(['title', 'comment']);
    if (addBtn) addBtn.textContent = 'Add';
    if (cancelBtn) cancelBtn.hidden = true;
    syncFormVisibility();
    renderRules();
  }

  function loadRuleIntoForm(rule) {
    editingRuleId = rule.id;
    kindView?.setValue(rule.kind || 'keyword', { silent: true });
    modeView?.setValue(rule.matchMode || 'word', { silent: true });
    scopeView?.setValue(rule.scope || 'everywhere', { silent: true });
    expiryView?.setValue('never', { silent: true });
    if (patternEl) patternEl.value = rule.kind === 'subreddit' ? '' : (rule.pattern || '');
    if (unlessEl) unlessEl.value = rule.unless || '';
    selectedSubs = rule.kind === 'subreddit'
      ? (cleanSubName(rule.pattern) ? [cleanSubName(rule.pattern)] : [])
      : [...(rule.subreddits || [])];
    setSelectedTargets(rule.targets);
    if (addBtn) addBtn.textContent = 'Save';
    if (cancelBtn) cancelBtn.hidden = false;
    syncFormVisibility();
    renderRules();
    if (rule.kind === 'subreddit') subsPickerBtn?.focus({ preventScroll: true });
    else patternEl?.focus({ preventScroll: true });
  }

  function ruleSummary(rule) {
    const parts = [];
    if (rule.kind === 'keyword' || rule.kind === 'flair') {
      parts.push(rule.matchMode === 'word' ? 'whole word' : rule.matchMode === 'regex' ? 'regex' : 'contains');
    } else {
      parts.push(rule.kind === 'subreddit' ? 'community' : rule.kind);
    }
    if (rule.kind === 'keyword' && rule.targets?.length) {
      const labels = { title: 'titles', comment: 'comments', body: 'post text' };
      parts.push(rule.targets.map(t => labels[t] || t).join(' + '));
    }
    if (rule.unless) parts.push(`unless “${rule.unless}”`);
    if (rule.scope === 'onlyOn' && rule.subreddits?.length) parts.push(`only r/${rule.subreddits.join(', r/')}`);
    if (rule.scope === 'everywhereBut' && rule.subreddits?.length) parts.push(`except r/${rule.subreddits.join(', r/')}`);
    if (rule.expiresAt > 0) {
      const remHrs = Math.max(1, Math.round((rule.expiresAt - Date.now()) / 3600000));
      parts.push(remHrs >= 24 ? `${Math.round(remHrs / 24)}d left` : `${remHrs}h left`);
    }
    return parts.join(' · ');
  }

  function renderRules() {
    if (!listEl) return;
    const rules = currentStore.rules || [];
    const activeCount = rules.filter(r => r.enabled).length;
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

    const items = rules.map(rule => {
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
      li.append(toggle, copy, actions);
      return li;
    });
    listEl.replaceChildren(...items);
  }

  async function loadRules() {
    if (!listEl) return;
    const res = await sendMutes({ action: 'get' });
    if (res?.ok && res.store) {
      currentStore = res.store;
      renderRules();
    }
  }

  async function handleSaveRule() {
    const kind = kindView?.value || 'keyword';
    const isSubKind = kind === 'subreddit';
    const rawPattern = isSubKind ? (selectedSubs[0] || '') : (patternEl?.value?.trim() || '');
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
        setMuteStatus(check.error, { error: true });
        patternEl?.focus();
        return;
      }
    }

    const targets = getSelectedTargets();
    const scope = isSubKind ? 'everywhere' : (scopeView?.value || 'everywhere');
    const subreddits = isSubKind ? [] : (scope === 'everywhere' ? [] : [...selectedSubs]);
    if (!isSubKind && scope !== 'everywhere' && !subreddits.length) {
      setMuteStatus('Select at least one community for this scope.', { error: true });
      subsPickerBtn?.focus();
      return;
    }

    const expPreset = Model.EXPIRY_PRESETS.find(p => p.id === (expiryView?.value || 'never'));
    const expiresAt = expPreset && expPreset.ms > 0 ? Date.now() + expPreset.ms : 0;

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
          rule: { kind: 'subreddit', pattern: sub, matchMode: 'word', targets: ['title', 'comment'], scope: 'everywhere', subreddits: [], expiresAt }
        });
        if (res?.ok && res.store) {
          currentStore = res.store;
          if (!res.duplicate) added++;
        }
      }
      if (addBtn) addBtn.disabled = false;
      resetForm();
      setMuteStatus(added ? `Added ${added} community mute rule${added === 1 ? '' : 's'}.` : 'Selected communities are already muted.');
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
    setMuteStatus(res.duplicate ? 'Rule already exists (enabled).' : `Added ${Model.reasonLabel(res.rule)}.`);
  }

  addBtn?.addEventListener('click', handleSaveRule);
  cancelBtn?.addEventListener('click', () => {
    resetForm();
    setMuteStatus('');
  });
  patternEl?.addEventListener('keydown', e => {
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
          opened = (await tabsApi.sendMessage(active.tab.id, { scope: 'rt-mutes-page', action: 'open-manager' }, { frameId: 0 }))?.opened === true;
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

  globalThis.RTPopupMutes = Object.freeze({ reload: loadRules, closeMenus: closeAllMuteMenus });

  // Data tab: Thread visit history stats + two-click Clear
  let visitsArmed = null;
  function disarmVisits() {
    if (!visitsArmed) return;
    clearTimeout(visitsArmed.timer);
    clearVisitsBtn?.classList.remove('confirming');
    if (clearVisitsBtn) clearVisitsBtn.textContent = visitsArmed.label;
    visitsArmed = null;
  }

  async function refreshVisitStats() {
    if (!visitsStatsEl) return;
    const res = await Promise.resolve(runtime.sendMessage({ scope: 'rt-thread-visits', action: 'stats' })).catch(() => null);
    if (!res?.ok) {
      visitsStatsEl.textContent = 'Visit history stats unavailable.';
      return;
    }
    const posts = res.posts || 0;
    const accounts = res.accounts || 0;
    visitsStatsEl.textContent = posts === 0
      ? 'No thread visits stored on this device.'
      : `${posts.toLocaleString()} tracked thread${posts === 1 ? '' : 's'} across ${accounts} account${accounts === 1 ? '' : 's'}.`;
  }

  clearVisitsBtn?.addEventListener('click', async () => {
    if (!visitsArmed) {
      visitsArmed = {
        label: clearVisitsBtn.textContent,
        timer: setTimeout(disarmVisits, 5000)
      };
      clearVisitsBtn.classList.add('confirming');
      clearVisitsBtn.textContent = 'Confirm clear';
      if (visitsStatusEl) visitsStatusEl.textContent = 'Clears saved thread visit timestamps and unread counters for every account on this device. Click Confirm clear to proceed.';
      return;
    }
    disarmVisits();
    clearVisitsBtn.disabled = true;
    const res = await Promise.resolve(runtime.sendMessage({ scope: 'rt-thread-visits', action: 'clear' })).catch(() => null);
    clearVisitsBtn.disabled = false;
    if (res?.ok) {
      if (visitsStatusEl) visitsStatusEl.textContent = 'Thread visit history cleared.';
      refreshVisitStats();
    } else if (visitsStatusEl) {
      visitsStatusEl.textContent = 'Could not clear thread visit history. Please retry.';
    }
  });

  document.getElementById('tab-data')?.addEventListener('click', () => refreshVisitStats());

  initSubPicker();
  syncFormVisibility();
  loadRules();
  refreshVisitStats();
})();
