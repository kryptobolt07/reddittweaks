/* Popup UI controller for Local Keyword & Content Muting rules + Data tab Thread Visit History. */
(() => {
  'use strict';
  const Model = globalThis.RTMuteModel;
  const runtime = globalThis.chrome?.runtime;
  if (!Model || !runtime?.sendMessage) return;

  const listEl = document.getElementById('mute-rules-list');
  const badgeEl = document.getElementById('mute-rules-badge');
  const statusEl = document.getElementById('mute-rules-status');
  const kindEl = document.getElementById('mute-kind');
  const patternEl = document.getElementById('mute-pattern');
  const modeEl = document.getElementById('mute-match-mode');
  const unlessEl = document.getElementById('mute-unless');
  const scopeEl = document.getElementById('mute-scope');
  const subsEl = document.getElementById('mute-subreddits');
  const expiryEl = document.getElementById('mute-expiry');
  const targetTitleEl = document.getElementById('mute-target-title');
  const targetCommentEl = document.getElementById('mute-target-comment');
  const targetBodyEl = document.getElementById('mute-target-body');
  const addBtn = document.getElementById('mute-add-btn');
  const importResBtn = document.getElementById('mute-import-res-btn');
  const importResFile = document.getElementById('mute-import-res-file');
  const keywordFieldsEl = document.getElementById('mute-keyword-fields');
  const subsRowEl = document.getElementById('mute-subs-row');

  const visitsStatsEl = document.getElementById('thread-visits-stats');
  const clearVisitsBtn = document.getElementById('clear-thread-visits');
  const visitsStatusEl = document.getElementById('thread-visits-status');

  let currentStore = Model.normalizeStore(null);

  function sendMutes(msg) {
    return Promise.resolve(runtime.sendMessage({ scope: 'rt-mutes', ...msg })).catch(() => ({ ok: false, error: 'Mute storage unavailable.' }));
  }

  function setMuteStatus(text, { error = false } = {}) {
    if (!statusEl) return;
    statusEl.classList.toggle('error', error);
    statusEl.textContent = text;
  }

  function syncFormVisibility() {
    if (!kindEl) return;
    const kind = kindEl.value;
    const isTextKind = kind === 'keyword' || kind === 'flair';
    if (keywordFieldsEl) keywordFieldsEl.hidden = !isTextKind;
    if (patternEl) {
      patternEl.placeholder = kind === 'user' ? 'username (without u/)'
        : kind === 'subreddit' ? 'subreddit (without r/)'
        : kind === 'domain' ? 'example.com'
        : kind === 'flair' ? 'flair text or /regex/'
        : 'word, phrase, or /regex/';
    }
    if (subsRowEl && scopeEl) {
      subsRowEl.hidden = scopeEl.value === 'everywhere';
    }
  }

  function ruleSummary(rule) {
    const parts = [rule.kind];
    if (rule.kind === 'keyword' || rule.kind === 'flair') {
      parts.push(rule.matchMode === 'word' ? 'whole word' : rule.matchMode);
    }
    if (rule.targets?.length) parts.push(rule.targets.join(' + '));
    if (rule.unless) parts.push(`unless "${rule.unless}"`);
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
      empty.textContent = 'No mute rules yet. Add a keyword, user, subreddit, domain, or flair above.';
      listEl.replaceChildren(empty);
      return;
    }

    const items = rules.map(rule => {
      const li = document.createElement('li');
      li.className = 'mute-rule-item';
      li.dataset.enabled = String(rule.enabled);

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
          renderRules();
          setMuteStatus('Rule removed.');
        } else {
          setMuteStatus(res?.error || 'Could not remove rule.', { error: true });
          del.disabled = false;
        }
      });

      li.append(toggle, copy, del);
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

  async function handleAddRule() {
    if (!patternEl || !kindEl) return;
    const kind = kindEl.value;
    const rawPattern = patternEl.value.trim();
    if (!rawPattern) {
      setMuteStatus('Enter a word, phrase, or filter value first.', { error: true });
      patternEl.focus();
      return;
    }

    const matchMode = modeEl?.value || 'word';
    if ((kind === 'keyword' || kind === 'flair') && matchMode === 'regex') {
      const check = Model.validateSafeRegex(rawPattern);
      if (!check.ok) {
        setMuteStatus(check.error, { error: true });
        patternEl.focus();
        return;
      }
    }

    const targets = [];
    if (targetTitleEl?.checked) targets.push('title');
    if (targetCommentEl?.checked) targets.push('comment');
    if (targetBodyEl?.checked) targets.push('body');

    const scope = scopeEl?.value || 'everywhere';
    const subreddits = scope === 'everywhere' ? [] : Model.normalizeSubList(subsEl?.value || '');
    if (scope !== 'everywhere' && !subreddits.length) {
      setMuteStatus('Enter at least one subreddit name for this scope.', { error: true });
      subsEl?.focus();
      return;
    }

    const expPreset = Model.EXPIRY_PRESETS.find(p => p.id === (expiryEl?.value || 'never'));
    const expiresAt = expPreset && expPreset.ms > 0 ? Date.now() + expPreset.ms : 0;

    if (addBtn) addBtn.disabled = true;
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
    patternEl.value = '';
    if (unlessEl) unlessEl.value = '';
    renderRules();
    setMuteStatus(res.duplicate ? 'Rule already exists (enabled).' : `Added ${Model.reasonLabel(res.rule)}.`);
  }

  kindEl?.addEventListener('change', syncFormVisibility);
  scopeEl?.addEventListener('change', syncFormVisibility);
  addBtn?.addEventListener('click', handleAddRule);
  patternEl?.addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleAddRule();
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

  // Expose live reload hook for Settings Backup import in popup.js
  globalThis.RTPopupMutes = Object.freeze({ reload: loadRules });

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

  syncFormVisibility();
  loadRules();
  refreshVisitStats();
})();
