/* Raffle chat recipients and chat sends. */

import { env } from './env';
import { boundedText } from './listings';
import { redditAccountScope, redditRateLimited, shredditGraphql } from './post-reads';
import { parseBlockedHoverCard } from './profile-hover';
import type { MatrixChatClient, MatrixChatError, MatrixClientElement as MatEl, PostRequest } from './types';

// Messaging raffle winners (docs/raffle-spec.md §B7) through Reddit's own chat client, which Reddit preloads
// (hidden) on every page: the same calls its composer makes (FINDINGS.md, 2026-11-15). Only accounts this page
// resolved for a raffle (raffle-user) can be messaged, at most 100 per send; the chat token stays in Reddit's client.
export const chatRecipients = new Set<string>();

export function raffleChatRecipients() {
  const owner = redditAccountScope();
  if (env.raffleChatOwner !== owner) {
    chatRecipients.clear();
    env.raffleChatOwner = owner;
  }
  return chatRecipients;
}

export function chatClient(): MatrixChatClient | null {
  const walk = (root: ParentNode, depth = 0): MatrixChatClient | null => {
    for (const el of root.querySelectorAll<MatEl>('rs-matrix-client')) if (el.client) return el.client;
    if (depth > 6) return null;
    for (const el of root.querySelectorAll('*'))
      if (el.shadowRoot) {
        const found = walk(el.shadowRoot, depth + 1);
        if (found) return found;
      }
    return null;
  };
  const client = walk(document);
  return client &&
    typeof client.createRoom === 'function' &&
    typeof client.sendTextMessage === 'function' &&
    /^@t2_[a-z0-9]+:reddit\.com$/i.test(client.getUserId?.() || '')
    ? client
    : null;
}

export const mxid = (id: string) => '@t2_' + id + ':reddit.com';

export const chatError = (error: MatrixChatError) => {
  const code = String(error?.data?.errcode || error?.errcode || error?.data?.error || error?.message || '');
  if (/rate\.score_room_creation_limit/.test(code) || error?.httpStatus === 429)
    return {
      sent: false,
      rateLimited: true,
      reason: 'Reddit limits how many new chats you can start. Try the rest later.'
    };
  if (/feature_gated/.test(code))
    return { sent: false, reason: 'Reddit doesn’t allow you to start chats right now.' };
  return {
    sent: false,
    reason: 'Reddit refused the chat' + (code ? ' (' + code.slice(0, 120) + ')' : '') + '.'
  };
};

export const roomReady = (client: MatrixChatClient, roomId: string, ms = 15000) =>
  client.getRoom(roomId)
    ? Promise.resolve()
    : new Promise<void>((resolve) => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const done = () => {
          if (client.getRoom(roomId)) {
            clearTimeout(timer);
            client.off?.('Room', done);
            resolve();
          }
        };
        timer = setTimeout(() => {
          client.off?.('Room', done);
          resolve();
        }, ms);
        client.on?.('Room', done);
      });

export const chatText = (text: unknown): text is string =>
  typeof text === 'string' && text.trim().length > 0 && text.length <= 10000;

export async function chatStatus() {
  const client = chatClient();
  if (!client) return { ready: false };
  return {
    ready: true,
    syncing: ['SYNCING', 'PREPARED'].includes(client.getSyncState?.()!),
    self: String(client.getUserId!()).replace(/^@t2_|:reddit\.com$/g, '')
  };
}

export async function chatSend(input: PostRequest) {
  if (
    ['url', 'origin', 'method', 'headers'].some((key) => input[key as keyof PostRequest] !== undefined) ||
    typeof input.userId !== 'string' ||
    !raffleChatRecipients().has(input.userId) ||
    !chatText(input.text)
  )
    throw Error('Invalid chat request.');
  const client = chatClient();
  if (!client) throw Error('Reddit chat isn’t available on this page. Reload the page and try again.');
  const target = mxid(input.userId);
  if (target === client.getUserId!()) throw Error('You can’t message yourself.');
  let roomId = '',
    existing = false;
  try {
    roomId =
      (
        await client.getRoomList?.({
          with_user: target,
          type: 'direct',
          include: { state: true, timeline: true }
        })
      )?.rooms?.[0]?.room_id || '';
    existing = Boolean(roomId);
  } catch {}
  if (!roomId) {
    try {
      roomId = (await client.createRoom({ preset: 'reddit_dm', invite: [target] }))?.room_id || '';
    } catch (error) {
      const known = (error as MatrixChatError)?.data?.['com.reddit.existing_room_id'];
      if (typeof known === 'string' && known.startsWith('!')) {
        roomId = known;
        existing = true;
      } else return chatError(error as MatrixChatError);
    }
  }
  if (!roomId) return { sent: false, reason: 'Reddit didn’t return a chat for this user.' };
  await roomReady(client, roomId);
  try {
    await client.sendTextMessage(roomId, null, input.text, client.makeTxnId?.());
  } catch (error) {
    return chatError(error as MatrixChatError);
  }
  return { sent: true, existing, roomId };
}

export async function chatGroup(input: PostRequest) {
  const ids = Array.isArray(input.userIds) ? [...new Set(input.userIds)] : [];
  const recipients = raffleChatRecipients();
  if (
    ['url', 'origin', 'method', 'headers'].some((key) => input[key as keyof PostRequest] !== undefined) ||
    !ids.length ||
    ids.length > 100 ||
    !ids.every((id) => typeof id === 'string' && recipients.has(id)) ||
    !chatText(input.text) ||
    typeof input.name !== 'string' ||
    input.name.length > 64
  )
    throw Error('Invalid chat request.');
  const client = chatClient();
  if (!client) throw Error('Reddit chat isn’t available on this page. Reload the page and try again.');
  const targets = ids.map(mxid).filter((id) => id !== client.getUserId!());
  if (!targets.length) throw Error('There is no one else to message.');
  let roomId: string | undefined;
  try {
    roomId = (
      await client.createRoom({
        name: input.name.trim() || undefined,
        preset: 'private_chat',
        visibility: 'private',
        invite: targets.slice(0, 10)
      })
    )?.room_id;
  } catch (error) {
    return chatError(error as MatrixChatError);
  }
  if (!roomId) return { sent: false, reason: 'Reddit didn’t create the group chat.' };
  const failedInvites: string[] = [];
  for (const target of targets.slice(10)) {
    try {
      await client.invite(roomId, target);
    } catch {
      failedInvites.push(target.replace(/^@t2_|:reddit\.com$/g, ''));
    }
  }
  await roomReady(client, roomId);
  try {
    await client.sendTextMessage(roomId, null, input.text, client.makeTxnId?.());
  } catch (error) {
    return { ...chatError(error as MatrixChatError), roomId, failedInvites };
  }
  return { sent: true, roomId, failedInvites };
}

export function redditorId(fullname: unknown) {
  return typeof fullname === 'string'
    ? /^t2_([a-z0-9]{1,13})$/i.exec(fullname)?.[1]?.toLowerCase() || ''
    : '';
}

export function hoverChatId(card: Element): string {
  const ids = new Set<string>();
  for (const anchor of card.querySelectorAll('a[href^="https://chat.reddit.com/user/"]')) {
    const id = /^https:\/\/chat\.reddit\.com\/user\/(t2_[a-z0-9]{1,13})\/?$/i.exec(
      anchor.getAttribute('href')!
    )?.[1];
    if (id) ids.add(redditorId(id));
  }
  for (const tracker of card.querySelectorAll('[data-faceplate-tracking-context]')) {
    const raw = tracker.getAttribute('data-faceplate-tracking-context');
    if (!raw || raw.length > 4096) continue;
    try {
      const id = redditorId(JSON.parse(raw).target_user?.id);
      if (id) ids.add(id);
    } catch {}
  }
  return ids.size === 1 ? ids.values().next().value! : '';
}

export async function raffleUser(input: PostRequest, signal: AbortSignal) {
  if (!env.M.validateUsername(input.username)) throw Error('Invalid username.');
  if (Date.now() < env.cooldown) throw Error('Reddit asked us to wait. Try again shortly.');
  const account = redditAccountScope();
  const hoverUrl = new URL(
    '/svc/shreddit/user-hover-card/' + encodeURIComponent(input.username),
    location.origin
  ).href;
  const response = await fetch(hoverUrl, {
    credentials: 'same-origin',
    cache: 'no-store',
    redirect: 'error',
    headers: { Accept: 'text/vnd.reddit.partial+html, text/html;q=0.9' },
    signal
  });
  if (redditRateLimited(response)) throw Error('Reddit rate limit reached. Try again later.');
  if ([403, 404, 410].includes(response.status)) return { unavailable: true };
  if (!response.ok)
    throw Error('Reddit could not load u/' + input.username + ' (HTTP ' + response.status + ').');
  const parsed = parseBlockedHoverCard(await boundedText(response, 160000), input.username, {
    raffle: true
  });
  if (!parsed.blocked) return parsed.reason === 'suspended' ? { suspended: true } : { unavailable: true };

  let userId = parsed.userId;
  if (!userId && account.startsWith('true:')) {
    try {
      const identity = await shredditGraphql('RedditorIdByName', { name: input.username }, signal);
      if (identity && !redditRateLimited(identity) && identity.ok) {
        const data = JSON.parse(await boundedText(identity, 64000)).data;
        userId = redditorId(data?.redditorInfoByName?.id);
      }
    } catch {}
  }
  if (signal?.aborted || account !== redditAccountScope())
    throw Error('Reddit account changed. Please retry.');
  if (userId) {
    const recipients = raffleChatRecipients();
    recipients.delete(userId);
    recipients.add(userId);
    if (recipients.size > 25000) recipients.delete(recipients.values().next().value!);
  }
  return {
    userId,
    created: parsed.created,
    commentKarma: parsed.profile.commentKarma,
    postKarma: parsed.profile.postKarma,
    avatar: parsed.profile.avatar || ''
  };
}
