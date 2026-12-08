// Frames the raw pictures from capture.mjs into docs/media/*.webp, light and dark. Needs the Plus Jakarta Sans web font.
//   node scripts/readme/compose.mjs [id ...]
import {createRequire} from 'node:module';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {ROOT} from './scenes.mjs';

const {chromium} = createRequire(import.meta.url)(path.join(os.homedir(), '.npm-global/lib/node_modules/playwright-core'));
const RAW = path.join(ROOT, 'artifacts/readme/raw'), TMP = path.join(ROOT, 'artifacts/readme/tmp'), MEDIA = path.join(ROOT, 'docs/media');
fs.mkdirSync(TMP, {recursive: true});
const icon = pathToFileURL(path.join(ROOT, 'scripts/assets/extension-icon-512.png')).href;
const SIZE = {chat: [1080, 640], feed: [900, 760], 'feed-menu': [900, 760], thread: [900, 820], 'archive-off': [560, 330], 'archive-on': [560, 330], visual: [1160, 820], 'popup-home': [384, 600], 'popup-data': [384, 600], 'popup-videos': [384, 600], mutes: [1100, 860], redact: [1100, 860], 'redact-filters': [1100, 860], 'redact-confirm': [1100, 860], reverse: [900, 760], 'thread-new': [900, 600], 'chat-history': [1080, 500]};
const CSS = `
*{box-sizing:border-box;margin:0;padding:0}html,body{background:transparent;overflow:hidden}
body{font-family:'Plus Jakarta Sans',sans-serif;color:#1a1a1b;word-spacing:.09em}
.card{position:relative;overflow:hidden;border-radius:24px;background:radial-gradient(90% 120% at 92% -20%,#ffcdb5 0%,rgba(255,205,181,0) 62%),radial-gradient(70% 90% at -8% 115%,#ffe0cb 0%,rgba(255,224,203,0) 62%),#fff6f0;box-shadow:inset 0 0 0 1px #f5dfd2}
.dark .card{color:#f6f3f1;background:radial-gradient(90% 120% at 92% -20%,#64260c 0%,rgba(100,38,12,0) 62%),radial-gradient(70% 90% at -8% 115%,#3a1a0c 0%,rgba(58,26,12,0) 62%),#15110f;box-shadow:inset 0 0 0 1px #35251d}
.win{position:absolute;overflow:hidden;border-radius:14px;background:#fff;box-shadow:0 0 0 1px rgba(60,20,0,.10),0 26px 56px -16px rgba(90,35,0,.36),0 8px 20px -8px rgba(90,35,0,.2)}
.dark .win{background:#0e1113;box-shadow:0 0 0 1px rgba(255,255,255,.13),0 26px 56px -16px rgba(0,0,0,.85)}
.win img{position:absolute;max-width:none}.bar{height:34px;display:flex;align-items:center;gap:7px;padding:0 13px;background:#f4f1ef;border-bottom:1px solid #e8e2dd}
.dark .bar{background:#1d1b1a;border-color:#302c2a}.bar i{width:10px;height:10px;border-radius:50%;background:#ddd5cf}.dark .bar i{background:#45403d}
.bar u{flex:0 1 420px;margin-left:10px;height:22px;border-radius:11px;background:#fff;text-decoration:none;font:500 12px/22px 'Plus Jakarta Sans';padding:0 12px;color:#6b6460}.dark .bar u{background:#2b2826;color:#b0a8a3}
.bar .x{position:static;width:22px;height:22px;margin-left:auto}
h1,h2{letter-spacing:-.03em;font-weight:800}em{font-style:normal;color:#e03d00}.dark em{color:#ff7a45}
.brand{display:flex;align-items:center;gap:16px;font-weight:800;font-size:30px;letter-spacing:-.02em}.brand img{width:64px;height:64px}
.sub{color:#5a5350;font-weight:500}.dark .sub{color:#c9bfb9}
.pill{display:inline-block;font-weight:700;font-size:17px;padding:8px 16px;border-radius:99px;background:#fff;box-shadow:0 0 0 1px #f0d9cc;color:#8a2c05}.dark .pill{background:#261a14;box-shadow:0 0 0 1px #4d3122;color:#ffb694}
`;
// Store listings (Chrome Web Store, Edge, Firefox Add-ons): 1280x800 screenshots and the two promo tiles, light only.
//   node scripts/readme/compose.mjs store   -> artifacts/store-listing/v2/*.png
// A cropped window: x,y,w,h on the card; from = [left, top, width] of the picture in CSS pixels.
const FONT = path.join(TMP, 'font.css');
if (!fs.existsSync(FONT)) {
  let css = await (await fetch('https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@500..800&display=block', {headers: {'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36'}})).text();
  for (const url of new Set(css.match(/https:[^)]+\.woff2/g))) css = css.replaceAll(url, 'data:font/woff2;base64,' + Buffer.from(await (await fetch(url)).arrayBuffer()).toString('base64'));
  fs.writeFileSync(FONT, css);
}
const win = (theme, shot, {x, y, w, h, from: [cx, cy, cw], url, bar = Boolean(url), r = 14}) => {
  const s = w / cw, top = bar ? 34 : 0;
  return `<div class="win" style="left:${x}px;top:${y}px;width:${w}px;height:${h}px;border-radius:${r}px">${bar ? `<div class="bar"><i></i><i></i><i></i><u>${url}</u><img class="x" src="${icon}"></div>` : ''}<div style="position:absolute;inset:${top}px 0 0;overflow:hidden"><img src="${pathToFileURL(path.join(RAW, `${shot}-${theme}.png`)).href}" style="left:${-cx * s}px;top:${-cy * s}px;width:${SIZE[shot][0] * s}px"></div></div>`;
};
const card = (w, h, body) => ({w, h, body: `<div class="card" style="width:${w}px;height:${h}px">${body}</div>`});
const tile = (title, text, ...wins) => card(600, 440, `<div style="position:absolute;left:34px;top:28px;right:24px"><h2 style="font-size:38px;line-height:46px">${title}</h2><div class="sub" style="font-size:22px;line-height:30px;margin-top:2px">${text}</div></div>${wins.join('')}`);
const ALL = t => ({
  banner: card(1760, 620, `<div style="position:absolute;left:72px;top:70px;width:700px"><div class="brand"><img src="${icon}">Reddit Tweaks</div><h1 style="font-size:78px;line-height:84px;margin-top:40px">The Reddit website, <em>finished.</em></h1><div class="sub" style="font-size:27px;line-height:38px;margin-top:22px;width:610px">Search every chat, filter any feed, and make videos behave. Right inside reddit.com.</div><div style="margin-top:34px;display:flex;gap:12px"><span class="pill">Free</span><span class="pill">Open source</span><span class="pill">No tracking</span></div></div>`
    + win(t, 'chat', {x: 800, y: 56, w: 780, h: 620, from: [0, 0, 830], url: 'reddit.com/chat'}) + win(t, 'feed-menu', {x: 1210, y: 170, w: 480, h: 500, from: [86, 184, 440], url: 'reddit.com/r/TinyLandscapes'})),
  'tile-chat': tile('Chat search', 'Find any message, in any chat', win(t, 'chat', {x: 34, y: 136, w: 640, h: 360, from: [0, 0, 560], r: 12})),
  'tile-feeds': tile('Sort &amp; filter', 'One menu for every feed', win(t, 'feed-menu', {x: 34, y: 136, w: 600, h: 360, from: [86, 184, 500], r: 12})),
  'tile-videos': tile('Videos &amp; GIFs', 'You decide how they play', win(t, 'popup-videos', {x: 90, y: 136, w: 420, h: 360, from: [0, 100, 384], r: 12})),
  'tile-comments': tile('Comments', 'Threads you can follow', win(t, 'thread', {x: 34, y: 136, w: 600, h: 360, from: [92, 184, 520], r: 12})),
  'tile-accounts': tile('Accounts', 'Switch without signing out', win(t, 'popup-home', {x: 90, y: 136, w: 420, h: 360, from: [0, 104, 384], r: 12})),
  'tile-visual': tile('Visual search', 'Find posts by how they look', win(t, 'visual', {x: 34, y: 136, w: 600, h: 360, from: [40, 66, 800], r: 12})),
  'chat-search': card(1440, 760, win(t, 'chat', {x: 110, y: 64, w: 1220, h: 757, from: [0, 0, 1080], url: 'reddit.com/chat'})),
  feeds: card(1440, 700, win(t, 'feed-menu', {x: 64, y: 60, w: 620, h: 700, from: [86, 48, 560], url: 'reddit.com/r/TinyLandscapes'}) + win(t, 'feed', {x: 756, y: 60, w: 620, h: 700, from: [86, 48, 560], url: 'reddit.com/r/TinyLandscapes'})),
  videos: card(1440, 700, win(t, 'popup-videos', {x: 150, y: 60, w: 500, h: 781, from: [0, 0, 384], r: 20}) + `<div style="position:absolute;left:730px;top:120px;width:620px"><h2 style="font-size:60px;line-height:68px">Reddit decides.<br><em>Now you do.</em></h2><div class="sub" style="font-size:28px;line-height:40px;margin-top:24px">Pick how videos, GIFs and embedded players start, what a click does, and what happens when you scroll past.</div><div style="display:flex;flex-wrap:wrap;gap:12px;margin-top:34px">${['Preview on hover', 'Hold for 2×', 'One at a time', 'Remembered volume', 'Mini-player'].map(x => `<span class="pill" style="font-size:21px;padding:11px 20px">${x}</span>`).join('')}</div></div>`),
  comments: card(1440, 760, win(t, 'thread', {x: 150, y: 60, w: 1140, h: 780, from: [60, 56, 800], url: 'reddit.com/r/TinyLandscapes/comments/…'})),
  accounts: card(1440, 720, win(t, 'popup-home', {x: 180, y: 60, w: 480, h: 720, from: [0, 0, 384], r: 20}) + win(t, 'popup-data', {x: 780, y: 60, w: 480, h: 720, from: [0, 0, 384], r: 20})),
  archive: card(1440, 470, `<h2 style="position:absolute;left:64px;top:44px;font-size:40px">On Reddit</h2><h2 style="position:absolute;left:756px;top:44px;font-size:40px">With <em>the archive</em></h2>`
    + win(t, 'archive-off', {x: 64, y: 118, w: 620, h: 365, from: [0, 0, 560], r: 16}) + win(t, 'archive-on', {x: 756, y: 118, w: 620, h: 365, from: [0, 0, 560], r: 16})),
  'visual-search': card(1440, 800, win(t, 'visual', {x: 110, y: 60, w: 1220, h: 820, from: [0, 0, 1160], url: 'reddit.com/search'})),
});
// Each headline says the feature the way people search for it.
const shot = (w, h, body) => ({w, h, body: `<div class="card" style="width:${w}px;height:${h}px;border-radius:0">${body}</div>`});
const slide = (title, text, ...wins) => shot(1280, 800, `<div style="position:absolute;left:72px;top:54px;right:72px"><h2 style="font-size:52px;line-height:60px">${title}</h2><div class="sub" style="font-size:24px;line-height:34px;margin-top:10px">${text}</div></div>${wins.join('')}`);
const chips = list => `<div style="display:flex;flex-wrap:wrap;gap:10px">${list.map(x => `<span class="pill" style="font-size:18px;padding:9px 16px">${x}</span>`).join('')}</div>`;
// A labelled feature tile for the overview: a white header with the feature's name over a cropped picture.
const ftile = (t, shot, label, {x, y, w, h, from}) => `<div class="win" style="left:${x}px;top:${y}px;width:${w}px;height:${h}px;border-radius:16px"><div style="height:44px;display:flex;align-items:center;padding:0 16px;font:800 18px/1 'Plus Jakarta Sans';letter-spacing:-.01em;color:#8a2c05;background:#fff;border-bottom:1px solid #f0e2d8">${label}</div>${win(t, shot, {x: 0, y: 44, w, h: h - 44, from, r: 0}).replace('class="win" style="', 'class="win" style="box-shadow:none;')}</div>`;
const STORE = t => ({
  'store-1-overview': shot(1280, 800, `<div style="position:absolute;left:64px;top:100px;width:560px"><div class="brand"><img src="${icon}">Reddit Tweaks</div><h1 style="font-size:58px;line-height:64px;margin-top:34px">Everything new Reddit is <em>missing</em></h1><div class="sub" style="font-size:23px;line-height:33px;margin:20px 0 30px">One extension, built into reddit.com. Turn on only what you want.</div>`
    + chips(['Chat search', 'Bulk delete', 'Account switcher', 'Feed filters', 'Mute words &amp; users', 'Video downloader', 'Autoplay control', 'See deleted comments', 'Reverse image search']) + `</div>`
    + ftile(t, 'popup-home', 'Switch accounts', {x: 660, y: 64, w: 272, h: 248, from: [12, 100, 359]})
    + ftile(t, 'reverse', 'Reverse image search', {x: 948, y: 64, w: 272, h: 248, from: [116, 114, 400]})
    + ftile(t, 'archive-on', 'See deleted comments', {x: 660, y: 328, w: 560, h: 356, from: [0, 0, 560]})
    + `<div style="position:absolute;left:666px;top:374px;width:548px;height:112px;border-radius:10px;box-shadow:inset 0 0 0 3px #ff6a2b;background:rgba(255,106,43,.07)"></div>`),
  'store-2-chat-search': slide('Search your Reddit <em>chat history</em>', 'Every message in every chat, back to the first one. Search by word, person or date.',
    win(t, 'chat-history', {x: 100, y: 196, w: 1080, h: 604, from: [0, 0, 950], url: 'reddit.com/chat'})),
  'store-3-bulk-delete': slide('<em>Bulk delete</em> your posts &amp; comments', 'Filter by date, community, score or keyword. Review every match, then overwrite and delete.',
    win(t, 'redact', {x: 72, y: 214, w: 540, h: 660, from: [291, 59, 512], r: 16}) + win(t, 'redact-confirm', {x: 668, y: 214, w: 540, h: 516, from: [289, 181, 520], r: 16})),
  'store-4-filter-mute': slide('Filter feeds &amp; <em>mute</em> anything', 'One Sort &amp; filter menu for every feed. Mute words, users, subreddits, domains and flairs.',
    win(t, 'feed', {x: 72, y: 214, w: 440, h: 660, from: [96, 236, 276], url: 'reddit.com/r/TinyLandscapes'}) + win(t, 'mutes', {x: 560, y: 214, w: 648, h: 660, from: [291, 51, 518], r: 16})),
  'store-5-videos-accounts': slide('<em>Switch accounts</em> &amp; stop autoplay', 'Switch accounts without signing out, and stop autoplay or choose how videos start.',
    win(t, 'popup-home', {x: 100, y: 230, w: 520, h: 372, from: [12, 100, 359], r: 18}) + win(t, 'popup-videos', {x: 660, y: 230, w: 520, h: 372, from: [12, 100, 359], r: 18})
    + `<div style="position:absolute;left:100px;right:100px;top:646px;display:flex;justify-content:space-between">${chips(['No sign-out needed', 'Sessions stay on your device'])}${chips(['Autoplay off', 'Preview on hover', 'Video downloader'])}</div>`),
  'store-6-deleted-comments': slide('See <em>deleted</em> Reddit comments', 'Optional archive: read removed and deleted posts and comments where they were.',
    `<h2 style="position:absolute;left:56px;top:222px;font-size:30px">On Reddit</h2><h2 style="position:absolute;left:664px;top:222px;font-size:30px">With <em>the archive</em></h2>`
    + win(t, 'archive-off', {x: 56, y: 280, w: 560, h: 300, from: [0, 0, 560], r: 16}) + win(t, 'archive-on', {x: 664, y: 280, w: 560, h: 312, from: [0, 0, 560], r: 16})
    + `<div style="position:absolute;left:672px;top:284px;width:544px;height:116px;border-radius:12px;box-shadow:inset 0 0 0 3px #ff6a2b;background:rgba(255,106,43,.07)"></div>`
    + `<div style="position:absolute;left:56px;right:56px;top:648px">${chips(['Deleted by the author', 'Removed by moderators', 'Banned &amp; private communities', 'Suspended accounts'])}</div>`),
  'store-7-visual-search': slide('<em>Reverse image search</em> any Reddit picture', 'Look up any picture or video frame on Google Lens, Bing, Yandex, TinEye and 8 more.',
    win(t, 'reverse', {x: 190, y: 196, w: 900, h: 720, from: [100, 0, 700], url: 'reddit.com/r/WhoMadeThisArt'})),
  'store-8-comments': slide('New comments since your <em>last visit</em>', 'See what’s new in every thread you’ve read, with color-coded threadlines and jump buttons.',
    win(t, 'thread-new', {x: 190, y: 180, w: 900, h: 634, from: [0, 0, 900], url: 'reddit.com/r/TinyLandscapes/comments/…'})),
  // Three switched-on rows, like the popup, beside a large mascot: readable at half size, and it shows the product.
  'promo-small': shot(440, 280, `<div style="position:absolute;inset:0;background:radial-gradient(120% 140% at 100% 0%,#ff7a3d 0%,#ff4500 45%,#c93400 100%)"></div><div style="position:absolute;right:-70px;top:-60px;width:330px;height:330px;border-radius:50%;background:rgba(255,255,255,.10)"></div><div style="position:absolute;right:-20px;bottom:-120px;width:220px;height:220px;border-radius:50%;background:rgba(255,255,255,.07)"></div>`
    + [['Chat search', '<circle cx="9" cy="9" r="6"/><path d="m14 14 5 5"/>'], ['Bulk delete', '<path d="M4 6h14M9 6V4h4v2M6 6l1 13h8l1-13"/>'], ['Feed filters', '<path d="M3 4h16l-6 8v6l-4 2v-8z"/>']].map(([label, path], i) => `<div style="position:absolute;left:${20 + i * 8}px;top:${40 + i * 70}px;width:252px;height:58px;border-radius:16px;background:#fff;box-shadow:0 10px 22px -8px rgba(90,20,0,.55);display:flex;align-items:center;gap:12px;padding:0 14px"><span style="width:32px;height:32px;border-radius:10px;background:#fff0e8;display:grid;place-items:center"><svg viewBox="0 0 22 22" width="20" height="20" fill="none" stroke="#e03d00" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">${path}</svg></span><span style="flex:1;font:800 21px/1 'Plus Jakarta Sans';letter-spacing:-.02em;color:#1a1a1b">${label}</span><span style="width:44px;height:26px;border-radius:13px;background:#ff4500;position:relative"><i style="position:absolute;right:3px;top:3px;width:20px;height:20px;border-radius:50%;background:#fff"></i></span></div>`).join('')
    + `<img src="${icon}" style="position:absolute;left:292px;top:66px;width:142px;height:142px;border-radius:50%;box-shadow:0 0 0 6px #fff,0 16px 30px rgba(80,20,0,.4);transform:rotate(-6deg)">`),
  // YouTube thumbnail: the small tile's switches and mascot at 16:9, with the two biggest searches as the headline.
  'youtube-thumbnail': shot(1280, 720, `<div style="position:absolute;inset:0;background:radial-gradient(120% 140% at 100% 0%,#ff7a3d 0%,#ff4500 45%,#c93400 100%)"></div><div style="position:absolute;right:-160px;top:-140px;width:760px;height:760px;border-radius:50%;background:rgba(255,255,255,.09)"></div>`
    + `<div style="position:absolute;left:70px;top:58px;color:#fff;font:800 92px/96px 'Plus Jakarta Sans';letter-spacing:-.04em;text-shadow:0 6px 24px rgba(90,20,0,.35)">Fix new Reddit</div>`
    + [['Chat search', '<circle cx="9" cy="9" r="6"/><path d="m14 14 5 5"/>'], ['Bulk delete', '<path d="M4 6h14M9 6V4h4v2M6 6l1 13h8l1-13"/>'], ['Feed filters', '<path d="M3 4h16l-6 8v6l-4 2v-8z"/>']].map(([label, path], i) => `<div style="position:absolute;left:${70 + i * 22}px;top:${222 + i * 150}px;width:560px;height:122px;border-radius:32px;background:#fff;box-shadow:0 22px 44px -16px rgba(90,20,0,.6);display:flex;align-items:center;gap:26px;padding:0 30px"><span style="width:70px;height:70px;border-radius:20px;background:#fff0e8;display:grid;place-items:center"><svg viewBox="0 0 22 22" width="44" height="44" fill="none" stroke="#e03d00" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">${path}</svg></span><span style="flex:1;font:800 48px/1 'Plus Jakarta Sans';letter-spacing:-.03em;color:#1a1a1b">${label}</span><span style="width:96px;height:56px;border-radius:28px;background:#ff4500;position:relative"><i style="position:absolute;right:6px;top:6px;width:44px;height:44px;border-radius:50%;background:#fff"></i></span></div>`).join('')
    + `<img src="${icon}" style="position:absolute;left:760px;top:190px;width:430px;height:430px;border-radius:50%;box-shadow:0 0 0 14px #fff,0 30px 60px rgba(80,20,0,.45);transform:rotate(-6deg)">`),
  'promo-marquee': shot(1400, 560, `<div style="position:absolute;left:72px;top:72px;width:620px"><div class="brand"><img src="${icon}">Reddit Tweaks</div><h1 style="font-size:64px;line-height:70px;margin-top:34px">Everything new Reddit is <em>missing</em></h1><div class="sub" style="font-size:25px;line-height:37px;margin-top:20px">Chat search · Bulk delete<br>Feed filters · Account switcher</div><div style="margin-top:28px;display:flex;gap:12px"><span class="pill">Free</span><span class="pill">Open source</span><span class="pill">No tracking</span></div></div>`
    + ftile(t, 'chat-history', 'Chat search', {x: 760, y: 48, w: 300, h: 464, from: [0, 60, 300]})
    + ftile(t, 'redact-confirm', 'Bulk delete', {x: 1080, y: 48, w: 280, h: 126, from: [296, 530, 506]})
    + ftile(t, 'reverse', 'Reverse image search', {x: 1080, y: 190, w: 280, h: 322, from: [116, 114, 400]})),
});
const STORE_OUT = path.join(ROOT, 'artifacts/store-listing/v2');
const want = process.argv.slice(2);
if (want[0] === 'store') {
  fs.mkdirSync(STORE_OUT, {recursive: true});
  const browser = await chromium.launch({executablePath: process.env.RT_CHROME || '/usr/bin/google-chrome-unstable', headless: true});
  for (const [id, c] of Object.entries(STORE('light'))) {
    if (want.length > 1 && !want.includes(id)) continue;
    const page = await browser.newPage({viewport: {width: c.w, height: c.h}, deviceScaleFactor: 1});
    const html = path.join(TMP, 'card.html');
    fs.writeFileSync(html, `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="font.css"><style>${CSS}</style><body class="light">${c.body}</body>`);
    await page.goto(pathToFileURL(html).href, {waitUntil: 'networkidle'});
    if (!await page.evaluate(async () => { await document.fonts.load('800 40px "Plus Jakarta Sans"'); return document.fonts.check('800 40px "Plus Jakarta Sans"'); })) throw Error('The font did not load.');
    // Stores reject transparency in screenshots, so these are opaque 24-bit PNGs.
    await page.screenshot({path: path.join(STORE_OUT, id + '.png'), omitBackground: false});
    await page.close();
  }
  await browser.close();
  process.exit(0);
}
const browser = await chromium.launch({executablePath: process.env.RT_CHROME || '/usr/bin/google-chrome-unstable', headless: true});
for (const theme of ['light', 'dark']) for (const [id, c] of Object.entries(ALL(theme))) {
  if (want.length && !want.includes(id)) continue;
  const page = await browser.newPage({viewport: {width: c.w, height: c.h}, deviceScaleFactor: 1});
  const html = path.join(TMP, 'card.html'), png = path.join(TMP, `${id}-${theme}.png`);
  fs.writeFileSync(html, `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="font.css"><style>${CSS}</style><body class="${theme}">${c.body}</body>`);
  await page.goto(pathToFileURL(html).href, {waitUntil: 'networkidle'});
  if (!await page.evaluate(async () => { await document.fonts.load('800 40px "Plus Jakarta Sans"'); return document.fonts.check('800 40px "Plus Jakarta Sans"') && [...document.fonts].length > 0; })) throw Error('The font did not load.');
  await page.screenshot({path: png, omitBackground: true});
  await page.close();
  const made = spawnSync('python3', ['-c', 'import sys;from PIL import Image;Image.open(sys.argv[1]).save(sys.argv[2],"WEBP",quality=86,method=6,alpha_quality=90)', png, path.join(MEDIA, `${id}-${theme}.webp`)], {stdio: 'inherit'});
  if (made.status) process.exit(1);
}
await browser.close();
