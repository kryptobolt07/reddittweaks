const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { JSDOM } = require('jsdom');
const json = (value) => JSON.stringify(value);
const postCard = ({
  id = 'synthetic',
  author = 'Writer',
  subreddit = 'Alpha',
  title = 'Synthetic post',
  body = 'Synthetic body',
  created = '2023-11-14T22:13:20.000Z'
} = {}) =>
  `<shreddit-post id="t3_${id}" author="${author}" subreddit-name="${subreddit}" post-title="${title}" created-timestamp="${created}" post-type="text" permalink="/r/${subreddit}/comments/${id}/test/" score="5" comment-count="2"><div slot="text-body"><p>${body}</p></div></shreddit-post>`;
const commentCard = ({
  id = 'comment',
  postId = 'synthetic',
  author = 'Another',
  subreddit = 'Alpha',
  body = 'Synthetic comment',
  created = '2023-11-14T22:13:21.000Z',
  score = 4
} = {}) =>
  `<shreddit-profile-comment comment-id="t1_${id}" href="/r/${subreddit}/comments/${postId}/test/comment/${id}/"><div id="poster-info-t1_${id}"><a href="/user/${author}/">${author}</a></div><faceplate-timeago ts="${created}"></faceplate-timeago><div class="md"><p>${body}</p></div><shreddit-comment-action-row score="${score}" permalink="/r/${subreddit}/comments/${postId}/test/comment/${id}/"></shreddit-comment-action-row></shreddit-profile-comment>`;
const feedHtml = (cards, next = '') =>
  '<main><shreddit-feed>' +
  cards.join('') +
  (next ? '<faceplate-partial src="' + next.replaceAll('&', '&amp;') + '"></faceplate-partial>' : '') +
  '</shreddit-feed></main>';
function setup(
  t,
  {
    url = 'https://www.reddit.com/user/Example/search/?rt_list=saved',
    username = 'Example',
    fetcher,
    signedIn = true,
    bodyHtml = ''
  } = {}
) {
  const dom = new JSDOM(
      '<body>' +
        (signedIn
          ? '<shreddit-app user-logged-in="true" logged-in-user-id="t2_example"></shreddit-app>'
          : '<shreddit-app user-logged-in="false"></shreddit-app>') +
        bodyHtml +
        '</body>',
      { url, runScripts: 'outside-only' }
    ),
    W = dom.window,
    calls = [];
  t.after(() => W.close());
  W.AbortController = AbortController;
  W.document.cookie = 'csrf_token=synthetic';
  W.fetch = async (url, options) => {
    calls.push({ url: new URL(url), options });
    const me = new URL(url).pathname === '/user/me/';
    const response = {
      ok: true,
      status: 200,
      url: me
        ? username
          ? 'https://www.reddit.com/user/' + username + '/'
          : 'https://www.reddit.com/login/'
        : url,
      headers: new Headers(),
      text: async () => (me ? '<html></html>' : feedHtml([postCard()]))
    };
    return fetcher ? fetcher(new URL(url), options, response) : response;
  };
  for (const file of ['post-model.js', 'post-page-bridge.js'])
    W.eval(fs.readFileSync('extension/' + file, 'utf8'));
  const send = (input, id = crypto.randomUUID()) =>
    new Promise((resolve) => {
      const listener = (event) => {
        const result = JSON.parse(event.detail);
        if (result.id !== id) return;
        W.document.removeEventListener('rt-post-response', listener);
        resolve(result);
      };
      W.document.addEventListener('rt-post-response', listener);
      W.document.dispatchEvent(
        new W.CustomEvent('rt-post-request', { detail: json({ channel: 'own-list-test', id, ...input }) })
      );
    });
  return { W, calls, send };
}
for (const list of ['saved', 'hidden', 'upvoted', 'downvoted'])
  test(
    'own ' + list + ' uses native Shreddit HTML page 1 and validated profile_<list>-more-posts continuations',
    async (t) => {
      const next = '/svc/shreddit/profiles/profile_' + list + '-more-posts/new/?name=Example&after=opaque1';
      const s = setup(t, {
        fetcher: (url, options, response) =>
          url.pathname === '/user/me/'
            ? response
            : url.pathname.includes('more-posts')
              ? { ...response, text: async () => feedHtml([postCard({ id: 'page2', author: 'Second' })]) }
              : { ...response, text: async () => feedHtml([postCard()], next) }
      });
      const page1 = await s.send({ action: 'own-list', username: 'EXAMPLE', list });
      assert.equal(page1.ok, true, page1.error);
      assert.equal(page1.posts[0].author, 'Writer');
      assert.equal(page1.scanned, 1);
      assert.equal(page1.hasMore, true);
      assert.equal(page1.after, next);
      assert.equal(page1.incomplete, true);
      const page2 = await s.send({ action: 'own-list', username: 'EXAMPLE', list, after: page1.after });
      assert.equal(page2.ok, true, page2.error);
      assert.equal(page2.posts[0].id, 'page2');
      assert.equal(page2.posts[0].author, 'Second');
      assert.equal(page2.hasMore, false);
      assert.deepEqual(
        s.calls.map((c) => c.url.pathname),
        [
          '/user/me/',
          '/user/Example/' + list + '/',
          '/svc/shreddit/profiles/profile_' + list + '-more-posts/new/'
        ]
      );
      assert.equal(s.calls[0].options.redirect, 'follow');
      assert.equal(s.calls[1].options.headers.Accept, 'text/html');
      assert.match(s.calls[2].options.headers.Accept, /partial/);
      assert.equal(s.calls[2].url.searchParams.get('after'), 'opaque1');
      for (const call of s.calls.slice(1)) {
        assert.equal(call.url.origin, 'https://www.reddit.com');
        assert.equal(call.options.method, 'GET');
        assert.equal(call.options.credentials, 'include');
        assert.equal(call.options.redirect, 'error');
        assert.equal(call.options.cache, 'no-store');
      }
      assert.equal(page1.cookie, undefined);
    }
  );
test('Saved bridge normalizes comments and preserves Reddit order without an author restriction', async (t) => {
  const next = '/svc/shreddit/profiles/profile_saved-more-posts/new/?name=Example&after=c1';
  const s = setup(t, {
    fetcher: async (url, options, response) =>
      url.pathname === '/user/me/'
        ? response
        : {
            ...response,
            text: async () => feedHtml([commentCard(), postCard()], next)
          }
  });
  const result = await s.send({ action: 'own-list', username: 'Example', list: 'saved' });
  assert.equal(result.ok, true, result.error);
  assert.deepEqual(
    result.posts.map((p) => p.fullname),
    ['t1_comment', 't3_synthetic']
  );
  assert.equal(result.posts[0].kind, 'comment');
  assert.equal(result.posts[0].author, 'Another');
  assert.equal(result.posts[0].body, 'Synthetic comment');
  assert.equal(result.after, next);
  assert.equal(result.hasMore, true);
});
test('own-list reuses unvirtualized live cards on /user/<me>/<list>/ with zero list fetches', async (t) => {
  const next = '/svc/shreddit/profiles/profile_saved-more-posts/new/?name=Example&after=live1';
  const s = setup(t, {
    url: 'https://www.reddit.com/user/Example/saved/',
    bodyHtml: feedHtml([postCard({ id: 'live1', title: 'Live saved' }), commentCard({ id: 'lc1' })], next)
  });
  const result = await s.send({ action: 'own-list', username: 'Example', list: 'saved' });
  assert.equal(result.ok, true, result.error);
  assert.deepEqual(
    result.posts.map((p) => p.fullname),
    ['t3_live1', 't1_lc1']
  );
  assert.equal(result.after, next);
  assert.deepEqual(
    s.calls.map((c) => c.url.pathname),
    ['/user/me/'],
    'no network request for page 1 when live unvirtualized cards are present'
  );
});
test('own-list rejects forged, cross-list, wrong-name, and repeated continuations', async (t) => {
  for (const badNext of [
    'https://evil.test/svc/shreddit/profiles/profile_saved-more-posts/new/?name=Example&after=x',
    '/svc/shreddit/profiles/profile_hidden-more-posts/new/?name=Example&after=x',
    '/svc/shreddit/profiles/profile_saved-more-posts/new/?name=Other&after=x'
  ]) {
    const s = setup(t, {
      fetcher: (url, options, response) =>
        url.pathname === '/user/me/'
          ? response
          : { ...response, text: async () => feedHtml([postCard()], badNext) }
    });
    const r = await s.send({ action: 'own-list', username: 'Example', list: 'saved' });
    assert.equal(r.ok, false, badNext);
  }
  const next = '/svc/shreddit/profiles/profile_saved-more-posts/new/?name=Example&after=c1';
  const s = setup(t, {
    fetcher: (url, options, response) =>
      url.pathname === '/user/me/'
        ? response
        : { ...response, text: async () => feedHtml([postCard()], next) }
  });
  const p1 = await s.send({ action: 'own-list', username: 'Example', list: 'saved' });
  assert.equal(p1.ok, true);
  // Cross-list replay rejected with 0 extra fetches.
  const callsBefore = s.calls.length;
  const cross = await s.send({ action: 'own-list', username: 'Example', list: 'hidden', after: p1.after });
  assert.equal(cross.ok, false);
  assert.equal(s.calls.length, callsBefore);
  // Repeated cursor from Reddit is rejected.
  const repeated = await s.send({ action: 'own-list', username: 'Example', list: 'saved', after: p1.after });
  assert.equal(repeated.ok, false);
  assert.match(repeated.error, /repeated/);
});
test('identity action returns only the authenticated account name', async (t) => {
  const s = setup(t);
  const result = await s.send({ action: 'own-list-identity', username: 'Example' });
  assert.equal(result.username, 'Example');
  assert.equal(s.calls.length, 1);
  assert.deepEqual(Object.keys(result).sort(), ['channel', 'id', 'ok', 'username']);
});
for (const input of [
  { username: 'Other', list: 'saved' },
  { username: 'Example', list: 'friends' },
  { username: 'Example', list: 'history', after: 't3_cursor' },
  { username: 'Example', list: 'saved', after: 'https://other.test' },
  { username: 'Example', list: 'saved', url: 'https://other.test/' },
  { username: 'Example', list: 'saved', origin: 'https://other.test' },
  { username: 'Example', list: 'saved', method: 'POST' },
  { username: 'Example', list: 'saved', headers: { Authorization: 'synthetic' } }
])
  test('own-list bridge rejects invalid scope/input: ' + json(input), async (t) => {
    const s = setup(t);
    const result = await s.send({ action: 'own-list', ...input });
    assert.equal(result.ok, false);
    assert.equal(s.calls.length, 0);
  });
for (const url of [
  'https://other.test/user/Example/search/?rt_list=saved',
  'http://www.reddit.com/user/Example/search/?rt_list=saved',
  'https://www.reddit.com/r/Alpha/'
])
  test('own-list bridge rejects off-origin/insecure/nonprofile location: ' + url, async (t) => {
    const s = setup(t, { url });
    assert.equal((await s.send({ action: 'own-list', username: 'Example', list: 'saved' })).ok, false);
    assert.equal(s.calls.length, 0);
  });
test('signed-in account mismatch rejects before reading any list contents', async (t) => {
  const s = setup(t, { username: 'Other' });
  const result = await s.send({ action: 'own-list', username: 'Example', list: 'saved' });
  assert.equal(result.ok, false);
  assert.match(result.error, /only search your own lists/);
  assert.equal(s.calls.length, 1);
});
for (const status of [401, 403, 500])
  test('own-list HTTP ' + status + ' errors explicitly report incomplete access', async (t) => {
    const s = setup(t, {
      fetcher: (url, options, response) =>
        url.pathname === '/user/me/' ? response : { ...response, ok: false, status }
    });
    const result = await s.send({ action: 'own-list', username: 'Example', list: 'hidden' });
    assert.equal(result.ok, false);
    assert.match(result.error, status === 401 ? /Sign in/ : new RegExp('HTTP ' + status));
    assert.equal(result.posts, undefined);
  });
test('signed out and network failures do not become empty successful listings', async (t) => {
  const out = setup(t, { signedIn: false });
  const result = await out.send({ action: 'own-list', username: 'Example', list: 'saved' });
  assert.equal(result.ok, false);
  assert.match(result.error, /Sign in/);
  assert.equal(out.calls.length, 0, 'a signed-out page asks Reddit nothing');
  // A /user/me/ answer that is not a profile (signed out elsewhere) is not an account.
  const nameless = setup(t, { username: null });
  const unnamed = await nameless.send({ action: 'own-list', username: 'Example', list: 'saved' });
  assert.equal(unnamed.ok, false);
  assert.match(unnamed.error, /Sign in/);
  assert.deepEqual(
    nameless.calls.map((c) => c.url.pathname),
    ['/user/me/']
  );
  // The page's account changing while Reddit answers discards the answer.
  let swap;
  const switching = setup(t, {
    fetcher: (url, options, response) => {
      if (url.pathname === '/user/me/') swap();
      return response;
    }
  });
  swap = () =>
    switching.W.document.querySelector('shreddit-app').setAttribute('logged-in-user-id', 't2_other');
  assert.equal((await switching.send({ action: 'own-list-identity', username: 'Example' })).ok, false);
  // One redirect per account ID per page.
  const cached = setup(t);
  await cached.send({ action: 'own-list-identity', username: 'Example' });
  await cached.send({ action: 'own-list-identity', username: 'Example' });
  assert.equal(cached.calls.length, 1);
  const network = setup(t, {
    fetcher: () => {
      throw Error('Synthetic network failure');
    }
  });
  const failed = await network.send({ action: 'own-list', username: 'Example', list: 'saved' });
  assert.equal(failed.ok, false);
  assert.match(failed.error, /network failure/);
});
for (const html of [
  '<html>Login or error page</html>',
  feedHtml([commentCard()]),
  feedHtml(['<shreddit-post id="t3_broken"></shreddit-post>']),
  feedHtml([], '/svc/shreddit/profiles/profile_hidden-more-posts/new/?name=Example&after=empty'),
  feedHtml(Array.from({ length: 101 }, (_, i) => postCard({ id: 'p' + i })))
])
  test('malformed list pages are never treated as a complete/empty list: ' + html.slice(0, 80), async (t) => {
    const s = setup(t, {
      fetcher: (url, options, response) =>
        url.pathname === '/user/me/' ? response : { ...response, text: async () => html }
    });
    const result = await s.send({ action: 'own-list', username: 'Example', list: 'hidden' });
    assert.equal(result.ok, false);
    assert.equal(result.posts, undefined);
  });
test('History fetches HTML once and returns only normalized posts, never HTML/scripts', async (t) => {
  const html =
    '<main><shreddit-post id="t3_synthetic" author="Writer" subreddit-name="Alpha" post-title="Synthetic History" created-timestamp="2023-11-14T22:13:20.000Z" post-type="image" content-href="https://example.test/synthetic.jpg" permalink="/r/Alpha/comments/synthetic/test/" nsfw="false" spoiler="false" score="3" comment-count="2"><span slot="text-body">Synthetic body</span><span slot="post-flair">News</span></shreddit-post></main><script>privateState="synthetic-secret"</script>';
  const s = setup(t, {
    fetcher: (url, options, response) =>
      url.pathname === '/user/me/' ? response : { ...response, text: async () => html }
  });
  const result = await s.send({ action: 'own-list', username: 'Example', list: 'history' });
  assert.equal(result.ok, true);
  assert.equal(result.posts[0].title, 'Synthetic History');
  assert.equal(result.posts[0].author, 'Writer');
  assert.equal(result.posts[0].body, 'Synthetic body');
  assert.equal(result.posts[0].postType, 'image');
  assert.equal(result.posts[0].over18, false);
  assert.equal(result.scanned, 1);
  assert.equal(result.hasMore, false);
  assert.equal(result.incomplete, true);
  assert.equal(s.calls[1].url.pathname, '/user/Example/history/');
  assert.equal(s.calls[1].url.search, '');
  assert.doesNotMatch(json(result), /privateState|synthetic-secret|<script/);
});
for (const html of [
  '<html>Login or error page</html>',
  '<main><shreddit-post id="t3_synthetic" author="Writer"></shreddit-post></main>'
])
  test('History markup failure never becomes an empty complete result', async (t) => {
    const s = setup(t, {
      fetcher: (url, options, response) =>
        url.pathname === '/user/me/' ? response : { ...response, text: async () => html }
    });
    const result = await s.send({ action: 'own-list', username: 'Example', list: 'history' });
    assert.equal(result.ok, false);
    assert.match(result.error, /History/);
  });
test('History accepts an explicitly empty native feed', async (t) => {
  const s = setup(t, {
    fetcher: (url, options, response) =>
      url.pathname === '/user/me/'
        ? response
        : { ...response, text: async () => '<main><div id="empty-feed-content"></div></main>' }
  });
  const result = await s.send({ action: 'own-list', username: 'Example', list: 'history' });
  assert.equal(result.ok, true);
  assert.equal(result.posts.length, 0);
  assert.equal(result.incomplete, true);
});
test('bridge cancellation aborts the authenticated fetch and rejects the response', async (t) => {
  let started;
  const pending = new Promise((resolve) => (started = resolve));
  const s = setup(t, {
    fetcher: (url, options, response) =>
      url.pathname === '/user/me/'
        ? response
        : new Promise((resolve, reject) => {
            started(options.signal);
            options.signal.addEventListener('abort', () => reject(Error('aborted')), { once: true });
          })
  });
  const id = 'cancel-list',
    task = s.send({ action: 'own-list', username: 'Example', list: 'saved' }, id);
  const signal = await pending;
  s.W.document.dispatchEvent(
    new s.W.CustomEvent('rt-post-request', {
      detail: json({ channel: 'own-list-test', id, action: 'cancel' })
    })
  );
  const result = await task;
  assert.equal(signal.aborted, true);
  assert.equal(result.ok, false);
  assert.match(result.error, /cancelled/);
});
test('changing the list scope during a read rejects even on the same search pathname', async (t) => {
  let release;
  const pending = new Promise((resolve) => (release = resolve));
  const s = setup(t, {
    fetcher: async (url, options, response) => {
      if (url.pathname !== '/svc/shreddit/graphql') await pending;
      return response;
    }
  });
  const task = s.send({ action: 'own-list', username: 'Example', list: 'saved' });
  await new Promise((r) => setImmediate(r));
  s.W.history.pushState({}, '', '?rt_list=hidden');
  release();
  assert.equal((await task).ok, false);
});
