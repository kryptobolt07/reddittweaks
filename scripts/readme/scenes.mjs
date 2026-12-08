// Made-up content for the README pictures: generated artwork, invented people, and minimal pages that carry the same
// element names as Reddit, so the real extension attaches to them. Nothing here comes from Reddit or a real account.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

function random(seed) {
  let a = seed * 2654435761 >>> 0;
  return () => { a = a + 0x6d2b79f5 >>> 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}
const SKIES = {
  dawn: {sky: ['#2b2d6e', '#b1548f', '#ff9e6d', '#ffe0a3'], far: '#8d5c8f', near: '#241d3d', sun: '#fff3cf'},
  noon: {sky: ['#2f86d6', '#7cc0ee', '#d5eefb'], far: '#8fb6cf', near: '#1f4a45', sun: '#fffbe6'},
  night: {sky: ['#060a1f', '#14235a', '#3b4f8f'], far: '#2c3a72', near: '#070b1c', sun: '#f3f1e2', stars: true},
  ember: {sky: ['#4a1030', '#c33a2c', '#ff8a3d', '#ffd27a'], far: '#a2402f', near: '#2a0c16', sun: '#fff0c2'},
  mint: {sky: ['#0f5a63', '#4fb3a1', '#d9f2d0'], far: '#6fb3a4', near: '#0d3a3c', sun: '#fdfbe0'},
  violet: {sky: ['#1a1038', '#5a3a9a', '#c58be0', '#f7d6ee'], far: '#7d5bb5', near: '#1b1033', sun: '#fff0fb', stars: true},
  snow: {sky: ['#5d86b4', '#a9c8e2', '#f2f7fb'], far: '#a5bfd6', near: '#3c5873', sun: '#ffffff'},
};
const mix = (a, b, t) => '#' + [1, 3, 5].map(i => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - t) + parseInt(b.slice(i, i + 2), 16) * t).toString(16).padStart(2, '0')).join('');
// A layered landscape. kind: ridge (mountains), lake (mountains mirrored), dunes, pines.
export function landscape({w = 800, h = 600, seed = 1, sky = 'dawn', kind = 'ridge'} = {}) {
  const r = random(seed), s = SKIES[sky], id = `g${seed}`, horizon = kind === 'lake' ? .6 : 1;
  const base = h * horizon, parts = [];
  if (s.stars) for (let i = 0; i < 110; i++) parts.push(`<circle cx="${(r() * w).toFixed(1)}" cy="${(r() * h * .55).toFixed(1)}" r="${(.5 + r() * 1.5).toFixed(1)}" fill="#fff" opacity="${(.3 + r() * .6).toFixed(2)}"/>`);
  const sx = w * (.28 + r() * .44), sy = base * (.3 + r() * .22), sr = Math.min(w, h) * (.06 + r() * .04);
  parts.push(`<circle cx="${sx}" cy="${sy}" r="${sr * 4.2}" fill="url(#${id}h)"/><circle cx="${sx}" cy="${sy}" r="${sr}" fill="${s.sun}"/>`);
  const layers = kind === 'dunes' ? 4 : 5, ridges = [];
  for (let l = 0; l < layers; l++) {
    const t = l / (layers - 1), y0 = base * (.5 + t * (kind === 'lake' ? .42 : .34)), amp = base * (kind === 'dunes' ? .07 : .2 * (1 - t * .55)), n = kind === 'dunes' ? 5 : 9 + l * 3, pts = [];
    for (let i = 0; i <= n; i++) pts.push([w * i / n, y0 - amp * (i % 2 ? .35 + r() * .65 : r() * .4)]);
    let d = `M0 ${base} L0 ${pts[0][1].toFixed(1)}`;
    for (let i = 1; i < pts.length; i++) {
      const [x0, a] = pts[i - 1], [x1, b] = pts[i];
      d += kind === 'dunes' ? ` C${((x0 + x1) / 2).toFixed(1)} ${a.toFixed(1)} ${((x0 + x1) / 2).toFixed(1)} ${b.toFixed(1)} ${x1.toFixed(1)} ${b.toFixed(1)}` : ` L${((x0 + x1) / 2).toFixed(1)} ${((a + b) / 2 + (r() - .5) * amp * .28).toFixed(1)} L${x1.toFixed(1)} ${b.toFixed(1)}`;
    }
    ridges.push(`<path d="${d} L${w} ${base} Z" fill="${mix(s.far, s.near, t)}"/>`);
    if (kind === 'pines' && l >= 2) for (let i = 0; i < 12 + l * 7; i++) {
      const x = r() * w, ph = h * (.05 + t * .13) * (.6 + r() * .6), y = y0 + h * .05 + r() * h * .05;
      ridges.push(`<path d="M${x.toFixed(1)} ${(y - ph).toFixed(1)} l${(ph * .24).toFixed(1)} ${ph.toFixed(1)} h${(-ph * .48).toFixed(1)} Z" fill="${mix(s.far, s.near, Math.min(1, t + .12))}"/>`);
    }
  }
  parts.push(`<g id="${id}m">${ridges.join('')}</g>`);
  if (kind === 'lake') {
    parts.push(`<rect y="${base}" width="${w}" height="${h - base}" fill="url(#${id}w)"/><g transform="translate(0 ${base * 2}) scale(1 -1)" opacity=".42">${ridges.join('')}</g>`);
    for (let i = 0; i < 26; i++) { const y = base + r() * (h - base); parts.push(`<rect x="${(sx - 40 + (r() - .5) * 180).toFixed(1)}" y="${y.toFixed(1)}" width="${(20 + r() * 90).toFixed(1)}" height="1.6" rx="1" fill="${s.sun}" opacity="${(.12 + r() * .35).toFixed(2)}"/>`); }
  }
  const stops = s.sky.map((c, i) => `<stop offset="${i / (s.sky.length - 1)}" stop-color="${c}"/>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" preserveAspectRatio="xMidYMid slice"><defs><linearGradient id="${id}s" x2="0" y2="1">${stops}</linearGradient>` +
    `<linearGradient id="${id}w" x2="0" y2="1">${[...s.sky].reverse().map((c, i, all) => `<stop offset="${i / (all.length - 1)}" stop-color="${c}"/>`).join('')}</linearGradient>` +
    `<radialGradient id="${id}h"><stop stop-color="${s.sun}" stop-opacity=".55"/><stop offset="1" stop-color="${s.sun}" stop-opacity="0"/></radialGradient></defs>` +
    `<rect width="${w}" height="${h}" fill="url(#${id}s)"/>${parts.join('')}</svg>`;
}
const TINTS = [['#ff8a5c', '#7a2410'], ['#5cc8ff', '#0b4a75'], ['#9d8cff', '#33208a'], ['#57d9a3', '#0d5a3c'], ['#ffcf5c', '#7a5200'], ['#ff8fb4', '#8a1f4b'], ['#7fd6d0', '#0f5553'], ['#c9d36a', '#545c0c']];
// An abstract avatar (two hills under a sun): no likeness of anyone and no Reddit artwork.
export function avatar(i) {
  const [bg, ink] = TINTS[((i % 8) + 8) % 8], r = random(i + 40), x = 10 + r() * 12;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="64" height="64"><rect width="32" height="32" fill="${bg}"/><circle cx="${x}" cy="11" r="4.6" fill="#fff" opacity=".9"/><path d="M0 24 Q8 ${(13 + r() * 5).toFixed(1)} 17 23 T32 20 V32 H0Z" fill="${ink}" opacity=".55"/><path d="M0 28 Q12 ${(19 + r() * 4).toFixed(1)} 22 26 T32 25 V32 H0Z" fill="${ink}"/></svg>`;
}

const tokens = () => fs.readFileSync(path.join(ROOT, 'demo/preview.css'), 'utf8').split('* {')[0].replace('.dark {', 'html.theme-dark {');
const icon = {
  up: '<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M10 2.5 17 10h-4v7H7v-7H3Z"/></svg>',
  down: '<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M10 17.5 3 10h4V3h6v7h4Z"/></svg>',
  talk: '<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M10 2a8 8 0 1 1-5 14.2L2 18l.8-4A8 8 0 0 1 10 2Z"/></svg>',
  share: '<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M11 3v4C5 7 2.5 11 2.5 16 5 13 7.5 12 11 12v4l6.5-6.5Z"/></svg>',
  find: '<svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="9" cy="9" r="6"/><path d="m14 14 4 4"/></svg>',
};
const CSS = `
*{box-sizing:border-box}html{background:var(--color-neutral-background)}
body{margin:0;font:14px/20px "Noto Sans","Ubuntu Sans",system-ui,sans-serif;color:var(--color-neutral-content);background:var(--color-neutral-background)}
a{color:inherit;text-decoration:none}button{font:inherit}
.top{height:56px;display:flex;align-items:center;gap:16px;padding:0 20px;border-bottom:1px solid var(--color-neutral-border-weak);background:var(--color-neutral-background)}
.mark{width:20px;height:14px;border-block:2px solid var(--color-neutral-content);position:relative}.mark::after{content:'';position:absolute;inset:4px 0 auto;height:2px;background:var(--color-neutral-content)}.box{flex:0 1 560px;margin:auto;height:40px;border-radius:20px;background:var(--color-secondary-background);display:flex;align-items:center;gap:10px;padding:0 16px;color:var(--color-neutral-content-weak)}
.me{width:32px;height:32px;border-radius:50%;overflow:hidden}.me img{width:32px;height:32px;display:block}
main{width:var(--main,732px);margin:0 auto;padding:12px 16px 40px}
.banner{height:112px;border-radius:12px;overflow:hidden}.banner img{width:100%;height:100%;object-fit:cover;display:block}
.sub{display:flex;align-items:end;gap:12px;margin:-32px 0 14px 16px}.sub img{width:76px;height:76px;border-radius:50%;border:4px solid var(--color-neutral-background)}.sub h1{font-size:30px;line-height:38px;margin:0;color:var(--color-neutral-content-strong)}
shreddit-sort-dropdown{display:block;font-size:12px;font-weight:600;padding:8px 12px}shreddit-sort-dropdown a{display:none}
.flex{display:flex}.items-center{align-items:center}.justify-between{justify-content:space-between}.w-full{width:100%}.gap-xs{gap:8px}.grow{flex-grow:1}.text-12{font-size:12px;line-height:16px}.text-14{font-size:14px;line-height:20px}.font-semibold{font-weight:600}.text-neutral-content-weak{color:var(--color-neutral-content-weak)}
html{scrollbar-width:none}.rt-menu-value{margin-inline-start:auto}
shreddit-feed,article,shreddit-post{display:block}hr{border:0;border-top:1px solid var(--color-neutral-border-weak);margin:6px 0}
shreddit-post{padding:8px 16px 10px;border-radius:16px}
.credit{display:flex;align-items:center;gap:8px;font-size:12px;color:var(--color-neutral-content-weak)}.credit img{width:24px;height:24px;border-radius:50%}.credit b{color:var(--color-neutral-content-strong)}
shreddit-post h2,shreddit-post h1{font-size:18px;line-height:24px;margin:6px 0 8px;color:var(--color-neutral-content-strong)}shreddit-post h1{font-size:24px;line-height:30px}
.flair{display:inline-block;font-size:12px;line-height:16px;padding:2px 8px;border-radius:20px;background:#ffd9c7;color:#6b2100;font-weight:600;margin-bottom:8px}
.media{border-radius:16px;overflow:hidden}.media img{width:100%;height:330px;object-fit:cover;display:block}
.acts{display:flex;gap:8px;margin-top:10px}.acts span{display:inline-flex;align-items:center;gap:8px;height:32px;padding:0 12px;border-radius:16px;background:var(--color-secondary-background);font-size:12px;font-weight:600;color:var(--color-secondary-plain)}
shreddit-comment{display:block;position:relative}shreddit-comment>details{display:block}shreddit-comment>details>summary{list-style:none}
shreddit-comment>details>.comment-main-grid{display:grid;grid-template-columns:32px minmax(0,1fr);position:relative}
shreddit-comment>details>.comment-main-grid>.line{grid-column:1;position:relative}shreddit-comment>details>.comment-main-grid>.line::before{content:"";position:absolute;left:15px;top:6px;bottom:10px;width:2px;border-radius:2px;background:var(--thread-color,var(--color-tone-4))}
.who{display:flex;align-items:center;gap:8px;font-size:12px;color:var(--color-neutral-content-weak);padding-top:10px}.who img,.who [avatar] svg{width:32px;height:32px;border-radius:50%;display:block}
[slot=commentMeta]{display:flex;align-items:center;gap:6px}.who [avatar]{display:block}.author-name-meta{font-weight:700;color:var(--color-neutral-content-strong)}.author-name-meta a{color:inherit}
.text p{margin:4px 0 6px}.row{display:flex;align-items:center}.mini{display:flex;gap:18px;align-items:center;font-size:12px;font-weight:600;color:var(--color-neutral-content-weak);padding:2px 0 4px}.mini span{display:inline-flex;gap:6px;align-items:center}
.tabs{width:var(--main);margin:0 auto;padding:12px 16px 0}#search-results-page-tabgroup{display:block}#search-results-page-tabgroup>a{display:inline-flex!important;align-items:center;height:40px;padding:0 16px!important;border-radius:999px;font-weight:600}#search-results-page-tabgroup>a#search-results-page-tab-visual{background:var(--color-secondary-background-selected)!important}
`;
const page = ({title, body, dark, css = '', attrs = ''}) => `<!doctype html><html lang="en" class="theme-beta ${dark ? 'theme-dark' : 'theme-light'}" ${dark ? 'data-theme="dark"' : ''}><head><meta charset="utf-8"><title>${title}</title><style>${tokens()}${CSS}${buttons()}${css}</style><script>${modal()}</script></head><body><shreddit-app ${attrs || 'user-logged-in="false"'}>
<header class="top"><span class="mark"></span><div class="box">${icon.find}<span>${title}</span></div><span class="me"><img src="https://styles.redditmedia.com/avatar/6.svg" alt=""></span></header>${body}</shreddit-app></body></html>`;
const acts = (score, talk) => `<div class="acts"><span>${icon.up}${score}${icon.down}</span><span>${icon.talk}${talk}</span><span>${icon.share}Share</span></div>`;
const art = name => `https://i.redd.it/${name}.svg`;

// A community feed.
export function feedPage({dark}) {
  const post = (id, title, flair, image, who, when, score, talk) => `<article><shreddit-post id="t3_${id}" post-type="image" post-title="${title}" subreddit-name="TinyLandscapes" author="${who}" created-timestamp="2026-11-29T08:00:00Z" permalink="/r/TinyLandscapes/comments/${id}/post/" content-href="${art(image)}"><div slot="credit-bar" class="credit"><img src="https://styles.redditmedia.com/avatar/${talk % 8}.svg" alt=""><b>u/${who}</b><span>· ${when}</span></div><h2 slot="title">${title}</h2><span slot="post-flair" class="flair">${flair}</span><div slot="post-media-container" class="media"><img src="${art(image)}" alt=""></div>${acts(score, talk)}</shreddit-post></article><hr>`;
  const sort = ['best', 'hot', 'new', 'top', 'rising'].map(s => `<a href="/r/TinyLandscapes/${s}/">${s[0].toUpperCase() + s.slice(1)}</a>`).join('');
  return page({dark, title: 'Search in r/TinyLandscapes', body: `<main id="main-content"><div class="banner"><img src="${art('violet-ridge-3')}" alt=""></div><div class="sub"><img src="https://styles.redditmedia.com/avatar/2.svg" alt=""><h1>r/TinyLandscapes</h1></div>
<div class="flex items-center"><shreddit-sort-dropdown sort-event="feed-sort-change"><span slot="selected-item">Hot</span>${sort}</shreddit-sort-dropdown><shreddit-sort-dropdown header-text="View" sort-event="layout-view-change"><div slot="dropdown-items"><data value="cardView"><li rpl-selected><a href="?feedViewType=cardView"><span class="text-body-2">Card</span></a></li></data><data value="compactView"><li><a href="?feedViewType=compactView"><span class="text-body-2">Compact</span></a></li></data></div></shreddit-sort-dropdown></div>
<shreddit-feed reload-url="/svc/shreddit/community-more-posts/hot/?name=TinyLandscapes">${post('abc101', 'Three layers of fog and one very patient sunrise', 'Finished', 'dawn-pines-11', 'paper_fox', '4 hr. ago', 812, 41)}${post('abc102', 'Still lake, spare evening', 'Finished', 'ember-lake-5', 'quiet_harbor', '7 hr. ago', 644, 29)}</shreddit-feed></main>`});
}

// A longer community feed with text and image posts, for the filter and mute demo.
export function feedPageMixed({dark}) {
  const credit = (who, when, n) => `<div slot="credit-bar" class="credit"><img src="https://styles.redditmedia.com/avatar/${n % 8}.svg" alt=""><b>u/${who}</b><span>· ${when}</span></div>`;
  const image = (id, title, flair, img, who, when, score, talk) => `<article><shreddit-post id="t3_${id}" post-type="image" post-title="${title}" subreddit-name="TinyLandscapes" author="${who}" created-timestamp="2026-11-29T08:00:00Z" permalink="/r/TinyLandscapes/comments/${id}/post/" content-href="${art(img)}">${credit(who, when, talk)}<h2 slot="title">${title}</h2><span slot="post-flair" class="flair">${flair}</span><div slot="post-media-container" class="media"><img src="${art(img)}" alt=""></div>${acts(score, talk)}</shreddit-post></article><hr>`;
  const text = (id, title, body, who, when, score, talk) => `<article><shreddit-post id="t3_${id}" post-type="text" post-title="${title}" subreddit-name="TinyLandscapes" author="${who}" created-timestamp="2026-11-29T08:00:00Z" permalink="/r/TinyLandscapes/comments/${id}/post/">${credit(who, when, talk)}<h2 slot="title">${title}</h2><div slot="text-body" class="text"><p>${body}</p></div>${acts(score, talk)}</shreddit-post></article><hr>`;
  const posts = [
    text('m201', 'Which brush do you use for thin fog layers?', 'I keep getting streaks with my flat brush. Round? Mop? Asking before I buy another one.', 'maple_orbit', '1 hr. ago', 96, 33),
    image('m202', 'Three layers of fog and one very patient sunrise', 'Finished', 'dawn-pines-11', 'paper_fox', '4 hr. ago', 812, 41),
    text('m203', 'Weekly critique thread: post your work in progress', 'Share one picture and one question. Be kind, be specific.', 'north_stair', '5 hr. ago', 58, 120),
    image('m204', 'Still lake, spare evening', 'Finished', 'ember-lake-5', 'quiet_harbor', '7 hr. ago', 644, 29),
    text('m205', 'Is it cheating to paint from a photo?', 'Genuinely curious what everyone thinks.', 'lintel', '8 hr. ago', 41, 87),
    image('m206', 'Snow on the pass, ten minutes before dark', 'WIP', 'snow-ridge-7', 'sunny_otter', '9 hr. ago', 377, 18),
    image('m207', 'Pines in the fog, done in one sitting', 'Finished', 'mint-pines-14', 'loud_reposter', '10 hr. ago', 230, 12),
  ].join('');
  const sort = ['best', 'hot', 'new', 'top', 'rising'].map(s => `<a href="/r/TinyLandscapes/${s}/">${s[0].toUpperCase() + s.slice(1)}</a>`).join('');
  return page({dark, title: 'Search in r/TinyLandscapes', css: '.media img{height:300px}', body: `<main id="main-content"><div class="banner"><img src="${art('violet-ridge-3')}" alt=""></div><div class="sub"><img src="https://styles.redditmedia.com/avatar/2.svg" alt=""><h1>r/TinyLandscapes</h1></div>
<div class="flex items-center"><shreddit-sort-dropdown sort-event="feed-sort-change"><span slot="selected-item">Hot</span>${sort}</shreddit-sort-dropdown><shreddit-sort-dropdown header-text="View" sort-event="layout-view-change"><div slot="dropdown-items"><data value="cardView"><li rpl-selected><a href="?feedViewType=cardView"><span class="text-body-2">Card</span></a></li></data><data value="compactView"><li><a href="?feedViewType=compactView"><span class="text-body-2">Compact</span></a></li></data></div></shreddit-sort-dropdown></div>
<shreddit-feed reload-url="/svc/shreddit/community-more-posts/hot/?name=TinyLandscapes">${posts}</shreddit-feed></main>`});
}

const names = ['paper_fox', 'quiet_harbor', 'maple_orbit', 'lintel', 'sunny_otter', 'north_stair'];
let serial = 0, threadNow = 0;
const comment = (depth, who, when, text, score, kids = '', gone = '') => {
  const id = 'c' + String(++serial).padStart(3, '0');
  const face = gone ? '<span avatar><svg class="default" viewBox="0 0 32 32"><rect width="32" height="32" fill="#8ba2ad"/></svg></span>' : `<span avatar><img src="https://styles.redditmedia.com/avatar/${names.indexOf(who)}.svg" alt=""></span>`;
  const name = gone ? '<faceplate-tracker><span dir="auto">[deleted]</span></faceplate-tracker>' : `<a href="https://www.reddit.com/user/${who}/">${who}</a>`;
  // "N hr. ago" also becomes the comment's created time, so the new-comments feature can compare it with your last visit.
  const hours = Number(/^(\d+) hr/.exec(when)?.[1] || 0), created = typeof when === 'number' ? when : threadNow - hours * 3600e3;
  if (typeof when === 'number') { const n = Math.round((Date.now() - when) / 3600e3); when = n ? `${n} hr. ago` : 'just now'; }
  return `<shreddit-comment thingid="t1_${id}" postid="t3_abc12" depth="${depth}" author="${gone ? '[deleted]' : who}" created="${new Date(created).toISOString()}" ${gone ? 'is-comment-deleted' : ''}><details open><summary><div class="who"><div slot="commentAvatar">${face}</div><div slot="commentMeta"><div class="author-name-meta">${name}</div><div class="row"><shreddit-comment-badges></shreddit-comment-badges></div></div><span>· ${when}</span></div></summary><div class="comment-main-grid"><div class="line"></div><div><div slot="comment" id="t1_${id}-${gone ? 'notice' : 'post-rtjson-content'}" class="text ${gone ? 'notice' : 'md text-14'}"><p>${gone || text}</p></div><div class="mini"><span>${icon.up}${score}${icon.down}</span><span>${icon.talk}Reply</span><span>${icon.share}Share</span></div><div id="comment-children">${kids}</div></div></div></details></shreddit-comment>`;
};
// A thread with one deleted comment; the archive's made-up answer is in archived().
// fresh: a time after your last visit. The thread then has three replies written since, for the new-comments picture.
export function threadPage({dark, now = Date.now(), fresh = 0}) {
  serial = 0; threadNow = now;
  const late = (depth, who, text, score) => fresh ? comment(depth, who, fresh, text, score) : '';
  const tree = comment(0, 'maple_orbit', '5 hr. ago', 'The trick with fog is painting it last and lighter than you think. Two thin passes beat one thick one.', 214,
    (fresh ? comment(1, 'north_stair', fresh, 'A hairdryer on cool works if you are impatient.', 6, comment(2, 'lintel', fresh, 'Ha, trying that tonight.', 3)) : '') + comment(1, 'lintel', '4 hr. ago', 'Do you let the first pass dry completely?', 63,
      comment(2, 'maple_orbit', '4 hr. ago', 'Yes, overnight. Otherwise the ridge line lifts.', 88, comment(3, 'sunny_otter', '3 hr. ago', 'This fixed my muddy greens. Thank you!', 37)))) +
    comment(0, '', '3 hr. ago', '', 129, comment(1, 'north_stair', '2 hr. ago', 'Saving this one, what a great tip.', 24), 'Comment deleted by user') +
    comment(0, 'quiet_harbor', '2 hr. ago', 'That second treeline is doing so much work. Lovely.', 52, late(1, 'paper_fox', 'Thank you! It took three tries to get it that soft.', 9)) +
    Array.from({length: 4}, (_, i) => comment(0, names[i], '1 hr. ago', 'More of these, please.', 8 + i)).join('');
  return page({dark, title: 'Search in r/TinyLandscapes', css: ':root{--main:720px}', body: `<main id="main-content"><shreddit-post id="t3_abc12" view-context="CommentsPage" post-type="text" post-title="How do you paint fog without losing the hills?" subreddit-name="TinyLandscapes" author="paper_fox" permalink="/r/TinyLandscapes/comments/abc12/fog/"><div slot="credit-bar" class="credit"><img src="https://styles.redditmedia.com/avatar/0.svg" alt=""><b>r/TinyLandscapes</b><span>· 6 hr. ago</span></div><h1 slot="title">How do you paint fog without losing the hills?</h1>${acts(812, 41)}</shreddit-post><shreddit-comment-tree>${tree}</shreddit-comment-tree></main>`});
}
export const archived = id => ({id, author: 'ash_and_ink', body: 'Mix a drop of the sky colour into every layer, even the darkest one.\n\nThe hills keep their edges and the fog looks like it belongs there.', created_utc: 1796020000, link_id: 't3_abc12', parent_id: 't3_abc12', subreddit: 'TinyLandscapes', score: 129, retrieved_on: 1796020400});

// Visual search: what the search service would answer, and the search page around it.
export const CELLS = [['dawn-lake-21', 'First light over the north basin', 600, 780, 'lakes'], ['ember-ridge-8', 'Ridge after the storm', 600, 520, 'TinyLandscapes'], ['mint-pines-14', 'Pines in morning mist', 600, 700, 'forests'],
  ['violet-lake-9', 'Blue hour, no wind', 600, 560, 'lakes'], ['snow-pines-17', 'The quiet slope', 600, 780, 'winterwalks'], ['noon-ridge-4', 'Four valleys from the pass', 600, 560, 'TinyLandscapes'],
  ['ember-dunes-6', 'Dunes at closing time', 600, 600, 'deserts'], ['night-lake-12', 'Moon on the reservoir', 600, 700, 'lakes'], ['dawn-ridge-31', 'Sunrise from the hut', 600, 620, 'winterwalks']];
export const cells = () => `<turbo-stream action="append" target="grid"><template>${CELLS.map(([name, title, w, h, sub], i) => `<div class="grid-cell" data-uuid="scene${i}abc" data-title="${title}" data-src="https://image.infini.wtf/${name}_${w}x${h}/800/80/t.webp" data-width="${w}" data-height="${h}" data-lg-size="${w}-${h}" data-sub-html="https://reddit.com/r/${sub}/comments/xyz10${i}/post/"></div>`).join('')}</template></turbo-stream>`;
export function searchPage({dark}) {
  const tab = (name, on) => `<a id="search-results-page-tab-${name.toLowerCase()}" slot="${name.toLowerCase()}" class="text-14 font-semibold" ${on ? 'faceplate-tab-selected aria-current="page"' : ''} style="font-weight:600;display:inline-flex;align-items:center;height:40px;padding:0 16px;border-radius:999px;${on ? 'background-color:var(--color-secondary-background-selected)' : ''}" href="/search/?q=misty+mountain+lake&type=${name.toLowerCase()}">${name}</a>`;
  return page({dark, title: 'misty mountain lake', css: ':root{--main:1104px}.box span{color:var(--color-neutral-content-strong)}', body: `<div class="tabs"><faceplate-tabgroup id="search-results-page-tabgroup">${['All', 'Posts', 'Communities', 'Media', 'Comments', 'Profiles'].map(n => tab(n, n === 'Media')).join('')}</faceplate-tabgroup></div><main id="main-content"><div class="bg-neutral-background" id="native-results"><search-media-feed></search-media-feed></div></main>
<script>const tg=document.getElementById('search-results-page-tabgroup');tg.attachShadow({mode:'open'}).innerHTML='<div class="container"><div class="tablist" role="tablist" style="display:flex">'+['all','posts','communities','media','comments','profiles'].map(n=>'<span role="tab"><slot name="'+n+'"></slot></span>').join('')+'</div></div>';</script>`});
}
// A made-up print of a cat on a windowsill at sunset, for the reverse image search picture.
export const catPrint = () => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 900 560" width="900" height="560">
<defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3a2466"/><stop offset=".55" stop-color="#e2604a"/><stop offset="1" stop-color="#ffc58a"/></linearGradient>
<linearGradient id="fur" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f59a4a"/><stop offset="1" stop-color="#e07a2e"/></linearGradient></defs>
<rect width="900" height="560" fill="#2a2036"/><rect x="150" y="34" width="600" height="410" rx="10" fill="url(#sky)"/>
<circle cx="600" cy="318" r="74" fill="#ffe0a8"/><circle cx="600" cy="318" r="110" fill="#ffe0a8" opacity=".18"/>
<path d="M150 360 L250 318 L330 342 L430 300 L520 336 L610 306 L700 330 L750 316 L750 444 L150 444Z" fill="#6b3157"/>
<path d="M150 400 L240 372 L350 392 L470 362 L590 388 L680 370 L750 384 L750 444 L150 444Z" fill="#4a2547"/>
<g fill="#fff3e3" opacity=".9"><rect x="443" y="34" width="14" height="410"/><rect x="150" y="226" width="600" height="12"/></g>
<rect x="150" y="34" width="600" height="410" rx="10" fill="none" stroke="#f6e6d4" stroke-width="18"/>
<rect x="110" y="438" width="680" height="34" rx="8" fill="#e9c9a6"/><rect x="110" y="466" width="680" height="10" fill="#c9a07c"/>
<path d="M640 438 L650 378 L710 378 L720 438Z" fill="#c8664a"/><g fill="#5f9e6e"><ellipse cx="662" cy="350" rx="14" ry="36" transform="rotate(-18 662 350)"/><ellipse cx="690" cy="342" rx="14" ry="40" transform="rotate(14 690 342)"/><ellipse cx="676" cy="330" rx="12" ry="44"/></g>
<path d="M500 448 C 600 452, 610 380, 560 352" fill="none" stroke="#e07a2e" stroke-width="26" stroke-linecap="round"/>
<ellipse cx="400" cy="372" rx="100" ry="88" fill="url(#fur)"/><ellipse cx="400" cy="398" rx="48" ry="58" fill="#fde6cc"/>
<g fill="#c9611f"><path d="M312 352 q 22 -8 34 6" stroke="#c9611f" stroke-width="9" fill="none" stroke-linecap="round"/><path d="M306 386 q 24 -8 38 8" stroke="#c9611f" stroke-width="9" fill="none" stroke-linecap="round"/><path d="M488 352 q -22 -8 -34 6" stroke="#c9611f" stroke-width="9" fill="none" stroke-linecap="round"/><path d="M494 386 q -24 -8 -38 8" stroke="#c9611f" stroke-width="9" fill="none" stroke-linecap="round"/></g>
<path d="M338 222 L346 140 L398 196Z" fill="#f08c3e"/><path d="M462 222 L454 140 L402 196Z" fill="#f08c3e"/><path d="M350 206 L354 160 L384 194Z" fill="#f6b4a0"/><path d="M450 206 L446 160 L416 194Z" fill="#f6b4a0"/>
<circle cx="400" cy="250" r="76" fill="#f59a4a"/>
<g stroke="#c9611f" stroke-width="8" stroke-linecap="round"><path d="M400 180 v 26"/><path d="M380 184 l 6 22"/><path d="M420 184 l -6 22"/></g>
<ellipse cx="372" cy="252" rx="13" ry="16" fill="#3c7d5a"/><ellipse cx="428" cy="252" rx="13" ry="16" fill="#3c7d5a"/><ellipse cx="372" cy="253" rx="4" ry="12" fill="#1c1a1a"/><ellipse cx="428" cy="253" rx="4" ry="12" fill="#1c1a1a"/>
<circle cx="376" cy="246" r="3" fill="#fff"/><circle cx="432" cy="246" r="3" fill="#fff"/>
<ellipse cx="400" cy="292" rx="34" ry="24" fill="#fde6cc"/><path d="M391 279 h18 l-9 10Z" fill="#e47d86"/><path d="M400 289 v8 M400 297 q -8 8 -15 2 M400 297 q 8 8 15 2" stroke="#7a3b2a" stroke-width="3" fill="none" stroke-linecap="round"/>
<g stroke="#fff8ef" stroke-width="2.5" stroke-linecap="round" opacity=".9"><path d="M362 292 l -54 -8"/><path d="M362 300 l -52 6"/><path d="M438 292 l 54 -8"/><path d="M438 300 l 52 6"/></g>
<ellipse cx="368" cy="452" rx="28" ry="15" fill="#fde6cc"/><ellipse cx="432" cy="452" rx="28" ry="15" fill="#fde6cc"/>
</svg>`;
// A small art-help community, with the cat print as its top post.
export function artFeed({dark}) {
  const credit = (who, when, n) => `<div slot="credit-bar" class="credit"><img src="https://styles.redditmedia.com/avatar/${n % 8}.svg" alt=""><b>u/${who}</b><span>· ${when}</span></div>`;
  const image = (id, title, flair, img, who, when, score, talk) => `<article><shreddit-post id="t3_${id}" post-type="image" post-title="${title}" subreddit-name="WhoMadeThisArt" author="${who}" created-timestamp="2026-11-29T08:00:00Z" permalink="/r/WhoMadeThisArt/comments/${id}/post/" content-href="${art(img)}">${credit(who, when, talk)}<h2 slot="title">${title}</h2><span slot="post-flair" class="flair">${flair}</span><div slot="post-media-container" class="media"><div style="position:relative"><img src="${art(img)}" alt="" style="display:block;width:100%"></div></div>${acts(score, talk)}</shreddit-post></article><hr>`;
  const posts = image('w301', 'Bought this cat print at a market. Does anyone know the artist?', 'Unsolved', 'cat-print-1', 'night_owl_42', '2 hr. ago', 1284, 96)
    + image('w302', 'Found this in my grandparents’ attic, who painted it?', 'Unsolved', 'ember-lake-5', 'maple_orbit', '5 hr. ago', 433, 38);
  return page({dark, title: 'Search in r/WhoMadeThisArt', css: '.media img{height:420px;object-fit:cover}', body: `<main id="main-content"><div class="banner"><img src="${art('dawn-ridge-31')}" alt=""></div><div class="sub"><img src="https://styles.redditmedia.com/avatar/5.svg" alt=""><h1>r/WhoMadeThisArt</h1></div>
<shreddit-feed reload-url="/svc/shreddit/community-more-posts/hot/?name=WhoMadeThisArt">${posts}</shreddit-feed></main>`});
}
// Resolves every image address used above to generated artwork.
export function picture(href) {
  const url = new URL(href);
  if (url.pathname.includes('/cat-print')) return catPrint();
  let m = /\/avatar\/(\d)\.svg|avatar_default_(\d)/.exec(url.pathname);
  if (m) return avatar(Number(m[1] ?? m[2]));
  m = /\/([a-z]+)-([a-z]+)-(\d+)(?:_(\d+)x(\d+))?/.exec(url.pathname);
  return m && SKIES[m[1]] ? landscape({sky: m[1], kind: m[2], seed: Number(m[3]), w: Number(m[4] || 900), h: Number(m[5] || 560)}) : null;
}

// Your own profile, for the bulk delete and edit dialog: Reddit's native profile cards with made-up posts and comments.
export const PROFILE = 'sunny_otter';
const OWN = [
  ['c', 'TinyLandscapes', '2019-03-14', 'Honestly the first watercolour I ever finished. Not sharing the rest.', 4],
  ['p', 'TinyLandscapes', '2019-06-02', 'My first attempt at a misty ridge (please be kind)', 38],
  ['c', 'AskBaking', '2019-09-21', 'Leave it overnight in the fridge and it slices clean.', 12],
  ['c', 'buildapc', '2020-01-11', 'That PSU is fine for the card, just not for both at full load.', 7],
  ['c', 'lakes', '2020-04-30', 'We camped there in 2014, the north shore is the quiet side.', 22],
  ['p', 'AskBaking', '2020-08-18', 'Why does my sourdough spread instead of rising?', 15],
  ['c', 'movies', '2021-02-03', 'The ending makes more sense on a second watch, I promise.', 3],
  ['c', 'TinyLandscapes', '2021-07-09', 'Two thin passes of fog beat one thick one every time.', 61],
  ['c', 'personalfinance', '2022-03-27', 'Pay the card with the higher rate first, then roll that payment over.', 9],
  ['p', 'winterwalks', '2022-12-04', 'The quiet slope, ten minutes before the snow', 120],
  ['c', 'buildapc', '2023-05-16', 'Reseat the RAM before you replace anything.', 18],
  ['c', 'movies', '2024-01-28', 'Saw it twice in one weekend and regret nothing.', 5],
];
// The raffle fixture's stand-ins for Reddit's modal card and button classes, so the dialog lays out as on reddit.com.
const raffle = () => fs.readFileSync(path.join(ROOT, 'demo/raffle/index.html'), 'utf8');
const modal = () => {
  const html = raffle(), start = html.indexOf("customElements.define('rpl-modal-card'");
  return html.slice(start, html.indexOf('\n', html.indexOf("customElements.define('faceplate-timeago'"))).replace(':host{display:flex', '.content::-webkit-scrollbar{width:0}:host{display:flex')
    .replace("Math.round(s/86400)+'d ago'", "(s<2592000?Math.round(s/86400)+'d ago':s<31536000?Math.round(s/2592000)+'mo ago':Math.floor(s/31536000)+'y ago')");
};
const buttons = () => raffle().split('\n').filter(l => /^(\.m-0|\.text-title-3|\.button)/.test(l)).join('\n') + ':root{--rem16:16px;--color-ui-modalbackground:var(--color-neutral-background);--boxshadow-modal:0 8px 28px rgba(0,0,0,.28);--color-scrim-background:#00000099}';
const FILLER = ['Same here, it took me a week to notice.', 'Thanks, that worked!', 'Source? I can’t find it anywhere.', 'This is the way.', 'Updated the post with photos.', 'Ha, I said the same thing last year.', 'Mine did that too until I swapped the cable.', 'Following for answers.'];
const TITLES = ['Is it normal for the fan to ramp up at idle?', 'First loaf that actually rose!', 'Looking for a quiet lake within two hours of the city', 'What film made you leave the cinema speechless?', 'Snowshoe route recommendations for beginners?'];
const SUBS = ['AskBaking', 'buildapc', 'movies', 'lakes', 'personalfinance', 'TinyLandscapes', 'winterwalks', 'NoStupidQuestions'];
const history = () => {
  const r = random(7), rows = [...OWN];
  for (let i = 0; i < 74; i++) {
    const day = new Date(Date.UTC(2019, 0, 1) + r() * 1900 * 864e5).toISOString().slice(0, 10);
    const post = r() < .12;
    rows.push([post ? 'p' : 'c', SUBS[Math.floor(r() * SUBS.length)], day, (post ? TITLES : FILLER)[Math.floor(r() * (post ? TITLES : FILLER).length)], Math.floor(r() * r() * 90)]);
  }
  return rows.sort((a, b) => a[2].localeCompare(b[2]));
};
export function profilePage({dark}) {
  const cards = history().map(([kind, sub, date, text, score], i) => {
    const id = 'own' + i, ts = date + 'T10:00:00Z';
    return kind === 'p'
      ? `<shreddit-post id="t3_${id}" author="${PROFILE}" post-title="${text}" subreddit-name="${sub}" permalink="/r/${sub}/comments/${id}/post/" created-timestamp="${ts}" post-type="text" score="${score}"><div slot="credit-bar" class="credit"><b>r/${sub}</b><span>· ${date}</span></div><h2 slot="title">${text}</h2><div slot="text-body"><p>${text}</p></div>${acts(score, 3 + i)}</shreddit-post><hr>`
      : `<shreddit-profile-comment comment-id="t1_${id}" href="/r/${sub}/comments/p${i}/post/comment/${id}/"><div class="credit"><b>r/${sub}</b></div><div id="poster-info-t1_${id}" hidden><a href="/user/${PROFILE}/">${PROFILE}</a></div><faceplate-timeago ts="${ts}"></faceplate-timeago><div class="md text"><p>${text}</p></div><shreddit-comment-action-row score="${score}" permalink="/r/${sub}/comments/p${i}/post/comment/${id}/"></shreddit-comment-action-row></shreddit-profile-comment><hr>`;
  }).reverse().join('');
  return page({dark, title: 'Search Reddit', attrs: 'user-logged-in="true"', css: 'shreddit-profile-comment{display:block;padding:8px 16px}', body: `<main id="main-content"><div class="sub" style="margin:18px 0 14px"><img src="https://styles.redditmedia.com/avatar/4.svg" alt=""><h1>u/${PROFILE}</h1></div><shreddit-feed>${cards}</shreddit-feed></main>`});
}
