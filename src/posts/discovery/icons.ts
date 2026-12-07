import { env } from './env';
import { make } from './dom-helpers';

export const nativeStatusPaths: Record<string, string> = {
  hidden:
    'M3.497 3.503a.9.9 0 10-1.273 1.273l.909.909A10.141 10.141 0 00.92 8.472a3.225 3.225 0 000 3.058A10.296 10.296 0 0010 16.973a10.13 10.13 0 003.709-.712l1.457 1.457a.897.897 0 001.274 0 .9.9 0 000-1.273L3.497 3.503ZM10 15.172a8.497 8.497 0 01-7.495-4.494 1.448 1.448 0 010-1.354 8.436 8.436 0 011.9-2.365l2.069 2.068c-.062.271-.105.55-.105.84a3.77 3.77 0 003.767 3.767c.29 0 .569-.043.84-.106l1.31 1.31a8.284 8.284 0 01-2.284.335L10 15.172Zm.476-7.237L8.874 6.333a3.722 3.722 0 011.26-.233 3.77 3.77 0 013.767 3.767c0 .444-.091.864-.233 1.26l-1.603-1.603a1.963 1.963 0 00-1.59-1.589Zm8.605 3.595a10.297 10.297 0 01-2.22 2.792L15.59 13.05a8.512 8.512 0 001.905-2.372 1.448 1.448 0 000-1.354A8.496 8.496 0 007.69 5.15L6.282 3.742A10.249 10.249 0 0110 3.028c3.8 0 7.28 2.087 9.08 5.444a3.225 3.225 0 010 3.058Z',
  deleted:
    'M15.2 15.7c0 .83-.67 1.5-1.5 1.5H6.3c-.83 0-1.5-.67-1.5-1.5V7.6H3v8.1C3 17.52 4.48 19 6.3 19h7.4c1.82 0 3.3-1.48 3.3-3.3V7.6h-1.8v8.1ZM17.5 5.8c.5 0 .9-.4.9-.9S18 4 17.5 4h-3.63c-.15-1.68-1.55-3-3.27-3H9.4C7.68 1 6.28 2.32 6.13 4H2.5c-.5 0-.9.4-.9.9s.4.9.9.9h15ZM7.93 4c.14-.68.75-1.2 1.47-1.2h1.2c.72 0 1.33.52 1.47 1.2H7.93Z'
};

// Native labels and our search options share one semantic mapping, even without native SVGs.
export const sortIcons: Record<string, string> = {
  relevance: 'search',
  hot: 'hot',
  top: 'top',
  new: 'new',
  old: 'archive',
  best: 'best',
  comments: 'comment'
};

export const nativeMenuIcons: Record<string, string> = {
  ...sortIcons,
  'most comments': 'comment',
  'most commented': 'comment',
  oldest: 'archive',
  card: 'card',
  classic: 'classic',
  compact: 'classic'
};

export function glyph(kind = 'search') {
  const shared = globalThis.RTFeedFilters?.svgIcon?.(kind, 16);
  if (shared) return shared;
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.dataset.icon = kind;
  s.classList.add('rt-activity-icon');
  s.setAttribute('aria-hidden', 'true');
  if (nativeStatusPaths[kind]) {
    s.setAttribute('viewBox', '0 0 20 20');
    s.dataset.nativeIcon = 'true';
    s.setAttribute('fill', 'currentColor');
    s.setAttribute('width', '16');
    s.setAttribute('height', '16');
    s.setAttribute('icon-name', kind);
    const path = document.createElementNS(s.namespaceURI, 'path');
    path.setAttribute('d', nativeStatusPaths[kind]);
    if (kind === 'archive') path.setAttribute('fill-rule', 'evenodd');
    s.append(path);
    return s;
  }
  const p = document.createElementNS(s.namespaceURI, 'path');
  p.setAttribute(
    'd',
    kind === 'refresh'
      ? 'M20 8a8.9443 8.9443 0 1 0 0 8M20 3v5h-5'
      : kind === 'filter'
        ? 'M4 7h16M4 17h16M9 5v4M15 15v4'
        : kind === 'archive'
          ? 'M4 8h16v12H4zM3 4h18v4H3zM9 12h6'
          : kind === 'removed'
            ? 'M5 5l14 14M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20'
            : kind === 'close'
              ? 'M6 6l12 12M18 6L6 18'
              : kind === 'calendar'
                ? 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4'
                : kind === 'posttype'
                  ? 'M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4'
                  : kind === 'community'
                    ? 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M9 16l3-8 3 8M10 13.5h4'
                    : 'M10 3a7 7 0 1 0 0 14 7 7 0 0 0 0-14m5 12 6 6'
  );
  s.append(p);
  return s;
}

// Unavailable profiles (banned or deleted) show Reddit's grey suspended snoo in the header;
// their posts and comments use the small snoo-back avatar instead (defaultAvatar).
export const unavailableAvatarUrl = () => 'https://www.redditstatic.com/shreddit/assets/suspended-snoo.png';

// One clear line under the name, in Reddit's own words when its notice has them.
export function accountStateLine(state: string, notice?: Element | null) {
  if (state === 'blocked') {
    const line = make(
      'p',
      'rt-account-state m-0 mt-2xs text-12 text-neutral-content-weak flex items-center gap-2xs'
    );
    line.dataset.state = 'blocked';
    line.dataset.testid = 'profile-account-state';
    line.append(
      glyph('hidden'),
      make('span', '', 'This user has blocked your account. Showing public signed-out activity.')
    );
    return line;
  }
  if (state === 'unverified') {
    const line = make(
      'p',
      'rt-account-state m-0 mt-2xs text-12 text-neutral-content-weak flex items-center gap-2xs'
    );
    line.dataset.state = state;
    line.dataset.testid = 'profile-account-state';
    line.append(
      glyph('archive'),
      make(
        'span',
        '',
        'Not visible to you on Reddit. It may have blocked you, or no longer exist. Showing archived public activity.'
      )
    );
    return line;
  }
  const own =
    notice?.querySelector?.('#shreddit-forbidden-title,h3')?.textContent?.replace(/\s+/g, ' ').trim() || '';
  let text =
    own && own.length <= 120
      ? own
      : state === 'banned'
        ? 'This account has been suspended.'
        : 'This account has been deleted.';
  if (text && !/[.!?]$/.test(text)) text += '.';
  const line = make(
    'p',
    'rt-account-state m-0 mt-2xs text-12 text-neutral-content-weak flex items-center gap-2xs'
  );
  line.dataset.state = state;
  line.dataset.testid = 'profile-account-state';
  line.append(
    glyph(state === 'banned' ? 'removed' : 'deleted'),
    make('span', '', text + ' Showing archived public activity.')
  );
  return line;
}

export function unavailableAvatar(state?: string, size = 64, notice: Element | null = null) {
  const image = make('img', 'rt-unavailable-avatar');
  image.src = unavailableAvatarUrl();
  image.width = image.height = size;
  image.alt = '';
  image.decoding = 'async';
  image.referrerPolicy = 'no-referrer';
  return image;
}

export function redditIcon(name: string, size = 16) {
  if (name === 'nsfw') {
    const icon = globalThis.RTFeedFilters?.svgIcon('nsfw-fill-12', size);
    if (icon) {
      icon.classList.add('block');
      return icon;
    }
  }
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [k, v] of Object.entries({
    fill: 'currentColor',
    height: String(size),
    width: String(size),
    viewBox: '0 0 20 20',
    'aria-hidden': 'true',
    'icon-name': name
  }))
    svg.setAttribute(k, v);
  if (name === 'nsfw') {
    svg.setAttribute('viewBox', '0 0 12 12');
    svg.setAttribute('icon-name', 'nsfw-fill-12');
    svg.classList.add('block');
  }
  const path = document.createElementNS(svg.namespaceURI, 'path');
  path.setAttribute('d', env.REDDIT_ICONS[name] || '');
  svg.append(path);
  return svg;
}

// Reddit shows one of eight default avatars when a user has none; archives carry no avatar.
export function defaultAvatar(name: string | null | undefined, size: number) {
  // Reddit draws deleted authors as a grey silhouette on its avatar gradient, not a random default avatar.
  if (!env.M.validateUsername(name)) {
    const img = make('img', 'rounded-full shrink-0 rt-avatar-img rt-avatar-deleted');
    img.src = 'https://www.redditstatic.com/shreddit/assets/snoovatar-back-64x64px.png';
    img.alt = '';
    img.width = img.height = size;
    img.decoding = 'async';
    img.referrerPolicy = 'no-referrer';
    img.style.width = img.style.height = size + 'px';
    return img;
  }
  let hash = 0;
  for (const ch of String(name || '')) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  const img = make('img', 'rounded-full shrink-0 bg-neutral-background-weak rt-avatar-img');
  img.src = 'https://www.redditstatic.com/avatars/defaults/v2/avatar_default_' + (hash % 8) + '.png';
  img.alt = '';
  img.width = img.height = size;
  img.loading = 'lazy';
  img.decoding = 'async';
  img.referrerPolicy = 'no-referrer';
  img.style.width = img.style.height = size + 'px';
  if (env.M.validateUsername(name)) img.dataset.rtAvatarUser = name!;
  return img;
}
