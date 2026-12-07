/* Native chat events compacted into the message-cache batch format. */
import { env } from './state';
import { owned } from './directory';
import { cacheIdentity } from './identity';
import { check } from './protocol';
import type {
  BridgeContext,
  BridgeJob,
  CacheCoverage,
  CompactBatchItem,
  CompactEvent,
  CompactEventContent,
  MatrixClient,
  MatrixEventContent,
  MatrixEventLike,
  MatrixEventWrapper,
  MatrixRawEvent,
  MediaInfo,
  SpanMeta,
  StoreControlResponse
} from './types';

const SERVER_SOURCES = new Set(['directory', 'navigation', 'history-page', 'backfill']);
export function previewURL(value: unknown) {
  if (typeof value !== 'string' || !value || value.length > 2000) return '';
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.hash) return '';
    for (const key of url.searchParams.keys())
      if (/token|auth|signature|credential|password|(?:^|[_-])key(?:$|[_-])/i.test(key)) return '';
    return url.href;
  } catch {
    return '';
  }
}
export function imageDimensions(info: MediaInfo | null | undefined) {
  const w = info?.w ?? info?.width,
    h = info?.h ?? info?.height;
  return Number.isFinite(w) && Number.isFinite(h) && w! >= 1 && h! >= 1 && w! <= 100000 && h! <= 100000
    ? { attachmentWidth: Math.round(w!), attachmentHeight: Math.round(h!) }
    : {};
}
export function previewMetadata(
  content: MatrixEventContent | null | undefined,
  type: string,
  client: MatrixClient | null | undefined
) {
  const attachmentType =
    type === 'm.sticker'
      ? 'image'
      : (
          { 'm.image': 'image', 'm.video': 'video', 'm.audio': 'audio', 'm.file': 'file' } as Record<
            string,
            string
          >
        )[content?.msgtype!] || '';
  const attachmentMime =
    typeof content?.info?.mimetype === 'string'
      ? content.info.mimetype.slice(0, 200).trim().toLowerCase().split(';')[0]
      : '';
  let attachmentPreview = '',
    dimensions: { attachmentWidth?: number; attachmentHeight?: number } = {};
  if (attachmentType === 'image')
    for (const [reference, info] of [
      [content?.url, content?.info],
      [content?.info?.thumbnail_url, content?.info?.thumbnail_info],
      [content?.rcs_preview_url, content?.info]
    ] as [string | undefined, MediaInfo | undefined][]) {
      let source = reference;
      // Request a bounded high-density preview from the original media, rather
      // than resizing an already-small thumbnail. Never download bytes here.
      if (typeof source === 'string' && source.startsWith('mxc://'))
        try {
          source = client?.mxcUrlToHttp?.(source, 384, 256, 'scale') || '';
        } catch {
          source = '';
        }
      attachmentPreview = previewURL(source);
      if (attachmentPreview) {
        dimensions = imageDimensions(info);
        break;
      }
    }
  return { attachmentType, attachmentMime, attachmentPreview, ...dimensions };
}
export function compactCacheEvent(
  value: MatrixEventLike,
  roomId: string | undefined,
  client: MatrixClient | null | undefined
): CompactEvent | undefined {
  const raw = (value as MatrixEventWrapper)?.event || (value as MatrixRawEvent);
  if (
    typeof raw?.event_id !== 'string' ||
    !raw.event_id ||
    raw.event_id.startsWith('~') ||
    !['m.room.message', 'm.sticker', 'm.room.redaction'].includes(raw.type)
  )
    return;
  const id = raw.room_id || (value as MatrixEventWrapper)?.getRoomId?.() || roomId;
  if (!id) return;
  const content = raw.content || {},
    keep = (source: MatrixEventContent): CompactEventContent => {
      const result: CompactEventContent = {};
      for (const key of ['body', 'msgtype', 'm.relates_to'])
        if (source?.[key] !== undefined) result[key] = source[key];
      if (typeof source?.info?.mimetype === 'string')
        result.info = { mimetype: source.info.mimetype.slice(0, 200) };
      const media = previewMetadata(source, raw.type, client);
      if (media.attachmentPreview) result.rcs_preview_url = media.attachmentPreview;
      if (media.attachmentWidth) {
        result.info = { ...result.info, w: media.attachmentWidth, h: media.attachmentHeight };
      }
      return result;
    };
  const saved: CompactEvent = {
    event_id: raw.event_id,
    room_id: id,
    type: raw.type,
    sender: raw.sender,
    origin_server_ts: raw.origin_server_ts,
    seq_id: raw.seq_id,
    content: keep(content)
  };
  if (content['m.new_content']) saved.content['m.new_content'] = keep(content['m.new_content']);
  if (content.redacts) saved.content.redacts = content.redacts;
  if (raw.redacts) saved.redacts = raw.redacts;
  const relations = raw.unsigned?.['m.relations'];
  if (relations?.['m.thread']) {
    const tLatest = relations['m.thread'].latest_event?.origin_server_ts;
    saved.unsigned = {
      'm.relations': {
        'm.thread': {
          count: relations['m.thread'].count,
          ...(Number.isFinite(tLatest) && tLatest! > 0
            ? { latest_event: { origin_server_ts: tLatest! } }
            : {})
        }
      }
    };
  }
  if (raw.unsigned?.redacted_because)
    saved.unsigned = {
      ...saved.unsigned,
      redacted_because: { event_id: raw.unsigned.redacted_because.event_id }
    };
  return saved;
}
export function* compactCacheValues(
  values: MatrixEventLike[],
  roomId: string | undefined,
  client: MatrixClient | null | undefined
): Generator<CompactBatchItem> {
  for (const value of values) {
    const saved = compactCacheEvent(value, roomId, client);
    if (saved) yield { saved, signature: JSON.stringify(saved) };
  }
}
export function publishCache(
  ctx: BridgeContext,
  roomId: string | undefined,
  values: MatrixEventLike[] = [],
  source = 'native',
  coverage?: CacheCoverage,
  identityIds: Iterable<string> = [],
  span?: SpanMeta
) {
  return publishCacheBatch(
    ctx,
    roomId,
    compactCacheValues(values, roomId, ctx.client),
    source,
    coverage,
    identityIds,
    span
  );
}
export function publishCacheBatch(
  ctx: BridgeContext,
  roomId: string | undefined,
  values: Iterable<CompactBatchItem>,
  source: string,
  coverage?: CacheCoverage,
  identityIds: Iterable<string> = [],
  span?: SpanMeta
) {
  const owner = ctx.client.getUserId();
  if (
    !owner ||
    owner !== env.watchedOwner ||
    ctx.client !== env.watchedClient ||
    RCSChatOwnership!.foreign(ctx.client)
  )
    return;
  // A reply from the server to this account's own request is the proof; anything read from the cache needs some.
  const fromServer = SERVER_SOURCES.has(source);
  if (fromServer) RCSChatOwnership!.confirm(ctx.client, roomId!);
  else if (roomId && !owned(ctx, roomId)) return;
  const events: CompactEvent[] = [],
    ids = new Set(identityIds),
    identities: ReturnType<typeof cacheIdentity>[] = [];
  for (const { saved, signature } of values) {
    if (saved.room_id !== roomId && !owned(ctx, saved.room_id)) continue;
    const key = saved.room_id + '\n' + saved.event_id;
    const changed = env.captureSignatures.get(key) !== signature;
    if (changed) {
      events.push(saved);
      env.captureSignatures.delete(key);
      env.captureSignatures.set(key, signature);
    }
    if (saved.sender && (changed || !env.capturedIdentities.has(saved.sender))) ids.add(saved.sender);
  }
  // Bound dedup memory independently of the twenty-room search working set.
  while (env.captureSignatures.size > 10000)
    env.captureSignatures.delete(env.captureSignatures.keys().next().value!);
  for (const id of ids) {
    const person = cacheIdentity(ctx, id),
      signature = JSON.stringify(person);
    if (env.capturedIdentities.get(id) !== signature) {
      env.capturedIdentities.set(id, signature);
      identities.push(person);
    }
  }
  while (env.capturedIdentities.size > 10000)
    env.capturedIdentities.delete(env.capturedIdentities.keys().next().value!);
  if (coverage) {
    coverage = {
      complete: Boolean(coverage.complete),
      dateComplete: Boolean(coverage.dateComplete),
      ...(coverage.dates ? { dates: coverage.dates } : {})
    };
    const signature = JSON.stringify(coverage);
    if (env.capturedCoverage.get(roomId!) === signature) coverage = undefined;
    else env.capturedCoverage.set(roomId!, signature);
  }
  if (!events.length && !identities.length && !coverage && !span) return;
  const detail = JSON.stringify({
    owner,
    roomId,
    events,
    identities,
    source,
    ...(coverage ? { coverage } : {}),
    ...(span ? { span } : {})
  });
  document.dispatchEvent(new CustomEvent('rcs-message-cache-batch', { detail }));
  return { events: events.length, bytes: detail.length * 2 };
}
export function storeControl(
  action: string,
  owner: string,
  payload: Record<string, unknown> = {},
  job?: BridgeJob
): Promise<StoreControlResponse | null> {
  if (!env.cacheConsumerReady) return Promise.resolve(null);
  const id = crypto.randomUUID();
  return new Promise((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | undefined, monitor: ReturnType<typeof setInterval> | undefined;
    const finish = (err: unknown, val?: StoreControlResponse | null) => {
      document.removeEventListener('rcs-store-control-response', onReply);
      clearTimeout(timer);
      clearInterval(monitor);
      err ? reject(err) : resolve(val!);
    };
    const onReply = (event: CustomEvent<string>) => {
      let value: StoreControlResponse;
      try {
        value = JSON.parse(event.detail);
      } catch {
        return;
      }
      if (value?.id !== id || value.owner !== owner) return;
      if (job)
        try {
          check(job);
        } catch (err) {
          finish(err);
          return;
        }
      finish(null, value.ok ? value : null);
    };
    document.addEventListener('rcs-store-control-response', onReply);
    timer = setTimeout(() => finish(null, null), 8000);
    if (job)
      monitor = setInterval(() => {
        try {
          check(job);
        } catch (err) {
          finish(err);
        }
      }, 50);
    document.dispatchEvent(
      new CustomEvent('rcs-store-control-request', {
        detail: JSON.stringify({ id, owner, action, ...payload })
      })
    );
  });
}
