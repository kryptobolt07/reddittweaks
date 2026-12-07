/* The page-world request listener and its method routing. */
import { env } from './state';
import { backfill, releaseBackfillLease } from './backfill';
import { importNativeHistory } from './cache-import';
import { queueClassification } from './classify';
import { liveClient, nativeBindings } from './context';
import { directoryContext, retryRead, watchDirectory } from './directory';
import {
  history,
  historyDateEnd,
  historyDateStart,
  latest,
  nativeEventLoaded,
  prepareNavigation
} from './history';
import { historyIdentity, primeCache, safeImage } from './identity';
import { check, emit, identityReady, problem, ready } from './protocol';
import { activity, conversations } from './room-records';
import type { BridgeContext, BridgeJob, BridgeProblemError, BridgeRequest, QueryCriteria } from './types';

const requestEvent = 'rcs-v2-request' as const;

export function installRequests() {
  document.addEventListener(requestEvent, async (event) => {
    let request: BridgeRequest;
    try {
      request = JSON.parse(event.detail);
    } catch {
      return;
    }
    if (
      !request ||
      typeof request.channel !== 'string' ||
      typeof request.id !== 'string' ||
      request.channel.length > 100 ||
      request.id.length > 100
    )
      return;
    const key = `${request.channel}:${request.id}`;
    if (request.method === 'cancel') {
      const job = env.running.get(key);
      if (job) {
        job.cancelled = true;
        releaseBackfillLease(job);
      }
      return;
    }
    if (request.method === 'history-range') {
      const job = env.running.get(key);
      if (job) {
        try {
          historyDateStart(request.dates);
          historyDateEnd(request.dates);
          job.requestedDates = request.dates || {};
        } catch {}
      }
      return;
    }
    if (request.method === 'backfill-retarget') {
      const job = env.running.get(key);
      if (job && request.plan) {
        job.plan = {
          ...job.plan!,
          roomIds: Array.isArray(request.plan.roomIds)
            ? request.plan.roomIds.filter((id) => typeof id === 'string' && id && id.length <= 1000)
            : null,
          excludeRoomIds: Array.isArray(request.plan.excludeRoomIds)
            ? request.plan.excludeRoomIds.filter((id) => typeof id === 'string' && id && id.length <= 1000)
            : null,
          start: Number.isFinite(request.plan.start) ? request.plan.start! : -Infinity,
          end: Number.isFinite(request.plan.end) ? request.plan.end! : Infinity,
          targetMatches:
            Number.isInteger(request.plan.targetMatches) &&
            request.plan.targetMatches! > 0 &&
            request.plan.targetMatches! <= 100000
              ? request.plan.targetMatches!
              : 0,
          ...(request.plan.queryCriteria !== undefined
            ? { queryCriteria: request.plan.queryCriteria as QueryCriteria | null }
            : {})
        };
        job.retargeted = true;
      }
      return;
    }
    if (
      ![
        'identity-context',
        'identity-snapshot',
        'cache-native-history',
        'directory-context',
        'prime-directory',
        'conversations',
        'activity',
        'history',
        'backfill',
        'latest',
        'open',
        'jump',
        'native-bindings',
        'classify-accounts'
      ].includes(request.method!)
    )
      return;
    if (
      request.method === 'latest' &&
      (!Array.isArray(request.roomIds) ||
        !request.roomIds.length ||
        request.roomIds.length > 20 ||
        request.roomIds.some((id) => typeof id !== 'string' || !id || id.length > 1000))
    )
      return;
    if (
      ['history', 'open', 'jump'].includes(request.method!) &&
      (typeof request.roomId !== 'string' || request.roomId.length > 1000)
    )
      return;
    if (
      request.knownIds &&
      (!Array.isArray(request.knownIds) ||
        request.knownIds.some((id) => typeof id !== 'string' || id.length > 1000))
    )
      return;
    if (request.method === 'jump' && (typeof request.eventId !== 'string' || request.eventId.length > 1000))
      return;
    // latest fills previews of rows on screen: interactive, so a running older-messages search (background) can't starve it.
    const job: BridgeJob = {
      cancelled: false,
      stage: 'connection',
      request,
      priority: ['history', 'open', 'jump', 'latest'].includes(request.method!) ? 'interactive' : 'background'
    };
    env.running.set(key, job);
    try {
      if (request.method === 'jump' && request.eventId!.startsWith('~'))
        throw problem(
          'This result has a temporary Reddit message ID. Open the conversation to check its send status.'
        );
      if (['identity-context', 'identity-snapshot', 'cache-native-history'].includes(request.method!)) {
        const quick = request.method === 'identity-context' && liveClient();
        const ctx: BridgeContext = quick ? { client: quick } : await identityReady(job),
          owner = ctx.client.getUserId();
        if (!quick) watchDirectory(ctx);
        if (request.method === 'cache-native-history') {
          if (request.owner && request.owner !== owner)
            throw problem('Reddit account changed. Please retry.');
          job.binding = env.watchBinding;
          job.owner = owner;
          job.stage = 'Reddit’s local message cache';
          emit(request, { result: await importNativeHistory(ctx, job) });
          return;
        }
        if (request.method === 'identity-snapshot') {
          if (request.owner !== owner) throw problem('Reddit account changed. Please retry.');
          primeCache(ctx, request);
          RCSNativeIdentities!.update(
            ctx as unknown as Parameters<NonNullable<typeof RCSNativeIdentities>['update']>[0],
            request as Parameters<NonNullable<typeof RCSNativeIdentities>['update']>[1]
          );
        }
        // Use only profile data already present in Reddit's native client. The
        // account can have no saved messages yet, and its current avatar should
        // win over an older retained membership/profile snapshot.
        let avatar = '';
        try {
          const person = historyIdentity(ctx, owner);
          avatar = safeImage(ctx.client.getUser?.(owner)?.avatarUrl, ctx.client) || person.avatar;
        } catch {
          /* Profile changes must not block authenticated cache reads. */
        }
        emit(request, { result: { owner, selfIdentity: { id: owner, name: 'You', self: true, avatar } } });
        return;
      }
      const ctx = await ready(job, { navigation: ['open', 'jump'].includes(request.method!) });
      const owner = ctx.client.getUserId();
      let result: unknown;
      watchDirectory(ctx);
      job.binding = env.watchBinding;
      job.owner = owner;
      if (request.method === 'directory-context') result = directoryContext(ctx);
      else if (request.method === 'native-bindings') result = nativeBindings(ctx, request);
      else if (request.method === 'classify-accounts') result = queueClassification(ctx, request);
      else if (request.method === 'activity') result = await activity(ctx, job, request);
      else if (request.method === 'prime-directory') {
        result = primeCache(ctx, request);
      } else if (request.method === 'conversations') result = await conversations(ctx, job, request);
      else if (request.method === 'history') result = await history(ctx, job, request.roomId!, request);
      else if (request.method === 'backfill') result = await backfill(ctx, job, request);
      else if (request.method === 'latest') result = await latest(ctx, job, request);
      else {
        job.stage = 'navigation';
        await prepareNavigation(ctx, job, request.roomId!);
        if (
          request.method === 'jump' &&
          typeof ctx.client.fetchRoomEvent === 'function' &&
          (typeof ctx.client.getRoom !== 'function' || ctx.client.getRoom(request.roomId!)) &&
          !nativeEventLoaded(ctx, request.roomId!, request.eventId!)
        ) {
          // Reddit's exact-event loader hydrates the native timeline around the
          // selected event. Route changes alone can resolve before that load
          // fails, leaving the search UI reporting a jump that never happened.
          job.stage = 'selected message';
          emit(request, { progress: { label: 'Opening message…' } });
          await retryRead(() => ctx.client.fetchRoomEvent!(request.roomId!, request.eventId!), job);
          check(job);
        }
        check(job);
        const route = `/room/${encodeURIComponent(request.roomId!)}${request.method === 'jump' ? `/event/${encodeURIComponent(request.eventId!)}${request.thread ? '/thread' : ''}` : ''}`;
        await ctx.history!.navigate!(route);
        result = { route };
      }
      check(job);
      if (ctx.client.getUserId() !== owner) throw problem('Reddit account changed. Please retry.');
      emit(request, { result, ...(job.historyMeta ? { historyMeta: job.historyMeta } : {}) });
    } catch (error) {
      const status = Number((error as BridgeProblemError).httpStatus || (error as BridgeProblemError).status);
      const code =
        typeof (error as BridgeProblemError).errcode === 'string' &&
        /^[A-Z_]{1,60}$/.test((error as BridgeProblemError).errcode!)
          ? (error as BridgeProblemError).errcode
          : '';
      const detail =
        Number.isInteger(status) && status > 0
          ? `HTTP ${status}${code ? ` ${code}` : ''}`
          : (error as Error).name === 'TypeError'
            ? 'client interface unavailable'
            : '';
      emit(request, {
        error:
          (error as Error).name === 'AbortError'
            ? 'Search cancelled'
            : (error as BridgeProblemError).rcsMessage ||
              `Unable to load ${job.stage}${detail ? ` (${detail})` : ''}. Please retry.`,
        cancelled: (error as Error).name === 'AbortError'
      });
    } finally {
      env.running.delete(key);
    }
  });
}
