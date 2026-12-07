/* Worker broker for Local Keyword & Content Muting rules (rt-mute-rules-v1).
   Validates every rule via RTMuteModel (including ReDoS safety) and broadcasts
   live updates across open Reddit tabs. */
(() => {
  'use strict';
  if (globalThis.RTMuteBroker) return;
  const Model = globalThis.RTMuteModel as RTMuteModelApi;
  if (!Model) return;
  type Sender = RTMessageSender | undefined;

  let writeQueue: Promise<unknown> = Promise.resolve();

  const isPopup = (sender: Sender) =>
    (sender?.frameId ?? 0) === 0 && sender?.url?.split(/[?#]/, 1)[0] === chrome.runtime.getURL('popup.html');

  const isRedditTop = (sender: Sender) => {
    try {
      const u = new URL(sender?.url || sender?.tab?.url || '');
      return (
        (sender?.frameId == null || sender.frameId === 0) &&
        u.protocol === 'https:' &&
        !u.port &&
        ['reddit.com', 'www.reddit.com', 'new.reddit.com', 'sh.reddit.com'].includes(u.hostname)
      );
    } catch {
      return false;
    }
  };

  async function readStore({ pruneExpired = false } = {}) {
    const stored = await chrome.storage.local.get(Model.STORAGE_KEY);
    return Model.normalizeStore(stored?.[Model.STORAGE_KEY], { pruneExpired, now: Date.now() });
  }

  async function saveStore(store: unknown) {
    const clean = Model.normalizeStore(store, { pruneExpired: true, now: Date.now() });
    await chrome.storage.local.set({ [Model.STORAGE_KEY]: clean });
    // Not awaited: a frozen or busy tab must never hold up the answer, or the changes queued behind it.
    Promise.resolve(chrome.tabs!.query({ url: ['https://reddit.com/*', 'https://*.reddit.com/*'] }))
      .then((tabs: { id?: number }[]) => {
        for (const tab of tabs) {
          if (Number.isInteger(tab?.id))
            Promise.resolve(
              chrome.tabs!.sendMessage(
                tab.id,
                { scope: 'rt-mutes', action: 'rules-changed', store: clean },
                { frameId: 0 }
              )
            ).catch(() => {});
        }
      })
      .catch(() => {});
    return clean;
  }

  async function handle(
    message: RTMuteBrokerMessage,
    sender: RTMessageSender | undefined
  ): Promise<RTMuteBrokerReply> {
    if (sender?.id !== chrome.runtime.id) throw Error('Invalid extension sender.');
    const popup = isPopup(sender);
    const reddit = isRedditTop(sender);
    if (!popup && !reddit) throw Error('Mute rules are only available on Reddit.');

    const action = message?.action;
    if (action === 'get') {
      return { ok: true, store: await readStore({ pruneExpired: true }) };
    }

    if (action === 'add-rule') {
      const raw = message.rule;
      if (!raw || typeof raw !== 'object') throw Error('Invalid mute rule.');
      if ((raw.kind === 'keyword' || raw.kind === 'flair') && raw.matchMode === 'regex') {
        const check = Model.validateSafeRegex(raw.pattern);
        if (!check.ok) throw Error((check as { error: string }).error);
      }
      const rule = Model.normalizeRule({ ...raw, createdAt: Date.now() });
      if (!rule) throw Error('Invalid mute rule pattern.');
      const current = await readStore({ pruneExpired: true });
      if (current.rules.length >= Model.MAX_RULES) {
        throw Error(`Maximum of ${Model.MAX_RULES} mute rules reached.`);
      }
      // Avoid exact duplicates on quick-mute
      const dup = current.rules.find(
        (r) =>
          r.kind === rule.kind &&
          r.matchMode === rule.matchMode &&
          r.scope === rule.scope &&
          (r.caseSensitive
            ? r.pattern === rule.pattern
            : r.pattern.toLowerCase() === rule.pattern.toLowerCase()) &&
          r.subreddits.join(',') === rule.subreddits.join(',')
      );
      if (dup) {
        if (!dup.enabled) {
          dup.enabled = true;
          const saved = await saveStore(current);
          return { ok: true, rule: dup, store: saved, duplicate: true };
        }
        return { ok: true, rule: dup, store: current, duplicate: true };
      }
      current.rules.unshift(rule);
      const saved = await saveStore(current);
      return { ok: true, rule, store: saved };
    }

    if (action === 'remove-rule') {
      const id = typeof message.id === 'string' ? message.id.trim() : '';
      if (!id) throw Error('Missing rule ID.');
      const current = await readStore();
      const before = current.rules.length;
      current.rules = current.rules.filter((r) => r.id !== id);
      if (current.rules.length === before) return { ok: true, removed: false, store: current };
      const saved = await saveStore(current);
      return { ok: true, removed: true, store: saved };
    }

    if (action === 'toggle-rule') {
      const id = typeof message.id === 'string' ? message.id.trim() : '';
      const current = await readStore();
      const target = current.rules.find((r) => r.id === id);
      if (!target) throw Error('Rule not found.');
      target.enabled = typeof message.enabled === 'boolean' ? message.enabled : !target.enabled;
      const saved = await saveStore(current);
      return { ok: true, rule: target, store: saved };
    }

    if (action === 'update-rule') {
      const current = await readStore();
      const targetId =
        typeof message.id === 'string' && message.id.trim()
          ? message.id.trim()
          : typeof message.rule?.id === 'string'
            ? message.rule.id.trim()
            : '';
      if (!targetId) throw Error('Missing rule ID.');
      const idx = current.rules.findIndex((r) => r.id === targetId);
      if (idx < 0) throw Error('Rule not found.');
      const raw =
        message.rule && typeof message.rule === 'object'
          ? { ...current.rules[idx], ...message.rule, id: targetId }
          : {
              ...current.rules[idx],
              ...(message.patch && typeof message.patch === 'object' ? message.patch : {}),
              id: targetId
            };
      if ((raw.kind === 'keyword' || raw.kind === 'flair') && raw.matchMode === 'regex') {
        const check = Model.validateSafeRegex(raw.pattern);
        if (!check.ok) throw Error((check as { error: string }).error);
      }
      const next = Model.normalizeRule(raw);
      if (!next) throw Error('Invalid mute rule.');
      current.rules[idx] = next;
      const saved = await saveStore(current);
      return { ok: true, rule: next, store: saved };
    }

    if (action === 'set-allowlist') {
      const current = await readStore();
      current.allowlistSubreddits = Model.normalizeSubList(message.subreddits, Model.MAX_ALLOWLIST_SUBS);
      return { ok: true, store: await saveStore(current) };
    }

    // Replaces everything, so only the popup's backup import may: a page's copy can be out of date, or empty after a
    // failed read, and would wipe the rules.
    if (action === 'save-store') {
      if (!popup) throw Error('Open the popup to replace mute rules.');
      const saved = await saveStore(message.store);
      return { ok: true, store: saved };
    }

    if (action === 'import-res') {
      const parsed = Model.importResFilteReddit(message.text);
      if (!parsed.ok) throw Error((parsed as { error: string }).error);
      const current = await readStore({ pruneExpired: true });
      const merged = Model.mergeImportedRules(current, parsed.rules);
      const saved = await saveStore(merged.store);
      return { ok: true, added: merged.added, skipped: parsed.skipped, store: saved };
    }

    throw Error('Unknown mute action.');
  }

  const onMessage = (
    message: RTMuteBrokerMessage | undefined,
    sender: RTMessageSender,
    respond: (response: unknown) => void
  ) => {
    if (message?.scope !== 'rt-mutes') return;
    const isRead = message.action === 'get';
    const work = isRead
      ? handle(message!, sender)
      : (writeQueue = writeQueue.catch(() => {}).then(() => handle(message!, sender)));
    work.then(respond, (err) =>
      respond({ ok: false, error: (err as Error | undefined)?.message || 'Mute rules unavailable.' })
    );
    return true;
  };
  if (globalThis.RTBackground) globalThis.RTBackground.register('rt-mutes', onMessage);
  else chrome.runtime.onMessage.addListener(onMessage);

  globalThis.RTMuteBroker = Object.freeze({ handle });
})();
