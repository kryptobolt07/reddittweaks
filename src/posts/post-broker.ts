/* Opt-in, credential-free public archive requests. Own-removal responses reuse bounded browser-session memory. */
import {
  BrokerMessage,
  BrokerResponse,
  BrokerSender,
  authorized,
  cached,
  clearCache,
  commentContexts,
  disabled,
  enabled,
  env,
  fail,
  loadBackoff,
  ownArchiveAccount,
  ownArchiveAllowed,
  ownArchiveQueue,
  paceOwnArchive,
  pending,
  profiles,
  readSettings,
  rememberCached,
  request,
  subscribers,
  titles,
  ttl
} from './archive-http';
import {
  archiveComments,
  archiveParents,
  archiveRecover,
  archiveRemoval,
  archiveThreadComments,
  rememberCommentContexts
} from './archive-comments';
import { archiveAggregate, archiveFeedAuthors, archiveSearch, archiveSubreddit } from './archive-search';
(() => {
  'use strict';
  env.Model = globalThis.RTPostModel;
  env.ownMemo = globalThis.RTArchiveMemo?.create({ storage: chrome.storage.session });
  env.backoffLoaded = loadBackoff();
  async function handle(
    message: BrokerMessage | undefined,
    sender: BrokerSender
  ): Promise<BrokerResponse | undefined> {
    if (message?.scope !== 'rt-posts') return;
    if (message.action === 'get-settings') {
      let u: URL | undefined;
      try {
        u = new URL((sender?.url === 'about:blank' && sender?.tab?.url ? sender.tab.url : sender?.url)!);
      } catch {}
      const validFrame = sender?.frameId == null || (Number.isInteger(sender.frameId) && sender.frameId >= 0);
      const redditHost =
        typeof u?.hostname === 'string' && /^(?:[a-z0-9-]+\.)*reddit\.com$/i.test(u.hostname);
      if (
        sender?.id !== chrome.runtime.id ||
        !validFrame ||
        u?.protocol !== 'https:' ||
        !redditHost ||
        u.port ||
        (sender.origin && sender.origin !== u.origin)
      )
        return fail('Settings require a Reddit page.', 'forbidden');
      if (Number.isInteger(sender.tab?.id)) {
        if (subscribers.size >= 30) subscribers.delete(subscribers.values().next().value!);
        subscribers.add(sender.tab!.id!);
      }
      return { ok: true, settings: await readSettings() };
    }
    if (message.action === 'archive-parents') return archiveParents(message, sender);
    if (message.action === 'archive-recover') return archiveRecover(message, sender);
    if (message.action === 'archive-removal') return archiveRemoval(message, sender);
    if (message.action === 'archive-comments') return archiveComments(message, sender);
    if (message.action === 'archive-thread-comments') return archiveThreadComments(message, sender);
    if (message.action === 'archive-feed-authors') return archiveFeedAuthors(message, sender);
    if (message.action === 'archive-search') return archiveSearch(message, sender);
    if (message.action === 'archive-aggregate') return archiveAggregate(message, sender);
    if (message.action === 'archive-subreddit') return archiveSubreddit(message, sender);
    const kind = (message.kind || 'post') as 'post' | 'comment';
    if (!['post', 'comment'].includes(kind) || (message.action === 'archive-ids' && kind !== 'post'))
      return fail('Invalid content type.', 'invalid-request');
    if (!['archive-profile', 'archive-ids'].includes(message.action as string))
      return fail('Unknown archive action.', 'invalid-request');
    const ids = message.action === 'archive-ids' ? message.ids : null;
    if (
      message.action === 'archive-ids' &&
      (!Array.isArray(ids) || ids.length !== 1 || !ids.every(env.Model.validateId))
    )
      return fail('Invalid post IDs.', 'invalid-request');
    const normalizedIds = ids ? (ids as string[]).map((id) => id.toLowerCase().replace(/^t3_/, '')) : null;
    if (!ids && !env.Model.validateUsername(message.username))
      return fail('Invalid username.', 'invalid-request');
    const username = ids ? '' : (message.username as string).toLowerCase(),
      before = message.before as number | null | undefined;
    if (
      before != null &&
      (typeof before !== 'number' || !Number.isSafeInteger(before) || before <= 0 || before > 32503680000)
    )
      return fail('Invalid archive cursor.', 'invalid-request');
    if (!authorized(sender, username, normalizedIds))
      return fail('Archive requests require the matching Reddit profile.', 'forbidden');
    if (!(await enabled())) return disabled();
    if (message.purpose === 'removal-history') {
      if (ids) return fail('Invalid archive history request.', 'invalid-request');
      const me = await ownArchiveAccount(message, sender, username);
      if (!me) return fail('The signed-in account changed.', 'forbidden');
      const epoch = env.ownArchiveEpoch;
      if (env.ownMemo)
        return ownArchiveQueue(
          async () => {
            if (!(await ownArchiveAllowed(message, sender, me, epoch)))
              return fail('The archive preference or signed-in account changed.', 'forbidden');
            const key = me.owner + ':' + username + ':history:' + kind + ':' + (before ?? 'initial'),
              stored = (await env.ownMemo!.get([key])) as Record<string, BrokerResponse>;
            if (Object.hasOwn(stored, key)) {
              if (!(await ownArchiveAllowed(message, sender, me, epoch)))
                return fail('The archive preference or signed-in account changed.', 'forbidden');
              return stored[key]!;
            }
            const value = await paceOwnArchive(async () =>
              (await ownArchiveAllowed(message, sender, me, epoch))
                ? request(username, before, null, kind, { titles: 'removed' })
                : fail('The archive preference or signed-in account changed.', 'forbidden')
            );
            if (!(await ownArchiveAllowed(message, sender, me, epoch)))
              return fail('The archive preference or signed-in account changed.', 'forbidden');
            if (value.ok) await env.ownMemo!.put([{ key, value, ttl: 21600000 }], epoch);
            return value;
          },
          { low: true }
        );
    }
    const profileKey = ids ? 'ids:' + normalizedIds!.join(',') : kind + ':' + username,
      key = profileKey + ':' + (before ?? 'initial');
    const saved = cached(key);
    if (saved) return saved.value;
    if (pending.has(key)) return pending.get(key)!;
    if (pending.size >= 50) return fail('Too many archive requests.', 'busy');
    const previous = profiles.get(profileKey) || Promise.resolve(),
      operation = previous
        .catch(() => {})
        .then(() =>
          request(username, before, normalizedIds, kind, { force: message.force === true && !ids })
        );
    pending.set(key, operation);
    profiles.set(profileKey, operation);
    try {
      const value = await operation;
      if (!(await enabled())) return disabled();
      if (value.ok) {
        rememberCached(key, value, ttl);
      }
      return value;
    } finally {
      pending.delete(key);
      if (profiles.get(profileKey) === operation) profiles.delete(profileKey);
    }
  }
  // Only normalized public preferences cross the worker boundary. Chat storage stays trusted-only.
  chrome.storage.onChanged?.addListener(async (changes, area) => {
    if (area !== 'local' || !changes[globalThis.RTRuntime.SETTINGS_STORAGE_KEY]) return;
    clearCache();
    titles.clear();
    commentContexts.clear();
    if (
      env.Model.normalizeSettings(changes[globalThis.RTRuntime.SETTINGS_STORAGE_KEY].newValue)
        .archiveDiscovery !== true
    ) {
      env.ownArchiveEpoch++;
      await env.ownMemo?.clear();
    }
    // Every open Reddit tab, looked up now: the worker sleeps after ~30 s idle and forgets the tabs that asked for
    // settings, so a popup change made later never reached them until a reload (seen 2026-11-19).
    const targets = new Set(subscribers);
    try {
      for (const tab of ((await chrome.tabs?.query?.({
        url: ['https://*.reddit.com/*', 'https://reddit.com/*']
      })) as { id?: number }[] | undefined) || [])
        if (Number.isInteger(tab.id)) targets.add(tab.id!);
    } catch {}
    const settings = env.Model.normalizeSettings(changes[globalThis.RTRuntime.SETTINGS_STORAGE_KEY].newValue);
    for (const id of targets) {
      Promise.resolve(
        chrome.tabs?.sendMessage(id, { scope: 'rt-posts', action: 'settings-changed', settings })
      ).catch(() => subscribers.delete(id));
    }
  });
  const onMessage = (
    message: BrokerMessage | undefined,
    sender: BrokerSender,
    sendResponse: (response: unknown) => void
  ) => {
    if (message?.scope !== 'rt-posts') return;
    sender = {
      ...sender,
      page: typeof message.pageUrl === 'string' && message.pageUrl.length < 4096 ? message.pageUrl : undefined
    };
    handle(message, sender)
      .then(
        async (value) => {
          const monitor = message.action === 'archive-removal' && message.monitor === true;
          if (
            message.action !== 'get-settings' &&
            value?.ok &&
            !(await enabled(
              ['archive-recover', 'archive-comments'].includes(message.action as string),
              monitor
            ))
          )
            value = disabled();
          if (monitor && value?.ok) {
            const me = await globalThis.RTRemovalBroker?.verify(sender, message.username as string);
            if (!me || me.owner !== message.owner)
              value = fail('The signed-in account changed.', 'forbidden');
          }
          if (
            message.action === 'archive-recover' &&
            value?.ok &&
            !authorized(sender, message.username as string, null)
          )
            value = fail('Archive recovery requires the matching Reddit profile.', 'forbidden');
          rememberCommentContexts(message, sender, value);
          sendResponse(value);
        },
        () => sendResponse(fail('Archive request failed.'))
      )
      .catch(() => sendResponse(fail('Archive request failed.')));
    return true;
  };
  if (globalThis.RTBackground) globalThis.RTBackground.register('rt-posts', onMessage);
  else chrome.runtime.onMessage.addListener(onMessage);
})();
