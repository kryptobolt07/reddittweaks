/* Retained identities, members and profile lookups. */
import { env } from './state';
import { publishCache } from './cache-events';
import { context, descendants } from './context';
import { directoryContext, owned, retryRead } from './directory';
import { projectHistory } from './history';
import { check, delay, emit, problem } from './protocol';
import type {
  BridgeContext,
  BridgeJob,
  BridgeProblemError,
  BridgeRequest,
  HistoryRoomState,
  IdentityEntry,
  MatrixClient,
  MatrixEventWrapper,
  ProfileEntry,
  RawStateEvent,
  RenderedIdentity,
  RsHostElement
} from './types';

const identityCaches = new Map<string, Map<string, IdentityEntry>>();
const profileCaches = new Map<string, Map<string, ProfileEntry>>();
const renderedIdentityCaches = new Map<string, Map<string, RenderedIdentity>>();
export function cacheIdentity(ctx: BridgeContext, id: string) {
  const person = historyIdentity(ctx, id);
  return {
    id,
    ...person,
    availabilityKnown: person.self || Boolean(profileCache(ctx).get(id)?.availabilityKnown)
  };
}
export function historyIdentity(
  ctx: BridgeContext,
  id: string
): RCSHistoryPerson & {
  name: string;
  avatar: string;
  aliases: string[];
  historical: boolean;
  unavailable: boolean;
  accountState: string;
  self: boolean;
} {
  const person = resolvedIdentity(id, profileCache(ctx).get(id), ctx) as ReturnType<
    typeof resolvedIdentity
  > & { self?: boolean };
  const rendered = renderedIdentityCaches.get(ctx.client.getUserId())?.get(id);
  person.self = id === ctx.client.getUserId();
  if (person.self) {
    person.name = 'You';
    person.historical = false;
    person.unavailable = false;
  } else if (!retainedUsername(person.name, true)) {
    const native = ctx.client.getUser?.(id),
      name =
        rendered?.name || retainedUsername(native?.rawDisplayName) || retainedUsername(native?.displayName);
    if (name) {
      person.name = name;
      if (person.unavailable) person.historical = true;
    } else person.name = person.name || id;
  }
  if (!person.avatar)
    person.avatar = rendered?.avatar || safeImage(ctx.client.getUser?.(id)?.avatarUrl, ctx.client);
  return person as ReturnType<typeof resolvedIdentity> & { self: boolean };
}
export function publishIdentityChanges(ctx: BridgeContext, ids: Set<string>) {
  if (!ids.size) return;
  const owner = ctx.client.getUserId();
  publishCache(ctx, undefined, [], 'identity', undefined, ids);
  for (const room of env.histories.rooms.values() as IterableIterator<HistoryRoomState>)
    if (room.owner === owner) {
      const changed = [...room.events.values()]
        .filter((event) => ids.has(event.sender))
        .map((event) => event.event_id);
      if (changed.length)
        document.dispatchEvent(
          new CustomEvent('rcs-history-changed', {
            detail: JSON.stringify({
              owner,
              roomId: room.roomId,
              identityOnly: true,
              records: projectHistory(room, ctx, changed),
              redacted: [...room.removed],
              complete: room.complete
            })
          })
        );
    }
}
export function rememberRenderedIdentities(ctx: BridgeContext) {
  // Reddit's painted author rows already contain SVG/image avatar URLs. Read
  // these locally; getRedditUser can itself fetch when its native cache misses.
  const owner = ctx.client.getUserId();
  if (!renderedIdentityCaches.has(owner)) renderedIdentityCaches.set(owner, new Map());
  const cache = renderedIdentityCaches.get(owner)!,
    changed = new Set<string>();
  for (const host of (ctx.all?.('rs-timeline-event') || []) as RsHostElement[]) {
    const id =
      (host.event as MatrixEventWrapper | undefined)?.getSender?.() ||
      (host.event as MatrixEventWrapper | undefined)?.event?.sender;
    if (!id) continue;
    const shown =
      (host.event as MatrixEventWrapper | undefined)?.getRoomId?.() ||
      (host.event as MatrixEventWrapper | undefined)?.event?.room_id ||
      (host.event as MatrixEventWrapper | undefined)?.room_id;
    if (shown && !owned(ctx, shown)) continue;
    const roots = descendants(host),
      find = (selector: string) => roots.flatMap((root) => [...root.querySelectorAll(selector)])[0];
    const nameNode = find('.user-name'),
      name = retainedUsername(
        nameNode &&
          [...nameNode.childNodes]
            .filter((node) => !(node as Element).hasAttribute?.('data-rcs-ui'))
            .map((node) => node.textContent)
            .join('')
            .trim()
      );
    const image = find('.user-avatar img,.user-avatar image'),
      avatar = safeImage(
        image?.getAttribute('src') || image?.getAttribute('href') || image?.getAttribute('xlink:href'),
        ctx.client
      );
    const previous = cache.get(id);
    if (name || avatar) {
      const next = { name: name || previous?.name || '', avatar: avatar || previous?.avatar || '' };
      cache.set(id, next);
      if (next.name !== previous?.name || next.avatar !== previous?.avatar) changed.add(id);
    }
  }
  publishIdentityChanges(ctx, changed);
}
export function headshotOf(value: string) {
  try {
    const url = new URL(value);
    if (
      url.hostname === 'i.redd.it' &&
      /^\/snoovatar\/avatars\/[0-9a-z_-]+\.png$/i.test(url.pathname) &&
      !/-headshot\.png$/i.test(url.pathname)
    ) {
      url.pathname = url.pathname.replace(/\.png$/i, '-headshot.png');
      url.search = '';
      return url.href;
    }
  } catch {}
  return value;
}
export function safeImage(value: string | null | undefined, client: MatrixClient) {
  if (!value) return '';
  if (value.startsWith('mxc://')) value = client.mxcUrlToHttp?.(value, 64, 64, 'crop') || '';
  try {
    const url = new URL(value, location.href);
    return url.protocol === 'https:' ? headshotOf(url.href) : '';
  } catch {
    return '';
  }
}
export function listOf<T>(value: T[] | { events?: T[] } | null | undefined): T[] {
  return Array.isArray(value) ? value : value?.events || [];
}
export function profileId(matrixId: string) {
  return /^@(t2_[^:]+):/.exec(matrixId)?.[1];
}
export function identityCache(ctx: BridgeContext) {
  const owner = ctx.client.getUserId();
  if (!identityCaches.has(owner)) identityCaches.set(owner, new Map());
  return identityCaches.get(owner)!;
}
export function retainedUsername(value: unknown, explicit = false) {
  if (typeof value !== 'string') return '';
  const name = value.replace(/^u\//i, '').trim();
  if (!/^[A-Za-z0-9_-]{3,20}$/.test(name)) return '';
  if (!explicit && /^t2_/.test(name)) return '';
  return name;
}
export function rememberMembers(events: RawStateEvent[], ctx: BridgeContext) {
  const cache = identityCache(ctx);
  for (const event of events) {
    if (
      event.type !== 'm.room.member' ||
      typeof event.state_key !== 'string' ||
      !/^@[^:]+:[^\s]+$/.test(event.state_key)
    )
      continue;
    // Profile relations describe the event sender. For membership changes by
    // another person, only content.displayname is bound to the state_key.
    const profile =
      !event.sender || event.sender === event.state_key
        ? event.unsigned?.['m.relations']?.['com.reddit.profile']
        : null;
    const name = retainedUsername(profile?.username, true) || retainedUsername(event.content?.displayname);
    if (!name) continue;
    const previous = cache.get(event.state_key);
    const time = event.origin_server_ts || 0;
    const avatar = safeImage(profile?.icon_url || event.content?.avatar_url, ctx.client);
    const aliases = [...new Set([...(previous?.aliases || []), name])];
    if (!previous || time >= previous.time)
      cache.set(event.state_key, { name, avatar: avatar || previous?.avatar || '', aliases, time });
    else cache.set(event.state_key, { ...previous, aliases });
  }
}
export function resolvedIdentity(
  id: string | undefined,
  person: ProfileEntry | undefined,
  ctx: BridgeContext
) {
  const retained = identityCache(ctx).get(id!);
  const live = person && !person.deleted && retainedUsername(person.name, true);
  const name = live || retained?.name || person?.name || '';
  const historical = !live && !!retained?.name;
  return {
    name,
    avatar: historical ? retained.avatar || person?.avatar || '' : person?.avatar || retained?.avatar || '',
    aliases: [...new Set([...(person?.aliases || []), ...(retained?.aliases || [])])],
    historical,
    unavailable: Boolean(person?.deleted),
    accountState: person?.deleted ? person.accountState || '' : ''
  };
}
export function profileCache(ctx: BridgeContext) {
  const owner = ctx.client.getUserId();
  if (!profileCaches.has(owner)) profileCaches.set(owner, new Map());
  return profileCaches.get(owner)!;
}
export async function profiles(
  ids: string[],
  ctx: BridgeContext,
  job: BridgeJob,
  {
    refresh = false,
    readNative = false,
    onBatch,
    optional = false
  }: {
    refresh?: boolean;
    readNative?: boolean | Set<string>;
    onBatch?: (entries: Map<string, ProfileEntry>) => void;
    optional?: boolean;
  } = {}
) {
  const cache = profileCache(ctx),
    entries = new Map<string, ProfileEntry>(),
    missing: string[] = [];
  for (const matrixId of [...new Set(ids)].filter(
    (id) => id && (!optional || id !== ctx.client.getUserId())
  )) {
    const saved = cache.get(matrixId);
    const observed = readNative instanceof Set ? readNative.has(matrixId) : readNative;
    if (
      saved &&
      ((saved.retryAfter > Date.now() && !refresh && !observed) ||
        (!observed && !saved.pending && (!refresh || Date.now() - (saved.verifiedAt || 0) < 86400000)))
    )
      entries.set(matrixId, saved);
    else missing.push(matrixId);
  }
  if (missing.some(profileId) && !ctx.users?.getRedditUserById) {
    if (optional) return entries;
    for (let attempt = 0; attempt < 120 && !ctx.users?.getRedditUserById; attempt++) {
      check(job);
      if (job.request && attempt % 40 === 0)
        emit(job.request, {
          progress: { loaded: entries.size, label: 'Waiting for Reddit’s profile data…' }
        });
      await delay(250);
      ctx.users = context().users;
    }
    if (!ctx.users?.getRedditUserById)
      throw problem('Reddit profiles are still connecting. Try search again in a moment.');
  }
  const metadataDeadline = optional ? Date.now() + 2000 : Infinity;
  // One native-sized batch at a time; never fan out thousands of profile reads.
  for (let start = 0; start < missing.length; start += 200) {
    if (optional && Date.now() >= metadataDeadline) return entries;
    check(job);
    const batch = missing.slice(start, start + 200);
    const metadataJob: BridgeJob = optional
      ? {
          binding: job.binding,
          owner: job.owner,
          priority: job.priority,
          timeoutMs: Math.max(1, metadataDeadline - Date.now()),
          optional: true,
          get cancelled() {
            return job.cancelled;
          }
        }
      : job;
    let results: PromiseSettledResult<import('./types').RedditUserProfile | null | undefined>[];
    try {
      results = await retryRead(async () => {
        const values = await Promise.allSettled(
          batch.map((matrixId) => {
            const id = profileId(matrixId);
            return id && ctx.users?.getRedditUserById ? ctx.users.getRedditUserById(id) : null;
          })
        );
        const limited = values.find(
          (value) =>
            value.status === 'rejected' &&
            ((value.reason as BridgeProblemError)?.httpStatus === 429 ||
              (value.reason as BridgeProblemError)?.errcode === 'M_LIMIT_EXCEEDED')
        );
        if (limited) throw (limited as PromiseRejectedResult).reason;
        return values;
      }, metadataJob);
    } catch (error) {
      if (!optional || (error as Error).name === 'AbortError') throw error;
      return entries;
    }
    for (let i = 0; i < batch.length; i++) {
      const matrixId = batch[i],
        result = results[i];
      const profile = result.status === 'fulfilled' ? result.value : null;
      const native = ctx.client.getUser?.(matrixId);
      const nativeName = retainedUsername(native?.rawDisplayName || native?.displayName);
      const name = profile?.isDeleted
        ? '[deleted]'
        : profile?.name || profile?.displayName || nativeName || '';
      const person: ProfileEntry = {
        name,
        deleted: Boolean(profile?.isDeleted),
        availabilityKnown: Boolean(profile),
        aliases: profile?.isDeleted
          ? []
          : ([profile?.displayName, profile?.name, profile?.prefixedName, nativeName].filter(
              (value) => typeof value === 'string' && value
            ) as string[]),
        avatar: safeImage(
          profile?.avatar?.src || profile?.snoovatarIcon?.src || native?.avatarUrl,
          ctx.client
        ),
        verifiedAt: profile ? Date.now() : 0,
        pending: !name || (!profile && !nativeName),
        retryAfter: profile && name ? 0 : Date.now() + 900000,
        provenance: profile ? 'native-profile' : 'native-member'
      };
      // Reddit's profile cannot tell a deleted account from a suspended one; keep what the hover card said.
      const before = cache.get(matrixId);
      if (person.deleted && before)
        Object.assign(person, {
          accountState: before.accountState || '',
          accountStateCheckedAt: before.accountStateCheckedAt || 0
        });
      cache.set(matrixId, person);
      entries.set(matrixId, person);
    }
    publishIdentityChanges(ctx, new Set(batch));
    if (job.request && !optional)
      emit(job.request, { progress: { loaded: entries.size, label: 'Resolving missing usernames…' } });
    onBatch?.(entries);
  }
  check(job);
  return entries;
}
export function identityRecord(id: string, person: ProfileEntry | undefined, ctx: BridgeContext) {
  const resolved = resolvedIdentity(id, person, ctx),
    retained = identityCache(ctx).get(id);
  return {
    id,
    name: resolved.name,
    avatar: resolved.avatar,
    aliases: resolved.aliases,
    historicalName: resolved.historical,
    accountUnavailable: resolved.unavailable,
    availabilityKnown: Boolean(person?.availabilityKnown),
    verifiedAt: person?.verifiedAt || 0,
    observedAt: retained?.time || 0,
    provenance: resolved.historical ? 'retained-member' : person?.provenance || '',
    recoveryCheckedAt: retained?.recoveryCheckedAt || 0,
    recoveryStatus: retained?.recoveryStatus || '',
    profileRetryAt: person?.retryAfter || 0,
    pending: !resolved.name || Boolean(person?.pending),
    accountState: resolved.accountState,
    accountStateCheckedAt: person?.deleted ? person.accountStateCheckedAt || 0 : 0
  };
}
export function primeCache(ctx: BridgeContext, request: BridgeRequest) {
  const owner = ctx.client.getUserId();
  if (request.owner !== owner || !Array.isArray(request.records))
    throw problem('Reddit account changed. Please retry.');
  if (env.knownOwner !== owner) {
    env.knownConversations.clear();
    env.knownRoomStates.clear();
    env.histories.clear();
    env.knownOwner = owner;
  }
  for (const record of request.records)
    if (typeof record?.id === 'string' && record.id.length <= 1000 && Array.isArray(record.participantIds))
      env.knownConversations.set(record.id, {
        ...record,
        participantIds: record.participantIds.filter((id) => typeof id === 'string' && id.length <= 1000)
      });
  for (const raw of request.identities || []) {
    if (typeof raw?.id !== 'string' || !/^@[^:\s]+:[^\s]+$/.test(raw.id) || raw.id === owner) continue;
    profileCache(ctx).set(raw.id, {
      name: raw.name || '',
      avatar: raw.avatar || '',
      aliases: raw.aliases || [],
      deleted: Boolean(raw.accountUnavailable),
      availabilityKnown: Boolean(raw.availabilityKnown),
      verifiedAt: raw.verifiedAt || 0,
      provenance: raw.provenance || 'saved-directory',
      pending: Boolean(raw.pending || !raw.availabilityKnown),
      retryAfter: raw.profileRetryAt || 0,
      accountState:
        raw.accountUnavailable && ['deleted', 'banned'].includes(raw.accountState!) ? raw.accountState! : '',
      accountStateCheckedAt: Number.isFinite(raw.accountStateCheckedAt) ? raw.accountStateCheckedAt! : 0
    });
    // Reddit scrubs member names once an account is deleted, so a real username saved while the
    // account was alive is the only copy left. Seed it as the retained identity, keeping its avatar,
    // unless a newer retained entry (for example from a member event) already exists.
    const name = retainedUsername(raw.name, true),
      real = name && !['Someone', 'Unknown'].includes(name);
    if (raw.historicalName || raw.provenance === 'retained-member' || real) {
      const time = raw.observedAt || raw.verifiedAt || 0,
        previous = identityCache(ctx).get(raw.id);
      if (!previous?.name || time >= previous.time)
        identityCache(ctx).set(raw.id, {
          name: raw.name || '',
          avatar: raw.avatar || previous?.avatar || '',
          aliases: [...new Set([...(raw.aliases || []), ...(previous?.aliases || [])])],
          time,
          recoveryCheckedAt: raw.recoveryCheckedAt || previous?.recoveryCheckedAt || 0,
          recoveryStatus: raw.recoveryStatus || previous?.recoveryStatus || ''
        });
    }
  }
  if (request.ackMetadataVersion === env.metadataVersion) {
    env.changedRooms.clear();
    env.profileChangedRooms.clear();
    env.watchedSignature = JSON.stringify(directoryContext(ctx));
  }
  publishIdentityChanges(ctx, new Set((request.identities || []).map((person) => person.id)));
  return { owner };
}
