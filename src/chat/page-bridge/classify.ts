/* Deleted/suspended account classification through Reddit’s public hover card. */
import { env } from './state';
import { profileCache, resolvedIdentity, retainedUsername } from './identity';
import { delay, problem } from './protocol';
import type { BridgeContext, BridgeRequest } from './types';

const classifyGapMs = 2500;
const classifyRetryMs = 86400000;
const classifyNoAnswerMs = 3600000;
const classifyLimitMs = 3600000;
const classifyTransientMs = 600000;
export function classifyHoverCard(html: string) {
  let doc: Document;
  try {
    doc = new DOMParser().parseFromString(html, 'text/html');
  } catch {
    return '';
  }
  if (doc.querySelector('[avatar] img, img[src*="profileIcon"]')) return 'live';
  const text = (doc.body?.textContent || '').toLowerCase();
  return /\bsuspended\b/.test(text) ? 'banned' : /\bdeleted\b/.test(text) ? 'deleted' : '';
}
// The retained username to look up, or '' when this person needs no request (no name, live, or already known).
export function classifiableName(ctx: BridgeContext, id: string) {
  const person = profileCache(ctx).get(id);
  // A check that produced no answer (including ones lost before 0.22.0) is retried after an hour.
  if (
    !person?.deleted ||
    person.accountState ||
    Date.now() - (person.accountStateCheckedAt || 0) < classifyNoAnswerMs
  )
    return '';
  const resolved = resolvedIdentity(id, person, ctx);
  return resolved.unavailable && resolved.historical ? retainedUsername(resolved.name) : '';
}
export function queueClassification(ctx: BridgeContext, request: BridgeRequest) {
  const owner = ctx.client.getUserId();
  if (
    request.owner !== owner ||
    !Array.isArray(request.ids) ||
    request.ids.length > 200 ||
    request.ids.some((id) => typeof id !== 'string' || id.length > 1000)
  )
    throw problem('Reddit account changed. Please retry.');
  env.classifier.wanted.set(String(request.source || '').slice(0, 20), request.ids);
  pumpClassifier();
  return { owner };
}
export async function pumpClassifier() {
  if (env.classifier.running) return;
  env.classifier.running = true;
  try {
    while (env.watchedClient) {
      const ctx: BridgeContext = { client: env.watchedClient },
        owner = env.watchedOwner;
      if (env.watchedClient.getUserId() !== owner) break;
      let id = '',
        name = '';
      for (const ids of env.classifier.wanted.values())
        for (const candidate of ids) if (!id && (name = classifiableName(ctx, candidate))) id = candidate;
      if (!id) break;
      const wait = Math.max(env.classifier.nextAt, env.classifier.pausedUntil) - Date.now();
      if (wait > 0) {
        await delay(Math.min(wait, 60000));
        continue;
      }
      env.classifier.nextAt = Date.now() + classifyGapMs;
      const outcome = await requestHoverCard(name);
      if (env.watchedClient !== ctx.client || env.watchedOwner !== owner) break;
      if (outcome.limited) {
        env.classifier.strikes++;
        env.classifier.pausedUntil =
          Date.now() +
          Math.min(classifyLimitMs, Math.max(outcome.wait!, 30000 * 2 ** env.classifier.strikes));
        if (env.classifier.strikes >= 4) {
          env.classifier.wanted.clear();
          break;
        }
        continue;
      }
      env.classifier.strikes = 0;
      const cache = profileCache(ctx),
        person = cache.get(id);
      if (!person) continue;
      // Transient failures are not saved: try this person again in about ten minutes.
      if (outcome.transient) {
        cache.set(id, {
          ...person,
          accountStateCheckedAt: Date.now() - classifyNoAnswerMs + classifyTransientMs
        });
        continue;
      }
      // A definite answer is kept for good. Anything else is only a note that today's attempt is spent.
      const state = outcome.state === 'deleted' || outcome.state === 'banned' ? outcome.state : '',
        checked = Date.now();
      cache.set(id, { ...person, accountState: state, accountStateCheckedAt: checked });
      document.dispatchEvent(
        new CustomEvent('rcs-account-state', {
          detail: JSON.stringify({
            owner,
            states: [{ id, accountState: state, accountStateCheckedAt: checked }]
          })
        })
      );
    }
  } catch {
    /* A classification must never disturb Reddit's own chat. */
  } finally {
    env.classifier.running = false;
  }
}
export async function requestHoverCard(name: string) {
  const controller = new AbortController(),
    timer = setTimeout(() => controller.abort(), 10000);
  try {
    const response = await fetch(
      'https://www.reddit.com/svc/shreddit/user-hover-card/' + encodeURIComponent(name),
      {
        method: 'GET',
        headers: { Accept: 'text/vnd.reddit.partial+html, text/html;q=0.9' },
        credentials: 'omit',
        redirect: 'error',
        cache: 'no-store',
        referrerPolicy: 'no-referrer',
        signal: controller.signal
      }
    );
    if (response.status === 429) {
      const hint = response.headers?.get?.('Retry-After'),
        seconds = Number(hint),
        date = Date.parse(hint || '');
      return {
        limited: true,
        wait:
          Number.isFinite(seconds) && hint?.trim()
            ? seconds * 1000
            : Number.isFinite(date)
              ? Math.max(0, date - Date.now())
              : 0
      };
    }
    // Only a real answer is recorded; a refusal or network failure is retried later.
    if (!response.ok) return { state: '', transient: true };
    const html = await response.text();
    return { state: html.length > 300000 ? '' : classifyHoverCard(html) };
  } catch {
    return { state: '', transient: true };
  } finally {
    clearTimeout(timer);
  }
}
