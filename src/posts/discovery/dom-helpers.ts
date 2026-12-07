import { env } from './env';
import { commentFades } from './constants';
import { glyph } from './icons';
import type { DiscoveryPost, Make, NativeBatch } from './types';

// Reddit's current deletion notices, plus the legacy bracket placeholders.
export const deletionNotice = (text?: string | null) => Boolean(env.M.noticeStatus(text));

export const itemKey = (post: DiscoveryPost) => (post.kind === 'comment' ? post.fullname : post.id);

type El = HTMLElement;

// HTMLCollection iteration is slow in jsdom and allocates in browsers; walk siblings.
export function elementChildren(element?: Element | null) {
  const out: El[] = [];
  for (let node = element?.firstElementChild; node; node = node.nextElementSibling) out.push(node as El);
  return out;
}

export const make: Make = (tag: string, cls?: string, text?: string) => {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text) el.textContent = text;
  return el;
};

export function button(text: string, run: (event: MouseEvent) => void, icon?: string) {
  const b = make('button', '', text);
  b.type = 'button';
  if (icon) b.prepend(glyph(icon));
  b.addEventListener('click', run);
  return b;
}

// Reddit's compact counts: 999, 1.2K, 12K, 1.2M.
export function compactCount(value?: number | string | null) {
  const n = Number(value) || 0,
    abs = Math.abs(n);
  if (abs < 1000) return String(n);
  if (abs < 1e6) return (n / 1000).toFixed(abs < 10000 ? 1 : 0).replace(/\.0$/, '') + 'K';
  return (n / 1e6).toFixed(1).replace(/\.0$/, '') + 'M';
}

// Reddit's blur-to-reveal for NSFW media and spoilers: content stays in place, blurred, behind one button.
// Reddit's fade over long search comments: shown only when the text is actually cut off (watched as it lays out).
// The reader's left-navigation state (Reddit's own preference cookie, or the page's nav), so a page we build
// reserves the same column width the native navigation will take.
export function navClass() {
  const native = document.querySelector('flex-left-nav-container[expanded]'),
    grid = native?.closest('.grid-container');
  if (grid?.classList.contains('flex-nav-collapsed')) return 'flex-nav-collapsed';
  if (grid?.classList.contains('flex-nav-expanded')) return 'flex-nav-expanded';
  const value = document.cookie
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith('hui_flex_nav_expanded_state='))
    ?.split('=')[1];
  if (value === '0' || value === '1') return value === '0' ? 'flex-nav-collapsed' : 'flex-nav-expanded';
  return native?.getAttribute('expanded') === '0' ? 'flex-nav-collapsed' : 'flex-nav-expanded';
}

// The navigation column while Reddit's navigation loads: like a native page's own nav before its rows
// arrive, an empty column with the nav's border and width, never placeholder rows.
export function navSkeleton() {
  const box = make(
    'div',
    'rt-nav-reserve h-screen-without-header xs:sticky xs:top-[56px] border-0 border-solid s:border-e-sm border-e-neutral-border'
  );
  box.setAttribute('aria-hidden', 'true');
  return box;
}

export function clipFade(content: HTMLElement, fade: HTMLElement) {
  fade.hidden = content.scrollHeight <= content.clientHeight + 1;
  if (typeof ResizeObserver === 'function') {
    env.commentFadeObserver ||= new ResizeObserver((entries) => {
      const changes: [HTMLElement, boolean][] = [];
      for (const { target } of entries) {
        const element = commentFades.get(target);
        if (!target.isConnected || !element?.isConnected) {
          env.commentFadeObserver!.unobserve(target);
          continue;
        }
        changes.push([element, target.scrollHeight <= target.clientHeight + 1]);
      }
      for (const [element, hide] of changes) if (element.hidden !== hide) element.hidden = hide;
    });
    commentFades.set(content, fade);
    env.commentFadeObserver!.observe(content);
  }
  return fade;
}

export function sensitive(content: HTMLElement, label?: string, { media = true } = {}) {
  const box = make('div', 'relative overflow-hidden rt-sensitive' + (media ? ' rt-sensitive-media' : ''));
  content.classList.add('rt-sensitive-content');
  box.append(content);
  if (media && label === 'View NSFW content') box.dataset.rtNsfwMedia = '';
  const reveal = make('button', 'rt-sensitive-reveal', label);
  reveal.type = 'button';
  // Like Reddit, a click anywhere on the blur reveals it (and never opens the post); afterwards clicks behave normally.
  box.addEventListener(
    'click',
    (event) => {
      if (box.classList.contains('rt-revealed')) return;
      event.preventDefault();
      event.stopPropagation();
      box.classList.add('rt-revealed');
      reveal.remove();
    },
    true
  );
  box.append(reveal);
  return box;
}

// Reddit resets the scroll when its own cards open a post; a plain link navigation keeps the feed's offset.
// After our cards navigate in the same tab, start the new page at the top unless the reader scrolls first.
export function startNavigatedPageAtTop(url: URL) {
  const from = location.href,
    started = performance.now(),
    events = ['wheel', 'touchmove', 'keydown', 'mousedown'];
  let user = false,
    arrived = 0;
  const stop = () => {
    user = true;
  };
  for (const type of events) addEventListener(type, stop, { passive: true, capture: true });
  const done = () => {
    for (const type of events) removeEventListener(type, stop, { capture: true });
  };
  const tick = () => {
    const now = performance.now();
    if (user || now - started > 5000) {
      done();
      return;
    }
    if (!arrived && location.href !== from) arrived = location.pathname === url.pathname ? now : -1;
    if (arrived < 0) {
      done();
      return;
    }
    if (arrived) {
      if (scrollY > 0) scrollTo(0, 0);
      if (now - arrived > 1000) {
        done();
        return;
      }
    }
    setTimeout(tick, 30);
  };
  setTimeout(tick, 0);
}

// Reddit's router reloads the page on a replaceState to the unchanged address, so only write real changes.
export function replaceUrl(url: URL) {
  const next = url.pathname + url.search + url.hash;
  if (next === location.pathname + location.search + location.hash) return false;
  try {
    history.replaceState(history.state, '', next);
    return true;
  } catch {
    return false;
  }
}

export function link(text: string, url: string, cls?: string) {
  const a = make('a', cls, text);
  a.href = url;
  a.rel = 'noopener noreferrer';
  return a;
}

export const nativeBatchState = (): NativeBatch => ({ active: 0, queue: [], requests: new Map() });

export const pageMain = () => document.querySelector<HTMLElement>('main:not([data-rt-profile-handoff] main)');
