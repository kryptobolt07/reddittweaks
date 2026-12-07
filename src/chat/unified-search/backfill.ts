import type { UnifiedSearch } from './controller';
import type { SearchParameters, BackfillState } from './types';
import { C, direct } from './helpers';

export const backfillMethods = {
  backfillPlan(this: UnifiedSearch) {
    const query = this.queryValue().trim();
    const compiled = C().compilePlan?.(query, {
      from: this.from,
      wholeWord: this.wholeWord,
      dates: this.dates
    });
    if (compiled?.invalid || compiled?.impossible) return null;
    const start = Number.isFinite(compiled?.timeRange?.start) ? compiled.timeRange.start : -Infinity;
    const end = Number.isFinite(compiled?.timeRange?.end) ? compiled.timeRange.end : Infinity;
    const baseRoomIds =
      this.filter !== 'all' || (this.chatType && this.chatType !== 'all')
        ? [...this.cache.values()]
            .filter((record) => this.roomAllowed(record))
            .map((record) => record.id)
            .sort()
        : null;
    // Phase D: lossless `from:` room pruning — exclude resolved 1:1 direct rooms whose counterparty cannot match any required sender.
    // Group, modmail, unresolved, or uncached rooms are never excluded.
    let excludeRoomIds: string[] | null = null;
    if (compiled?.roomPruneSenders?.length && this.cache.size) {
      const wanted = compiled.roomPruneSenders;
      const excluded: string[] = [];
      for (const [id, record] of this.cache) {
        if (!direct(record)) continue;
        if (record.identityPending || record.status === 'participants-unavailable') continue;
        if ((record.participantIds?.length || 0) > 1 || (record.participants?.length || 0) > 1) continue;
        const names = [
          record.name,
          ...(record.participants || []),
          ...(record.aliases || []),
          ...(record.participantIds || []),
          ...(record.identities || []).flatMap((p) => [p.name, p.id, ...(p.aliases || [])])
        ].filter((v) => typeof v === 'string' && v && v !== 'Username unavailable' && v !== 'Empty room');
        if (!names.length) continue;
        const summary = this.summaries?.get(id);
        if (summary?.author && !summary.authorSelf) names.push(summary.author);
        if (!wanted.some((target) => names.some((candidate) => C().matches(candidate, target))))
          excluded.push(id);
      }
      if (excluded.length) excludeRoomIds = excluded.sort();
    }
    const coverageKey = JSON.stringify([
      baseRoomIds,
      excludeRoomIds,
      Number.isFinite(start) ? start : null,
      Number.isFinite(end) ? end : null
    ]);
    const earlyStop = Boolean(this.hasActiveMessageCriteria() && this.effectiveSort() === 'newest');
    const queryKey = JSON.stringify([coverageKey, query, this.from, this.wholeWord, earlyStop]);
    const queryCriteria: SearchParameters = {
      query,
      from: this.from,
      wholeWord: this.wholeWord,
      dates: { ...this.dates },
      ...(baseRoomIds ? { roomIds: baseRoomIds } : {})
    };
    return {
      roomIds: baseRoomIds,
      excludeRoomIds,
      start,
      end,
      coverageKey,
      queryKey,
      earlyStop,
      queryCriteria
    };
  },
  activeBackfillState(this: UnifiedSearch) {
    if (!this.messageScope() || !this.searchingMode() || !this.backfillState) return null;
    const plan = this.backfillPlan();
    if (!plan) return null;
    const bs = this.backfillState;
    if (
      bs.queryKey === plan.queryKey ||
      (bs.coverageKey === plan.coverageKey && ['complete', 'window-complete', 'partial'].includes(bs.state))
    )
      return { plan, bs };
    return null;
  },
  currentBackfillPlanKey(this: UnifiedSearch) {
    return this.backfillPlan()?.queryKey || '';
  },
  stopBackfill(this: UnifiedSearch, userStopped = false) {
    this.backfillGeneration = (this.backfillGeneration || 0) + 1;
    const task = this.backfillTask;
    this.backfillTask = null;
    if (task) {
      try {
        task.cancel?.();
      } catch {}
    }
    if (userStopped) {
      this.backfillStoppedKey = this.backfillPlanKey;
      if (this.backfillState)
        this.backfillState = {
          ...this.backfillState,
          state: 'paused',
          reason: 'stopped',
          rateLimited: false
        };
    } else {
      this.backfillPlanKey = '';
      this.backfillCoverageKey = '';
      this.backfillState = null;
    }
    if (!this.destroyed) this.updateControls();
  },
  hasActiveMessageCriteria(this: UnifiedSearch) {
    const parsed = C().parseQuery(this.queryValue());
    if (parsed.invalid) return false;
    return Boolean(
      parsed.terms.length ||
        parsed.phrases.length ||
        parsed.excluded.length ||
        parsed.from.length ||
        this.from !== 'all' ||
        parsed.hasImage ||
        parsed.hasGif ||
        parsed.hasLink ||
        parsed.hasFile ||
        parsed.hasVideo ||
        parsed.hasAudio ||
        parsed.after.length ||
        parsed.before.length ||
        this.dates?.from ||
        this.dates?.to
    );
  },
  bottomVisibleMessageIndex(this: UnifiedSearch) {
    const bottom = this.results.scrollTop + (this.results.clientHeight || 520);
    let lo = 0,
      hi = this.items.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (this.items[mid].offset <= bottom) lo = mid + 1;
      else hi = mid;
    }
    return this.items[lo - 1]?.lastMessageIndex ?? -1;
  },
  checkScrollLoad(this: UnifiedSearch) {
    const nearBottom = this.results.scrollTop + this.results.clientHeight >= this.totalHeight - 300;
    if (nearBottom && this.hasMore) {
      this.searchSaved(true);
      return;
    }
    const bs = this.backfillState;
    const bottomIdx = this.bottomVisibleMessageIndex();
    // Proactively advance the certified watermark before the user scrolls into uncertified older matches.
    const approachingWatermark = Boolean(
      bs?.state === 'paused' &&
        bs.reason === 'target' &&
        bottomIdx >= 0 &&
        bottomIdx + 12 >= (bs.certifiedCount || this.backfillTarget || 20)
    );
    if (nearBottom || approachingWatermark) this.maybeLoadOlderOnScroll(bottomIdx);
  },
  maybeLoadOlderOnScroll(this: UnifiedSearch, bottomIdx = -1) {
    if (this.roomOnly || this.destroyed || this.suspended || this.contextInvalidated || this.searching)
      return;
    if (
      this.scope === 'people' ||
      !this.searchingMode() ||
      this.panel.hidden ||
      this.searchDismissed ||
      this.valuePicker()
    )
      return;
    if (
      typeof globalThis.RCSMessages?.coverage !== 'function' ||
      typeof globalThis.RCSData?.request !== 'function'
    )
      return;
    const plan = this.backfillPlan();
    if (!plan || this.backfillDoneKey === plan.coverageKey || this.backfillState?.state === 'other-tab')
      return;
    const active = this.hasActiveMessageCriteria();
    if (plan.earlyStop) {
      const nextTarget = Math.max(
        (this.backfillTarget || 20) + 25,
        (this.backfillState?.certifiedCount || 0) + 25,
        bottomIdx >= 0 ? bottomIdx + 35 : 0
      );
      if (this.backfillTask) {
        if (nextTarget > this.backfillTarget) {
          this.backfillTarget = nextTarget;
          this.backfillTask.retarget?.({
            roomIds: plan.roomIds,
            excludeRoomIds: plan.excludeRoomIds,
            start: plan.start,
            end: plan.end,
            targetMatches: this.backfillTarget,
            queryCriteria: plan.queryCriteria
          });
        }
        return;
      }
      this.backfillTarget = nextTarget;
      this.syncBackfill({ continueRun: true, maxRequests: 300 });
      return;
    }
    if (this.hasMore || this.backfillTask) return;
    this.syncBackfill({ continueRun: true, maxRequests: active ? 300 : 12 });
  },
  syncBackfill(
    this: UnifiedSearch,
    {
      continueRun = false,
      refreshHeads = false,
      maxRequests = null
    }: {
      continueRun?: boolean;
      refreshHeads?: boolean;
      maxRequests?: number | null;
    } = {}
  ) {
    if (this.roomOnly || this.destroyed || this.contextInvalidated) return;
    if (
      typeof globalThis.RCSMessages?.coverage !== 'function' ||
      typeof globalThis.RCSData?.request !== 'function'
    )
      return;
    if (globalThis.RCSMessages?.isEnabled?.() === false) {
      this.stopBackfill(false);
      return;
    }
    const parsed = C().parseQuery(this.queryValue());
    const eligible = Boolean(
      this.scope !== 'people' &&
        this.searchingMode() &&
        !this.panel.hidden &&
        !this.searchDismissed &&
        !this.valuePicker() &&
        !parsed.invalid
    );
    if (!eligible) {
      if (this.backfillTask) this.stopBackfill(false);
      return;
    }
    const activeCriteria = this.hasActiveMessageCriteria();
    // Do not automatically scan history when browsing unfiltered Messages with no search term;
    // load older batches on demand as the user scrolls near the bottom.
    if (!activeCriteria && !continueRun) {
      this.backfillRefreshHeads = false;
      if (this.backfillTask) this.stopBackfill(false);
      return;
    }
    const plan = this.backfillPlan();
    if (!plan) {
      if (this.backfillTask) this.stopBackfill(false);
      return;
    }
    const { coverageKey, queryKey, earlyStop, queryCriteria } = plan;
    if (!continueRun && queryKey !== this.backfillPlanKey) this.backfillTarget = 20;
    const targetMatches = earlyStop ? this.backfillTarget || 20 : 0;
    if (this.backfillTask) {
      if (queryKey !== this.backfillPlanKey) {
        this.backfillPlanKey = queryKey;
        this.backfillCoverageKey = coverageKey;
        if (this.backfillState) this.backfillState = { ...this.backfillState, queryKey, coverageKey };
        this.backfillTask.retarget?.({
          roomIds: plan.roomIds,
          excludeRoomIds: plan.excludeRoomIds,
          start: plan.start,
          end: plan.end,
          targetMatches,
          queryCriteria
        });
        this.updateControls();
      }
      return;
    }
    const doRefreshHeads = Boolean(refreshHeads || this.backfillRefreshHeads);
    if (
      !continueRun &&
      !doRefreshHeads &&
      (this.backfillStoppedKey === queryKey ||
        this.backfillPausedKey === queryKey ||
        this.backfillDoneKey === coverageKey)
    )
      return;
    this.backfillRefreshHeads = false;
    if (continueRun || doRefreshHeads) {
      this.backfillStoppedKey = '';
      this.backfillPausedKey = '';
      if (doRefreshHeads) this.backfillDoneKey = '';
    }
    const generation = this.generation,
      bfGen = (this.backfillGeneration = (this.backfillGeneration || 0) + 1);
    this.backfillPlanKey = queryKey;
    this.backfillCoverageKey = coverageKey;
    this.backfillState = {
      queryKey,
      coverageKey,
      state: 'running',
      watermark: 0,
      searchedRooms: 0,
      totalRooms: 0,
      inaccessibleCount: 0,
      unreadableCount: 0,
      requestsUsed: 0,
      rateLimited: false
    };
    this.updateControls();
    if (!this.queryPending && !this.panel.hidden) {
      this.makeItems();
      this.renderWindow();
    }
    let lastProgressPaint = -Infinity;
    const task = RCSData!.request<Partial<BackfillState>>(
      'backfill',
      {
        plan: {
          roomIds: plan.roomIds,
          excludeRoomIds: plan.excludeRoomIds,
          start: plan.start,
          end: plan.end,
          targetMatches,
          queryCriteria,
          ...(Number.isInteger(maxRequests) && maxRequests! > 0 ? { maxRequests } : {}),
          ...(doRefreshHeads ? { refreshHeads: true } : {})
        }
      },
      (progress) => {
        if (
          this.destroyed ||
          generation !== this.generation ||
          bfGen !== this.backfillGeneration ||
          this.backfillTask !== task
        )
          return;
        const prevState = this.backfillState?.state || '',
          prevRate = Boolean(this.backfillState?.rateLimited);
        if ((progress as Partial<BackfillState> | undefined)?.state) {
          this.backfillState = {
            ...this.backfillState!,
            ...(progress as Partial<BackfillState>),
            queryKey: this.backfillPlanKey,
            coverageKey: this.backfillCoverageKey,
            rateLimited: false
          };
        } else if ((progress as Partial<BackfillState> | undefined)?.label) {
          this.backfillState = {
            ...(this.backfillState ||
              ({
                queryKey: this.backfillPlanKey,
                coverageKey: this.backfillCoverageKey,
                state: 'running'
              } as BackfillState)),
            queryKey: this.backfillPlanKey,
            coverageKey: this.backfillCoverageKey,
            label: (progress as Partial<BackfillState>).label,
            rateLimited: /request limit/i.test((progress as Partial<BackfillState>).label!)
          };
        }
        const stateChanged = this.backfillState!.state !== prevState,
          now = performance.now();
        if (!stateChanged && this.backfillState!.rateLimited === prevRate && now - lastProgressPaint < 250)
          return;
        lastProgressPaint = now;
        this.updateControls();
        if (this.queryPending || this.panel.hidden) return;
        if (stateChanged) {
          this.makeItems();
          this.renderWindow();
          return;
        }
        const footer = this.itemsByKey?.get('loading-more');
        if (footer) {
          footer.text = this.backfillFooterLabel(this.backfillState);
          const label = this.rowCache.get(footer.key!)?.node.querySelector('.loading-more-text');
          if (label && label.textContent !== footer.text) label.textContent = footer.text;
        }
      }
    );
    this.backfillTask = task;
    task.promise
      .then((result) => {
        if (
          this.destroyed ||
          generation !== this.generation ||
          bfGen !== this.backfillGeneration ||
          this.backfillTask !== task
        )
          return;
        this.backfillTask = null;
        const finalState = result?.state || 'partial';
        this.backfillState = {
          ...(result as BackfillState),
          state: finalState,
          queryKey: this.backfillPlanKey,
          coverageKey: this.backfillCoverageKey,
          rateLimited: false
        };
        if (finalState === 'paused') this.backfillPausedKey = this.backfillPlanKey;
        else if (
          finalState === 'complete' ||
          finalState === 'window-complete' ||
          finalState === 'partial' ||
          finalState === 'unavailable'
        )
          this.backfillDoneKey = this.backfillCoverageKey;
        this.dirty = true;
        this.updateControls();
        if (!this.queryPending && !this.panel.hidden) {
          this.makeItems();
          this.renderWindow();
        }
        if (!this.suspended && this.summaryDirty && this.shouldLoadSummaries()) this.loadSummaries();
        if (!this.suspended && this.shouldSearchMessages()) {
          clearTimeout(this.captureTimer!);
          this.captureTimer = null;
          this.searchSaved();
        }
      })
      .catch(() => {
        if (
          this.destroyed ||
          generation !== this.generation ||
          bfGen !== this.backfillGeneration ||
          this.backfillTask !== task
        )
          return;
        this.backfillTask = null;
        this.backfillPausedKey = this.backfillPlanKey;
        this.backfillState = {
          ...(this.backfillState || ({} as BackfillState)),
          queryKey: this.backfillPlanKey,
          coverageKey: this.backfillCoverageKey,
          state: 'paused',
          reason: 'error',
          rateLimited: false
        };
        this.updateControls();
        if (!this.queryPending && !this.panel.hidden) {
          this.makeItems();
          this.renderWindow();
        }
        if (!this.suspended && this.summaryDirty && this.shouldLoadSummaries()) this.loadSummaries();
      });
  }
};
