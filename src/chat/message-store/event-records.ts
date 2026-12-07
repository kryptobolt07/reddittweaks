import type {
  CompactEvent,
  RawInfo,
  CoverageInput,
  Identity,
  IdentityInput,
  MediaCounts,
  MediaType,
  RawEvent,
  RelRow,
  V1Coverage,
  V1Row
} from './types';
import type { MessageCore } from './internal-types';
import { messageStoreEnv } from './validators';

export const str = (value: unknown, max = 1000) => (typeof value === 'string' ? value.slice(0, max) : '');
export const serverRecord = (record: { id: string; bodyEvent?: string }) =>
  !record.id.startsWith('~') && !record.bodyEvent?.startsWith('~');
const HANDLED_TYPES = new Set(['m.room.message', 'm.sticker', 'm.room.redaction']);
const KNOWN_IGNORED_TYPES = new Set([
  'm.room.create',
  'm.room.member',
  'm.room.join_rules',
  'm.room.power_levels',
  'm.room.history_visibility',
  'm.room.name',
  'm.room.topic',
  'm.room.avatar',
  'm.room.canonical_alias',
  'm.room.tombstone',
  'm.room.pinned_events',
  'm.room.encryption',
  'm.room.guest_access',
  'm.room.server_acl',
  'm.room.third_party_invite',
  'm.reaction',
  'm.receipt',
  'm.typing',
  'm.fully_read',
  'm.call.invite',
  'm.call.answer',
  'm.call.hangup',
  'm.call.candidates',
  'com.reddit.chat.type',
  'com.reddit.chat.settings',
  'com.reddit.chat.pinned',
  'com.reddit.chat.read_receipt',
  'com.reddit.room.settings'
]);
export const LINK_RE = /\b(?:https?:\/\/|www\.)\S+/i;
export const MEDIA_TYPES: MediaType[] = ['image', 'gif', 'video', 'audio', 'file', 'link'];
export const MEDIA_BITS: Record<MediaType, number> = {
  image: 1,
  gif: 2,
  link: 4,
  video: 8,
  audio: 16,
  file: 32
};
export const emptyMediaCounts = (): MediaCounts => ({
  image: 0,
  gif: 0,
  video: 0,
  audio: 0,
  file: 0,
  link: 0
});

export function parseSeq(seqId: unknown): { p: string; s: number } | null {
  if (typeof seqId === 'number')
    return Number.isSafeInteger(seqId) && seqId >= 0 ? { p: '', s: seqId } : null;
  if (typeof seqId !== 'string' || !seqId || seqId.length > 200) return null;
  const parts = seqId.split('.'),
    end = parts.at(-1);
  const num = Number(end?.replace(/^[a-z]/i, ''));
  if (!end || !Number.isSafeInteger(num) || num < 0) return null;
  const p = parts.length >= 3 ? parts.slice(1, -1).join('.') : '';
  return { p, s: num };
}
function stripFormattedBody(html: unknown) {
  if (typeof html !== 'string' || !html) return '';
  return html
    .slice(0, 65536)
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}
export function computeMediaFlags(
  body: string | undefined,
  attachmentType: string | undefined,
  attachmentMime: string | undefined
) {
  let f = 0;
  if (
    attachmentType === 'image' ||
    attachmentType === 'video' ||
    attachmentType === 'audio' ||
    attachmentType === 'file'
  )
    f |= MEDIA_BITS[attachmentType as MediaType];
  if (attachmentType === 'image' && attachmentMime === 'image/gif') f |= MEDIA_BITS.gif;
  if (body && LINK_RE.test(body)) f |= MEDIA_BITS.link;
  return f;
}
export function isUnknownEvent(raw?: RawEvent | null) {
  return Boolean(
    raw &&
      typeof raw.event_id === 'string' &&
      raw.event_id &&
      !raw.event_id.startsWith('~') &&
      typeof raw.type === 'string' &&
      raw.type &&
      raw.state_key === undefined &&
      !HANDLED_TYPES.has(raw.type) &&
      !KNOWN_IGNORED_TYPES.has(raw.type)
  );
}
export function compact(raw: RawEvent | null | undefined, roomId?: string): CompactEvent | null {
  if (!raw || !HANDLED_TYPES.has(raw.type!)) return null;
  const id = str(raw.event_id),
    room = str(raw.room_id || roomId);
  if (!id || id.startsWith('~') || !room) return null;
  const content = raw.content || {},
    relation = content['m.relates_to'] || {},
    bodyContent = content['m.new_content'] || content;
  const attachmentType =
    raw.type === 'm.sticker'
      ? 'image'
      : (
          { 'm.image': 'image', 'm.video': 'video', 'm.audio': 'audio', 'm.file': 'file' } as Record<
            string,
            string
          >
        )[bodyContent.msgtype!] || '';
  // Only native type/MIME metadata classifies attachments; never guess from
  // filenames. Retain one credential-free image preview reference, not bytes.
  const attachmentMime = attachmentType
    ? str(bodyContent.info?.mimetype, 200).trim().toLowerCase().split(';')[0]
    : '';
  const candidate =
    attachmentType === 'image'
      ? [
          [bodyContent.rcs_preview_url, bodyContent.info],
          [bodyContent.url, bodyContent.info],
          [bodyContent.info?.thumbnail_url, bodyContent.info?.thumbnail_info]
        ]
          .map(([url, info]) => ({ url: messageStoreEnv.previewURL(url), info: info as RawInfo | undefined }))
          .find((item) => item.url)
      : null;
  const attachmentPreview = candidate?.url || '',
    info = candidate ? candidate.info : bodyContent.info;
  const w = (info?.w ?? info?.width) as number,
    h = (info?.h ?? info?.height) as number;
  const dimensions =
    attachmentType === 'image' &&
    Number.isFinite(w) &&
    Number.isFinite(h) &&
    w >= 1 &&
    h >= 1 &&
    w <= 100000 &&
    h <= 100000
      ? { attachmentWidth: Math.round(w), attachmentHeight: Math.round(h) }
      : {};
  const rawBody = str(bodyContent.body, 65536) || stripFormattedBody(bodyContent.formatted_body);
  const body =
    rawBody ||
    (raw.type === 'm.sticker'
      ? 'Sticker'
      : ({ image: 'Image', video: 'Video', audio: 'Audio', file: 'File' } as Record<string, string>)[
          attachmentType
        ] || '');
  const parsedSeq = parseSeq(raw.seq_id);
  const threadMeta = raw.unsigned?.['m.relations']?.['m.thread'];
  const threadCount = threadMeta?.count;
  const threadLatestTs =
    Number.isFinite(threadMeta?.latest_event?.origin_server_ts) &&
    threadMeta!.latest_event!.origin_server_ts! > 0
      ? threadMeta!.latest_event!.origin_server_ts!
      : 0;
  const seqRaw =
    typeof raw.seq_id === 'string'
      ? str(raw.seq_id, 200)
      : typeof raw.seq_id === 'number' && Number.isSafeInteger(raw.seq_id)
        ? String(raw.seq_id)
        : '';
  return {
    id,
    room,
    type: raw.type!,
    sender: str(raw.sender),
    time: Number.isFinite(raw.origin_server_ts) ? raw.origin_server_ts! : 0,
    body,
    attachmentType,
    attachmentMime,
    ...(attachmentPreview ? { attachmentPreview } : {}),
    ...dimensions,
    replaces: relation.rel_type === 'm.replace' ? str(relation.event_id) : '',
    thread: relation.rel_type === 'm.thread',
    threadRoot: relation.rel_type === 'm.thread' ? str(relation.event_id) : '',
    redacts: str(raw.redacts || content.redacts),
    redacted: Boolean(raw.unsigned?.redacted_because),
    ...(parsedSeq ? { seq: parsedSeq.s, seqScope: parsedSeq.p } : {}),
    ...(seqRaw ? { seqRaw } : {}),
    ...(Number.isInteger(threadCount) && threadCount! > 0
      ? { threadCount: threadCount!, ...(threadLatestTs ? { threadLatestTs } : {}) }
      : {})
  };
}
let encoder: TextEncoder | undefined;
export const bytes = (value: unknown) => {
  const text = JSON.stringify(value);
  if (!/[^\x00-\x7f]/.test(text)) return text.length;
  if (typeof TextEncoder === 'function') return (encoder ||= new TextEncoder()).encode(text).length;
  return text.length;
};
export const EMPTY_REL_MAP = new Map<string, RelRow>();
export const order = (a: { time: number; id: string }, b: { time: number; id: string }) =>
  a.time - b.time || a.id.localeCompare(b.id);
export const relOrder = (a: { t: number; e: string }, b: { t: number; e: string }) =>
  a.t - b.t || a.e.localeCompare(b.e);
export const foldFast = (value: unknown) => {
  const text = String(value ?? '');
  return /[^\x00-\x7f]/.test(text)
    ? (globalThis.RCSCore as unknown as MessageCore | undefined)?.foldedValue
      ? (RCSCore as unknown as MessageCore).foldedValue!(text)
      : text.normalize('NFKC').toLocaleLowerCase()
    : text.toLowerCase();
};

// Kept for backward compatibility and v1 differential verification.
export function reduce(row: V1Row, events: CompactEvent[], coverage?: CoverageInput | V1Coverage) {
  const ledger = new Map<string, CompactEvent>(
    (row.events || []).map((event): [string, CompactEvent] => [event.id, event])
  );
  for (const event of events) {
    const before = ledger.get(event.id);
    if (!before) {
      ledger.set(event.id, event);
      continue;
    }
    const sourceChanged = Boolean(
      event.attachmentPreview && before.attachmentPreview !== event.attachmentPreview
    );
    const merged: CompactEvent = {
      ...before,
      body: before.body || event.body,
      attachmentType: before.attachmentType || event.attachmentType || '',
      attachmentMime: before.attachmentMime || event.attachmentMime || '',
      ...(event.attachmentPreview || before.attachmentPreview
        ? { attachmentPreview: event.attachmentPreview || before.attachmentPreview }
        : {}),
      redacts: before.redacts || event.redacts,
      redacted: before.redacted || event.redacted
    };
    if (sourceChanged) {
      delete merged.attachmentWidth;
      delete merged.attachmentHeight;
      delete merged.attachmentDimensionsSource;
    }
    if (
      event.attachmentWidth &&
      event.attachmentHeight &&
      (sourceChanged || before.attachmentDimensionsSource !== 'decoded')
    ) {
      merged.attachmentWidth = event.attachmentWidth;
      merged.attachmentHeight = event.attachmentHeight;
      delete merged.attachmentDimensionsSource;
    }
    ledger.set(event.id, merged);
  }
  const removed = new Set([...ledger.values()].filter((event) => event.redacted).map((event) => event.id));
  for (const event of ledger.values()) if (event.redacts) removed.add(event.redacts);
  for (const event of ledger.values())
    if (removed.has(event.id) || (event.replaces && removed.has(event.replaces))) {
      event.body = '';
      event.attachmentType = '';
      event.attachmentMime = '';
      event.attachmentPreview = '';
      delete event.attachmentWidth;
      delete event.attachmentHeight;
      delete event.attachmentDimensionsSource;
      event.redacted = true;
    }
  const edits = new Map<string, CompactEvent>();
  for (const event of ledger.values())
    if (event.replaces && !removed.has(event.id)) {
      const original = ledger.get(event.replaces);
      if (!original || original.sender !== event.sender) continue;
      const previous = edits.get(event.replaces);
      if (!previous || order(previous, event) < 0) edits.set(event.replaces, event);
    }
  row.events = [...ledger.values()];
  row.records = row.events
    .filter(
      (event) =>
        !event.id.startsWith('~') &&
        event.type !== 'm.room.redaction' &&
        !event.replaces &&
        !removed.has(event.id) &&
        (edits.get(event.id)?.body || event.body)
    )
    .map((event) => ({
      id: event.id,
      bodyEvent: edits.get(event.id)?.id || event.id,
      sender: event.sender,
      time: event.time,
      thread: event.thread,
      threadRoot: event.threadRoot
    }))
    .filter(serverRecord);
  row.coverage = coverage
    ? {
        complete: coverage.complete === true,
        dateComplete: coverage.dateComplete === true,
        dates: { from: str(coverage.dates?.from, 10), to: str(coverage.dates?.to, 10) }
      }
    : { complete: false, dateComplete: false };
  delete row.approxBytes;
  row.approxBytes = bytes(row);
  return row;
}

export function meaningfulName(value: unknown) {
  const name = str(value).trim(),
    normalized = name.normalize('NFKC').toLocaleLowerCase();
  return !name ||
    name.startsWith('@') ||
    [
      '[deleted]',
      '[removed]',
      'someone',
      'unknown sender',
      'username unavailable',
      'deleted user',
      'message'
    ].includes(normalized)
    ? ''
    : name;
}
export function identity(person?: IdentityInput | null): Identity | null {
  if (!messageStoreEnv.ownerOK(person?.id)) return null;
  const aliases = Array.isArray(person.aliases)
    ? [...new Set(person.aliases.map(meaningfulName).filter(Boolean))].slice(0, 20)
    : [];
  return {
    id: person!.id as string,
    name: meaningfulName(person.name),
    avatar: /^https:\/\//.test((person.avatar as string) || '') ? str(person.avatar, 2000) : '',
    self: Boolean(person.self),
    historical: Boolean(person.historical ?? person.historicalName),
    unavailable: Boolean(person.unavailable ?? person.accountUnavailable),
    availabilityKnown: Boolean(person.availabilityKnown || person.unavailable || person.accountUnavailable),
    ...(aliases.length ? { aliases } : {})
  };
}
export function mergeIdentity(
  before?: IdentityInput | null,
  after?: IdentityInput | null
): Partial<Identity> {
  const previous: Partial<Identity> = identity(before) || {},
    incoming = identity(after);
  if (!incoming) return previous;
  const name = incoming.name || previous.name || '',
    unavailable = incoming.availabilityKnown ? incoming.unavailable : Boolean(previous.unavailable);
  const aliasSet = new Set([...(previous.aliases || []), ...(incoming.aliases || [])]);
  if (previous.name && previous.name !== name) aliasSet.add(previous.name);
  if (incoming.name && incoming.name !== name) aliasSet.add(incoming.name);
  const aliases = [...aliasSet].filter(Boolean).slice(0, 20);
  return {
    ...previous,
    ...incoming,
    name,
    avatar: incoming.avatar || previous.avatar || '',
    availabilityKnown: incoming.availabilityKnown || Boolean(previous.availabilityKnown),
    unavailable,
    historical:
      incoming.availabilityKnown && !unavailable
        ? incoming.historical
        : Boolean(incoming.historical || previous.historical || (unavailable && name)),
    ...(aliases.length ? { aliases } : {})
  };
}
