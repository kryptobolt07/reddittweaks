/* Ambient declarations for the page globals the post-discovery controller reads (src/posts/discovery/*). */

declare var __rtCardClickFallback: boolean | undefined;
declare var __rtSearchTipsKey: boolean | undefined;

// Chat-directory records read by the global search model (src/chat/global-search-model.ts).
interface RCSGlobalSearchRecord {
  name?: string;
  type?: string;
  timestamp?: number | string;
  membership?: string;
  status?: string;
  unread?: boolean;
  isUnread?: boolean;
  unreadCount?: unknown;
  participantIds?: string[];
  participants?: string[];
  aliases?: string[];
  accountUnavailable?: boolean;
  accountState?: string;
}
interface RCSGlobalSearchFilter {
  key: string;
  kind: string;
  value: string;
  label: string;
  token: string;
}
type RCSRecordSource<T> =
  | readonly T[]
  | Map<string, T>
  | { values(): IterableIterator<T> }
  | null
  | undefined;

declare var RTPostMenuDOM:
  | Readonly<{
      inline: string;
      sheet: string;
      holds(menu: Element | null | undefined, selector: string): boolean;
      glyph(name: string): SVGElement | null;
      panelRect(menu: Element | null | undefined): import('../src/posts/post-menu-dom').PostMenuPlacement | null;
      swallowPress(event: Event, target: Element | null | undefined): void;
      placeAt(menu: HTMLElement, at: import('../src/posts/post-menu-dom').PostMenuPlacement, w: number, h: number): void;
      isMenuMutation(record: MutationRecord): boolean;
      retainAction(portal: Element | null | undefined, selector: string): void;
      reconcile(slot: Element | null | undefined): void;
      clampMenu(menu: HTMLElement): void;
      prepareOpen(menu: Element | null | undefined): void;
      closeSubmenu(restore?: boolean): void;
      onlyMenuChanges(records: MutationRecord[]): boolean;
    }>
  | undefined;

declare var RTProfileNoticeGuard:
  | {
      refresh(records?: MutationRecord[]): void;
      setEnabled(value?: boolean | string, showBlocked?: boolean): void;
      syncEnabled?(value?: boolean | string, showBlocked?: boolean): void;
      setRestoreEnabled?(value?: boolean): void;
      unavailableNotice?(): { notice: HTMLElement; anchor: Comment; state: 'deleted' | 'banned' } | null;
      resolveCommentAlert?(id: string, status: 'deleted' | 'removed' | 'blocked' | ''): boolean;
      permalinkComment?(): string;
      notFoundNotice(doc?: Document): HTMLElement | null;
      resolveBlockedNotice(username: string, confirmed: boolean): void;
      completeBlockedProfile(username: string): void;
      emptyTemplate?(): Element | null;
      settings: Promise<RTSettingsResponse> | undefined;
    }
  | undefined;

declare var RTPostDiscovery:
  | Readonly<{
      Discovery: typeof import('../src/posts/discovery/controller').Discovery;
      pageRoute: typeof import('../src/posts/discovery/route-identity').pageRoute;
      glyph: typeof import('../src/posts/discovery/icons').glyph;
      redditRead: typeof import('../src/posts/discovery/reads').redditRead;
      archiveCard: typeof import('../src/posts/discovery/archive-card').archiveCard;
      clipFade: typeof import('../src/posts/discovery/dom-helpers').clipFade;
      navSkeleton: typeof import('../src/posts/discovery/dom-helpers').navSkeleton;
      PROFILE_REDDIT_SEARCH_CAPABILITIES: readonly string[];
      avatarHint(name?: string): string;
    }>
  | undefined;

declare var RTThreadRestore:
  | Readonly<{
      ThreadRestore: abstract new (...args: never[]) => object;
      postIdOf(path?: string): string;
    }>
  | undefined;

// Removal verdicts (extension/removal-model.js) and the page's own-removal monitor (extension/own-removal.js).
interface RTRemovalEvidenceInput {
  kind?: string;
  name?: string;
  body?: string;
  selftext?: string;
  title?: string;
  created_utc?: number;
  created?: number;
  retrieved_on?: number;
  removed_by_category?: string | null;
  removal_reason?: string | null;
  locked?: boolean;
  subreddit_type?: string;
  quarantine?: boolean;
  visibilityKnown?: boolean;
  nativeRemoved?: boolean;
}

interface RTRemovalPublicView {
  verified?: boolean;
  visibility?: string;
  moderation?: string;
  status?: string;
}

declare var RTRemovalModel: import('../src/posts/removal-model').RemovalModelApi | undefined;

declare var RTOwnRemovalInstance:
  | { checker: import('../src/posts/discovery/removal-types').RemovalChecker }
  | undefined;

declare var RTOwnRemoval:
  | Readonly<{
      Monitor: abstract new (...args: never[]) => object;
      Checker: abstract new (...args: never[]) => object;
      checkedAgo: (at: number, now?: number) => string;
      authorVerdict: (p: never) => unknown;
    }>
  | undefined;

// The post discovery controller's debug handle (src/posts/post-discovery.ts), read by the redaction dialog.
declare var RTDiscoveryDebug:
  | {
      context?: { username?: string };
      subredditCounts?: () => { entries?: RTSubredditCount[] };
    }
  | undefined;

declare var RTMarkdown:
  | Readonly<{
      render(text: string): Node | null;
      decode?(text: string): string;
      fromHtml(html: string): Node | null;
      renderComment(text: string, html?: string, media?: RTMediaItem[], options?: object): Node | null;
    }>
  | undefined;
