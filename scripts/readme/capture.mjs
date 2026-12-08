// Takes the raw pictures for the README: the real extension, in a throwaway profile with every network address blocked,
// on the made-up pages in scenes.mjs and the chat demo. Run `npm run package` first.
//   node scripts/readme/capture.mjs [chat|feed|thread|visual|popup ...]
// Output: artifacts/readme/raw/<name>-<light|dark>.png (ignored). compose.mjs turns them into docs/media/.
import {createRequire} from 'node:module';
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as S from './scenes.mjs';

const {chromium} = createRequire(import.meta.url)(path.join(os.homedir(), '.npm-global/lib/node_modules/playwright-core'));
const OUT = path.join(S.ROOT, 'artifacts/readme/raw'), BUILD = path.join(S.ROOT, 'artifacts/reddit-chat-search'), PORT = 8777;
fs.mkdirSync(OUT, {recursive: true});
const want = process.argv.slice(2), wants = name => !want.length || want.includes(name);
const wait = ms => new Promise(r => setTimeout(r, ms));
const server = spawn('python3', [path.join(S.ROOT, 'scripts/preview-server.py'), String(PORT)], {cwd: S.ROOT, stdio: 'ignore'});
process.on('exit', () => server.kill());

const context = await chromium.launchPersistentContext(path.join(S.ROOT, 'artifacts/readme/profile'), {
  executablePath: process.env.RT_CHROME || '/usr/bin/google-chrome-unstable', headless: false,
  ignoreDefaultArgs: ['--enable-automation', '--disable-extensions'],
  args: ['--headless=new', '--enable-unsafe-extension-debugging', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', '--no-first-run'],
  viewport: {width: 1280, height: 820}, deviceScaleFactor: 2,
});
const session = await context.browser().newBrowserCDPSession();
const {id} = await session.send('Extensions.loadUnpacked', {path: BUILD});
let worker;
for (let i = 0; i < 60 && !(worker = context.serviceWorkers().find(w => w.url().includes(id))); i++) await wait(100);
// The worker's own requests never leave this machine: the two services answer with made-up data, everything else fails.
await worker.evaluate(({cells, post}) => {
  self.fetch = async input => {
    const url = new URL(String(input?.url || input));
    const reply = (body, type) => { const r = new Response(body, {status: 200, headers: {'content-type': type}}); Object.defineProperty(r, 'url', {value: url.href}); return r; };
    if (url.hostname === 'infini.wtf') return reply(/related|autocomplete/.test(url.pathname) ? '[]' : cells, url.pathname.includes('related') ? 'application/json' : 'text/vnd.turbo-stream.html; charset=utf-8');
    if (url.hostname === 'arctic-shift.photon-reddit.com') return reply(JSON.stringify({data: (url.searchParams.get('ids') || '').split(',').filter(Boolean).map(id => ({...post, id: id.replace(/^t1_/, '')}))}), 'application/json');
    throw new TypeError('Blocked while taking pictures: ' + url.hostname);
  };
}, {cells: S.cells(), post: S.archived('c005')});
const settings = patch => worker.evaluate(p => chrome.storage.local.set({'rt-settings-v1': p}), patch);

let pages = {};
await context.route(/^https?:\/\/(?!127\.0\.0\.1)/, route => {
  const url = new URL(route.request().url());
  const art = S.picture(url.href);
  if (art) return route.fulfill({contentType: 'image/svg+xml', body: art, headers: {'access-control-allow-origin': '*'}});
  if (url.hostname === 'www.reddit.com' && url.pathname === '/api/me.json' && pages.me) return route.fulfill({contentType: 'application/json', body: JSON.stringify({data: {name: pages.me, modhash: 'madeupmodhash0000'}})});
  // The bulk delete dialog reads your profile lists with fetch, so a page answers those requests too.
  if (url.hostname === 'www.reddit.com' && pages[url.pathname] && (route.request().resourceType() === 'document' || pages.me)) return route.fulfill({contentType: 'text/html; charset=utf-8', body: pages[url.pathname]});
  if (url.hostname === 'www.reddit.com' && route.request().method() !== 'GET') return route.fulfill({status: 403, body: ''});
  return route.fulfill({status: 404, body: ''});
});
await context.addInitScript(() => { const s = document.createElement('style'); s.textContent = '*{caret-color:transparent!important}::-webkit-scrollbar{width:0!important;height:0!important}'; document.addEventListener('DOMContentLoaded', () => (document.head || document.documentElement).append(s)); });
const page = context.pages()[0] || await context.newPage();
page.on('pageerror', e => console.error('pageerror', e.message));
const shot = (name, options = {}) => page.screenshot({path: path.join(OUT, name + '.png'), animations: 'disabled', ...options});
// More "coffee" messages in the served copy of the demo, so the results list is full.
await context.route('**/demo/fixture.js', route => route.fulfill({contentType: 'application/javascript', body: fs.readFileSync(path.join(S.ROOT, 'demo/fixture.js'), 'utf8')
  .replace("messages:[['jules_designs','The new mockups look great.']", "messages:[['jules_designs','Coffee and a quick mockup review on Friday?'],['jules_designs','The new mockups look great.']")
  .replace("messages:[['sam_on_the_trail','Did you see the route I sent?']", "messages:[['You','I’ll bring the coffee thermos for the summit.'],['sam_on_the_trail','Did you see the route I sent?']")
  .replace("messages:[['alex_in_space','That was a great recommendation.']", "messages:[['alex_in_space','Try the cold brew at the coffee cart on 5th.'],['alex_in_space','That was a great recommendation.']")
  // The first message of the first chat is from 2021, so the results reach back years.
  .replace("[['You', `An archive message from the beginning of the conversation.`], ...c.messages]", "[['You', c === all[0] ? 'Our first coffee meetup! Same place next month?' : `An archive message from the beginning of the conversation.`], ...c.messages]")
  .replace('origin_server_ts: 1791432000000 + i * 60000', 'origin_server_ts: i ? 1791432000000 + i * 60000 : 1615900000000')}));
const themes = [['light', false], ['dark', true]];

if (wants('chat')) for (const [theme, dark] of themes) {
  await page.setViewportSize({width: 1080, height: 640});
  await page.goto(`http://127.0.0.1:${PORT}/demo/${dark ? '?dark' : ''}`, {waitUntil: 'load'}); await wait(1800);
  await page.addStyleTag({content: '.demo-controls{display:none!important}'});
  const input = page.getByPlaceholder('Search chats').first();
  await input.click(); await wait(300); await input.pressSequentially('coffee', {delay: 60}); await wait(1500);
  await page.getByRole('tab', {name: /Messages/}).first().click(); await wait(2500);
  await page.mouse.move(700, 660); await wait(300);
  await shot('chat-' + theme);
  // For the store: a shorter window with the results scrolled to the end, where the 2021 message shows.
  await page.setViewportSize({width: 1080, height: 500}); await wait(500);
  await page.mouse.move(150, 330); await page.mouse.wheel(0, 1500); await wait(1200); await page.mouse.move(700, 495); await wait(300);
  await shot('chat-history-' + theme);
}
if (wants('feed')) for (const [theme, dark] of themes) {
  await settings({feedControls: true}); pages = {'/r/TinyLandscapes/': S.feedPage({dark})};
  await page.setViewportSize({width: 900, height: 760});
  await page.goto('https://www.reddit.com/r/TinyLandscapes/', {waitUntil: 'load'}); await wait(2500);
  await page.locator('[data-rt-community-options]').first().click(); await wait(900);
  await page.mouse.move(880, 750); await wait(200); await shot('feed-menu-' + theme);
  await page.locator('[aria-label="Post type"]').first().click(); await wait(700);
  await page.mouse.move(880, 750); await wait(200); await shot('feed-' + theme);
}
if (wants('thread')) for (const [theme, dark] of themes) {
  const on = {commentThreadlines: 'classic', commentJump: 'pro', backToTop: true, postDiscovery: true, archiveDiscovery: true, restoreDeletedContent: true};
  pages = {'/r/TinyLandscapes/comments/abc12/fog/': S.threadPage({dark})};
  await page.setViewportSize({width: 900, height: 820});
  // "archive-off" and "archive-on" differ in the archive setting only.
  for (const [name, set] of [['thread', on], ['archive-off', {...on, commentJump: 'off', backToTop: false, archiveDiscovery: false}], ['archive-on', {...on, commentJump: 'off', backToTop: false}]]) {
    await settings(set);
    await page.goto('https://www.reddit.com/r/TinyLandscapes/comments/abc12/fog/', {waitUntil: 'load'}); await wait(4500);
    if (name === 'thread') { await shot('thread-' + theme); continue; }
    await page.setViewportSize({width: 900, height: 1100}); await wait(400);
    const box = await page.locator('shreddit-comment[is-comment-deleted]').boundingBox();
    await shot(name + '-' + theme, {clip: {x: box.x - 16, y: box.y - 2, width: 560, height: 330}});
    await page.setViewportSize({width: 900, height: 820});
  }
}
if (wants('visual')) for (const [theme, dark] of themes) {
  await settings({visualSearch: true}); pages = {'/search/': S.searchPage({dark})};
  await page.setViewportSize({width: 1160, height: 820});
  await page.goto('https://www.reddit.com/search/?q=misty+mountain+lake&type=media&rt_visual=1', {waitUntil: 'load'}); await wait(4500);
  await page.mouse.move(1150, 810); await wait(300); await shot('visual-' + theme);
}
if (wants('mutes')) for (const [theme, dark] of themes) {
  const rule = (id, kind, pattern, extra = {}) => ({id, kind, pattern, matchMode: 'word', caseSensitive: false, unless: '', targets: ['title', 'body', 'comment'], scope: 'everywhere', subreddits: [], enabled: true, expiresAt: 0, createdAt: 1796000000000, ...extra});
  await worker.evaluate(store => chrome.storage.local.set({'rt-mute-rules-v1': store}), {schema: 1, allowlistSubreddits: [], rules: [
    rule('m1', 'keyword', 'spoilers', {unless: 'tagged'}), rule('m2', 'keyword', 'crypto giveaway', {matchMode: 'contains'}),
    rule('m3', 'user', 'loud_reposter'), rule('m4', 'subreddit', 'popculturechat'), rule('m5', 'keyword', 'election', {expiresAt: 1797900000000}),
    rule('m6', 'domain', 'clickbait.example'), rule('m7', 'flair', 'Meme', {scope: 'onlyOn', subreddits: ['TinyLandscapes']})]});
  await settings({feedControls: true, contentMuting: true, muteSelection: true}); pages = {'/r/TinyLandscapes/': S.feedPage({dark})};
  await page.setViewportSize({width: 1100, height: 860});
  await page.goto('https://www.reddit.com/r/TinyLandscapes/#rt-mutes', {waitUntil: 'load'}); await wait(3500);
  await page.mouse.move(1090, 850); await wait(300); await shot('mutes-' + theme);
}
if (wants('redact')) for (const [theme, dark] of themes) {
  const me = S.PROFILE, html = S.profilePage({dark});
  pages = {me, [`/user/${me}/`]: html, [`/user/${me}/comments/`]: html, [`/user/${me}/submitted/`]: html};
  await page.setViewportSize({width: 1100, height: 860});
  await page.goto(`https://www.reddit.com/user/${me}/#rt-redact`, {waitUntil: 'load'}); await wait(3000);
  await page.mouse.move(1090, 850); await wait(300); await shot('redact-filters-' + theme);
  await page.evaluate(() => {
    const set = (name, value) => { const i = document.querySelector(`[data-rt-redact] input[name="${name}"]`); i.value = value; i.dispatchEvent(new Event('input', {bubbles: true})); i.dispatchEvent(new Event('change', {bubbles: true})); };
    set('olderThanDays', '365'); set('keepScoreAtLeast', '50');
    [...document.querySelectorAll('[data-rt-redact] button')].find(b => b.textContent.trim() === 'Find matching items').click();
  });
  await wait(3500);
  await page.mouse.move(1090, 850); await wait(300); await shot('redact-' + theme);
  // The last step, with the confirmation typed. It is never run, and every write would get a 403 here anyway.
  await page.evaluate(() => [...document.querySelectorAll('[data-rt-redact] button')].find(b => /^Review \d+ selected/.test(b.textContent.trim())).click());
  await wait(1200);
  await page.evaluate(() => {
    const input = [...document.querySelectorAll('[data-rt-redact] input')].find(i => /^(?:delete|overwrite) \d+$/.test(i.placeholder));
    input.value = input.placeholder; input.dispatchEvent(new Event('input', {bubbles: true})); input.blur();
  });
  await wait(600); await page.mouse.move(1090, 850); await wait(300); await shot('redact-confirm-' + theme);
}
if (wants('reverse')) for (const [theme, dark] of themes) {
  await settings({reverseImageSearch: true, reverseSaucenao: true, reverseCopyseeker: true}); pages = {'/r/WhoMadeThisArt/': S.artFeed({dark})};
  await page.setViewportSize({width: 900, height: 760});
  await page.goto('https://www.reddit.com/r/WhoMadeThisArt/', {waitUntil: 'load'}); await wait(3000);
  // Hover the picture so its lens button shows, then click the lens like a person would; the menu opens under it.
  await page.evaluate(() => { document.querySelector('shreddit-post').scrollIntoView({block: 'start'}); scrollBy(0, -16); });
  const media = await page.locator('shreddit-post [slot="post-media-container"]').first().boundingBox();
  await page.mouse.move(media.x + media.width * 0.4, media.y + media.height * 0.4); await wait(600);
  const lens = await page.locator('[data-rt-ui="reverse-lens"]').first().boundingBox();
  await page.mouse.click(lens.x + lens.width / 2, lens.y + lens.height / 2); await wait(900);
  await shot('reverse-' + theme);
}
if (wants('newcomments')) for (const [theme, dark] of themes) {
  // Visit the thread once, then come back after three replies were written.
  await settings({unreadComments: true, commentThreadlines: 'classic', commentJump: 'pro'});
  const url = 'https://www.reddit.com/r/TinyLandscapes/comments/abc12/fog/', now = Date.now() - 3600e3;
  pages = {'/r/TinyLandscapes/comments/abc12/fog/': S.threadPage({dark, now})};
  await page.setViewportSize({width: 900, height: 820});
  await page.goto(url, {waitUntil: 'load'}); await wait(4000);
  await page.goto(`http://127.0.0.1:${PORT}/`, {waitUntil: 'load'}); await wait(1500);
  // Move the saved visit two hours back, so the replies (an hour old) came after it.
  await worker.evaluate(() => new Promise((resolve, reject) => {
    const open = indexedDB.open('rt-thread-visits');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction('visits', 'readwrite'), shift = v => typeof v === 'number' && v > 1.7e12 ? v - 7200e3 : Array.isArray(v) ? v.map(shift) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, shift(x)])) : v;
      tx.objectStore('visits').openCursor().onsuccess = e => { const c = e.target.result; if (c) { c.update(shift(c.value)); c.continue(); } };
      tx.oncomplete = () => { open.result.close(); resolve(); };
    };
  }));
  pages = {'/r/TinyLandscapes/comments/abc12/fog/': S.threadPage({dark, now, fresh: Date.now() - 3600e3})};
  await wait(1500);
  // A shorter window, scrolled a little, so the new replies and the jump buttons fit in one picture.
  await page.setViewportSize({width: 900, height: 600});
  await page.goto(url, {waitUntil: 'load'}); await wait(4500);
  await page.evaluate(() => scrollBy(0, 100)); await wait(800);
  await page.mouse.move(890, 590); await wait(300); await shot('thread-new-' + theme);
}
if (wants('popup')) {
  await settings({archiveDiscovery: false});
  const popup = await context.newPage();
  popup.on('pageerror', e => console.error('popup', e.message));
  await popup.addInitScript(() => {
    const real = chrome.runtime.sendMessage.bind(chrome.runtime), owner = n => `@t2_example${n}:reddit.com`;
    chrome.runtime.sendMessage = async (m, ...rest) => {
      if (m?.scope === 'rt-accounts' && m.action === 'list') return {ok: true, accounts: [{owner: owner(1), username: 'sunny_otter', current: true}, {owner: owner(2), username: 'paper_fox'}, {owner: owner(3), username: 'night_owl_42'}]};
      if (m?.scope === 'rcs-messages' && m.action === 'stats') return {ok: true, stats: {messages: 21873, rooms: 184, approxBytes: 6120000}, list: [{owner: owner(1), name: 'sunny_otter', stats: {messages: 18420, rooms: 131, approxBytes: 5100000}}, {owner: owner(2), name: 'paper_fox', stats: {messages: 2961, rooms: 40, approxBytes: 860000}}, {owner: owner(3), name: 'night_owl_42', stats: {messages: 492, rooms: 13, approxBytes: 160000}}]};
      return real(m, ...rest);
    };
  });
  await popup.setViewportSize({width: 384, height: 600});
  for (const [theme] of themes) {
    await popup.emulateMedia({colorScheme: theme});
    const plain = () => popup.addStyleTag({content: '#version{visibility:hidden}'});
    const pop = async name => { await popup.mouse.move(380, 598); await wait(300); await popup.screenshot({path: path.join(OUT, `${name}-${theme}.png`), animations: 'disabled'}); };
    await popup.goto(`chrome-extension://${id}/popup.html`, {waitUntil: 'load'}); await plain(); await wait(1500);
    await popup.click('#tab-home'); await wait(700); await pop('popup-home');
    await popup.click('#tab-data'); await wait(800);
    await popup.evaluate(() => { let sc = document.getElementById('message-accounts'); while (sc && !(sc.scrollHeight > sc.clientHeight + 20 && getComputedStyle(sc).overflowY !== 'visible')) sc = sc.parentElement; if (sc) sc.scrollTop = document.getElementById('message-stats').getBoundingClientRect().top - sc.getBoundingClientRect().top - 60; });
    await wait(300); await pop('popup-data');
    await popup.click('#tab-settings'); await wait(700);
    await popup.evaluate(() => { const card = document.getElementById('videos-card'); let sc = card.parentElement; while (sc && !(sc.scrollHeight > sc.clientHeight + 20 && getComputedStyle(sc).overflowY !== 'visible')) sc = sc.parentElement; if (sc) sc.scrollTop = card.getBoundingClientRect().top - sc.getBoundingClientRect().top + sc.scrollTop - 4; });
    await wait(400); await popup.click('#video-start'); await wait(500);
    await popup.evaluate(() => [...document.querySelectorAll('#video-start-menu [role^="menuitem"], #video-start-menu button')].find(x => /press Play/.test(x.textContent)).click()); await wait(600);
    await popup.click('#video-start'); await wait(500);
    // The open menu covers the rows under it, so those rows are hidden rather than shown cut in half; the pointer rests on the no-autoplay choice.
    await popup.evaluate(() => { const row = document.getElementById('video-start').closest('.setting-row'); let n = row.nextElementSibling; while (n) { if (n.id !== 'video-start-menu') n.style.visibility = 'hidden'; n = n.nextElementSibling; } });
    const item = await popup.evaluate(() => { const b = [...document.querySelectorAll('#video-start-menu [role="menuitemradio"], #video-start-menu [role="menuitem"], #video-start-menu button')].find(x => /press Play/.test(x.textContent)).getBoundingClientRect(); return {x: b.x + 60, y: b.y + b.height / 2}; });
    await popup.mouse.move(item.x, item.y); await wait(300); await popup.screenshot({path: path.join(OUT, `popup-videos-${theme}.png`), animations: 'disabled'});
  }
  await popup.close();
}
await context.close();
process.exit(0);
