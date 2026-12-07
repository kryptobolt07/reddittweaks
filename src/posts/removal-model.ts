import type { RemovalVerdict } from './discovery/removal-types';

interface RemovalModelInput extends RTRemovalEvidenceInput {
  retrievedOn?: number;
  removedByCategory?: string | null;
  removalReason?: string | null;
  collapsed?: boolean;
  collapsed_because_crowd_control?: boolean;
  collapsed_reason_code?: string;
  collapsedByCrowdControl?: boolean;
  subredditType?: string;
  quarantined?: boolean;
  author?: string;
}

interface PublicRemovalView extends RTRemovalPublicView {
  locked?: boolean;
  collapsed?: boolean;
  body?: string;
  missing?: boolean;
}

interface ClassifyRemoval {
  author?: RemovalModelInput | null;
  publicView?: PublicRemovalView | null;
  archive?: RemovalModelInput | null;
  archiveStatus?: string;
}

interface RemovalStateMeta {
  label: string;
  confidence?: string;
}

interface HistoricalRemoval {
  archiveDeletedLater?: boolean;
  archiveRemovedBy?: string | null;
  archiveStatus?: string | null;
}

export interface RemovalFreshnessItem {
  fullname?: string;
  state?: string;
  deleted?: boolean;
  flags?: string[];
  created?: number;
  checkedAt?: number;
  failedAt?: number;
}

interface CheckWindow {
  anchor: string;
  ids: string[];
  newest: number;
  extend: boolean;
  overdue?: number;
}

type RemovalChange = 'removed' | 'approved' | 'locked' | 'unlocked';
type RemovalChangeInput = Pick<RemovalVerdict, 'state' | 'flags' | 'removed'>;
type EvidenceResult = ReturnType<RemovalModelApi['evidence']>;

export interface RemovalModelApi {
  checkEnabled(settings: Partial<RTSettings> | null | undefined, key: string): boolean;
  checkedAgo(at: number, now?: number): string;
  AUTO_LATENCY: number;
  STATES: Readonly<Record<string, RemovalStateMeta>>;
  classify(input?: ClassifyRemoval): RemovalVerdict;
  change(
    before: RemovalChangeInput | null | undefined,
    after: RemovalChangeInput | null | undefined
  ): RemovalChange | null;
  evidence(raw?: RemovalModelInput | null): {
    kind: 'post' | 'comment';
    body?: string;
    created: number;
    retrievedOn: number;
    category: string | null;
    removalReason: string | null;
    locked: boolean;
    collapsed: boolean;
    subredditType: string;
    quarantined: boolean;
    author: string;
    visibilityKnown: boolean;
    nativeRemoved: boolean;
  } | null;
  isRemovedBody(value: unknown): boolean;
  afterDeletion(
    archived?: HistoricalRemoval | null,
    options?: { deleted?: boolean; absent?: boolean }
  ): RemovalVerdict | null;
  FRESHNESS: Readonly<
    Record<'recent' | 'settled' | 'old' | 'removed' | 'onScreen' | 'viewRecent' | 'viewOld', number>
  >;
  uncheckable(item?: RemovalFreshnessItem | null): boolean;
  dueAfter(item?: RemovalFreshnessItem | null, now?: number): number;
  isDue(item?: RemovalFreshnessItem | null, now?: number): boolean;
  screenStale(item?: RemovalFreshnessItem | null, now?: number): boolean;
  viewStale(item?: RemovalFreshnessItem | null, now?: number): boolean;
  chooseWindow(
    items: (RemovalFreshnessItem & { fullname: string })[],
    now?: number,
    options?: { size?: number; extendDone?: boolean; skipped?: string[] }
  ): CheckWindow | null;
}

/* Removal detection for the signed-in user's own posts and comments (docs/own-removal-detection-spec.md).
   Pure classification: no network, no DOM. Callers gather the evidence:
   - author: the item as the signed-in author sees it (Reddit listing / thread JSON);
   - publicView: what a logged-out visitor sees, when a public check exists (phase 0 found none for comments, §9.1);
   - archive: the Arctic Shift capture (body, retrieved_on, removed_by_category), when "Use the archive" is on.
   Rules follow §4.2 in order; the first match wins. Never claims "visible" without evidence that others see it. */
(() => {
  'use strict';
  if (globalThis.RTRemovalModel) return;
  // Reveddit's AUTOMOD_LATENCY_THRESHOLD: captured already removed this soon after posting means automatic removal.
  const AUTO_LATENCY = 25;
  const adminCategories = new Set([
    'anti_evil_ops',
    'content_takedown',
    'copyright_takedown',
    'community_ops'
  ]);
  const removedBodies = new Set([
    '[removed]',
    '[ Removed by Reddit ]',
    '[Removed by Reddit]',
    '[ Removed by moderator ]'
  ]);
  const STATES: Readonly<Record<string, RemovalStateMeta>> = Object.freeze({
    visible: { label: '', confidence: 'verified' },
    'removed-admin': { label: 'Removed by Reddit' },
    'removed-filter': { label: 'Removed by Reddit’s filters' },
    'removed-auto': { label: 'Removed automatically' },
    'removed-mod': { label: 'Removed by moderators' },
    'removed-unknown': { label: 'Removed: moderators or automatic' },
    deleted: { label: 'Deleted by you' },
    unknown: { label: 'Couldn’t check' }
  });
  const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
  const isRemovedBody = (value: unknown) => removedBodies.has(text(value));
  const isDeletedBody = (value: unknown) => text(value) === '[deleted]';
  const minutes = (seconds: number) => {
    const m = Math.round(seconds / 60);
    return m < 1
      ? Math.max(0, Math.round(seconds)) + ' seconds'
      : m < 60
        ? m + (m === 1 ? ' minute' : ' minutes')
        : Math.round(m / 60) + (Math.round(m / 60) === 1 ? ' hour' : ' hours');
  };

  // Normalise one Reddit or Arctic Shift record into the fields the rules read.
  function evidence(raw?: RemovalModelInput | null): EvidenceResult {
    if (!raw || typeof raw !== 'object') return null;
    const kind =
      raw.kind === 'comment' || /^t1_/.test(raw.name || '') || ('body' in raw && !('title' in raw))
        ? 'comment'
        : 'post';
    return {
      kind,
      body: kind === 'comment' ? raw.body : (raw.selftext ?? raw.body),
      created: Number(raw.created_utc ?? raw.created) || 0,
      retrievedOn: Number(raw.retrieved_on ?? raw.retrievedOn) || 0,
      category: raw.removed_by_category ?? raw.removedByCategory ?? null,
      removalReason: raw.removal_reason ?? raw.removalReason ?? null,
      locked: raw.locked === true,
      collapsed:
        raw.collapsed === true &&
        (raw.collapsed_because_crowd_control === true ||
          raw.collapsed_reason_code === 'CROWD_CONTROL' ||
          raw.collapsedByCrowdControl === true),
      subredditType: raw.subreddit_type ?? raw.subredditType ?? 'public',
      quarantined: raw.quarantine === true || raw.quarantined === true,
      author: raw.author ?? '',
      visibilityKnown: raw.visibilityKnown !== false,
      nativeRemoved: raw.nativeRemoved === true
    };
  }

  function result(
    state: string,
    { confidence, why, flags = [] }: { confidence?: string; why?: string; flags?: string[] } = {}
  ): RemovalVerdict {
    const meta = STATES[state];
    return {
      state,
      label: meta.label,
      confidence: confidence || meta.confidence || 'likely',
      why: why || '',
      flags: [...new Set(flags)],
      removed: state.startsWith('removed-')
    };
  }

  /* classify({author,publicView,archive,archiveStatus})
     publicView: null when no public check exists for this kind; {status:'failed'|'rate-limited'} on failure;
       otherwise {body, missing, collapsed, locked}.
     archiveStatus: 'ok' | 'off' | 'failed' | 'missing' (archive on, no capture). */
  function classify({
    author,
    publicView = null,
    archive = null,
    archiveStatus = archive ? 'ok' : 'off'
  }: ClassifyRemoval = {}) {
    const a = evidence(author),
      arc = evidence(archive);
    if (!a) return result('unknown', { confidence: 'unknown', why: 'Reddit didn’t return this item.' });
    const flags: string[] = [];
    if (a.locked || publicView?.locked) flags.push('locked');
    if (publicView?.collapsed || a.collapsed) flags.push('collapsed');
    if (a.quarantined) flags.push('quarantined-community');
    // 1. Deleted by you.
    if (isDeletedBody(a.body) || a.category === 'deleted' || a.category === 'author')
      return result('deleted', { confidence: 'verified', why: 'You deleted this.', flags });
    // L5: a logged-out visitor can't see private communities at all, so "others can't see it" means nothing there.
    if (['private', 'employees_only', 'gold_restricted'].includes(String(a.subredditType).toLowerCase()))
      return result('unknown', {
        confidence: 'unknown',
        why: 'Can’t check: private community.',
        flags: [...flags, 'private-community']
      });
    const publicState =
      publicView?.verified === true && ['visible', 'removed', 'deleted'].includes(publicView.visibility!)
        ? publicView.visibility
        : '';
    const knownRemoval =
      a.nativeRemoved ||
      Boolean(a.removalReason) ||
      ['automod_filtered', 'moderator', 'reddit', ...adminCategories].includes(a.category!);
    if (publicState === 'visible' && (!knownRemoval || publicView!.moderation === 'approved'))
      return result('visible', {
        confidence: 'verified',
        why: 'Visible in a fresh signed-out Reddit view.',
        flags
      });
    if (publicState === 'deleted')
      return result('deleted', {
        confidence: 'verified',
        why: 'The signed-out Reddit view marks this item as deleted.',
        flags
      });
    if (publicState === 'removed') publicView = { ...publicView, body: '[removed]' };
    // 2. Reddit itself.
    if (a.removalReason || adminCategories.has(a.category!))
      return result('removed-admin', {
        confidence: 'verified',
        why: 'Reddit marks this ' + a.kind + ' as removed by Reddit.',
        flags
      });
    if (a.category === 'reddit')
      return result('removed-filter', {
        confidence: a.kind === 'post' ? 'verified' : 'likely',
        why: 'Reddit marks this ' + a.kind + ' as removed by its filters.',
        flags
      });
    // 3, 4. Categories Reddit gives the author of a post.
    if (a.category === 'automod_filtered')
      return result('removed-auto', {
        confidence: 'verified',
        why: 'Reddit marks this ' + a.kind + ' as removed automatically (AutoModerator or the spam filter).',
        flags
      });
    if (a.category === 'moderator')
      return result('removed-mod', {
        confidence: 'verified',
        why: 'Reddit marks this ' + a.kind + ' as removed by moderators.',
        flags
      });
    const latency = arc && arc.retrievedOn && a.created ? arc.retrievedOn - a.created : null;
    const archiveRemoved =
      Boolean(arc) &&
      (isRemovedBody(arc!.body) ||
        ['automod_filtered', 'moderator', 'reddit'].includes(arc!.category!) ||
        adminCategories.has(arc!.category!));
    const source = () => {
      if (archiveRemoved && latency != null && latency >= 0 && latency <= AUTO_LATENCY)
        return result('removed-auto', {
          confidence: 'likely',
          why:
            'The archive saw it already removed ' +
            minutes(latency) +
            ' after posting, so it was likely removed automatically.',
          flags
        });
      if (arc && !archiveRemoved && latency != null)
        return result('removed-mod', {
          confidence: 'likely',
          why:
            'The archive saw it still visible ' +
            minutes(latency) +
            ' after posting, so it was likely removed later by a moderator.',
          flags
        });
      return result('removed-unknown', {
        confidence: 'likely',
        why: arc
          ? 'The archive saw it removed ' +
            (latency != null ? minutes(latency) + ' after posting' : '') +
            ', too late to tell who removed it.'
          : 'Others can’t see it; there is no archive copy to tell who removed it.',
        flags
      });
    };
    // Posts: Reddit tells the author the removal category, so no category means others see it (rules 6 and 7).
    if (a.nativeRemoved) return source();
    if (a.kind === 'post' && a.visibilityKnown && !isRemovedBody(a.body) && publicState !== 'removed') {
      if (archiveRemoved)
        return result('visible', {
          confidence: 'verified',
          why:
            arc!.category === 'reddit'
              ? 'Reddit\u2019s filters held it at first; it\u2019s visible now, so it was approved.'
              : 'The archive saw it removed ' +
                (latency != null ? minutes(latency) + ' after posting' : '') +
                '; Reddit shows it now, so a moderator approved it.',
          flags: [...flags, 'approved-after-auto']
        });
      return result('visible', { confidence: 'verified', why: '', flags });
    }
    // 5–7. A public view, when one exists.
    if (publicView && !['failed', 'rate-limited'].includes(publicView.status!)) {
      if (publicView.missing || isRemovedBody(publicView.body)) return source();
      if (isDeletedBody(publicView.body))
        return result('deleted', { confidence: 'verified', why: 'You deleted this.', flags });
      if (archiveRemoved)
        return result('visible', {
          confidence: 'verified',
          why: 'The archive saw it removed; others see it now, so a moderator approved it.',
          flags: [...flags, 'approved-after-auto']
        });
      return result('visible', { confidence: 'verified', why: '', flags });
    }
    // No public view (comments today, §9.1): only an archive capture of the removal is evidence.
    if (archiveRemoved) return source();
    if (publicView)
      return result('unknown', {
        confidence: 'unknown',
        why:
          publicView.status === 'rate-limited'
            ? 'Couldn’t check: Reddit is limiting requests. Try again later.'
            : 'Couldn’t check: the check failed.',
        flags
      });
    if (!a.visibilityKnown)
      return result('unknown', {
        confidence: 'unknown',
        why:
          'Couldn’t check: native metadata does not establish public visibility.' +
          (archiveStatus === 'off'
            ? ' Turn on “Use the archive” to see historical removal evidence.'
            : archiveStatus === 'failed'
              ? ' The archive didn’t answer.'
              : ''),
        flags
      });
    return result('unknown', {
      confidence: 'unknown',
      why:
        'Couldn’t check: Reddit blocks logged-out checks of comments.' +
        (archiveStatus === 'off'
          ? ' Turn on “Use the archive” to catch removals the archive saw.'
          : archiveStatus === 'failed'
            ? ' The archive didn’t answer.'
            : ''),
      flags
    });
  }

  // Background-check bookkeeping: what changed between two results, for notifications (U4).
  function change(
    before: RemovalChangeInput | null | undefined,
    after: RemovalChangeInput | null | undefined
  ): RemovalChange | null {
    if (
      !before ||
      !after ||
      (before.state === after.state && before.flags.includes('locked') === after.flags.includes('locked'))
    )
      return null;
    if (after.state === 'unknown' || (before.state === 'unknown' && !after.removed)) return null;
    if (!before.removed && after.removed) return 'removed';
    if (before.removed && after.state === 'visible') return 'approved';
    if (!before.flags.includes('locked') && after.flags.includes('locked')) return 'locked';
    if (before.flags.includes('locked') && !after.flags.includes('locked')) return 'unlocked';
    return null;
  }

  // An item no longer on the profile that Arctic Shift recorded as removed (spec §18 P3, §27): removed, then deleted by
  // you when a deletion is on record; otherwise removed and no longer on your profile, once a profile walk has passed
  // its date without finding it (absent). Self-deletion or absence alone is not a removal and returns null.
  function afterDeletion(
    archived: HistoricalRemoval | null | undefined,
    { deleted = false, absent = false } = {}
  ) {
    const later = Boolean(archived?.archiveDeletedLater || deleted);
    if (!later && !absent) return null;
    const state =
      (
        { moderator: 'removed-mod', reddit: 'removed-admin', automod_filtered: 'removed-auto' } as Record<
          string,
          string
        >
      )[archived!.archiveRemovedBy!] || (archived!.archiveStatus === 'removed' ? 'removed-unknown' : '');
    if (!state) return null;
    return later
      ? result(state, {
          confidence: 'verified',
          why: 'Arctic Shift recorded this removal before a later deletion. The displayed text is an archived snapshot.',
          flags: ['deleted-later']
        })
      : result(state, {
          confidence: 'verified',
          why: 'Arctic Shift recorded this removal, and it is no longer on your profile. The displayed text is an archived snapshot.',
          flags: ['gone']
        });
  }
  /* Incremental checks (spec §35): when a stored result is due again. Items you deleted are final, and private,
     employees-only, gold-restricted or quarantined communities can't be read signed out: never due. */
  const HOUR = 3600000,
    DAY = 24 * HOUR;
  const FRESHNESS = Object.freeze({
    recent: HOUR,
    settled: 7 * DAY,
    old: 30 * DAY,
    removed: DAY,
    onScreen: 600000,
    viewRecent: HOUR,
    viewOld: DAY
  });
  const uncheckable = (item?: RemovalFreshnessItem | null) =>
    !item ||
    item.state === 'deleted' ||
    item.deleted === true ||
    (item.flags || []).some((flag) => flag === 'private-community' || flag === 'quarantined-community');
  const ageOf = (item: RemovalFreshnessItem | null | undefined, now: number) =>
    Number(item?.created) > 0 ? now - item!.created! * 1000 : Infinity;
  function dueAfter(item: RemovalFreshnessItem | null | undefined, now = Date.now()) {
    if (uncheckable(item)) return Infinity;
    if (String(item!.state).startsWith('removed-')) return FRESHNESS.removed;
    const age = ageOf(item, now);
    return age <= 7 * DAY ? FRESHNESS.recent : age <= 90 * DAY ? FRESHNESS.settled : FRESHNESS.old;
  }
  const isDue = (item: RemovalFreshnessItem | null | undefined, now = Date.now()) => {
    const after = dueAfter(item, now),
      last = Math.max(Number(item?.checkedAt) || 0, Number(item?.failedAt) || 0);
    return (
      after !== Infinity &&
      !(last > 0 && now - last < (item!.state === 'unknown' ? Math.min(after, HOUR) : after))
    );
  };
  // On any Reddit page, your own items on screen: a result older than 10 minutes (the old in-page TTL) is rechecked.
  const screenStale = (item: RemovalFreshnessItem | null | undefined, now = Date.now()) =>
    !uncheckable(item) && !(Number(item?.checkedAt) > 0 && now - item!.checkedAt! < FRESHNESS.onScreen);
  // The Removed view rechecks removed cards as you scroll: removed within a week after 1 h, older removals after 24 h.
  const viewStale = (item: RemovalFreshnessItem | null | undefined, now = Date.now()) =>
    !uncheckable(item) &&
    String(item!.state).startsWith('removed-') &&
    !(
      Number(item!.checkedAt) > 0 &&
      now - item!.checkedAt! < (ageOf(item, now) <= 7 * DAY ? FRESHNESS.viewRecent : FRESHNESS.viewOld)
    );
  /* The sweep reads one window of your profile per run: Reddit's continuation after any of your items (its fullname,
     base64) returns the next 25. items: stored items, newest first. The window holding the most due items wins (ties:
     the most overdue). The anchor is the stored item just above the window that you have not deleted (a deleted item
     is no longer listed). With nothing due, the window after the oldest stored item extends coverage until the profile
     ends (extendDone). Cost O(n x size), n <= the store bound. */
  function chooseWindow(
    items: (RemovalFreshnessItem & { fullname: string })[],
    now = Date.now(),
    {
      size = 25,
      extendDone = false,
      skipped = []
    }: { size?: number; extendDone?: boolean; skipped?: string[] } = {}
  ): CheckWindow | null {
    const skip = new Set(skipped),
      due = items.map((item) => isDue(item, now)),
      over = (item: RemovalFreshnessItem) => now - (Number(item!.checkedAt) || 0) - dueAfter(item, now);
    let best: CheckWindow | null = null;
    for (let start = 1; start < items.length; start++) {
      if (!due[start]) continue;
      let anchor = start - 1;
      while (anchor >= 0 && uncheckable(items[anchor]) && items[anchor].state === 'deleted') anchor--;
      if (anchor < 0 || skip.has(items[anchor].fullname)) continue;
      const ids = [];
      let overdue = 0;
      for (let i = start; i < Math.min(items.length, start + size); i++)
        if (due[i]) {
          ids.push(items[i].fullname);
          overdue += over(items[i]);
        }
      if (
        !best ||
        ids.length > best.ids.length ||
        (ids.length === best.ids.length && overdue > best.overdue!)
      )
        best = {
          anchor: items[anchor].fullname,
          ids,
          overdue,
          newest: Number(items[start].created) || 0,
          extend: false
        };
    }
    if (best) {
      delete best.overdue;
      return best;
    }
    if (extendDone) return null;
    for (let i = items.length - 1; i >= 0; i--)
      if (items[i].state !== 'deleted' && !skip.has(items[i].fullname))
        return { anchor: items[i].fullname, ids: [], newest: Number(items[i].created) || 0, extend: true };
    return null;
  }
  // "Checked 3 h ago": how old a stored result is, for the tooltips of in-place badges and Removed cards.
  function checkedAgo(at: number, now = Date.now()) {
    if (!(at > 0)) return '';
    const m = Math.max(0, Math.round((now - at) / 60000));
    return (
      'Checked ' +
      (m < 1
        ? 'just now'
        : m < 60
          ? m + ' min ago'
          : m < 48 * 60
            ? Math.round(m / 60) + ' h ago'
            : Math.round(m / 1440) + ' days ago')
    );
  }
  const checkEnabled = (settings: Partial<RTSettings> | null | undefined, key: string) =>
    settings?.ownRemoval === true && settings[key as keyof RTSettings] !== false;
  globalThis.RTRemovalModel = Object.freeze({
    checkEnabled,
    checkedAgo,
    AUTO_LATENCY,
    STATES,
    classify,
    change,
    evidence,
    isRemovedBody,
    afterDeletion,
    FRESHNESS,
    uncheckable,
    dueAfter,
    isDue,
    screenStale,
    viewStale,
    chooseWindow
  });
})();
