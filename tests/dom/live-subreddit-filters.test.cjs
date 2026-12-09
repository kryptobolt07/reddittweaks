const { importSource } = require('../helpers/import-source.cjs');
const { bundleInputs } = require('../helpers/bundle-inputs.cjs');
const { withRuntime } = require('../helpers/runtime.cjs');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { JSDOM } = require('jsdom');
const { installClock } = require('../helpers/clock.cjs');
const read = (name) => fs.readFileSync('extension/' + name, 'utf8');
const flush = () => new Promise((resolve) => setImmediate(resolve));
const stop = 'data-rt-community-filtered';
const card = (type, flair = '') =>
  '<article><shreddit-post post-type="' +
  type +
  '"><span slot="post-flair">' +
  flair +
  '</span></shreddit-post></article><hr>';
const feed = () =>
  '<main><div><shreddit-sort-dropdown></shreddit-sort-dropdown></div><shreddit-feed reload-url="/svc/shreddit/community-more-posts/hot/?name=Example">' +
  card('video', 'News') +
  card('text', 'Q&A') +
  '<faceplate-partial slot="load-after"></faceplate-partial></shreddit-feed></main>';
function setup(t, path = '/r/Example/', markup = feed(), virtual = false) {
  const { window: W } = new JSDOM('<body>' + markup + '</body>', {
    url: 'https://www.reddit.com' + path,
    runScripts: 'outside-only'
  });
  const clock = virtual ? installClock(t, W) : null; // the tail reveal runs on virtual time
  for (const name of ['post-model.js', 'feed-filters.js', 'feed-sheet.js', 'live-subreddit-filters.js'])
    W.eval(withRuntime(read(name)));
  const targets = [],
    api = W.RTLiveSubredditFilters;
  const controller = new api.Controller({ navigate: (url) => targets.push(String(url)) });
  t.after(() => {
    controller.destroy();
    W.close();
  });
  return { W, D: W.document, api, controller, targets, clock };
}
test('an append-only native page evaluates its new cards without querying the previous feed', async (t) => {
  const { D, controller } = setup(t, '/r/Example/?rt_type=video');
  await flush();
  const feed = D.querySelector('shreddit-feed');
  const cards = feed.querySelectorAll('article');
  const read = feed.querySelectorAll.bind(feed);
  let fullCardScans = 0;
  feed.querySelectorAll = (selector) => {
    if (selector === 'shreddit-post') fullCardScans++;
    return read(selector);
  };
  const batch = D.createElement('faceplate-batch');
  batch.innerHTML =
    card('text', 'New text') +
    card('video', 'New video') +
    '<faceplate-partial slot="load-after"></faceplate-partial>';
  feed.querySelector('faceplate-partial').replaceWith(batch);
  await flush();
  const [text, video] = batch.querySelectorAll('article');
  assert.equal(text.hasAttribute(stop), true);
  assert.equal(text.nextElementSibling.hasAttribute(stop), true);
  assert.equal(video.hasAttribute(stop), false);
  assert.equal(feed.querySelector('article'), cards[0]);
  assert.equal(controller.feedCounts.evaluatedPosts, 4);
  assert.equal(controller.feedCounts.matching, 2);
  assert.equal(fullCardScans, 0);
});
test('replaced and returning native batches update only their own counts and marks', async (t) => {
  const { W, D, controller } = setup(t, '/r/Example/?rt_type=video');
  const feed = D.querySelector('shreddit-feed');
  const pager = feed.querySelector('faceplate-partial');
  const earlier = feed.querySelector('article');
  const old = D.createElement('faceplate-batch');
  old.innerHTML = card('video') + card('video') + card('text');
  feed.insertBefore(old, pager);
  await flush();
  const refresh = controller.refresh.bind(controller);
  let refreshes = 0;
  controller.refresh = () => {
    refreshes++;
    refresh();
  };
  const replacement = D.createElement('faceplate-batch');
  replacement.innerHTML = card('text') + card('image');

  old.replaceWith(replacement);
  await flush();
  assert.equal(controller.feedCounts.evaluatedPosts, 4);
  assert.equal(controller.feedCounts.matching, 1);
  assert.equal(replacement.querySelectorAll('article[' + stop + '] + hr[' + stop + ']').length, 2);
  assert.equal(old.querySelectorAll('article[' + stop + ']').length, 1);
  assert.ok(controller.hidden instanceof W.RTPostModel.WeakElementSet);
  assert.ok(controller.detachedHidden instanceof W.RTPostModel.WeakElementSet);
  assert.equal(feed.querySelector('article'), earlier);
  assert.equal(feed.querySelector('faceplate-partial'), pager);

  feed.insertBefore(old, replacement);
  await flush();
  assert.equal(controller.feedCounts.evaluatedPosts, 7);
  assert.equal(controller.feedCounts.matching, 3);
  assert.equal(old.querySelectorAll('article[' + stop + '] + hr[' + stop + ']').length, 1);
  assert.equal(refreshes, 0);
});
test('live post-type and flair changes recheck the owning post and reveal its separator', async (t) => {
  const { D, controller } = setup(t, customPath + '?rt_type=video&f=flair_name%3A%22News%22', customFeed());
  await flush();
  const [first, second] = D.querySelectorAll('article');
  assert.equal(controller.feedCounts.matching, 1);
  const refresh = controller.refresh.bind(controller);
  let refreshes = 0;
  controller.refresh = () => {
    refreshes++;
    refresh();
  };

  second.querySelector('shreddit-post').setAttribute('post-type', 'video');
  await flush();
  assert.equal(second.hasAttribute(stop), true, 'the post still has the wrong flair');
  second.querySelector('[slot="post-flair"]').firstChild.data = 'News';
  first.querySelector('shreddit-post').setAttribute('post-type', 'text');
  await flush();
  assert.equal(controller.feedCounts.evaluatedPosts, 2);
  assert.equal(controller.feedCounts.matching, 1);
  assert.equal(first.hasAttribute(stop), true);
  assert.equal(first.nextElementSibling.hasAttribute(stop), true);
  assert.equal(second.hasAttribute(stop), false);
  assert.equal(second.nextElementSibling.hasAttribute(stop), false);
  assert.equal(refreshes, 0);
});
test('only supported live feed and search routes qualify', async () => {
  const { route } = await importSource('src/feeds/feed-routes.ts');
  const base = 'https://www.reddit.com';
  for (const path of [
    '/r/all/search/',
    '/r/popular/search/',
    '/search/',
    '/r/Example/comments/id/title/',
    '/user/Example/',
    '/r/Example/wiki/'
  ])
    assert.equal(route(new URL(path, base)), null, path);
  for (const [path, surface, sort] of [
    ['/', 'home', ''],
    ['/best/', 'home', 'best'],
    ['/hot/', 'home', 'hot'],
    ['/new/', 'home', 'new'],
    ['/top/', 'home', 'top'],
    ['/rising/', 'home', 'rising'],
    ['/r/popular/', 'popular', ''],
    ['/r/popular/top/', 'popular', 'top'],
    ['/r/all/', 'all', ''],
    ['/r/all/new/', 'all', 'new']
  ]) {
    const parsed = route(new URL(path, base));
    assert.deepEqual({ ...parsed }, { surface, global: true, name: surface, sort, kind: 'feed' }, path);
  }
  const subFeed = route(new URL('/r/Example/top/', base));
  assert.equal(subFeed.kind, 'feed');
  assert.equal(Boolean(subFeed.global), false);
  const subSearch = route(new URL('/r/Example/search/', base));
  assert.equal(subSearch.kind, 'search');
  assert.equal(Boolean(subSearch.global), false);
});

const customPath = '/user/Curator/m/MyFeed/';
const customFeed = () =>
  feed()
    .replace(
      '/svc/shreddit/community-more-posts/hot/?name=Example',
      '/svc/shreddit/feeds/custom-feed?curator=Curator&amp;feedName=MyFeed&amp;sort=HOT'
    )
    .replace(
      '<div><shreddit-sort-dropdown></shreddit-sort-dropdown></div>',
      '<div class="flex items-center"><shreddit-sort-dropdown sort-event="feed-sort-change"><span slot="selected-item">Hot</span><a href="' +
        customPath +
        'hot/">Hot</a><a href="' +
        customPath +
        'top/">Top</a><a href="/user/Other/m/MyFeed/new/">From the wrong feed</a></shreddit-sort-dropdown></div>'
    );
test('a custom feed uses the same sort and post options scoped to the owner and feed name', (t) => {
  const { D, W, targets, api } = setup(t, customPath + '?rt_type=video', customFeed());
  assert.equal(api.route(new W.URL('/user/Curator/m/', W.location)), null);
  assert.equal(D.querySelectorAll('article[' + stop + ']').length, 1);
  D.querySelector('[data-rt-community-options]').click();
  D.querySelector('[aria-label="Sort"]').click();
  const menu = D.querySelector('.rt-community-feed-menu');
  assert.equal(menu.querySelector('[aria-label="From the wrong feed"]'), null);
  menu.querySelector('[aria-label="Top"]').click();
  assert.equal(targets.length, 0);
  menu.querySelector('[aria-label="Today"]').click();
  const url = new URL(targets[0]);
  assert.equal(url.pathname, customPath + 'top/');
  assert.equal(url.searchParams.get('t'), 'day');
  assert.equal(url.searchParams.get('rt_type'), 'video');
});
test('custom feed filters stay out of the mobile Feed and About tab rail', (t) => {
  const markup = customFeed().replace(
    '<div class="flex items-center">',
    '<div class="flex items-center" id="native-tabs"><a>Feed</a><a>About</a>'
  );
  const { D, W, controller } = setup(t, customPath + '?rt_type=video,image', markup);
  W.matchMedia = () => ({ matches: true });
  controller.refresh();
  const rail = D.querySelector('#native-tabs'),
    bar = D.querySelector('.rt-community-controls'),
    chips = bar.querySelector('.rt-community-chips');
  assert.equal(rail.contains(bar), false);
  assert.equal(bar.nextElementSibling, D.querySelector('shreddit-feed'));
  assert.equal(chips.hasAttribute('data-rt-rail'), false);
  assert.equal(chips.hidden, false);
  W.matchMedia = () => ({ matches: false });
  controller.refresh();
  assert.equal(bar.parentElement, rail, 'desktop keeps the inline controls');
});
test('empty Enter opens the native custom-feed search and carries its active filters', (t) => {
  const { D, W, targets } = setup(t, customPath + '?rt_nsfw=1', customFeed());
  const host = D.createElement('reddit-search-large');
  host.setAttribute('scope', JSON.stringify({ type: 'custom_feed', path: customPath }));
  D.body.prepend(host);
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = '<form><input name="q"><span class="scoped-search-pill"></span></form>';
  const input = root.querySelector('input');
  const enter = () =>
    input.dispatchEvent(
      new W.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, composed: true, cancelable: true })
    );
  input.value = 'ordinary query';
  assert.equal(enter(), true);
  assert.equal(targets.length, 0);
  input.value = '';
  assert.equal(enter(), false);
  const url = new URL(targets[0]);
  assert.equal(url.pathname, customPath + 'search/');
  assert.equal(url.searchParams.get('q'), 'nsfw:yes');
});
test('custom-feed Flair filters its native cards and stays applied when they are displayed in search', (t) => {
  const { D, W, targets } = setup(t, customPath, customFeed());
  D.querySelector('[data-rt-community-options]').click();
  D.querySelector('[aria-label="Flair"]').click();
  D.querySelector('[data-rt-flair-row="News"]').click();
  assert.equal(targets.length, 0, 'custom feed flair applies to the existing native feed');
  assert.equal(new URL(W.location).searchParams.get('f'), 'flair_name:"News"');
  assert.equal(D.querySelectorAll('article[' + stop + ']').length, 1);
});
test('custom-feed search exposes the native result filters and clears only the selected flair', (t) => {
  const { D, targets } = setup(
    t,
    customPath + 'search/?q=flair%3A%22News%22&type=posts&sort=new&t=week',
    searchPage
  );
  assert.ok(D.querySelector('[data-rt-community-search="flair"]'));
  assert.ok(D.querySelector('[data-rt-community-search="date"]'));
  D.querySelector('[data-rt-chip-remove="flair"]').click();
  const url = new URL(targets[0]);
  assert.equal(url.pathname, customPath + 'search/');
  assert.equal(url.searchParams.get('q'), '');
  assert.equal(url.searchParams.get('type'), 'posts');
  assert.equal(url.searchParams.get('t'), 'week');
});

const filteredFeedPath = '/r/Example/?rt_type=video';
const filteredPostPath = '/r/Example/comments/circus/circus_champion_tricks/';
const arriving = 'data-rt-community-restoring';
function navigationFixture(t) {
  const markup = feed().replace(
    '<shreddit-post post-type="video">',
    '<shreddit-post id="t3_circus" view-context="SubredditFeed" post-type="video"><a slot="title" href="' +
      filteredPostPath +
      '">Circus champion tricks</a>'
  );
  const f = setup(t, filteredFeedPath, markup),
    { W, D } = f;
  let y = 850,
    top = 980;
  const frames = [];
  Object.defineProperty(W, 'scrollY', { get: () => y });
  W.scrollBy = ({ top: delta }) => {
    y += delta;
  };
  W.scrollTo = ({ top: target }) => {
    y = target;
  };
  W.requestAnimationFrame = (run) => frames.push(run);
  W.cancelAnimationFrame = () => {};
  const original = D.querySelector('shreddit-feed'),
    article = D.querySelector('#t3_circus').closest('article');
  const measure = (node) => {
    node.getBoundingClientRect = () => ({ top: top - y, height: 540 });
  };
  measure(article);
  return {
    ...f,
    article,
    original,
    measure,
    frames,
    setLayout: (value, now) => {
      top = value;
      y = now;
    },
    route(path, { back = false } = {}) {
      W.history.pushState({}, '', path);
      (back ? W : D).dispatchEvent(new W.Event(back ? 'popstate' : 'reddit:route'));
    }
  };
}

test('opening a filtered post keeps the filtered feed on screen, and Back restores the clicked card offset', async (t) => {
  const p = navigationFixture(t),
    { D, W, original, article } = p;
  const hidden = original.querySelector('article[' + stop + ']');
  const title = article.querySelector('a');
  title.addEventListener('click', (event) => event.preventDefault());
  title.click();
  p.route(filteredPostPath);
  await flush();
  const css = D.createElement('style');
  css.textContent = read('post-discovery.css')
    .match(/^\[data-rt-community-[^{]+\{[^}]+\}/gm)
    .join('\n');
  D.head.append(css);
  assert.notEqual(W.getComputedStyle(original).visibility, 'hidden', 'no blank page while the post loads');
  assert.notEqual(W.getComputedStyle(original).opacity, '0');
  assert.equal(
    D.querySelector('[data-rt-ui="community-filters"]')?.isConnected,
    true,
    'Sort & filter stays with it'
  );
  assert.equal(hidden.hasAttribute(stop), true, 'hidden posts never become visible in the outgoing feed');
  const detail = D.createElement('shreddit-post');
  detail.setAttribute('view-context', 'CommentsPage');
  original.replaceWith(detail);
  await flush();
  p.setLayout(1210, 50);
  p.route(filteredFeedPath, { back: true });
  detail.replaceWith(original);
  await flush();
  assert.equal(
    article.getBoundingClientRect().top,
    130,
    'use the saved viewport offset after layout changes'
  );
  assert.equal(hidden.hasAttribute(stop), true);
  for (let count = 0; count < 4 && p.frames.length; count++) p.frames.shift()();
  assert.equal(original.hasAttribute(arriving), false);
});

test('leaving a filtered feed for Visual search keeps the card at the top of the view, and Back puts it there again', async (t) => {
  const p = navigationFixture(t),
    { D, W, article } = p;
  W.innerHeight = 900;
  // The card sits 130 px from the top of the view as Visual search opens.
  D.dispatchEvent(
    new W.CustomEvent('rt-leaving-page', {
      detail: { href: 'https://www.reddit.com/search/?type=media&rt_visual=1' }
    })
  );
  p.route('/search/?type=media&rt_visual=1');
  await flush();
  // Back: Reddit's restored scroll no longer matches the filtered layout.
  p.setLayout(1210, 50);
  p.route(filteredFeedPath, { back: true });
  await flush();
  for (let count = 0; count < 6 && p.frames.length; count++) p.frames.shift()();
  assert.equal(article.getBoundingClientRect().top, 130, 'the card is back at its offset');
});
test('a video or YouTube player moving into the post keeps the filtered feed on screen behind it', async (t) => {
  const p = navigationFixture(t),
    { D, original, article } = p;
  const hidden = original.querySelector('article[' + stop + ']');
  const title = article.querySelector('a');
  title.addEventListener('click', (event) => event.preventDefault());
  D.documentElement.setAttribute('data-rt-media-moving', '');
  title.click();
  p.route(filteredPostPath);
  await flush();
  assert.equal(original.isConnected, true, 'no blank page behind the moving video');
  assert.equal(hidden.hasAttribute(stop), true, 'the feed stays filtered');
});
test('an in-place post swap releases the outgoing hold and input cancels Back correction', async (t) => {
  const p = navigationFixture(t),
    { D, W, original, article } = p;
  const title = article.querySelector('a');
  title.addEventListener('click', (event) => event.preventDefault());
  title.click();
  p.route(filteredPostPath);
  await flush();
  const oldNodes = [...original.childNodes];
  original.innerHTML = '<shreddit-post id="t3_circus" view-context="CommentsPage"></shreddit-post>';
  await flush();
  assert.equal(p.controller.departure, null, 'the incoming detail can paint inside a reused container');
  original.replaceChildren(...oldNodes);
  p.setLayout(1210, 0);
  p.route(filteredFeedPath, { back: true });
  await flush();
  assert.equal(original.hasAttribute(arriving), true);
  W.dispatchEvent(new W.Event('wheel'));
  assert.equal(original.hasAttribute(arriving), false);
  p.setLayout(1350, 200);
  for (let count = 0; count < 4 && p.frames.length; count++) p.frames.shift()();
  assert.equal(W.scrollY, 200, 'the reader owns scrolling again');
});
test('type filtering hides complete article/separator pairs and leaves native paging live', async (t) => {
  const { W, D, controller } = setup(t, '/r/Example/?rt_type=video');
  assert.equal(D.querySelectorAll('article[' + stop + ']').length, 1);
  assert.equal(
    D.querySelector('shreddit-post[post-type=text]').parentElement.nextElementSibling.hasAttribute(stop),
    true
  );
  const pager = D.querySelector('[slot=load-after]');
  assert.equal(pager.hasAttribute(stop), false);
  pager.insertAdjacentHTML(
    'beforebegin',
    '<faceplate-batch>' + card('image') + card('video') + '</faceplate-batch>'
  );
  await flush();
  assert.equal(
    D.querySelector('faceplate-batch shreddit-post[post-type=image]').parentElement.hasAttribute(stop),
    true
  );
  assert.equal(
    D.querySelector('faceplate-batch shreddit-post[post-type=video]').parentElement.hasAttribute(stop),
    false
  );
  controller.applyTypes([]);
  assert.equal(D.querySelectorAll('[' + stop + ']').length, 0);
  assert.equal(W.location.search, '');
});
test('a Videos filter keeps external video links and removes promoted units', async (t) => {
  const external =
    '<article><shreddit-post post-type="link" domain="youtube.com" content-href="https://youtube.com/shorts/abc"></shreddit-post></article><hr>';
  const ad = '<article><shreddit-ad-post></shreddit-ad-post></article><hr>';
  const markup =
    '<main><shreddit-feed>' +
    external +
    card('text') +
    ad +
    '<faceplate-partial slot="load-after"></faceplate-partial></shreddit-feed></main>';
  const { D } = setup(t, '/r/Example/?rt_type=video', markup);
  const [youtube, , promoted] = D.querySelectorAll('article');
  assert.equal(youtube.hasAttribute(stop), false);
  assert.equal(D.querySelector('shreddit-post[post-type=text]').parentElement.hasAttribute(stop), true);
  assert.equal(promoted.hasAttribute(stop), true);
});
test('Back and DOM replacements read the URL and never leave duplicate controls or hidden cards after opt-out', async (t) => {
  const { W, D, controller } = setup(t, '/r/Example/?rt_type=video');
  D.querySelector('main').outerHTML = feed();
  await flush();
  assert.equal(D.querySelectorAll('[data-rt-ui=community-filters]').length, 1);
  assert.equal(D.querySelectorAll('article[' + stop + ']').length, 1);
  W.history.replaceState({}, '', '/r/Example/?rt_type=text');
  W.dispatchEvent(new W.PopStateEvent('popstate'));
  await flush();
  assert.equal(D.querySelector('shreddit-post[post-type=video]').parentElement.hasAttribute(stop), true);
  controller.setEnabled(false);
  assert.equal(D.querySelectorAll('[' + stop + '],[data-rt-ui=community-filters]').length, 0);
});
test('native flair feed and search destinations preserve independent filters and quote exact flair', async () => {
  const { searchUrl, withFlair } = await importSource('src/feeds/feed-url-filters.ts');
  const base = 'https://www.reddit.com';
  const feedUrl = withFlair(new URL('/r/Example/new/?rt_type=image&t=week', base), 'News & Q&A');
  assert.equal(feedUrl.pathname, '/r/Example/new/');
  assert.equal(feedUrl.searchParams.get('f'), 'flair_name:"News & Q&A"');
  assert.equal(feedUrl.searchParams.get('rt_type'), 'image');
  const search = searchUrl(new URL('/r/Example/?f=flair_name%3A%22News%22', base), 'Example');
  assert.equal(search.searchParams.get('q'), 'subreddit:Example flair:"News"');
  assert.equal(search.searchParams.get('type'), 'posts');
  assert.equal(search.searchParams.get('sort'), 'new');
  const typed = withFlair(
    new URL('/r/Example/search/?q=words+flair%3A%22News%22&t=week&sort=top&type=media', base),
    'Q&A'
  );
  assert.equal(typed.searchParams.get('q'), 'words flair:"Q&A"');
  assert.equal(typed.searchParams.get('t'), 'week');
  assert.equal(typed.searchParams.get('sort'), 'top');
  assert.equal(typed.searchParams.get('type'), 'media');
  assert.equal(withFlair(typed, '').searchParams.get('q'), 'words');
});
test('empty Enter opens scoped community search while typed, unscoped, and composing inputs retain native behavior', (t) => {
  const { W, D, targets } = setup(t);
  const host = D.createElement('reddit-search-large');
  host.setAttribute('scope', JSON.stringify({ type: 'community', name: 'Example', path: '/r/Example/' }));
  D.body.append(host);
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = '<form><input name="q"><span class="scoped-search-pill"></span></form>';
  const input = root.querySelector('input'),
    press = (options) =>
      input.dispatchEvent(
        new W.KeyboardEvent('keydown', {
          key: 'Enter',
          bubbles: true,
          composed: true,
          cancelable: true,
          ...options
        })
      );
  input.value = 'keywords';
  assert.equal(press(), true);
  input.value = '';
  assert.equal(press({ isComposing: true }), true);
  assert.equal(press(), false);
  assert.equal(new W.URL(targets[0]).searchParams.get('q'), 'subreddit:Example');
  root.querySelector('.scoped-search-pill').remove();
  assert.equal(press(), true);
  assert.equal(targets.length, 1);
});
const searchPage =
  '<main><div slot="filters"><div class="flex items-center"><search-sort-dropdown-menu></search-sort-dropdown-menu></div></div><div id="search-results-page-tabgroup"></div><div data-testid="search-sdui-post"></div></main>';
test('search filters join Reddit’s existing control row and date opens its own menu on both layouts', (t) => {
  for (const phone of [false, true]) {
    const { D, targets, W } = setup(
      t,
      '/r/Example/search/?q=subreddit%3AExample&type=posts&sort=new',
      searchPage
    );
    W.matchMedia = () => ({ matches: phone });
    const bar = D.querySelector('[data-rt-ui="community-filters"]');
    assert.equal(bar.parentElement, D.querySelector('search-sort-dropdown-menu').parentElement);
    assert.deepEqual(
      [...bar.querySelectorAll('button:not([hidden])')].map((e) => e.textContent),
      ['Date', 'Flair']
    );
    bar.querySelector('[data-rt-community-search="date"]').click();
    const menu = D.querySelector('[data-rt-ui="community-filter-menu"]');
    assert.equal(menu.classList.contains('rt-inline-sheet'), phone);
    assert.equal(menu.querySelector('[aria-checked=true]').textContent, 'All time');
    [...menu.querySelectorAll('[role=menuitemradio]')].find((e) => e.textContent === 'Past week').click();
    assert.equal(new W.URL(targets[0]).searchParams.get('t'), 'week');
  }
});
test('an empty media filter pauses repeated automatic continuations but can continue with Reddit’s loader', async (t) => {
  const { D } = setup(t, '/r/Example/?rt_type=poll');
  for (let i = 0; i < 2; i++) {
    D.querySelector('[slot=load-after]').outerHTML =
      '<faceplate-batch>' +
      card('text') +
      '</faceplate-batch><faceplate-partial slot="load-after" src="/next/' +
      i +
      '"></faceplate-partial>';
    await flush();
  }
  const pager = D.querySelector('[slot=load-after]');
  assert.equal(pager.hasAttribute('data-rt-community-paused'), true);
  D.querySelector('[data-rt-community-continue]').click();
  assert.equal(pager.hasAttribute('data-rt-community-paused'), false);
});
test('search date filters exclude older native cards even when Reddit ignores the period for New', (t) => {
  const recent = new Date(Date.now() - 15 * 60e3).toISOString(),
    old = new Date(Date.now() - 2 * 3600e3).toISOString();
  const results =
    '<main><div slot="filters"></div><div data-testid="search-sdui-post" id="recent"><faceplate-timeago ts="' +
    recent +
    '"></faceplate-timeago></div><div data-testid="search-sdui-post" id="old"><time datetime="' +
    old +
    '"></time></div><div data-testid="search-sdui-post" id="unknown"></div></main>';
  const { D } = setup(t, '/r/Example/search/?q=subreddit%3AExample&sort=new&t=hour', results);
  assert.equal(D.querySelector('#recent').hasAttribute(stop), false);
  assert.equal(D.querySelector('#old').hasAttribute(stop), true);
  assert.equal(D.querySelector('#unknown').hasAttribute(stop), true);
});
test('filtered search results stay filtered while a post opens from them', async (t) => {
  const now = Date.now(),
    iso = (ms) => new Date(now - ms).toISOString();
  const unit = (id, ms) =>
    '<div data-testid="search-sdui-post" id="' +
    id +
    '"><faceplate-timeago ts="' +
    iso(ms) +
    '"></faceplate-timeago></div>';
  const { D, W } = setup(
    t,
    '/r/Example/search/?q=fixture&sort=new&t=day',
    '<main><div id="results">' + unit('fresh', 3600e3) + unit('stale', 3 * 864e5) + '</div></main>'
  );
  const stale = D.querySelector('#stale');
  assert.equal(stale.hasAttribute(stop), true);
  W.history.pushState({}, '', '/r/Example/comments/circus/title/');
  D.dispatchEvent(new W.Event('reddit:route'));
  await flush();
  assert.equal(stale.hasAttribute(stop), true, 'no unfiltered flash in the outgoing results');
  D.querySelector('#results').replaceWith(D.createElement('div'));
  await flush();
  assert.equal(stale.hasAttribute(stop), false, 'released once Reddit has replaced them');
  assert.equal(D.querySelector('[data-rt-ui="community-filters"]'), null);
});
test('native search tabs and sorting keep the independent time filter and restore native links on opt-out', (t) => {
  const base = '/r/Example/search/?q=subreddit%3AExample';
  const result =
    '<main><div id="search-results-page-tabgroup"><a href="' +
    base +
    '&type=comments">Comments</a></div><search-sort-dropdown-menu><a href="' +
    base +
    '&type=posts&sort=top">Top</a></search-sort-dropdown-menu></main>';
  const { D, controller } = setup(t, base + '&type=posts&sort=new&t=week', result);
  const tab = D.querySelector('#search-results-page-tabgroup a'),
    sort = D.querySelector('search-sort-dropdown-menu a');
  assert.equal(new URL(tab.href).searchParams.get('sort'), 'new');
  assert.equal(new URL(tab.href).searchParams.get('t'), 'week');
  assert.equal(new URL(sort.href).searchParams.get('t'), 'week');
  assert.equal(new URL(sort.href).searchParams.get('sort'), 'top');
  controller.setEnabled(false);
  assert.equal(tab.getAttribute('href'), base + '&type=comments');
  assert.equal(sort.getAttribute('href'), base + '&type=posts&sort=top');
});
test('desktop community feed options uses current-value rows and drill-ins, rather than phone chips', (t) => {
  const { D } = setup(t, '/r/Example/?rt_type=video');
  assert.ok(D.querySelector('[data-rt-community-options] [icon-name="filter"]'));
  assert.ok(
    D.querySelector(
      '[data-rt-ui="community-filters"] .rt-filter-chip[data-rt-chip="type-video"] [icon-name="video"]'
    )
  );
  D.querySelector('[data-rt-community-options]').click();
  const menu = D.querySelector('[data-rt-feed-options]');
  const type = menu.querySelector('[aria-label="Post type"]');
  assert.equal(type.querySelector('[data-rt-menu-value]').textContent, 'Videos');
  assert.ok(type.querySelector('[icon-name="chevron-right"]'));
  assert.equal(menu.querySelector('.rt-fsheet-chip'), null);
  type.click();
  assert.ok(menu.querySelector('[data-rt-sub-back]'));
  assert.equal(menu.querySelector('[aria-label="Videos"]').getAttribute('aria-checked'), 'true');
  menu.querySelector('[aria-label="Images"]').click();
  assert.equal(menu.querySelector('[aria-label="Images"]').getAttribute('aria-checked'), 'true');
  menu.querySelector('[data-rt-sub-back]').click();
  assert.equal(menu.querySelector('[aria-label="Post type"] [data-rt-menu-value]').textContent, '2 types');
});
test('phone community feed options keeps the type choices on the Post type page', (t) => {
  const { D, W } = setup(t);
  W.matchMedia = () => ({ matches: true, addEventListener() {}, removeEventListener() {} });
  D.querySelector('[data-rt-community-options]').click();
  const rows = () => [...D.querySelectorAll('.rt-community-sheet .rt-fsheet-row')];
  assert.deepEqual(
    rows().map((row) => row.querySelector('.rt-fsheet-label').textContent),
    ['Post type', 'Flair'],
    'one row per option, values one level down'
  );
  assert.equal(rows()[0].querySelector('.rt-fsheet-sub').textContent, 'All types');
  assert.equal(D.querySelector('.rt-community-sheet [aria-pressed]'), null);
  rows()[0].click();
  assert.equal(D.querySelector('.rt-community-sheet .rt-fsheet-title').textContent, 'Post type');
  assert.ok(D.querySelector('.rt-community-sheet .rt-fsheet-row [icon-name="image"]'));
  assert.equal(
    D.querySelector('.rt-community-sheet .rt-fsheet-row [icon-name="show"]'),
    null,
    'All types carries no unrelated icon'
  );
  assert.equal(D.querySelector('[data-rt-feed-options]'), null);
});
const flairDirectory =
  '<aside><a href="/r/Example/?f=flair_name%3A%22News%22"><span class="bg-tone-4 text-global-white" style="background-color:#23507f"><span class="flair-content" aria-label="Flair: News"><img class="flair-image" alt="" src="https://emoji.redditmedia.com/sample/Example/sparkle">News</span></span></a><a href="/r/Other/?f=flair_name%3A%22Other%22"><span class="flair-content">Other</span></a></aside>';
test('desktop Flair uses the native community pill and a distinct tag icon', (t) => {
  const markup =
    feed().replace(
      '>News</span>',
      '><span style="background-color:#d05020"><span class="flair-content">News</span></span></span>'
    ) + flairDirectory;
  const { D, targets } = setup(t, '/r/Example/?rt_type=video', markup);
  D.querySelector('[data-rt-community-options]').click();
  const row = D.querySelector('[aria-label="Flair"]');
  assert.ok(row.querySelector('[icon-name="tag"]'));
  row.click();
  const option = D.querySelector('[data-rt-flair-row="News"]'),
    badge = option.querySelector('.flair-content');
  assert.equal(badge.parentElement.style.backgroundColor, 'rgb(35, 80, 127)');
  assert.ok(badge.parentElement.classList.contains('text-global-white'));
  assert.equal(badge.querySelector('img').src, 'https://emoji.redditmedia.com/sample/Example/sparkle');
  assert.equal(option.textContent.trim(), 'News');
  assert.equal(option.querySelector('a'), null);
  assert.equal(D.querySelector('[data-rt-flair-row="Other"]'), null);
  option.click();
  const url = new URL(targets.at(-1));
  assert.equal(url.searchParams.get('f'), 'flair_name:"News"');
  assert.equal(url.searchParams.get('rt_type'), 'video');
});
test('the phone Flair page and search reuse observed community styling across navigation', (t) => {
  const { D, W, controller } = setup(t, '/r/Example/', feed() + flairDirectory);
  W.matchMedia = () => ({ matches: true, addEventListener() {}, removeEventListener() {} });
  D.querySelector('[data-rt-community-options]').click();
  const row = [...D.querySelectorAll('.rt-fsheet-row')].find(
    (element) => element.querySelector('.rt-fsheet-label')?.textContent === 'Flair'
  );
  assert.ok(row.querySelector('[icon-name="tag"]'));
  row.click();
  assert.ok(D.querySelector('.rt-community-sheet [data-rt-flair-row="News"] .flair-content'));
  controller.destroy();
  D.querySelector('aside').remove();
  D.querySelector('main').outerHTML = searchPage;
  W.history.pushState({}, '', '/r/Example/search/?q=subreddit%3AExample');
  const search = new W.RTLiveSubredditFilters.Controller();
  try {
    D.querySelector('[data-rt-community-search="flair"]').click();
    assert.equal(
      D.querySelector('[data-rt-flair-row="News"] .flair-content').parentElement.style.backgroundColor,
      'rgb(35, 80, 127)'
    );
    assert.equal(
      D.querySelector('[data-rt-flair-row="Q&A"] .flair-content'),
      null,
      'plain cached labels remain usable'
    );
  } finally {
    search.destroy();
  }
});
test('Flair can narrow the feed to Reddit’s NSFW tag without removing the community flair or type', (t) => {
  const markup = feed()
    .replace('post-type="video"', 'post-type="video" nsfw')
    .replace(
      '</shreddit-feed>',
      card('video', 'SFW') +
        card('image', 'NSFW').replace('post-type="image"', 'post-type="image" nsfw') +
        '</shreddit-feed>'
    );
  const { D, W } = setup(t, '/r/Example/?f=flair_name%3A%22News%22&rt_type=video', markup);
  D.querySelector('[data-rt-community-options]').click();
  D.querySelector('[aria-label="Flair"]').click();
  const row = D.querySelector('[aria-label="NSFW"]');
  assert.ok(row.querySelector('[icon-name="nsfw-fill-12"]'));
  assert.equal(row.getAttribute('role'), 'menuitemcheckbox');
  row.click();
  const filtered = () =>
    [...D.querySelectorAll('article:not([data-rt-community-filtered]) shreddit-post')].map(
      (p) => p.getAttribute('post-type') + p.hasAttribute('nsfw')
    );
  assert.deepEqual(filtered(), ['videotrue']);
  let url = new URL(W.location);
  assert.equal(url.searchParams.get('rt_nsfw'), '1');
  D.querySelector('[data-rt-chip-remove="nsfw"]').click();
  url = new URL(W.location);
  assert.equal(url.searchParams.has('rt_nsfw'), false);
  assert.equal(url.searchParams.get('f'), 'flair_name:"News"');
  assert.equal(url.searchParams.get('rt_type'), 'video');
  assert.deepEqual(filtered(), ['videotrue', 'videofalse']);
});
test('scoped search NSFW uses Reddit’s query operator without changing Safe Search', (t) => {
  const { D, targets } = setup(
    t,
    '/r/Example/search/?q=words+flair%3A%22News%22&type=posts&sort=top&t=week&include_over_18=off',
    searchPage
  );
  D.querySelector('[data-rt-community-search="flair"]').click();
  D.querySelector('[aria-label="NSFW"]').click();
  const url = new URL(targets.at(-1));
  assert.equal(url.searchParams.get('q'), 'words nsfw:yes flair:"News"');
  assert.equal(url.searchParams.get('include_over_18'), 'off');
  assert.equal(url.searchParams.get('t'), 'week');
});
test('applied emoji-only flair keeps its native pill in the chip and menu summaries', (t) => {
  const name = ':ME1::ME2::ME3:',
    path = '/r/Example/?f=' + encodeURIComponent('flair_name:' + JSON.stringify(name));
  const images = ['ME1', 'ME2', 'ME3']
    .map(
      (value) =>
        '<img class="flair-image" alt=":' +
        value +
        ':" src="https://emoji.redditmedia.com/example/' +
        value +
        '">'
    )
    .join('');
  const native =
    '<aside><a href="' +
    path +
    '"><span class="text-global-white" style="background-color:#882266"><span class="flair-content">' +
    images +
    '</span></span></a></aside>';
  const { D, W } = setup(t, path, feed() + native);
  const chip = D.querySelector('[data-rt-chip="flair"]');
  assert.equal(chip.querySelectorAll('.flair-content img').length, 3);
  assert.doesNotMatch(chip.textContent, /ME1/);
  D.querySelector('[data-rt-community-options]').click();
  assert.equal(
    D.querySelector('[aria-label="Flair"] [data-rt-menu-value]').querySelectorAll('img').length,
    3
  );
  D.querySelector('[data-rt-community-options]').click();
  W.matchMedia = () => ({ matches: true, addEventListener() {}, removeEventListener() {} });
  D.querySelector('[data-rt-community-options]').click();
  const mobile = [...D.querySelectorAll('.rt-fsheet-row')].find(
    (row) => row.querySelector('.rt-fsheet-label')?.textContent === 'Flair'
  );
  assert.equal(mobile.querySelectorAll('.rt-fsheet-sub img').length, 3);
  assert.doesNotMatch(mobile.textContent, /ME1/);
});
test('Media types can be selected together without hiding the native pager or clearing other filters', (t) => {
  const tile = (id, html) =>
    '<search-telemetry-tracker view-events="search/view/post" id="' +
    id +
    '"><div data-id="search-media-post-unit">' +
    html +
    '</div></search-telemetry-tracker>';
  const markup = searchPage.replace(
    '</main>',
    '<search-media-feed>' +
      tile('photo', '<img data-post-media-primary src="https://i.redd.it/photo.png">') +
      tile('video', '<button data-testid="videoIcon"></button>') +
      tile('gif', '<img data-post-media-primary src="https://i.redd.it/clip.gif">') +
      tile('gallery', '<a href="/gallery/abc"></a>') +
      '</search-media-feed><faceplate-partial loading="lazy" src="/svc/shreddit/r/Example/search/?after=a"></faceplate-partial></main>'
  );
  const { D, W } = setup(t, '/r/Example/search/?q=subreddit%3AExample&type=media&sort=top&t=week', markup);
  D.querySelector('[data-rt-community-search="media"]').click();
  const menu = D.querySelector('[data-rt-ui="community-filter-menu"]');
  menu.querySelector('[aria-label="Videos"]').click();
  menu.querySelector('[aria-label="GIFs"]').click();
  assert.deepEqual(
    [...D.querySelectorAll('search-media-feed > [' + stop + ']')].map((e) => e.id),
    ['photo', 'gallery']
  );
  assert.equal(menu.querySelector('[aria-label="Videos"]').getAttribute('aria-checked'), 'true');
  assert.equal(menu.querySelector('[aria-label="GIFs"]').getAttribute('aria-checked'), 'true');
  assert.equal(D.querySelector('faceplate-partial').hasAttribute(stop), false);
  const params = new W.URL(W.location).searchParams;
  assert.equal(params.get('rt_type'), 'video,gif');
  assert.equal(params.get('type'), 'media');
  assert.equal(params.get('sort'), 'top');
  assert.equal(params.get('t'), 'week');
});

const nativeFeedOptions = () =>
  '<div class="flex items-center"><shreddit-sort-dropdown sort-event="feed-sort-change"><span slot="selected-item">Top</span><a href="/r/Example/best/">Best</a><a href="/r/Example/new/">New</a><a href="/r/Example/top/">Top</a><a href="/r/Other/new/">Other</a></shreddit-sort-dropdown><shreddit-sort-dropdown sort-event="feed-time-sort-change"><span slot="selected-item">This Week</span><a href="/r/Example/top/?t=day">Today</a><a href="/r/Example/top/?t=week">This Week</a></shreddit-sort-dropdown><shreddit-layout-switcher><a href="?feedViewType=cardView">Card</a></shreddit-layout-switcher></div>';
const sortedFeed = () =>
  feed().replace('<div><shreddit-sort-dropdown></shreddit-sort-dropdown></div>', nativeFeedOptions());
const sortedPath = '/r/Example/top/?t=week&rt_type=video&f=flair_name%3A%22News%22&feedViewType=compactView';
test('a filtered feed with no remaining native pager explains the end and keeps filters when changing sort', async (t) => {
  const { D, W, controller, targets } = setup(t, sortedPath, sortedFeed());
  const footer = () => D.querySelector('[data-rt-ui=community-filter-end]');
  assert.equal(footer(), null);
  D.querySelector('[slot=load-after]').outerHTML = '<faceplate-batch>' + card('video') + '</faceplate-batch>';
  await flush();
  assert.match(footer()?.textContent, /Reddit stopped loading older posts/);
  assert.match(footer()?.textContent, /about 1,000 posts/);
  assert.equal(footer()?.previousElementSibling, D.querySelector('shreddit-feed'));
  [...footer().querySelectorAll('button')].find((button) => button.textContent === 'New').click();
  const target = new W.URL(targets.at(-1));
  assert.equal(target.pathname, '/r/Example/new/');
  assert.equal(target.searchParams.get('rt_type'), 'video');
  assert.equal(target.searchParams.get('f'), 'flair_name:"News"');
  controller.applyTypes([]);
  assert.equal(footer(), null);
});
const replaced = 'data-rt-community-sort-replaced';
const heldSorts = 'data-rt-community-sort-boot';

test('active feed chips shrink inside the native rail so the Card view control keeps its hit area', (t) => {
  const { D, W } = setup(t, sortedPath, sortedFeed());
  const view = D.querySelector('shreddit-layout-switcher a'),
    bar = D.querySelector('.rt-community-in-feed-rail');
  assert.ok(
    bar.querySelector('.rt-community-chips[data-rt-rail]'),
    'reuse the inline sizing instead of a full-width chip row'
  );
  const url = new W.URL(view.href);
  assert.equal(url.searchParams.get('feedViewType'), 'cardView');
  assert.equal(url.searchParams.get('rt_type'), 'video');
});

test('the production startup hides native feed sort before settings settle and restores it on opt-out', async (t) => {
  const { window: W } = new JSDOM('<body></body>', {
      url: 'https://www.reddit.com' + sortedPath,
      runScripts: 'outside-only'
    }),
    D = W.document;
  t.after(() => {
    W.RTLiveSubredditFiltersDebug?.destroy();
    W.close();
  });
  let settings;
  W.chrome = {
    runtime: {
      id: 'test',
      sendMessage: () =>
        new Promise((resolve) => {
          settings = resolve;
        }),
      onMessage: { addListener() {} }
    }
  };
  const script = JSON.parse(read('manifest.json')).content_scripts.find((entry) =>
    entry.js.some((file) => bundleInputs(file).includes('live-subreddit-filters.js'))
  );
  assert.equal(script.run_at, 'document_start');
  for (const name of script.js
    .flatMap(bundleInputs)
    .filter((name) => ['feed-filters.js', 'feed-sheet.js', 'live-subreddit-filters.js'].includes(name)))
    W.eval(withRuntime(read(name)));
  assert.equal(D.documentElement.hasAttribute(heldSorts), true, 'the gate is present before any feed markup');
  D.body.innerHTML = sortedFeed();
  D.querySelector('[sort-event="feed-sort-change"]').insertAdjacentHTML(
    'afterend',
    '<shreddit-sort-dropdown sort-event="feed-country-sort-change"><span slot="selected-item">Everywhere</span><a href="/r/popular/best/?geo_filter=us">United States</a></shreddit-sort-dropdown>'
  );
  // structural: extracts the rule text only so it can be injected; the assertions below read getComputedStyle.
  const bootRule = read('post-discovery.css').match(
    new RegExp('^html\\[' + heldSorts + '\\][^{]+\\{[^}]+\\}', 'm')
  )?.[0];
  assert.ok(bootRule, 'the prepaint gate has a stylesheet rule');
  const style = D.createElement('style');
  style.textContent = bootRule;
  D.head.append(style);
  assert.equal(W.getComputedStyle(D.querySelector('[sort-event="feed-sort-change"]')).display, 'none');
  assert.equal(
    W.getComputedStyle(D.querySelector('[sort-event="feed-country-sort-change"]')).display,
    'none',
    'the Country control moves into Sort & filter too'
  );
  assert.equal(
    W.getComputedStyle(D.querySelector('shreddit-layout-switcher')).display,
    'none',
    'the View switch moves into Sort & filter too'
  );
  settings({ ok: true, settings: { feedControls: false } });
  await flush();
  assert.equal(D.documentElement.hasAttribute(heldSorts), false);
  assert.notEqual(W.getComputedStyle(D.querySelector('[sort-event="feed-sort-change"]')).display, 'none');
});

test('desktop Feed options moves native sorting and Top time ranges into Sort, preserving other filters', (t) => {
  const { D, targets, W, controller } = setup(t, sortedPath, sortedFeed());
  assert.equal(D.querySelectorAll('shreddit-sort-dropdown[' + replaced + ']').length, 2);
  assert.equal(
    D.querySelector('shreddit-layout-switcher').hasAttribute(replaced),
    true,
    'the layout switcher moves into View too'
  );
  D.querySelector('[data-rt-community-options]').click();
  const root = D.querySelector('.rt-community-feed-menu');
  assert.equal(root.querySelector('[aria-label="Sort"] [data-rt-menu-value]').textContent, 'Top');
  root.querySelector('[aria-label="Sort"]').click();
  assert.equal(root.querySelector('[aria-label="Top"]').getAttribute('aria-checked'), 'true');
  assert.equal(root.querySelector('[aria-label="Other"]'), null);
  root.querySelector('[aria-label="Top"]').click();
  assert.equal(targets.length, 0);
  assert.equal(root.querySelector('[aria-label="This Week"]').getAttribute('aria-checked'), 'true');
  root.querySelector('[aria-label="Today"]').click();
  const url = new W.URL(targets.at(-1));
  assert.equal(url.pathname, '/r/Example/top/');
  assert.equal(url.searchParams.get('t'), 'day');
  assert.equal(url.searchParams.get('rt_type'), 'video');
  assert.equal(url.searchParams.get('f'), 'flair_name:"News"');
  assert.equal(url.searchParams.get('feedViewType'), 'compactView');
  controller.setEnabled(false);
  assert.equal(D.querySelectorAll('[' + replaced + ']').length, 0);
});

for (const phone of [false, true])
  test((phone ? 'phone' : 'desktop') + ' Top opens all native ranges before the sort changes', (t) => {
    const markup = sortedFeed()
      .replace('>Top</span>', '>New</span>')
      .replace(
        /<shreddit-sort-dropdown sort-event="feed-time-sort-change">.*?<\/shreddit-sort-dropdown>/,
        ''
      );
    const { D, W, targets } = setup(
      t,
      '/r/Example/new/?rt_type=video&f=flair_name%3A%22News%22&feedViewType=compactView',
      markup
    );
    if (phone) W.matchMedia = () => ({ matches: true, addEventListener() {}, removeEventListener() {} });
    D.querySelector('[data-rt-community-options]').click();
    const root = D.querySelector(phone ? '.rt-community-sheet' : '.rt-community-feed-menu');
    const row = (name) =>
      phone
        ? [...root.querySelectorAll('.rt-fsheet-row')].find(
            (r) => r.querySelector('.rt-fsheet-label').textContent === name
          )
        : root.querySelector('[aria-label="' + name + '"]');
    row(phone ? 'Sort by' : 'Sort').click();
    row('Top').click();
    assert.equal(targets.length, 0, 'no navigation before choosing the period');
    for (const choice of ['Now', 'Today', 'This Week', 'This Month', 'This Year', 'All Time'])
      assert.ok(row(choice), choice);
    root.querySelector(phone ? '.rt-fsheet-back' : '[data-rt-sub-back]').click();
    assert.ok(row('New'));
    assert.equal(targets.length, 0);
    row('Top').click();
    row('This Month').click();
    assert.equal(targets.length, 1);
    const url = new W.URL(targets[0]);
    assert.equal(url.pathname, '/r/Example/top/');
    assert.equal(url.searchParams.get('t'), 'month');
    assert.equal(url.searchParams.get('rt_type'), 'video');
    assert.equal(url.searchParams.get('f'), 'flair_name:"News"');
    assert.equal(url.searchParams.get('feedViewType'), 'compactView');
  });

test('phone Feed options lists Reddit’s existing sort choices and links to the new sort without losing filters', (t) => {
  const { D, W, targets } = setup(t, sortedPath, sortedFeed());
  W.matchMedia = () => ({ matches: true, addEventListener() {}, removeEventListener() {} });
  D.querySelector('[data-rt-community-options]').click();
  const root = D.querySelector('.rt-community-sheet');
  assert.equal(
    root.querySelector('.rt-fsheet-row .rt-fsheet-label').textContent,
    'Applied filters',
    'applied filters come first, one tap from removal'
  );
  const sortRow = [...root.querySelectorAll('.rt-fsheet-row')].find(
    (row) => row.querySelector('.rt-fsheet-label').textContent === 'Sort by'
  );
  assert.equal(
    sortRow.querySelector('.rt-fsheet-sub').textContent,
    'Top · This Week',
    'the current sort and its range'
  );
  assert.equal(
    sortRow.querySelector('svg').dataset.icon,
    'top-fill',
    'Reddit marks the selected sort with its filled icon'
  );
  sortRow.click();
  const top = [...root.querySelectorAll('.rt-fsheet-row')].find(
    (row) => row.querySelector('.rt-fsheet-label').textContent === 'Top'
  );
  assert.equal(top.querySelector('.rt-fsheet-sub').textContent, 'This Week');
  assert.ok(top.querySelector('[data-rt-sheet-icon="next"]'), 'Top opens its time ranges');
  top.click();
  assert.equal(root.querySelector('.rt-fsheet-title').textContent, 'Time range');
  assert.deepEqual(
    [...root.querySelectorAll('.rt-fsheet-row')].map((row) => row.textContent.trim()),
    ['Today', 'This Week']
  );
  root.querySelector('.rt-fsheet-back').click();
  const newSort = [...root.querySelectorAll('.rt-fsheet-row')].find(
    (row) => row.textContent.trim() === 'New'
  );
  newSort.click();
  const url = new W.URL(targets.at(-1));
  assert.equal(url.pathname, '/r/Example/new/');
  assert.equal(url.searchParams.get('rt_type'), 'video');
  assert.equal(url.searchParams.get('f'), 'flair_name:"News"');
});
test('phone subreddit Post type uses checked rows and supports multiple choices on the same page', async (t) => {
  const { D, W } = setup(t, sortedPath, sortedFeed());
  W.matchMedia = () => ({ matches: true, addEventListener() {}, removeEventListener() {} });
  D.querySelector('[data-rt-community-options]').click();
  const root = D.querySelector('.rt-community-sheet');
  const row = (name) =>
    [...root.querySelectorAll('.rt-fsheet-row')].find(
      (r) => r.querySelector('.rt-fsheet-label').textContent === name
    );
  row('Post type').click();
  assert.equal(row('Videos').getAttribute('aria-pressed'), 'true');
  row('GIFs').click();
  await new Promise((resolve) => W.setTimeout(resolve, 15));
  assert.equal(row('Videos').getAttribute('aria-pressed'), 'true');
  assert.equal(row('GIFs').getAttribute('aria-pressed'), 'true');
  assert.match(new URL(W.location.href).searchParams.get('rt_type'), /gif/);
  root.querySelector('.rt-fsheet-back').click();
  assert.match(row('Post type').textContent, /2 types/);
});

test('native sort stays visible until links arrive and a replaced control is integrated once', async (t) => {
  const { D, controller } = setup(t, '/r/Example/');
  const old = D.querySelector('shreddit-sort-dropdown');
  assert.equal(old.hasAttribute(replaced), false);
  old.insertAdjacentHTML('beforeend', '<a href="/r/Example/new/">New</a>');
  await flush();
  assert.equal(old.hasAttribute(replaced), true);
  old.parentElement.outerHTML = nativeFeedOptions();
  await flush();
  assert.equal(old.hasAttribute(replaced), false);
  assert.equal(D.querySelectorAll('[data-rt-ui="community-filters"]').length, 1);
  assert.equal(D.querySelectorAll('shreddit-sort-dropdown[' + replaced + ']').length, 2);
  controller.destroy();
  assert.equal(D.querySelectorAll('[' + replaced + ']').length, 0);
});

test('an unsupported native feed sort remains available and the boot gate stays off on search', async (t) => {
  const { D, W } = setup(
    t,
    '/r/Example/',
    sortedFeed().replace(/<a href="\/r\/Example\/(?:best|new|top)\/">(Best|New|Top)<\/a>/g, '')
  );
  const sort = D.querySelector('[sort-event="feed-sort-change"]');
  assert.equal(sort.hasAttribute(replaced), false);
  assert.equal(sort.hasAttribute('data-rt-community-sort-native'), true);
  W.history.pushState({}, '', '/r/Example/search/?q=fixture');
  D.dispatchEvent(new W.Event('reddit:route'));
  await flush();
  assert.equal(
    D.documentElement.hasAttribute(heldSorts),
    true,
    'kept while the outgoing feed is still on screen'
  );
  D.querySelector('shreddit-feed').remove();
  D.dispatchEvent(new W.Event('reddit:route'));
  await flush();
  assert.equal(D.documentElement.hasAttribute(heldSorts), false);
});

test('a filtered feed within the memory cap parks hidden card contents and restores the same native nodes in one pass', async (t) => {
  const markup =
    '<main><shreddit-feed reload-url="/svc/shreddit/community-more-posts/hot/?name=Example"><faceplate-batch>' +
    card('video', 'Match') +
    card('text', 'Hidden').repeat(13) +
    '</faceplate-batch><faceplate-partial slot="load-after"></faceplate-partial></shreddit-feed></main>';
  const { D, controller } = setup(t, '/r/Example/', markup);
  const feed = D.querySelector('shreddit-feed'),
    batch = feed.querySelector('faceplate-batch');
  const posts = [...batch.querySelectorAll('shreddit-post')],
    wrappers = [...batch.querySelectorAll('article')];
  const pager = feed.querySelector('[slot="load-after"]');
  controller.applyTypes(['video']);
  await flush();
  assert.equal(batch.querySelectorAll('article').length, wrappers.length, 'Reddit keeps its native wrappers');
  assert.deepEqual([...batch.querySelectorAll('shreddit-post')], [posts[0]]);
  assert.equal(batch.querySelectorAll('article[' + stop + '] + hr[' + stop + ']').length, 13);
  assert.equal(controller.parkedCount, 13);
  assert.equal(controller.releasedCount, 0);
  assert.equal(feed.querySelector('[slot="load-after"]'), pager);

  const extra = D.createElement('faceplate-batch');
  extra.innerHTML = card('text', 'Later');
  const newPost = extra.querySelector('shreddit-post');
  feed.insertBefore(extra, pager);
  await flush();
  assert.equal(
    newPost.isConnected,
    false,
    'new hidden cards within the cap are parked as pagination appends them'
  );
  assert.equal(controller.parkedCount, 14);
  assert.equal(controller.releasedCount, 0);
  batch.remove();
  controller.applyTypes([]);
  // Synchronous one-pass restore: no multi-frame reveal queue left behind.
  assert.equal(
    controller.revealQueue,
    null,
    'all cards restore in one pass without multi-frame rearrangement'
  );
  await flush();
  assert.deepEqual(
    [...batch.querySelectorAll('shreddit-post')],
    posts,
    'even a cached native batch gets its original cards back'
  );
  assert.equal(newPost.isConnected, true);
  feed.insertBefore(batch, pager);
  assert.deepEqual([...batch.querySelectorAll('article')], wrappers);
  assert.equal(feed.querySelectorAll('[' + stop + ']').length, 0);
});

test('a filtered feed past 15 hidden posts releases hidden cards for GC and reloads in place via component-reload when filters change', async (t) => {
  const markup =
    '<main><shreddit-feed reload-url="/svc/shreddit/community-more-posts/hot/?name=Example"><faceplate-batch>' +
    card('video', 'Match') +
    card('text', 'Hidden').repeat(25) +
    '</faceplate-batch><faceplate-partial slot="load-after"></faceplate-partial></shreddit-feed></main>';
  const { D, controller } = setup(t, '/r/Example/', markup);
  const feed = D.querySelector('shreddit-feed'),
    batch = feed.querySelector('faceplate-batch');
  const wrappers = [...batch.querySelectorAll('article')];
  const shadow = feed.attachShadow({ mode: 'open' });
  let reloadEvents = 0,
    hardReloads = 0;
  controller.hardReloadFeed = () => {
    hardReloads++;
  };
  feed.addEventListener('component-reload', () => {
    reloadEvents++;
    shadow.innerHTML = '<slot name="loader"><shreddit-loading></shreddit-loading></slot>';
  });
  controller.applyTypes(['video']);
  await flush();
  assert.equal(controller.parkedCount, 0, 'once past 15, no parked hidden subtrees are retained in memory');
  assert.equal([...controller.parked].length, 0);
  assert.equal(controller.releasedCount, 25, 'all hidden cards are released');
  assert.deepEqual([...batch.querySelectorAll('article')], wrappers, 'Reddit keeps its native wrappers');
  assert.equal(batch.querySelectorAll('shreddit-post').length, 1);
  assert.equal(
    batch.querySelectorAll('article[' + stop + ']').length,
    25,
    'every non-matching article stays hidden'
  );
  assert.equal(
    batch.querySelectorAll('article[data-rt-community-released]').length,
    25,
    'released articles carry the released marker'
  );
  controller.refresh();
  await flush();
  assert.equal(
    batch.querySelectorAll('article[' + stop + ']').length,
    25,
    'and stays hidden on later passes'
  );
  assert.equal(reloadEvents, 0);

  batch.remove();
  await flush();
  assert.equal(controller.releasedCount, 0, 'removed shells stop contributing to the live count');
  feed.insertBefore(batch, feed.querySelector('[slot="load-after"]'));
  await flush();
  assert.equal(controller.releasedCount, 25, 'returning native shells contribute exactly once');

  // Removing the filter triggers native in-place component-reload (no hard document reload).
  controller.applyTypes([]);
  await flush();
  assert.equal(reloadEvents, 1, 'dispatches native component-reload on shreddit-feed');
  assert.equal(hardReloads, 0, 'does not force a full document reload when component-reload is handled');

  // Stale pre-reload batches arriving while <shreddit-loading> is active are ignored cleanly.
  const stale = D.createElement('faceplate-batch');
  stale.innerHTML = card('text', 'Stale');
  feed.append(stale);
  await flush();
  assert.equal(
    D.querySelector('[data-rt-ui="community-filter-note"]'),
    null,
    'no stale loading note over native shreddit-loading'
  );

  // When Reddit swaps in fresh feed contents, the reload completes and the new feed is ready with no hidden cards.
  feed.innerHTML =
    '<faceplate-batch>' +
    card('text', 'Fresh1') +
    card('image', 'Fresh2') +
    '</faceplate-batch><faceplate-partial slot="load-after"></faceplate-partial>';
  shadow.innerHTML = '<slot></slot>';
  await flush();
  assert.equal(controller.feedReload, null);
  assert.equal(feed.querySelectorAll('shreddit-post').length, 2);
  assert.equal(feed.querySelectorAll('[' + stop + ']').length, 0);
  assert.equal(hardReloads, 0);
});

test('switching filters after a release applies the latest filter to the reloaded feed, and missing reload-url falls back to hardReloadFeed', async (t) => {
  // Switching filter mid-reload applies the newest choice when fresh posts arrive.
  {
    const markup =
      '<main><shreddit-feed reload-url="/svc/shreddit/community-more-posts/hot/?name=Example"><faceplate-batch>' +
      card('text', 'Hidden').repeat(20) +
      '</faceplate-batch><faceplate-partial slot="load-after"></faceplate-partial></shreddit-feed></main>';
    const { D, controller } = setup(t, '/r/Example/?rt_type=video', markup);
    const feed = D.querySelector('shreddit-feed');
    const shadow = feed.attachShadow({ mode: 'open' });
    let reloadEvents = 0,
      hardReloads = 0;
    controller.hardReloadFeed = () => {
      hardReloads++;
    };
    feed.addEventListener('component-reload', () => {
      reloadEvents++;
      shadow.innerHTML = '<slot name="loader"><shreddit-loading></shreddit-loading></slot>';
    });
    await flush();
    assert.equal(controller.releasedCount, 20);
    // Switch to Photos, then immediately to Links while reload is in flight.
    controller.applyTypes(['image']);
    controller.applyTypes(['link']);
    assert.equal(reloadEvents, 1, 'reuses the in-flight component-reload');
    feed.innerHTML =
      '<faceplate-batch>' +
      card('link', 'Keep') +
      card('image', 'Hide') +
      '</faceplate-batch><faceplate-partial slot="load-after"></faceplate-partial>';
    shadow.innerHTML = '<slot></slot>';
    await flush();
    assert.equal(
      feed.querySelectorAll('article[' + stop + ']').length,
      1,
      'filters fresh posts with the latest chosen type'
    );
    assert.equal(
      feed.querySelector('article:not([' + stop + ']) shreddit-post').getAttribute('post-type'),
      'link'
    );
    assert.equal(hardReloads, 0);
  }
  // Without reload-url, reloadFeed falls back to hardReloadFeed.
  {
    const markup =
      '<main><shreddit-feed><faceplate-batch>' +
      card('text', 'Hidden').repeat(20) +
      '</faceplate-batch></shreddit-feed></main>';
    const { controller } = setup(t, '/r/Example/?rt_type=video', markup);
    let hardReloads = 0;
    controller.hardReloadFeed = () => {
      hardReloads++;
    };
    await flush();
    assert.equal(controller.releasedCount, 20);
    controller.applyTypes([]);
    assert.equal(hardReloads, 1, 'falls back to document reload when shreddit-feed has no reload-url');
  }
  // Opting out after a release also dispatches component-reload to restore the full feed.
  {
    const markup =
      '<main><shreddit-feed reload-url="/svc/shreddit/community-more-posts/hot/?name=Example"><faceplate-batch>' +
      card('text', 'Hidden').repeat(20) +
      '</faceplate-batch></shreddit-feed></main>';
    const { D, controller } = setup(t, '/r/Example/?rt_type=video', markup);
    const feed = D.querySelector('shreddit-feed');
    let reloadEvents = 0;
    feed.addEventListener('component-reload', () => {
      reloadEvents++;
    });
    await flush();
    controller.setEnabled(false);
    assert.equal(reloadEvents, 1, 'opting out triggers component-reload to recover released cards');
  }
  // Returning to a cached feed with released articles keeps them hidden under the same filter and reloads when cleared.
  {
    const markup =
      '<main><shreddit-feed reload-url="/svc/shreddit/community-more-posts/hot/?name=Example"><faceplate-batch>' +
      card('video', 'Match') +
      '<article data-rt-community-released=""><!-- filtered post --></article><hr></faceplate-batch></shreddit-feed></main>';
    const { D, controller } = setup(t, '/r/Example/?rt_type=video', markup);
    const feed = D.querySelector('shreddit-feed');
    let reloadEvents = 0;
    feed.addEventListener('component-reload', () => {
      reloadEvents++;
    });
    await flush();
    assert.equal(reloadEvents, 0, 'same filtered URL adopts released shells without reloading');
    assert.equal(controller.releasedCount, 1);
    assert.equal(feed.querySelector('article[data-rt-community-released]').hasAttribute(stop), true);
    controller.applyTypes([]);
    assert.equal(reloadEvents, 1, 'clearing the filter after returning reloads the feed');
  }
  // Returning directly to an unfiltered URL on a cached feed with released shells reloads immediately.
  {
    const markup =
      '<main><shreddit-feed reload-url="/svc/shreddit/community-more-posts/hot/?name=Example"><faceplate-batch>' +
      card('video', 'Match') +
      '<article data-rt-community-released=""><!-- filtered post --></article><hr></faceplate-batch></shreddit-feed></main>';
    const { D, controller } = setup(t, '/r/Example/', markup);
    const feed = D.querySelector('shreddit-feed');
    let reloadEvents = 0;
    feed.addEventListener('component-reload', () => {
      reloadEvents++;
    });
    // Re-run after attaching listener (initial mount already dispatched once before listener existed).
    assert.ok(controller.feedReload, 'unfiltered mount over released shells started a feed reload');
    void reloadEvents;
  }
});

const homeFeed = ({ withReload = true } = {}) =>
  '<main><div class="flex items-center"><shreddit-sort-dropdown sort-event="feed-sort-change"><span slot="selected-item">Best</span><a href="/">Best</a><a href="/hot/">Hot</a><a href="/new/">New</a><a href="/top/">Top</a><a href="/rising/">Rising</a></shreddit-sort-dropdown><shreddit-layout-switcher><a href="?feedViewType=compactView">Compact</a></shreddit-layout-switcher></div><shreddit-feed' +
  (withReload ? ' reload-url="/svc/shreddit/feeds/home-feed"' : '') +
  '>' +
  card('video', 'News') +
  card('text', 'Q&A') +
  '<faceplate-partial slot="load-after"></faceplate-partial></shreddit-feed></main>';

test('Home, Popular, and All feeds mount Sort & filter with Sort, Post type and Community (without Flair) on desktop and phone', (t) => {
  const { D, W, targets } = setup(t, '/?rt_type=video', homeFeed());
  assert.equal(D.querySelectorAll('article[' + stop + ']').length, 1);
  assert.equal(D.querySelector('shreddit-sort-dropdown').hasAttribute(replaced), true);
  assert.equal(D.querySelector('shreddit-layout-switcher').hasAttribute(replaced), true);
  assert.equal(
    new W.URL(D.querySelector('shreddit-layout-switcher a').href).searchParams.get('rt_type'),
    'video'
  );
  D.querySelector('[data-rt-community-options]').click();
  const menu = D.querySelector('.rt-community-feed-menu');
  assert.deepEqual(
    [...menu.querySelectorAll('[role="menuitem"]')].map((el) => el.getAttribute('aria-label')),
    ['Sort', 'View', 'Post type', 'Community']
  );
  assert.equal(menu.querySelector('[aria-label="Flair"]'), null);
  menu.querySelector('[aria-label="Sort"]').click();
  assert.equal(menu.querySelector('[aria-label="Best"]').getAttribute('aria-checked'), 'true');
  menu.querySelector('[aria-label="Top"]').click();
  menu.querySelector('[aria-label="Today"]').click();
  const dest = new W.URL(targets.at(-1));
  assert.equal(dest.pathname, '/top/');
  assert.equal(dest.searchParams.get('t'), 'day');
  assert.equal(dest.searchParams.get('rt_type'), 'video');

  W.matchMedia = () => ({ matches: true, addEventListener() {}, removeEventListener() {} });
  D.querySelector('[data-rt-community-options]').click();
  const rows = [...D.querySelectorAll('.rt-community-sheet .rt-fsheet-row')]
    .map((r) => r.querySelector('.rt-fsheet-label').textContent)
    .filter((label) => label !== 'Applied filters');
  assert.deepEqual(rows, ['Sort by', 'View', 'Post type', 'Community']);

  for (const [path, reload, links] of [
    [
      '/r/popular/',
      '/svc/shreddit/community-more-posts/hot/?name=popular',
      '<a href="/r/popular/hot/">Hot</a><a href="/r/popular/new/">New</a>'
    ],
    ['/r/all/', '/svc/shreddit/feeds/all-feed', '<a href="/r/all/hot/">Hot</a><a href="/r/all/top/">Top</a>']
  ]) {
    const markup =
      '<main><div class="flex items-center"><shreddit-sort-dropdown sort-event="feed-sort-change"><span slot="selected-item">Hot</span>' +
      links +
      '</shreddit-sort-dropdown></div><shreddit-feed reload-url="' +
      reload +
      '">' +
      card('video') +
      card('text') +
      '</shreddit-feed></main>';
    const f = setup(t, path, markup);
    f.D.querySelector('[data-rt-community-options]').click();
    assert.deepEqual(
      [...f.D.querySelectorAll('.rt-community-feed-menu [role="menuitem"]')].map((el) =>
        el.getAttribute('aria-label')
      ),
      ['Sort', 'Post type', 'Community'],
      path
    );
  }
});

const signedOutHomeFeed = () =>
  '<button id="login-button"></button><main><div class="flex items-center">' +
  '<shreddit-sort-dropdown sort-event="feed-sort-change"><span slot="selected-item">Best</span>' +
  '<a href="/r/popular/best/">Best</a><a href="/r/popular/hot/">Hot</a><a href="/r/popular/new/">New</a><a href="/r/popular/top/">Top</a><a href="/r/popular/rising/">Rising</a>' +
  '</shreddit-sort-dropdown>' +
  '<shreddit-sort-dropdown sort-event="feed-country-sort-change"><span slot="selected-item">Everywhere</span>' +
  '<a href="/r/popular/best/?geo_filter=global">Everywhere</a><a href="/r/popular/best/?geo_filter=in">India</a>' +
  '</shreddit-sort-dropdown>' +
  '<shreddit-layout-switcher><a href="?feedViewType=compactView">Compact</a></shreddit-layout-switcher></div>' +
  '<shreddit-feed reload-url="/svc/shreddit/feeds/popular-feed">' +
  card('video') +
  card('text') +
  '<faceplate-partial slot="load-after"></faceplate-partial></shreddit-feed></main>';

test('signed-out home reads Reddit’s Popular sort links and offers them in Sort & filter', (t) => {
  const { D, W, targets } = setup(t, '/?rt_type=video', signedOutHomeFeed());
  assert.equal(
    D.querySelector('[sort-event="feed-sort-change"]').hasAttribute(replaced),
    true,
    'the native sort is replaced, not left as a second control'
  );
  D.querySelector('[data-rt-community-options]').click();
  const menu = D.querySelector('.rt-community-feed-menu');
  assert.deepEqual(
    [...menu.querySelectorAll('[role="menuitem"]')].map((el) => el.getAttribute('aria-label')),
    ['Sort', 'Country', 'View', 'Post type', 'Community']
  );
  menu.querySelector('[aria-label="Sort"]').click();
  assert.equal(menu.querySelector('[aria-label="Best"]').getAttribute('aria-checked'), 'true');
  assert.ok(menu.querySelector('[aria-label="Hot"]'), 'a /r/popular/hot/ link is a Home sort');
  menu.querySelector('[aria-label="Hot"]').click();
  const dest = new W.URL(targets.at(-1));
  assert.equal(dest.pathname, '/r/popular/hot/');
  assert.equal(dest.searchParams.get('rt_type'), 'video');
});

test('signed-out home offers Reddit’s country sort and keeps post filters when choosing one', (t) => {
  const { D, W, targets } = setup(t, '/?rt_type=video', signedOutHomeFeed());
  assert.equal(
    D.querySelector('[sort-event="feed-country-sort-change"]').hasAttribute(replaced),
    true,
    'the native country control moves into Sort & filter'
  );
  D.querySelector('[data-rt-community-options]').click();
  const menu = D.querySelector('.rt-community-feed-menu');
  assert.equal(menu.querySelector('[aria-label="Country"] [data-rt-menu-value]').textContent, 'Everywhere');
  menu.querySelector('[aria-label="Country"]').click();
  assert.deepEqual(
    [...menu.querySelectorAll('[role="menuitemradio"]')].map((el) => el.getAttribute('aria-label')),
    ['Everywhere', 'India']
  );
  assert.equal(menu.querySelector('[aria-label="Everywhere"]').getAttribute('aria-checked'), 'true');
  menu.querySelector('[aria-label="India"]').click();
  const dest = new W.URL(targets.at(-1));
  assert.equal(dest.pathname, '/r/popular/best/');
  assert.equal(dest.searchParams.get('geo_filter'), 'in');
  assert.equal(dest.searchParams.get('rt_type'), 'video');
});

const countryStateFeed = () =>
  '<main><div class="flex items-center">' +
  '<shreddit-sort-dropdown sort-event="feed-sort-change"><span slot="selected-item">Hot</span>' +
  '<a href="/r/popular/best/?geo_filter=us">Best</a><a href="/r/popular/hot/?geo_filter=us">Hot</a><a href="/r/popular/new/?geo_filter=us">New</a>' +
  '</shreddit-sort-dropdown>' +
  '<shreddit-sort-dropdown sort-event="feed-country-sort-change"><span slot="selected-item">United States</span>' +
  '<a href="/r/popular/hot/?geo_filter=global">Everywhere</a><a href="/r/popular/hot/?geo_filter=us">United States</a>' +
  '</shreddit-sort-dropdown>' +
  '<shreddit-sort-dropdown sort-event="feed-state-sort-change"><span slot="selected-item">All</span>' +
  '<a href="/r/popular/hot/?geo_filter=us">All</a><a href="/r/popular/hot/?geo_filter=us_ca">California</a>' +
  '</shreddit-sort-dropdown>' +
  '<shreddit-layout-switcher><a href="?geo_filter=us&amp;feedViewType=compactView">Compact</a></shreddit-layout-switcher></div>' +
  '<shreddit-feed reload-url="/svc/shreddit/community-more-posts/hot/?name=popular">' +
  card('video') +
  card('text') +
  '<faceplate-partial slot="load-after"></faceplate-partial></shreddit-feed></main>';

test('a selected country exposes Reddit’s state sort and keeps the chosen state, not the old country', (t) => {
  const { D, W, targets } = setup(t, '/r/popular/hot/?geo_filter=us&rt_type=video', countryStateFeed());
  assert.equal(D.querySelector('[sort-event="feed-state-sort-change"]').hasAttribute(replaced), true);
  D.querySelector('[data-rt-community-options]').click();
  const menu = D.querySelector('.rt-community-feed-menu');
  assert.deepEqual(
    [...menu.querySelectorAll('[role="menuitem"]')].map((el) => el.getAttribute('aria-label')),
    ['Sort', 'Country', 'State', 'View', 'Post type', 'Community']
  );
  assert.equal(
    menu.querySelector('[aria-label="Country"] [data-rt-menu-value]').textContent,
    'United States'
  );
  assert.equal(menu.querySelector('[aria-label="State"] [data-rt-menu-value]').textContent, 'All');
  menu.querySelector('[aria-label="Country"]').click();
  assert.equal(
    menu.querySelector('[aria-label="United States"]').getAttribute('aria-checked'),
    'true',
    'the country stays checked when the URL carries a state code'
  );
  menu.querySelector('[data-rt-sub-back]').click();
  menu.querySelector('[aria-label="State"]').click();
  menu.querySelector('[aria-label="California"]').click();
  const dest = new W.URL(targets.at(-1));
  assert.equal(dest.pathname, '/r/popular/hot/');
  assert.equal(dest.searchParams.get('geo_filter'), 'us_ca');
  assert.equal(dest.searchParams.get('rt_type'), 'video');
});

test('phone Feed options shows Country and State rows and applies the new country', (t) => {
  const { D, W, targets } = setup(t, '/r/popular/hot/?geo_filter=us&rt_type=video', countryStateFeed());
  W.matchMedia = () => ({ matches: true, addEventListener() {}, removeEventListener() {} });
  D.querySelector('[data-rt-community-options]').click();
  const root = D.querySelector('.rt-community-sheet');
  const row = (name) =>
    [...root.querySelectorAll('.rt-fsheet-row')].find(
      (r) => r.querySelector('.rt-fsheet-label').textContent === name
    );
  assert.deepEqual(
    [...root.querySelectorAll('.rt-fsheet-row')]
      .map((r) => r.querySelector('.rt-fsheet-label').textContent)
      .filter((label) => label !== 'Applied filters'),
    ['Sort by', 'Country', 'State', 'View', 'Post type', 'Community']
  );
  assert.equal(row('Country').querySelector('.rt-fsheet-sub').textContent, 'United States');
  row('Country').click();
  assert.equal(root.querySelector('.rt-fsheet-title').textContent, 'Country');
  [...root.querySelectorAll('.rt-fsheet-row')]
    .find((r) => r.querySelector('.rt-fsheet-label').textContent === 'Everywhere')
    .click();
  const dest = new W.URL(targets.at(-1));
  assert.equal(dest.pathname, '/r/popular/hot/');
  assert.equal(dest.searchParams.get('geo_filter'), 'global');
  assert.equal(dest.searchParams.get('rt_type'), 'video');
});

test('SPA transitions between Home and Subreddit keep the outgoing Sort & filter with its feed and never mount on outgoing feeds', async (t) => {
  for (const withReload of [true, false]) {
    const { D, W } = setup(t, '/', homeFeed({ withReload }));
    const home = D.querySelector('[data-rt-ui="community-filters"]');
    assert.ok(home, 'Home mounts Sort & filter');
    const homeSort = D.querySelector('shreddit-sort-dropdown');
    // Reddit changes the URL to /r/Example/ before replacing Home's outgoing shreddit-feed.
    W.history.pushState({}, '', '/r/Example/');
    D.dispatchEvent(new W.Event('reddit:route'));
    assert.equal(
      D.querySelector('[data-rt-ui="community-filters"]'),
      home,
      'Home controls stay while the outgoing feed is on screen'
    );
    assert.equal(homeSort.hasAttribute(replaced), true, 'Reddit sort stays hidden during the transition');
    await flush();
    assert.equal(
      D.querySelector('[data-rt-ui="community-filters"]'),
      home,
      'no Subreddit controls on the outgoing Home feed (withReload=' + withReload + ')'
    );
    // Now Reddit swaps in r/Example's incoming feed.
    D.querySelector('main').outerHTML = sortedFeed();
    await flush();
    const sub = D.querySelector('[data-rt-ui="community-filters"]');
    assert.ok(sub && sub !== home, 'mounts once incoming Subreddit feed arrives');
    D.querySelector('[data-rt-community-options]').click();
    assert.ok(
      D.querySelector('.rt-community-feed-menu [aria-label="Flair"]'),
      'Subreddit menu includes Flair'
    );
    // Navigate back from Subreddit to Home while Subreddit feed is still detaching.
    W.history.pushState({}, '', '/');
    D.dispatchEvent(new W.Event('reddit:route'));
    assert.equal(
      D.querySelector('[data-rt-ui="community-filters"]'),
      sub,
      'Subreddit controls stay with their outgoing feed'
    );
    await flush();
    assert.equal(
      D.querySelector('.rt-community-feed-menu [aria-label="Community"]'),
      null,
      'does not mount Home controls onto outgoing Subreddit feed'
    );
    D.querySelector('main').outerHTML = homeFeed({ withReload });
    await flush();
    const next = D.querySelector('[data-rt-ui="community-filters"]');
    assert.ok(next && next !== sub, 'Home controls mount cleanly on incoming Home feed');
  }
});

test('live filters bail out on banned subreddit archive feed and archive search', async (t) => {
  // Initial presence of archive search attribute prevents mounting.
  {
    const { window: W } = new JSDOM('<body>' + searchPage + '</body>', {
      url: 'https://www.reddit.com/r/Banned/search/?q=subreddit%3ABanned',
      runScripts: 'outside-only'
    });
    W.document.documentElement.setAttribute('data-rt-subreddit-archive-search', '');
    for (const name of ['post-model.js', 'feed-filters.js', 'feed-sheet.js', 'live-subreddit-filters.js'])
      W.eval(withRuntime(read(name)));
    const c = new W.RTLiveSubredditFilters.Controller();
    t.after(() => {
      c.destroy();
      W.close();
    });
    assert.equal(W.document.querySelector('[data-rt-ui="community-filters"]'), null);
  }
  // Late activation of archive search clears already-mounted live search controls.
  {
    const { D } = setup(t, '/r/Banned/search/?q=subreddit%3ABanned&type=posts&sort=new', searchPage);
    assert.ok(D.querySelector('[data-rt-ui="community-filters"]'));
    D.documentElement.setAttribute('data-rt-subreddit-archive-search', '');
    await flush();
    assert.equal(
      D.querySelector('[data-rt-ui="community-filters"]'),
      null,
      'clears live controls when archive-search attr is set'
    );
  }
  // Late insertion of [data-rt-ui="archive-search"] also clears live controls.
  {
    const { D } = setup(t, '/r/Banned/search/?q=subreddit%3ABanned&type=posts&sort=new', searchPage);
    assert.ok(D.querySelector('[data-rt-ui="community-filters"]'));
    const host = D.createElement('div');
    host.dataset.rtUi = 'archive-search';
    D.querySelector('main').append(host);
    await flush();
    assert.equal(
      D.querySelector('[data-rt-ui="community-filters"]'),
      null,
      'clears live controls when [data-rt-ui="archive-search"] mounts'
    );
  }
  // Archive feed attribute clears boot gate and live controls.
  {
    const { D } = setup(t, '/r/Banned/', sortedFeed().replace(/Example/g, 'Banned'));
    assert.equal(D.documentElement.hasAttribute(heldSorts), true);
    D.documentElement.setAttribute('data-rt-subreddit-archive', '');
    await flush();
    assert.equal(D.documentElement.hasAttribute(heldSorts), false);
    assert.equal(D.querySelector('[data-rt-ui="community-filters"]'), null);
  }
});

const viewDropdown =
  '<shreddit-sort-dropdown header-text="View" sort-event="layout-view-change"><div slot="dropdown-items"><data value="cardView"><li rpl-selected><a href="?feedViewType=cardView"><svg data-icon="card"></svg><span class="text-body-2">Card</span></a></li></data><data value="compactView"><li><a href="?feedViewType=compactView"><svg data-icon="compact"></svg><span class="text-body-2">Compact</span></a></li></data></div></shreddit-sort-dropdown>';
const subCard = (sub, type = 'text') =>
  '<article><shreddit-post post-type="' +
  type +
  '" subreddit-prefixed-name="r/' +
  sub +
  '"></shreddit-post></article><hr>';

test('signed-out Home served by the popular feed mounts Sort & filter; a foreign feed lifts the boot rule', (t) => {
  const signedOut = homeFeed()
    .replace('/svc/shreddit/feeds/home-feed', '/svc/shreddit/feeds/popular-feed?sort=BEST')
    .replace('<main>', '<button id="login-button">Log In</button><main>');
  const { D } = setup(t, '/', signedOut);
  assert.ok(D.querySelector('[data-rt-ui="community-filters"]'), 'mounts on signed-out Home');
  assert.equal(D.querySelector('shreddit-sort-dropdown').hasAttribute(replaced), true);
  const signedIn = setup(
    t,
    '/',
    homeFeed().replace('/svc/shreddit/feeds/home-feed', '/svc/shreddit/feeds/popular-feed?sort=BEST')
  );
  assert.equal(
    signedIn.D.querySelector('[data-rt-ui="community-filters"]'),
    null,
    'a popular feed under / when signed in is not Home'
  );
  assert.equal(
    signedIn.D.documentElement.hasAttribute(heldSorts),
    false,
    "giving up shows Reddit's own sort again"
  );
});

test("View: Reddit's Card/Compact switch is hidden and offered as a View row that activates Reddit's own item", (t) => {
  const { D, W } = setup(
    t,
    '/r/Example/',
    sortedFeed().replace(
      '<shreddit-layout-switcher><a href="?feedViewType=cardView">Card</a></shreddit-layout-switcher>',
      viewDropdown
    )
  );
  const native = D.querySelector('shreddit-sort-dropdown[sort-event="layout-view-change"]');
  assert.equal(native.hasAttribute(replaced), true, 'native View hidden while ours is mounted');
  let clicked = '';
  native.querySelector('a[href*="compactView"]').addEventListener('click', (event) => {
    event.preventDefault();
    clicked = 'compact';
  });
  D.querySelector('[data-rt-community-options]').click();
  const menu = D.querySelector('.rt-community-feed-menu');
  assert.deepEqual(
    [...menu.querySelectorAll('[role="menuitem"]')].map((el) => el.getAttribute('aria-label')),
    ['Sort', 'View', 'Post type', 'Flair']
  );
  assert.equal(D.querySelector('[data-rt-community-options]').textContent.trim(), 'Sort & filter');
  menu.querySelector('[aria-label="View"]').click();
  assert.equal(menu.querySelector('[aria-label="Card"]').getAttribute('aria-checked'), 'true');
  menu.querySelector('[aria-label="Compact"]').click();
  assert.equal(clicked, 'compact');
  W.matchMedia = () => ({ matches: true, addEventListener() {}, removeEventListener() {} });
  D.querySelector('[data-rt-community-options]').click();
  const rows = [...D.querySelectorAll('.rt-community-sheet .rt-fsheet-row')].map(
    (r) => r.querySelector('.rt-fsheet-label').textContent
  );
  assert.deepEqual(rows, ['Sort by', 'View', 'Post type', 'Flair']);
});

test('Community filter on Home: show only or hide chosen communities, carried in the address and on sort links', async (t) => {
  const markup = homeFeed().replace(
    card('video', 'News') + card('text', 'Q&A'),
    subCard('pics') + subCard('pics') + subCard('news') + subCard('funny')
  );
  const { D, W, targets } = setup(t, '/', markup);
  const hiddenSubs = () =>
    [...D.querySelectorAll('article[' + stop + '] shreddit-post')].map((p) =>
      p.getAttribute('subreddit-prefixed-name')
    );
  D.querySelector('[data-rt-community-options]').click();
  D.querySelector('.rt-community-feed-menu [aria-label="Community"]').click();
  const panel = () => D.querySelector('[data-rt-ui="community-panel"]');
  assert.deepEqual(
    [...panel().querySelectorAll('[data-rt-community-row]')].map((r) => r.dataset.rtCommunityRow),
    ['pics', 'funny', 'news'],
    'most frequent first'
  );
  panel().querySelector('[data-rt-community-row="pics"]').click();
  assert.equal(new W.URL(W.location.href).searchParams.get('rt_sub'), 'pics');
  assert.deepEqual(hiddenSubs(), ['r/news', 'r/funny']);
  panel().querySelector('[data-rt-option="hide"]').click();
  assert.equal(new W.URL(W.location.href).searchParams.get('rt_hide'), 'pics');
  assert.equal(new W.URL(W.location.href).searchParams.has('rt_sub'), false);
  assert.deepEqual(hiddenSubs(), ['r/pics', 'r/pics']);
  const pill = D.querySelector('[data-rt-chip="sub:pics"]');
  assert.ok(pill);
  assert.match(pill.textContent, /Hide r\/pics/);
  assert.equal(
    new W.URL(D.querySelector('shreddit-sort-dropdown a[href*="hot"]').href).searchParams.get('rt_hide'),
    'pics',
    'sort links keep the filter'
  );
  pill.click();
  assert.equal(new W.URL(W.location.href).searchParams.has('rt_hide'), false);
  assert.deepEqual(hiddenSubs(), []);
  // Subreddit feeds have no Community row.
  const sub = setup(t, '/r/Example/', sortedFeed());
  sub.D.querySelector('[data-rt-community-options]').click();
  assert.equal(sub.D.querySelector('.rt-community-feed-menu [aria-label="Community"]'), null);
  void targets;
});

test('Awaiting approval: a Post type option in communities run by RTUnapprovedFilter, with a pill, and the standalone button suppressed', async (t) => {
  const { D, W } = setup(t, '/r/Example/', sortedFeed());
  assert.equal(
    D.documentElement.hasAttribute('data-rt-unapproved-menu'),
    true,
    'the filter is told a menu owns the option'
  );
  let active = false,
    listener = null;
  const calls = [];
  W.RTUnapprovedFilter = {
    useMenu() {},
    active: () => active,
    availability: async () => ({ available: true, source: 'archive' }),
    setActive: async (on) => {
      calls.push(on);
      active = on;
      listener?.({ subreddit: 'Example', active: on, available: true, source: 'archive' });
      return on;
    },
    onChange: (fn) => {
      listener = fn;
      return () => {
        listener = null;
      };
    }
  };
  D.dispatchEvent(new W.Event('rt-unapproved-ready'));
  await flush();
  D.querySelector('[data-rt-community-options]').click();
  D.querySelector('.rt-community-feed-menu [aria-label="Post type"]').click();
  const row = D.querySelector('.rt-community-feed-menu [data-rt-awaiting]');
  assert.ok(row);
  assert.equal(row.textContent.trim(), 'Awaiting approval', 'no long description that widens the menu');
  assert.match(row.title, /Held for review, from Arctic Shift/, 'the source is in the tooltip');
  row.click();
  await flush();
  assert.deepEqual(calls, [true]);
  const pill = D.querySelector('[data-rt-chip="awaiting"]');
  assert.ok(pill, 'an applied pill');
  pill.click();
  await flush();
  assert.deepEqual(calls, [true, false]);
  assert.equal(D.querySelector('[data-rt-chip="awaiting"]'), null);
  // Without Use the archive: shown, dimmed, says why, does nothing.
  const off = setup(t, '/r/Example/', sortedFeed());
  off.W.RTUnapprovedFilter = {
    useMenu() {},
    active: () => false,
    availability: async () => ({ available: false, source: 'archive', reason: 'archive-off' }),
    setActive: async () => {
      throw Error('must not run');
    },
    onChange: () => () => {}
  };
  off.D.dispatchEvent(new off.W.Event('rt-unapproved-ready'));
  await flush();
  off.D.querySelector('[data-rt-community-options]').click();
  off.D.querySelector('.rt-community-feed-menu [aria-label="Post type"]').click();
  const dim = off.D.querySelector('[data-rt-awaiting]');
  assert.equal(dim.getAttribute('aria-disabled'), 'true');
  assert.match(dim.textContent, /Needs archive/);
  assert.match(dim.title, /Needs Use the archive/);
  dim.click();
  // Home has no Awaiting approval.
  const home = setup(t, '/', homeFeed());
  assert.equal(home.D.documentElement.hasAttribute('data-rt-unapproved-menu'), false);
});

test('parked cards upgrade to weak storage after the isolated model loads', async (t) => {
  const { window: W } = new JSDOM(
    '<main><shreddit-feed><faceplate-batch>' +
      card('video', 'Match') +
      card('text', 'Hidden').repeat(14) +
      '</faceplate-batch></shreddit-feed></main>',
    { url: 'https://www.reddit.com/r/Example/?rt_type=video', runScripts: 'outside-only' }
  );
  for (const name of ['feed-filters.js', 'feed-sheet.js', 'live-subreddit-filters.js'])
    W.eval(withRuntime(read(name)));
  const batch = W.document.querySelector('faceplate-batch');
  const original = batch.querySelectorAll('shreddit-post')[1];
  const controller = new W.RTLiveSubredditFilters.Controller();
  t.after(() => {
    controller.destroy();
    W.close();
  });
  await flush();
  assert.equal(batch.querySelectorAll('shreddit-post').length, 1);
  assert.equal([...controller.parked].length, 14);
  W.eval(read('post-model.js'));
  controller.refresh();
  assert.ok(controller.parked instanceof W.RTPostModel.WeakElementMap);
  assert.equal([...controller.parked].length, 14);
  batch.remove();
  controller.applyTypes([]);
  await flush();
  assert.equal(batch.querySelectorAll('shreddit-post')[1], original);
});

test('View offers Card and Compact even when Reddit renders a switcher linking only to the other layout', (t) => {
  const { D, W, targets } = setup(t, '/', homeFeed());
  D.querySelector('[data-rt-community-options]').click();
  const menu = D.querySelector('.rt-community-feed-menu');
  menu.querySelector('[aria-label="View"]').click();
  assert.equal(
    menu.querySelector('[aria-label="Card"]').getAttribute('aria-checked'),
    'true',
    'the switcher links to Compact, so Card is current'
  );
  let clicked = false;
  D.querySelector('shreddit-layout-switcher a').addEventListener('click', (event) => {
    event.preventDefault();
    clicked = true;
  });
  menu.querySelector('[aria-label="Compact"]').click();
  assert.equal(clicked, true, "Reddit's own link is used when it exists");
});

test('removing a filter brings back small feeds in one pass and reveals large search lists top-down without shifting earlier cards', async (t) => {
  // Feed within cap (14 hidden posts): all unhide synchronously in one pass (no rearrangement across frames).
  {
    const markup =
      '<main><shreddit-feed><faceplate-batch>' +
      card('video', 'Match') +
      card('text', 'Hidden').repeat(14) +
      '</faceplate-batch><faceplate-partial slot="load-after"></faceplate-partial></shreddit-feed></main>';
    const { D, controller } = setup(t, '/r/Example/', markup);
    const feed = D.querySelector('shreddit-feed');
    controller.applyTypes(['video']);
    await flush();
    assert.equal(feed.querySelectorAll('article[' + stop + ']').length, 14);
    controller.applyTypes([]);
    assert.equal(
      feed.querySelectorAll('[' + stop + ']').length,
      0,
      'every hidden card returns synchronously in one pass'
    );
    assert.equal(controller.revealQueue, null);
  }
  // Large media search list (> 40 hidden tiles): top 40 return immediately in document order, rest follow below the fold.
  {
    const tile =
      '<search-telemetry-tracker view-events="search/view/post"><img data-post-media-primary src="https://i.redd.it/a.jpg"></search-telemetry-tracker>';
    const markup = '<main><search-media-feed>' + tile.repeat(55) + '</search-media-feed></main>';
    const { D, controller, clock } = setup(
      t,
      '/r/Example/search/?q=subreddit%3AExample&type=media',
      markup,
      true
    );
    const tiles = () => [...D.querySelectorAll('search-telemetry-tracker')];
    controller.applyTypes(['video']);
    await flush();
    assert.equal(D.querySelectorAll('search-telemetry-tracker[' + stop + ']').length, 55);
    controller.applyTypes([]);
    assert.equal(
      tiles()
        .slice(0, 40)
        .every((el) => !el.hasAttribute(stop)),
      true,
      'top 40 items unhide immediately in document order'
    );
    assert.equal(
      D.querySelectorAll('search-telemetry-tracker[' + stop + ']').length,
      15,
      'only below-the-fold tail waits for next frame'
    );
    await clock.tickAsync(120);
    assert.equal(D.querySelectorAll('[' + stop + ']').length, 0, 'then everything');
    controller.applyTypes(['video']);
    await flush();
    controller.applyTypes([]);
    controller.applyTypes(['video']);
    await clock.tickAsync(120);
    assert.equal(
      D.querySelectorAll('search-telemetry-tracker[' + stop + ']').length,
      55,
      'a filter chosen again mid-reveal keeps its items hidden'
    );
  }
});

test('Clear all removes every filter at once, even with several type and community pills', async (t) => {
  const markup = homeFeed().replace(
    card('video', 'News') + card('text', 'Q&A'),
    subCard('pics', 'video') + subCard('news', 'image') + subCard('aaa') + subCard('bbb')
  );
  const { D, W, api } = setup(t, '/?rt_type=video,image&rt_sub=aaa,bbb', markup);
  await flush();
  const chips = D.querySelector('.rt-community-chips');
  assert.equal(chips.querySelectorAll('.rt-filter-chip').length, 4);
  // What the summary chip's × and the Applied filters list's Clear all use (feed-filters.js clearAllPills).
  const x = chips.querySelector('.rt-filter-summary-clear');
  if (x) x.click();
  else chips.querySelector(':scope>.rt-filter-clear').click();
  const url = new W.URL(W.location.href);
  assert.equal(url.searchParams.has('rt_type'), false);
  assert.equal(url.searchParams.has('rt_sub'), false);
  assert.equal(D.querySelectorAll('.rt-community-chips .rt-filter-chip').length, 0);
});

test('choosing a filter replaces the address without closing the open menu', async (t) => {
  const { D, W } = setup(t, '/r/Example/');
  const listeners = new Map();
  W.navigation = { addEventListener: (type, fn) => listeners.set(type, fn), removeEventListener() {} };
  // The controller reads navigation at construction: make one that sees it.
  const c = new W.RTLiveSubredditFilters.Controller({ navigate() {} });
  const replace = W.history.replaceState.bind(W.history);
  W.history.replaceState = (...args) => {
    replace(...args);
    listeners.get('currententrychange')?.({ navigationType: 'replace' });
  };
  await flush();
  const button = D.querySelectorAll('[data-rt-community-options]');
  button[button.length - 1].click();
  assert.ok(c.panel, 'menu open');
  c.applyTypes(['video']);
  assert.ok(c.panel, 'still open after the address changed on the same page');
  W.history.pushState({}, '', '/r/Other/');
  listeners.get('currententrychange')?.({ navigationType: 'push' });
  assert.equal(c.panel, null, 'a real route change closes it');
  c.destroy();
});

test('the Community picker still lists communities whose cards were parked or released, and u/ posts count as u_ communities', async (t) => {
  const others = Array.from({ length: 45 }, (_, i) => subCard('other' + (i % 3))).join('');
  const markup = homeFeed().replace(
    card('video', 'News') + card('text', 'Q&A'),
    subCard('keepme') +
      others +
      '<article><shreddit-post post-type="text" subreddit-prefixed-name="u/someone"></shreddit-post></article><hr>'
  );
  const { D, controller } = setup(t, '/?rt_sub=keepme', markup);
  await flush();
  assert.equal(controller.parkedCount, 0, 'past 15 hidden cards, detached DOM subtrees are released for GC');
  assert.equal(controller.releasedCount, 46, 'all non-matching cards are tracked as released');
  const names = controller.seenCommunities().map((entry) => entry.name);
  assert.ok(names.includes('other0') && names.includes('other2'), 'released communities are still offered');
  assert.ok(names.includes('u_someone'));
});

test('a batch Reddit swaps out keeps its filtered cards hidden when it comes back', async (t) => {
  const { D, W, controller } = setup(t, '/r/Example/?rt_type=video');
  await flush();
  const text = [...D.querySelectorAll('shreddit-post')]
    .find((p) => p.getAttribute('post-type') === 'text')
    .closest('article');
  assert.equal(text.hasAttribute(stop), true);
  const feed = D.querySelector('shreddit-feed'),
    marker = D.createComment('placeholder');
  text.replaceWith(marker);
  await flush();
  marker.replaceWith(text);
  assert.equal(text.hasAttribute(stop), true, 'still hidden the moment it returns');
});

test('in-feed recommendation modules are hidden while filters are active without touching posts or the pager', async (t) => {
  const directRec =
    '<in-feed-community-recommendations id="rec-direct">Suggested communities</in-feed-community-recommendations><hr id="rec-hr">';
  const wrappedRec =
    '<div id="rec-wrap"><div data-feed-element-id="content_forward_community_recommendation:1">Recommended</div></div>';
  const protectedWrap =
    '<div id="has-post"><in-feed-community-recommendations>Keep wrapper</in-feed-community-recommendations><article><shreddit-post post-type="video"></shreddit-post></article></div>';
  const markup =
    '<main><shreddit-feed>' +
    card('text') +
    directRec +
    '<faceplate-batch>' +
    wrappedRec +
    '</faceplate-batch>' +
    protectedWrap +
    '<faceplate-partial slot="load-after"><in-feed-community-recommendations></in-feed-community-recommendations></faceplate-partial></shreddit-feed></main>';
  const { D, controller } = setup(t, '/r/Example/?rt_type=video', markup);
  await flush();
  assert.equal(D.querySelector('#rec-direct').hasAttribute(stop), true);
  assert.equal(D.querySelector('#rec-hr').hasAttribute(stop), true);
  assert.equal(D.querySelector('#rec-wrap').hasAttribute(stop), true);
  assert.equal(
    D.querySelector('#has-post').hasAttribute(stop),
    false,
    'never hides a wrapper containing a matching post'
  );
  assert.equal(
    D.querySelector('[slot="load-after"]').hasAttribute(stop),
    false,
    'never hides the feed pager'
  );
  controller.applyTypes([]);
  await flush();
  assert.equal(D.querySelector('#rec-direct').hasAttribute(stop), false);
  assert.equal(D.querySelector('#rec-hr').hasAttribute(stop), false);
  assert.equal(D.querySelector('#rec-wrap').hasAttribute(stop), false);
});

test('filtered feeds distinguish loading, paused and empty states cleanly', async (t) => {
  // Active pager: loading state first, updates checked count as batches arrive, pauses after 2 empty continuations.
  {
    const markup =
      '<main><shreddit-feed>' +
      card('text') +
      card('image') +
      '<faceplate-partial slot="load-after" src="/next/0"><shreddit-feed-page-loading></shreddit-feed-page-loading></faceplate-partial></shreddit-feed></main>';
    const { D, W } = setup(t, '/r/Example/?rt_type=poll', markup);
    const note = () => D.querySelector('[data-rt-ui="community-filter-note"]');
    assert.equal(note()?.dataset.state, 'loading');
    assert.match(note().textContent, /Looking for matching posts/);
    assert.doesNotMatch(note().textContent, /No matching|No loaded/);
    assert.match(note().textContent, /Checked 2 posts so far/);
    assert.equal(note().querySelector('.rt-community-skeleton'), null, 'native pager already shows a halo');

    D.querySelector('[slot="load-after"]').outerHTML =
      '<faceplate-batch>' +
      card('text') +
      '</faceplate-batch><faceplate-partial slot="load-after" src="/next/1"><shreddit-feed-page-loading></shreddit-feed-page-loading></faceplate-partial>';
    await flush();
    assert.equal(note().dataset.state, 'loading');
    assert.match(note().textContent, /Checked 3 posts so far/);

    D.querySelector('[slot="load-after"]').outerHTML =
      '<faceplate-batch>' +
      card('image') +
      '</faceplate-batch><faceplate-partial slot="load-after" src="/next/2"><shreddit-feed-page-loading></shreddit-feed-page-loading></faceplate-partial>';
    await flush();
    assert.equal(note().dataset.state, 'paused');
    assert.match(note().textContent, /No matching posts yet/);
    assert.match(note().textContent, /Checked 4 posts so far/);
    assert.ok(note().querySelector('[data-rt-community-continue]'));
    assert.ok(note().querySelector('[data-rt-community-clear]'));

    note().querySelector('[data-rt-community-continue]').click();
    assert.equal(note().dataset.state, 'loading');
    assert.equal(D.querySelector('[slot="load-after"]').hasAttribute('data-rt-community-paused'), false);

    note().querySelector('[data-rt-community-clear]').click();
    assert.equal(D.querySelector('[data-rt-ui="community-filter-note"]'), null);
    assert.equal(W.location.search, '');
  }

  // Without a pager: empty state with no Load more button.
  {
    const noPager = '<main><shreddit-feed>' + card('text') + '</shreddit-feed></main>';
    const { D } = setup(t, '/r/Example/?rt_type=poll', noPager);
    const note = D.querySelector('[data-rt-ui="community-filter-note"]');
    assert.equal(note?.dataset.state, 'empty');
    assert.match(note.textContent, /No posts match these filters/);
    assert.match(note.textContent, /Checked 1 post on this page/);
    assert.equal(note.querySelector('[data-rt-community-continue]'), null);
    assert.ok(note.querySelector('[data-rt-community-clear]'));
  }
});

test('New sort end-of-feed reports checked count, oldest date, Reddit limit, search fallback and archive opt-in hint', async (t) => {
  const oldIso = '2026-11-10T12:00:00Z';
  const markup = sortedFeed()
    .replace('post-type="video"', 'id="t3_live1" created-timestamp="2026-11-20T12:00:00Z" post-type="video"')
    .replace('post-type="text"', 'id="t3_live2" created-timestamp="' + oldIso + '" post-type="text"');
  const { D, W, targets, controller } = setup(
    t,
    '/r/Example/new/?rt_type=video&f=flair_name%3A%22News%22&rt_nsfw=1',
    markup
  );
  let archiveCalls = 0;
  W.RTArchiveQuery = {
    search() {
      archiveCalls++;
      async function* g() {
        yield { items: [], hasMore: false };
      }
      return g();
    }
  };
  D.querySelector('[slot=load-after]').outerHTML =
    '<faceplate-batch><article><shreddit-post id="t3_live3" post-type="text" created-timestamp="2026-11-11T00:00:00Z"></shreddit-post></article></faceplate-batch>';
  await flush();
  const end = D.querySelector('[data-rt-ui="community-filter-end"]');
  assert.equal(end?.dataset.state, 'end');
  assert.match(end.textContent, /Checked 3 posts back to/);
  assert.match(end.textContent, /2026|Nov 10/);
  assert.match(end.textContent, /about 1,000 posts/);
  assert.equal(
    end.querySelector('[data-rt-community-archive]'),
    null,
    'no archive button when Use the archive is off'
  );
  assert.match(end.textContent, /Turn on Use the archive/);
  assert.equal(archiveCalls, 0);
  end.querySelector('[data-rt-community-search-older]').click();
  const url = new W.URL(targets.at(-1));
  assert.equal(url.pathname, '/r/Example/search/');
  assert.equal(url.searchParams.get('sort'), 'new');
  assert.equal(url.searchParams.get('t'), 'all');
  assert.equal(url.searchParams.get('type'), 'media');
  assert.equal(url.searchParams.get('rt_type'), 'video');
  assert.match(url.searchParams.get('q'), /subreddit:Example/);
  assert.match(url.searchParams.get('q'), /nsfw:yes/);
  assert.match(url.searchParams.get('q'), /flair:"News"/);
  void controller;
});

test('Arctic Shift continuation continues before oldest New post, deduplicates, filters and supports paging/retry/abort', async (t) => {
  const oldestIso = '2026-11-10T12:00:00.000Z';
  const oldestSec = Math.floor(Date.parse(oldestIso) / 1000);
  const markup = sortedFeed().replace(
    'post-type="text"',
    'id="t3_dup" created-timestamp="' + oldestIso + '" post-type="text"'
  );
  const { D, W, controller } = setup(t, '/r/Example/new/?rt_type=video', markup);
  const calls = [];
  let failNext = false,
    abortedSignal = null;
  const renderedCards = [];
  W.RTPostDiscovery = {
    archiveCard: (item, opts) => {
      renderedCards.push({ id: item.fullname, viewType: opts.viewType });
      const wrap = D.createElement('div');
      wrap.className = 'rt-native-card';
      wrap.dataset.fullname = item.fullname;
      wrap.textContent = item.title;
      return wrap;
    }
  };
  W.RTArchiveQuery = {
    search(opts) {
      calls.push({ ...opts, aborted: opts.signal?.aborted });
      abortedSignal = opts.signal;
      async function* gen() {
        if (failNext) throw Error('Archive timed out');
        if (!opts.cursor) {
          yield {
            items: [
              {
                id: 'dup',
                fullname: 't3_dup',
                kind: 'post',
                subreddit: 'Example',
                title: 'Already in live feed',
                url: 'https://youtu.be/dup',
                created: oldestSec,
                permalink: '/r/Example/comments/dup/'
              },
              {
                id: 'txt1',
                fullname: 't3_txt1',
                kind: 'post',
                subreddit: 'Example',
                title: 'Text post skipped',
                postType: 'text',
                created: oldestSec - 10,
                permalink: '/r/Example/comments/txt1/'
              },
              {
                id: 'vid1',
                fullname: 't3_vid1',
                kind: 'post',
                subreddit: 'Example',
                title: 'YouTube link match',
                postType: 'link',
                url: 'https://youtube.com/watch?v=123',
                domain: 'youtube.com',
                created: oldestSec - 20,
                permalink: '/r/Example/comments/vid1/'
              }
            ],
            hasMore: true,
            cursor: oldestSec - 19,
            searchedBackTo: oldestSec - 20,
            stalled: false
          };
        } else {
          yield {
            items: [
              {
                id: 'vid2',
                fullname: 't3_vid2',
                kind: 'post',
                subreddit: 'Example',
                title: 'Native video match',
                postType: 'video',
                created: oldestSec - 100,
                permalink: '/r/Example/comments/vid2/'
              }
            ],
            hasMore: false,
            cursor: null,
            searchedBackTo: oldestSec - 100,
            stalled: false
          };
        }
      }
      return gen();
    }
  };
  controller.setArchiveEnabled(true);
  D.querySelector('[slot=load-after]').outerHTML = '<faceplate-batch></faceplate-batch>';
  await flush();

  const startBtn = D.querySelector('[data-rt-community-archive]');
  assert.ok(startBtn);
  startBtn.click();
  await new Promise((resolve) => setTimeout(resolve, 20));

  assert.equal(calls.length, 1);
  assert.equal(
    calls[0].before,
    oldestSec + 1,
    'chronological New sort bounds archive before oldest live second + 1'
  );
  assert.equal(
    D.querySelector('[data-rt-community-archive]'),
    null,
    'Continue button hides once section is open'
  );
  const cont = D.querySelector('[data-rt-ui="community-archive-continuation"]');
  assert.ok(cont);
  assert.match(cont.textContent, /Coverage may be partial/);
  assert.doesNotMatch(cont.textContent, /complete/i);
  assert.deepEqual(
    renderedCards.map((c) => c.id),
    ['t3_vid1'],
    'skips duplicate ID and non-video text post, keeps external YouTube link'
  );

  // Error & Retry on page 2
  failNext = true;
  D.querySelector('[data-rt-community-archive-more]').click();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.match(cont.textContent, /Archive timed out/);
  failNext = false;
  D.querySelector('[data-rt-community-archive-retry]').click();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(calls.length, 3);
  assert.equal(calls[2].cursor, oldestSec - 19);
  assert.deepEqual(
    renderedCards.map((c) => c.id),
    ['t3_vid1', 't3_vid2']
  );
  assert.match(cont.textContent, /End of what Arctic Shift returned · Coverage may be partial/);

  // Changing filter or turning archive off clears and aborts.
  controller.setArchiveEnabled(false);
  assert.equal(D.querySelector('[data-rt-ui="community-archive-continuation"]'), null);
  assert.equal(abortedSignal?.aborted, true);
});

test('older archived posts can continue past 400 matching results', async (t) => {
  const { D, W, controller } = setup(t, '/r/Example/new/?rt_type=video', sortedFeed());
  let page = 0;
  W.RTArchiveQuery = {
    async *search() {
      const count = ++page;
      yield {
        items: Array.from({ length: 100 }, (_, i) => {
          const id = 'older' + ((count - 1) * 100 + i);
          return {
            id,
            fullname: 't3_' + id,
            kind: 'post',
            subreddit: 'Example',
            title: id,
            postType: 'video',
            created: 1500000000 - count * 100 - i,
            permalink: '/r/Example/comments/' + id + '/'
          };
        }),
        hasMore: count < 5,
        cursor: count < 5 ? String(count) : null
      };
    }
  };
  controller.setArchiveEnabled(true);
  D.querySelector('[slot=load-after]').outerHTML = '<faceplate-batch></faceplate-batch>';
  controller.refresh();
  D.querySelector('[data-rt-community-archive]').click();
  await flush();
  for (let i = 0; i < 4; i++) await controller.loadMoreArchive();
  assert.equal(controller.archiveCont.items.length, 500);
  assert.ok(controller.archiveCont.root.querySelector('[data-fullname="t3_older499"]'));
  assert.match(controller.archiveCont.foot.textContent, /End of what Arctic Shift returned/);
});
