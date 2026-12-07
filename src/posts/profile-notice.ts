/* Early profile presentation only; independent of the discovery/model scripts. */
import { watchDocumentChildren } from '../core/document-observer';
import { env } from './profile-notice/state';
import { completeBlockedProfile, resolveBlockedNotice, updateBlockedHold } from './profile-notice/blocked';
import {
  heldAlert,
  holdAlert,
  permalinkComment,
  releaseAlert,
  resolveCommentAlert
} from './profile-notice/comment-alert';
import {
  linkSuspendedCards,
  notFoundNotice,
  unavailableNotice,
  unavailableSelector,
  unavailableState
} from './profile-notice/unavailable';

(() => {
  'use strict';
  if (window.top !== window || !globalThis.chrome?.runtime?.id) return;
  let enabled = true,
    restore = false,
    settingsKnown = false,
    enabledApplied = false,
    revision = 0,
    restoreRevision = 0;
  // This script runs at document_start, before post-model.js exists, so it keeps one small
  // copy of the notice wording (same patterns as RTPostModel.noticeStatus). Once post-model
  // has loaded into this same isolated world, its shared test is used instead.
  const noticePattern =
    /^(?:\[deleted\]|comment deleted by user|\[\s*deleted by user\s*\]|\[removed\]|comment removed by moderator|\[\s*removed by (?:moderator|reddit)\s*\])$/i;
  const isNotice = (text: string) =>
    globalThis.RTPostModel?.noticeStatus
      ? Boolean(globalThis.RTPostModel.noticeStatus(text))
      : noticePattern.test(String(text || '').trim());
  const isRemoval = (text: string) =>
    globalThis.RTPostModel?.noticeStatus
      ? globalThis.RTPostModel.noticeStatus(text) === 'removed'
      : /^\[\s*removed(?: by (?:moderator|reddit))?\s*\]$|^comment removed by moderator$/i.test(text.trim());
  // A comment's own notice is its first non-empty own body paragraph; a later "[removed]"
  // paragraph is user text.
  const ownNotice = (comment: Element): HTMLElement | null => {
    if (globalThis.RTPostModel) return RTPostModel.noticeParagraph(comment) as HTMLElement | null;
    const skip =
      'shreddit-comment,#comment-children,[slot="children"],summary,[slot="actionRow"],[slot="commentMeta"],[data-rt-recovered-text]';
    const nodes = [comment.firstElementChild];
    while (nodes.length) {
      const node = nodes.pop();
      if (!node) continue;
      if (node.nextElementSibling) nodes.push(node.nextElementSibling);
      if (node.matches(skip)) continue;
      if (node.tagName === 'P') {
        const text = node.textContent!.trim();
        if (text) return isNotice(text) ? (node as HTMLElement) : null;
      }
      if (node.firstElementChild) nodes.push(node.firstElementChild);
    }
    return null;
  };
  // Mark a comment's own removal notice in the mutation microtask, before
  // paint and before the slower document_idle restorer or its 200ms scan.
  function prepareComments(doc: Document, records?: MutationRecord[] | Event) {
    const candidates = new Set<HTMLElement>(),
      selector = 'main shreddit-comment[thingid]';
    if (Array.isArray(records)) {
      for (const record of records) {
        if (record.target.nodeType === 1) {
          const parent = (record.target as Element).closest<HTMLElement>(selector);
          if (parent) candidates.add(parent);
        }
        for (const node of record.addedNodes)
          if (node.nodeType === 1) {
            if ((node as HTMLElement).matches(selector)) candidates.add(node as HTMLElement);
            for (const comment of (node as Element).querySelectorAll<HTMLElement>(selector))
              candidates.add(comment);
          }
      }
    } else for (const comment of doc.querySelectorAll<HTMLElement>(selector)) candidates.add(comment);
    const post = window.location.pathname.match(/\/comments\/([a-z0-9]{1,10})(?:\/|$)/i)?.[1]?.toLowerCase();
    for (const comment of candidates) {
      if (
        comment.closest('[data-rt-ui="archive-subreddit"]') ||
        comment.hasAttribute('data-rt-settled') ||
        (comment.getAttribute('postid') && comment.getAttribute('postid')!.toLowerCase() !== 't3_' + post)
      )
        continue;
      const notice = ownNotice(comment);
      if (!notice || isRemoval(notice.textContent!)) continue;
      notice.dataset.rtNotice = 'true';
      notice.dataset.rtHold = '';
      comment.setAttribute('data-rt-pending', '');
      if (notice.nextElementSibling?.hasAttribute('data-rt-skeleton')) continue;
      const skeleton = doc.createElement('div');
      skeleton.className = 'rt-skeleton';
      skeleton.dataset.rtSkeleton = 'true';
      skeleton.setAttribute('aria-hidden', 'true');
      const reduced = doc.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      for (const width of [86, 55]) {
        const line = doc.createElement(reduced ? 'span' : 'faceplate-shimmer');
        line.className = 'rt-skeleton-line' + (reduced ? ' rt-skeleton-fallback' : '');
        if (!reduced) line.setAttribute('shape', 'pill');
        line.style.width = width + '%';
        skeleton.append(line);
      }
      notice.after(skeleton);
    }
  }
  function setRestoreEnabled(value?: boolean) {
    restoreRevision++;
    restore = value === true;
    refresh();
    if (!restore && heldAlert.node) releaseAlert(heldAlert.node);
  }
  // Hold matching community notices while settings load, then retain the hold only for an explicit
  // archive URL/thread or automatic mode. Mutation microtasks run before the native notice can paint.
  // subreddit-archive.js owns the modal afterwards; this only releases it if that never happens.
  let archiveOn = true,
    communityOn = false,
    automatic = false,
    holdExpired = false,
    holdTimer = 0,
    holdRoute = '',
    communityLoader: HTMLElement | null = null;
  const holdAttr = 'data-rt-subreddit-hold',
    mountedAttr = 'data-rt-subreddit-mounted',
    modalWording = /\bis (?:banned|private)\.?$/i;
  function releaseModal(modal: HTMLElement) {
    if (modal.hasAttribute(mountedAttr)) return;
    modal.removeAttribute(holdAttr);
    modal.style.removeProperty('display');
  }
  const heldModals = new Set<HTMLElement>();
  const modalSelector = 'guard-community-modal[subredditname]';
  function holdModals(doc: Document, loc: Location, records?: MutationRecord[] | Event) {
    const path = loc?.pathname || '',
      match = path.match(/^\/r\/([A-Za-z0-9_]{2,21})(?:\/comments\/[a-z0-9]{1,10}(?:\/.*)?)?\/?$/i);
    const requested =
      new URLSearchParams(loc?.search || '').get('rt_view') === 'archive' || /\/comments\//i.test(path);
    const route = path + '?archive=' + requested;
    if (holdRoute !== route) {
      clearTimeout(holdTimer);
      holdTimer = 0;
      holdExpired = false;
      holdRoute = route;
    }
    const wanted =
      !holdExpired &&
      Boolean(match) &&
      (!settingsKnown || (enabled && archiveOn && communityOn && (automatic || requested)));
    doc.documentElement?.toggleAttribute('data-rt-community-pending', wanted);
    for (const modal of heldModals)
      if (!wanted || !modal.isConnected || modal.hasAttribute(mountedAttr)) {
        releaseModal(modal);
        heldModals.delete(modal);
      }
    if (wanted) {
      const candidates = new Set(heldModals);
      if (!Array.isArray(records)) {
        for (const modal of doc.querySelectorAll<HTMLElement>(modalSelector)) candidates.add(modal);
      } else
        for (const record of records) {
          const parent = (record.target as HTMLElement).closest?.<HTMLElement>(modalSelector);
          if (parent) candidates.add(parent);
          for (const node of record.addedNodes) {
            if ((node as HTMLElement).matches?.(modalSelector)) candidates.add(node as HTMLElement);
            else if ((node as Element).firstElementChild && !(node as Element).closest('[data-rt-ui]'))
              for (const modal of (node as Element).querySelectorAll<HTMLElement>(modalSelector))
                candidates.add(modal);
          }
        }
      for (const modal of candidates) {
        if (!modal.isConnected || modal.hasAttribute(mountedAttr)) continue;
        // The title may not have been parsed yet: hold first, and let go once it names another state (e.g. quarantine).
        const title = modal.querySelector('[slot="title"]')?.textContent!.replace(/\s+/g, ' ').trim() || '';
        if (
          modal.getAttribute('subredditname')?.toLowerCase() !== match![1].toLowerCase() ||
          (title && !modalWording.test(title))
        ) {
          if (modal.hasAttribute(holdAttr)) releaseModal(modal);
          heldModals.delete(modal);
          continue;
        }
        heldModals.add(modal);
        if (!modal.hasAttribute(holdAttr)) {
          modal.setAttribute(holdAttr, 'true');
          modal.style.setProperty('display', 'none', 'important');
        }
      }
    }
    const waiting = heldModals.values().next().value;
    if (!waiting) {
      clearTimeout(holdTimer);
      holdTimer = 0;
      communityLoader?.remove();
      communityLoader = null;
      return;
    }
    if (!communityLoader) {
      communityLoader = doc.createElement('div');
      communityLoader.dataset.rtUi = 'community-startup-loader';
      communityLoader.className = 'rt-sra-halo-wrap';
      communityLoader.setAttribute('role', 'status');
      communityLoader.setAttribute('aria-label', 'Loading community');
      const halo = doc.createElement('shreddit-loading');
      halo.className = 'rt-sra-halo';
      halo.setAttribute('aria-hidden', 'true');
      communityLoader.append(halo);
    }
    if (communityLoader.nextElementSibling !== waiting) waiting.before(communityLoader);
    if (!holdTimer)
      holdTimer = setTimeout(() => {
        holdExpired = true;
        refresh([]);
      }, 2000);
  }
  function refresh(records?: MutationRecord[] | Event) {
    const doc = globalThis.document || window.document;
    if (!doc) return;
    const loc = window.location || globalThis.location;
    holdModals(doc, loc, records);
    updateBlockedHold(doc, loc);
    if (enabled && settingsKnown) linkSuspendedCards(doc, records);
    const profile = /^\/user\/[\w-]{1,20}(?:\/(?:submitted|comments|search))?\/?$/i.test(loc?.pathname || '');
    // Post pages: let CSS show a skeleton over removal titles until restoration settles.
    const restoreHere =
      restore &&
      !doc.documentElement?.hasAttribute('data-rt-subreddit-archive') &&
      /^\/(?:r\/[^/]+\/|user\/[^/]+\/)?comments\/[a-z0-9]{1,10}(?:\/|$)/i.test(loc?.pathname || '');
    // Held before settings arrive (the toast must not play first); released if restoring turns out to be off.
    if (enabled && (restore || !settingsKnown)) holdAlert(doc);
    doc.documentElement?.toggleAttribute('data-rt-restore', restoreHere);
    if (restoreHere) prepareComments(doc, records);
    // Notifications and other native overlays can change the URL before replacing
    // the underlying profile. Never restore its notice during that transition.
    for (const [notice, anchor] of env.notices)
      if (!anchor.isConnected) {
        // Reddit may retain this detached native view for Back navigation. Put its
        // notice back into that off-document view before releasing our anchor.
        if (anchor.parentNode) anchor.replaceWith(notice);
        env.notices.delete(notice);
      }
    const underlying =
      doc.getElementById('profile-feed-tabgroup') ||
      (doc.documentElement?.hasAttribute('data-rt-profile-discovery') &&
        doc.querySelector('[data-rt-ui="archive-profile"]'));
    const active = enabled && Boolean(profile || underlying || env.notices.size);
    doc.documentElement?.toggleAttribute('data-rt-profile-discovery', active);
    // Saved, History and the other lists are Reddit's own, with no halo of ours: their loading bars stay.
    doc.documentElement?.toggleAttribute(
      'data-rt-profile-list',
      active &&
        /^\/user\/[\w-]{1,20}\/(?:saved|history|hidden|upvoted|downvoted)\/?$/i.test(loc?.pathname || '')
    );
    // Comments tab: Reddit's sort button is swapped for our Sort & filter menu; keep it from flashing first.
    doc.documentElement?.toggleAttribute(
      'data-rt-profile-comments',
      active && /^\/user\/[\w-]{1,20}\/comments\/?$/i.test(loc?.pathname || '')
    );
    for (const [notice, anchor] of env.notices) {
      if (!anchor.isConnected) {
        env.notices.delete(notice);
        continue;
      }
      if (!active) {
        anchor.replaceWith(notice);
        env.notices.delete(notice);
      }
    }
    if (!active) return;
    const selector =
        'main #empty-feed-content:has(img[src*="/shreddit/assets/snoo_wave."]),' + unavailableSelector,
      candidates = new Set<HTMLElement>();
    if (Array.isArray(records)) {
      for (const record of records) {
        if (record.target.nodeType === 1) {
          const parent = (record.target as Element).closest<HTMLElement>(selector);
          if (parent) candidates.add(parent);
        }
        for (const node of record.addedNodes)
          if (node.nodeType === 1) {
            if ((node as HTMLElement).matches(selector)) candidates.add(node as HTMLElement);
            for (const notice of (node as Element).querySelectorAll<HTMLElement>(selector))
              candidates.add(notice);
          }
      }
    } else for (const notice of doc.querySelectorAll<HTMLElement>(selector)) candidates.add(notice);
    for (const notice of candidates) {
      if (!notice.isConnected || (notice.id === 'shreddit-forbidden' && !unavailableState(notice))) continue;
      const anchor = doc.createComment('rt-profile-notice');
      notice.replaceWith(anchor);
      env.notices.set(notice, anchor);
    }
  }
  function setEnabled(value?: boolean | string, showBlocked: boolean | string | undefined = value) {
    revision++;
    enabledApplied = true;
    const next = value === true,
      changed = next !== enabled;
    enabled = next;
    env.blockedOn = showBlocked === true;
    refresh(changed ? undefined : []);
  }
  function syncEnabled(value?: boolean | string, showBlocked?: boolean) {
    // Known once our own settings read or discovery has applied a value.
    if (
      (settingsKnown || enabledApplied) &&
      (value === true) === enabled &&
      (showBlocked === true) === env.blockedOn
    )
      return;
    setEnabled(value, showBlocked);
  }
  const emptyTemplate = () =>
    ([...env.notices.keys()]
      .find((n) => n.id === 'empty-feed-content' && n.querySelector('[data-testid="empty-state-creative"]'))
      ?.cloneNode(true) as Element | undefined) || null;
  let settings: Promise<RTSettingsResponse>;
  try {
    settings =
      globalThis.RTCore?.settings?.getResponse?.() ||
      chrome.runtime.sendMessage({ scope: 'rt-posts', action: 'get-settings' });
  } catch (error) {
    settings = Promise.reject(error);
  }
  settings.catch(() => {});
  globalThis.RTProfileNoticeGuard = Object.freeze({
    refresh,
    setEnabled,
    syncEnabled,
    setRestoreEnabled,
    unavailableNotice,
    notFoundNotice,
    resolveBlockedNotice,
    completeBlockedProfile,
    emptyTemplate,
    settings,
    resolveCommentAlert,
    permalinkComment
  });
  // Observe the Document: the root may not exist yet at document_start.
  watchDocumentChildren(
    (records) => {
      if (!globalThis.RTPostMenuDOM?.onlyMenuChanges(records)) refresh(records);
    },
    ['user-logged-in', 'logged-in-user-id', mountedAttr]
  );
  if (
    !globalThis.RTCore?.routes?.subscribe(({ href, prevHref, navType }) => {
      if (href !== prevHref || navType === 'pageshow') refresh();
    })
  ) {
    window.addEventListener('popstate', refresh);
    document.addEventListener('reddit:route', refresh);
  }
  document.addEventListener('DOMContentLoaded', () => updateBlockedHold(document, window.location), {
    once: true
  });
  refresh();
  const initialRevision = revision,
    initialRestoreRevision = restoreRevision;
  // Same gate as discovery's own (post-discovery.js syncProfileNotice): profile search pages only with the archive on,
  // except the signed-in user's own lists (rt_list).
  const searchAllowed = () =>
    !/^\/user\/[\w-]{1,20}\/search\/?$/i.test(window.location?.pathname || '') ||
    archiveOn ||
    new URLSearchParams(window.location?.search || '').has('rt_list');
  function updateSettings(s?: Partial<RTSettings> | null) {
    settingsKnown = true;
    archiveOn = s?.archiveDiscovery === true;
    communityOn = s?.subredditArchive === true;
    automatic = s?.subredditArchiveAutomatic === true;
    setRestoreEnabled(s?.postDiscovery !== false && archiveOn && s?.restoreDeletedContent !== false);
    setEnabled(
      s?.postDiscovery !== false && searchAllowed(),
      s?.postDiscovery !== false && s?.blockedProfiles !== false
    );
  }
  try {
    chrome.storage?.onChanged?.addListener((changes, area) => {
      if (area === 'local' && changes[globalThis.RTRuntime.SETTINGS_STORAGE_KEY])
        updateSettings(changes[globalThis.RTRuntime.SETTINGS_STORAGE_KEY].newValue);
    });
    // Trusted-only storage does not send storage events to content scripts; the worker forwards normalized settings.
    chrome.runtime?.onMessage?.addListener((message) => {
      if (message?.scope === 'rt-posts' && message.action === 'settings-changed')
        updateSettings(message.settings);
    });
  } catch {}
  const failed = () => {
    if (revision === initialRevision) setEnabled(false);
  };
  try {
    settings.then(
      (response) => {
        if (revision !== initialRevision) return;
        const s = response?.settings;
        if (restoreRevision === initialRestoreRevision)
          restore =
            response?.ok === true &&
            s?.postDiscovery !== false &&
            s?.archiveDiscovery === true &&
            s?.restoreDeletedContent !== false;
        archiveOn = response?.ok === true && s?.postDiscovery !== false && s?.archiveDiscovery === true;
        communityOn = s?.subredditArchive === true;
        automatic = s?.subredditArchiveAutomatic === true;
        settingsKnown = true;
        if (!restore && heldAlert.node) releaseAlert(heldAlert.node);
        const discover = response?.ok === true && s?.postDiscovery !== false;
        if (revision === initialRevision)
          setEnabled(discover && searchAllowed(), discover && s?.blockedProfiles !== false);
        else refresh([]);
        if (restore) refresh();
      },
      () => {
        settingsKnown = true;
        if (heldAlert.node) releaseAlert(heldAlert.node);
        failed();
      }
    );
  } catch {
    settingsKnown = true;
    failed();
  }
})();
