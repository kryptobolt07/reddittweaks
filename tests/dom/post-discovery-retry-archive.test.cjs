const { compactCss } = require('../helpers/css.cjs');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { raw, setup, arrivedLater, comment, deletedPage, filtered } = require('../helpers/post-discovery.cjs');

test('Retry loading resumes only the failed source at its retained continuation', async (t) => {
  let failing = true;
  const requests = [],
    { d } = setup(t, {
      url: 'https://www.reddit.com/user/Example/',
      reddit: async (input) => {
        requests.push({ key: input.kind, after: input.after });
        return { posts: [], hasMore: false };
      },
      publicReddit: async (input) => {
        requests.push({ key: 'public', after: input.after });
        if (!input.after) return { posts: [comment()], after: 'saved-public-cursor', hasMore: true };
        if (failing) throw Error('Reddit returned an unrecognized comment search response.');
        return {
          posts: [{ ...comment(), id: 'recovered', fullname: 't1_recovered', created_utc: 1699999900 }],
          hasMore: false
        };
      }
    });
  await d.ready;
  await d.loadReddit();
  await d.loadMore();
  await new Promise((r) => setImmediate(r));
  assert.equal(
    requests.filter((r) => r.after === 'saved-public-cursor').length,
    2,
    'automatic recovery is bounded'
  );
  assert.equal(d.batchAutoPaused, true);
  assert.equal(d.redMore['comment-public'], false);
  assert.ok(d.sourceErrors['comment-public']);
  const first = d.nodes.get(comment().fullname),
    pages = d.pages;
  assert.match(
    d.loading.querySelector('[data-rt-continuation-note]').textContent,
    /Existing results are kept/
  );
  failing = false;
  d.loading.querySelector('[data-rt-continuation-note] button').click();
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
  assert.equal(requests.filter((r) => r.key === 'post').length, 1);
  assert.equal(requests.filter((r) => r.key === 'comment').length, 1);
  assert.equal(
    requests.filter((r) => r.key === 'public' && !r.after).length,
    1,
    'retry does not restart at the newest page'
  );
  assert.equal(requests.at(-1).after, 'saved-public-cursor');
  assert.equal(d.nodes.get(comment().fullname), first);
  assert.equal(d.pages, pages + 1);
  assert.equal(d.sourceErrors['comment-public'], undefined);
  assert.equal(d.batchAutoPaused, false);
  assert.equal(d.loading.querySelector('[data-rt-continuation-note]'), null);
  assert.equal(d.nodes.get('t1_recovered').hidden, false);
});

test('retrying a Hot continuation preserves the loaded ranking instead of refreshing it', async (t) => {
  let failing = true;
  const { d } = setup(t, {
    url: 'https://www.reddit.com/user/Example/submitted/?sort=hot',
    reddit: async (input) => {
      if (!input.after) return { posts: [raw('first')], after: 'hot-next', hasMore: true };
      if (failing) throw Error('Reddit returned an unrecognized post search response.');
      return { posts: [raw('second', { created_utc: 1699999900 })], hasMore: false };
    }
  });
  await d.ready;
  await d.loadReddit();
  await d.loadMore();
  assert.equal(d.batchAutoPaused, true);
  failing = false;
  await d.loadReddit({ retry: true });
  assert.deepEqual([...d.live.keys()], ['first', 'second']);
  assert.equal(d.batchAutoPaused, false);
});

test('retrying a failed first page leaves completed overview sources alone', async (t) => {
  let failing = true;
  const { d, calls } = setup(t, {
    url: 'https://www.reddit.com/user/Example/',
    reddit: async (input) => {
      if (input.kind === 'post') {
        if (failing) throw Error('Reddit returned an unrecognized post search response.');
        return { posts: [raw()], hasMore: false };
      }
      return { posts: [comment()], hasMore: false };
    }
  });
  await d.ready;
  await d.loadReddit();
  assert.equal(d.batchAutoPaused, true);
  const card = d.nodes.get(comment().fullname);
  failing = false;
  await d.loadReddit({ retry: true });
  assert.deepEqual(
    calls.filter((c) => c.action === 'profile').map((c) => [c.kind, c.stream, c.after]),
    [
      ['post', undefined, undefined],
      ['comment', 'authenticated', undefined],
      ['comment', 'public', undefined],
      ['post', undefined, undefined]
    ]
  );
  assert.equal(d.nodes.get(comment().fullname), card);
  assert.equal(d.batchAutoPaused, false);
  assert.equal(d.sourceErrors.post, undefined);
});

test('continuation recovery excludes rate limits and cancels during its retry delay', async (t) => {
  for (const message of [
    'Reddit rate limit reached. Try again later.',
    'Reddit’s comment format changed. Comments could not be read.'
  ]) {
    let attempts = 0;
    const { d } = setup(t, {
      reddit: async (input) => {
        if (!input.after) return { posts: [raw()], after: 'next', hasMore: true };
        attempts++;
        throw Error(message);
      }
    });
    await d.ready;
    await d.loadReddit();
    await d.loadMore();
    assert.equal(attempts, 1);
    const limited = /rate limit/.test(message);
    assert.equal(d.status.dataset.error, String(!limited));
    assert.equal(d.sourceRetries.has('post'), limited);
    d.clearSourceRetries();
  }
  let failed;
  const failure = new Promise((r) => (failed = r)),
    { W, d, calls } = setup(t, {
      reddit: async (input) => {
        if (!input.after) return { posts: [raw()], after: 'next', hasMore: true };
        failed();
        throw Error('Reddit returned an unrecognized post search response.');
      }
    });
  await d.ready;
  await d.loadReddit();
  const loading = d.loadMore();
  await failure;
  await Promise.resolve();
  W.history.pushState({}, '', '/user/Other/submitted/');
  d.scan();
  await loading;
  assert.equal(calls.filter((c) => c.after === 'next').length, 1);
  assert.equal(d.context.username, 'Other');
  assert.equal(d.nodes.size, 0);
});

test('archive-only automatic profiles also prime one bounded extra page', async (t) => {
  const requests = [];
  let finish;
  const { W, d } = setup(t, {
    settings: { archiveDiscovery: true },
    archive: (input) => {
      requests.push(input);
      return input.before
        ? new Promise((r) => (finish = r))
        : Promise.resolve({ posts: [raw('first')], before: 1700000000, hasMore: true });
    }
  });
  await d.ready;
  d.reset();
  deletedPage(W);
  W.IntersectionObserver = class {
    observe() {}
    disconnect() {}
  };
  d.scan();
  d.autoDiscover = true;
  d.loading.getBoundingClientRect = () => ({ top: 10000, bottom: 10192 });
  await d.loadArchive();
  await new Promise((r) => setImmediate(r));
  assert.equal(requests.length, 2);
  assert.equal(requests[1].before, 1700000000);
  finish({ posts: [raw('second', { created_utc: 1699999900 })], before: 1699999900, hasMore: true });
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
  assert.equal(requests.length, 2);
  assert.equal(d.nodes.size, 2);
});

test('older native-horizon deferrals cannot strand a newer discovery behind another source boundary', async (t) => {
  const c = (id, time) => ({ ...comment(), id, fullname: 't1_' + id, created_utc: time });
  const { W, d, calls } = setup(t, {
    url: 'https://www.reddit.com/user/Example/',
    reddit: async (input) =>
      input.kind === 'post'
        ? {
            posts: [raw('inside', { created_utc: 1700000300 }), raw('older', { created_utc: 1700000100 })],
            after: 'post-next',
            hasMore: true
          }
        : input.after
          ? { posts: [c('hidden', 1700000250)], hasMore: false }
          : { posts: [c('nativecomment', 1700000400)], after: 'comment-next', hasMore: true }
  });
  await d.ready;
  d.feed
    .querySelector('shreddit-post')
    .setAttribute('created-timestamp', new Date(1700000200 * 1000).toISOString());
  const native = W.document.createElement('shreddit-profile-comment');
  native.setAttribute('comment-id', 't1_nativecomment');
  native.setAttribute('created-timestamp', new Date(1700000400 * 1000).toISOString());
  d.feed.prepend(native);
  const pager = W.document.createElement('faceplate-partial');
  pager.slot = 'load-after';
  pager.setAttribute('loading', 'programmatic');
  pager.setAttribute('src', '/svc/shreddit/profiles/profile_overview-more-posts/new/?after=native-next');
  d.feed.append(pager);
  await d.loadReddit();
  assert.equal(d.nodes.get('inside').hidden, true);
  assert.equal(d.nodes.get('older').dataset.deferred, 'older');
  d.advanceProfileBatch(true);
  await new Promise((r) => setImmediate(r));
  assert.equal(calls.filter((c) => c.action === 'profile').at(-1).after, 'comment-next');
  assert.equal(d.nodes.get('inside').hidden, false);
  assert.equal(d.nodes.get('t1_hidden').hidden, false);
  assert.equal(d.nodes.get('older').hidden, true);
  assert.equal(d.nodes.get('older').dataset.deferred, 'older');
});

test('a transient native comment timeout recovers automatically without publishing a Retry row', async (t) => {
  let attempts = 0;
  const { d } = setup(t, {
    url: 'https://www.reddit.com/user/Example/comments/',
    reddit: async () => ({ posts: [comment()], hasMore: false }),
    nativeRender: async (post, node) => {
      if (++attempts === 1) throw Error('Native card loading timed out.');
      node.innerHTML =
        '<shreddit-profile-comment comment-id="' +
        post.fullname +
        '"><p class="md">Recovered native comment</p></shreddit-profile-comment>';
    }
  });
  await d.ready;
  await d.loadReddit();
  await new Promise((r) => setImmediate(r));
  assert.equal(attempts, 2);
  assert.equal(d.nodes.get(comment().fullname).dataset.rtNativeState, 'ready');
  assert.equal(d.feed.querySelector('.rt-native-unavailable'), null);
  assert.match(d.feed.textContent, /Recovered native comment/);
  assert.equal(d.loading.hidden, true);
});

test('native retry is bounded, preserves its card identity and can be restarted manually', async (t) => {
  let attempts = 0,
    fail = true;
  const { d } = setup(t, {
    nativeRender: async (post, node) => {
      attempts++;
      if (fail) throw Error('Native card loading timed out.');
      node.innerHTML = '<shreddit-post id="' + post.fullname + '"></shreddit-post>';
    }
  });
  await d.ready;
  await d.loadReddit();
  await new Promise((r) => setImmediate(r));
  const node = d.nodes.get('abc12');
  assert.equal(attempts, 2);
  assert.equal(node.dataset.rtNativeState, 'failed');
  assert.match(node.querySelector('button').title, /timed out/);
  fail = false;
  node.querySelector('button').click();
  await new Promise((r) => setImmediate(r));
  assert.equal(attempts, 3);
  assert.equal(d.nodes.get('abc12'), node);
  assert.equal(node.dataset.rtNativeState, 'ready');
  assert.equal(node.querySelector('.rt-native-unavailable'), null);
});

test('definitive native errors do not enter automatic retry loops', async (t) => {
  for (const error of [
    'Reddit could not render this card (HTTP 404).',
    'Reddit returned no matching native card.',
    'Reddit asked us to wait. Try again shortly.'
  ]) {
    let attempts = 0;
    const { d } = setup(t, {
      nativeRender: async () => {
        attempts++;
        throw Error(error);
      }
    });
    await d.ready;
    await d.loadReddit();
    await new Promise((r) => setImmediate(r));
    assert.equal(attempts, 1);
    assert.equal(d.nodes.get('abc12').dataset.rtNativeState, 'failed');
  }
});

test('four concurrent comment hydrations keep publication ordered and their work bounded', async (t) => {
  const pending = [],
    started = [],
    base = 1700000000;
  let active = 0,
    maximum = 0;
  const { d } = setup(t, {
    url: 'https://www.reddit.com/user/Example/comments/',
    reddit: async () => ({
      posts: Array.from({ length: 8 }, (_, i) => ({
        ...comment(),
        id: 'parallel' + i,
        fullname: 't1_parallel' + i,
        created_utc: base - i
      })),
      hasMore: false
    }),
    nativeRender: async (post, node) => {
      active++;
      maximum = Math.max(maximum, active);
      started.push(post.id);
      await new Promise((r) => pending.push({ id: post.id, finish: r }));
      active--;
      node.innerHTML =
        '<shreddit-profile-comment comment-id="' + post.fullname + '"></shreddit-profile-comment>';
    }
  });
  await d.ready;
  await d.loadReddit();
  await new Promise((r) => setImmediate(r));
  assert.equal(started.length, 4);
  assert.equal(maximum, 4);
  const first = pending.shift();
  pending
    .splice(0)
    .reverse()
    .forEach((p) => p.finish());
  await new Promise((r) => setImmediate(r));
  assert.equal(started.length, 7);
  assert.equal(
    d.feed.querySelectorAll('.rt-native-card').length,
    0,
    'later native completions must stay behind the first comment'
  );
  first.finish();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(
    Array.from(d.feed.querySelectorAll('.rt-native-card'), (n) => n.dataset.fullname),
    ['t1_parallel0', 't1_parallel1', 't1_parallel2', 't1_parallel3']
  );
  for (let i = 0; i < 3; i++) {
    pending.splice(0).forEach((p) => p.finish());
    await new Promise((r) => setImmediate(r));
  }
  assert.equal(maximum, 4);
  assert.equal(started.length, 8);
  assert.equal(d.feed.querySelectorAll('.rt-native-card').length, 8);
  assert.equal(d.loading.hidden, true);
});

test('mixed native comment pages wait for the covered and hydrated combined prefix before appearing', async (t) => {
  let finishSearch, finishCard;
  const base = 1700000000,
    c = (id, offset) => ({ ...comment(), id, fullname: 't1_' + id, created_utc: base + offset });
  const { W, d } = setup(t, {
    url: 'https://www.reddit.com/user/Example/comments/',
    reddit: async () => ({ posts: [], hasMore: false }),
    publicReddit: () => new Promise((r) => (finishSearch = r)),
    nativeRender: async (post, node) => {
      await new Promise((r) => (finishCard = r));
      node.innerHTML =
        '<shreddit-profile-comment comment-id="' +
        post.fullname +
        '"><div><span class="text-12 relative"></span></div></shreddit-profile-comment>';
    }
  });
  await d.ready;
  const native = d.feed.firstElementChild;
  native.setAttribute('created-timestamp', new Date((base + 300) * 1000).toISOString());
  const load = d.loadReddit();
  await new Promise((r) => setImmediate(r));
  assert.equal(
    native.hasAttribute('data-rt-order-pending'),
    false,
    'cards Reddit already painted are never pulled back behind the gate'
  );
  finishSearch({ posts: [c('hidden', 200)], after: 'public-next', hasMore: true });
  await load;
  await new Promise((r) => setImmediate(r));
  assert.equal(native.hasAttribute('data-rt-order-pending'), false);
  const next = W.document.createElement('shreddit-profile-comment');
  next.setAttribute('comment-id', 't1_nativeolder');
  next.setAttribute('created-timestamp', new Date((base + 100) * 1000).toISOString());
  d.feed.insertBefore(next, d.loading);
  await new Promise((r) => setImmediate(r));
  assert.equal(
    next.hasAttribute('data-rt-order-pending'),
    true,
    'a new native page is gated in its mutation microtask'
  );
  assert.equal(d.feed.hasAttribute('data-rt-merge-waiting'), true);
  assert.equal(d.loading.hidden, false);
  finishCard();
  await new Promise((r) => setImmediate(r));
  assert.equal(d.nodes.get('t1_hidden').hidden, false);
  assert.equal(
    next.hasAttribute('data-rt-order-pending'),
    true,
    'source continuation still has newer undiscovered dates'
  );
  d.reddit = async () => ({ posts: [], hasMore: false });
  await d.loadMore();
  await new Promise((r) => setImmediate(r));
  assert.equal(next.hasAttribute('data-rt-order-pending'), false);
  assert.equal(d.feed.hasAttribute('data-rt-merge-waiting'), false);
  assert.equal(d.nodes.get('t1_hidden').nextElementSibling, next);
  assert.equal(d.feed.firstElementChild, native);
  assert.equal(d.loading.hidden, true);
});

test('the combined prefix continues searching while native cards and their next pager wait', async (t) => {
  let intersect, finish, finishCard;
  const requests = [],
    base = 1700000000;
  const { W, d } = setup(t, {
    url: 'https://www.reddit.com/user/Example/comments/',
    reddit: async () => ({ posts: [], hasMore: false }),
    publicReddit: (input) => {
      requests.push(input);
      return input.after
        ? new Promise((r) => (finish = r))
        : Promise.resolve({
            posts: Array.from({ length: 25 }, (_, i) => ({
              ...comment(),
              id: 'hidden' + i,
              fullname: 't1_hidden' + i,
              created_utc: base + 100 - i
            })),
            after: 'public-next',
            hasMore: true
          });
    },
    nativeRender: async (post, node) => {
      if (post.id === 'nexthidden') await new Promise((r) => (finishCard = r));
      node.innerHTML =
        '<shreddit-profile-comment comment-id="' +
        post.fullname +
        '"><div><span class="text-12 relative"></span></div></shreddit-profile-comment>';
    }
  });
  await d.ready;
  d.reset();
  W.IntersectionObserver = class {
    constructor(callback) {
      intersect = callback;
    }
    observe() {}
    disconnect() {}
  };
  d.scan();
  const native = d.feed.firstElementChild;
  arrivedLater(d);
  native.setAttribute('created-timestamp', new Date((base - 100) * 1000).toISOString());
  const pager = W.document.createElement('faceplate-partial');
  pager.slot = 'load-after';
  pager.setAttribute('loading', 'programmatic');
  pager.setAttribute('src', '/svc/shreddit/profiles/profile_comments-more-posts/new/?after=native-next');
  pager.innerHTML = '<shreddit-feed-page-loading></shreddit-feed-page-loading>';
  d.feed.append(pager);
  const style = W.document.createElement('style');
  style.textContent = fs.readFileSync('extension/post-discovery.css', 'utf8');
  W.document.head.append(style);
  d.loading.getBoundingClientRect = () => ({ top: 10000, bottom: 10192 });
  await d.loadReddit();
  await new Promise((r) => setImmediate(r));
  assert.equal(d.publishedCards.size, 25);
  assert.equal(requests.length, 1);
  assert.equal(native.hasAttribute('data-rt-order-pending'), true);
  assert.equal(
    d.nativeFeedLoading(),
    false,
    'only the combined tail owns the halo while native pagination waits'
  );
  assert.equal(W.getComputedStyle(native).display, 'none');
  assert.equal(W.getComputedStyle(pager).display, 'none');
  assert.notEqual(
    W.getComputedStyle(d.loading.querySelector('.rt-native-loading')).display,
    'none',
    'the shared native halo remains visible'
  );
  d.loading.getBoundingClientRect = () => ({ top: W.innerHeight * 2, bottom: W.innerHeight * 2 + 192 });
  intersect([{ target: d.loading, isIntersecting: true }]);
  await new Promise((r) => setImmediate(r));
  assert.equal(requests.length, 2);
  assert.equal(requests[1].after, 'public-next');
  d.loading.getBoundingClientRect = () => ({ top: 10000, bottom: 10192 });
  intersect([{ target: d.loading, isIntersecting: false }]);
  finish({
    posts: [{ ...comment(), id: 'nexthidden', fullname: 't1_nexthidden', created_utc: base + 50 }],
    hasMore: false
  });
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
  assert.equal(
    native.hasAttribute('data-rt-order-pending'),
    true,
    'waiting hydration must not reveal the older native page'
  );
  d.loading.getBoundingClientRect = () => ({ top: W.innerHeight * 2, bottom: W.innerHeight * 2 + 192 });
  intersect([{ target: d.loading, isIntersecting: true }]);
  await new Promise((r) => setImmediate(r));
  finishCard();
  await new Promise((r) => setImmediate(r));
  assert.equal(d.publishedCards.size, 26);
  assert.equal(native.hasAttribute('data-rt-order-pending'), false);
  assert.equal(d.nodes.get('t1_nexthidden').nextElementSibling, native);
  assert.equal(d.nativeFeedLoading(), true);
  assert.equal(requests.length, 2);
  assert.equal(pager.parentElement, d.feed);
});

test('native merge gates survive virtualization and are removed by filtering or opt-out', async (t) => {
  const { W, d } = setup(t, {
    reddit: async () => ({
      posts: [raw('hidden', { created_utc: 1700000300 })],
      after: 'next',
      hasMore: true
    })
  });
  await d.ready;
  const native = d.feed.firstElementChild;
  arrivedLater(d);
  native.setAttribute('created-timestamp', new Date(1700000200 * 1000).toISOString());
  await d.loadReddit();
  await new Promise((r) => setImmediate(r));
  assert.equal(native.hasAttribute('data-rt-order-pending'), true);
  const slot = W.document.createElement('div');
  slot.className = 'virtualized-placeholder';
  d.feed.replaceChild(slot, native);
  await new Promise((r) => setImmediate(r));
  assert.equal(slot.hasAttribute('data-rt-order-pending'), true);
  assert.equal(d.virtualNodes.get(slot), native);
  d.feed.replaceChild(native, slot);
  await new Promise((r) => setImmediate(r));
  assert.equal(slot.hasAttribute('data-rt-order-pending'), false);
  assert.equal(d.mergePendingNodes.has(slot), false);
  assert.equal(native.hasAttribute('data-rt-order-pending'), true);
  d.activityFilter = 'hidden';
  d.deduplicate();
  assert.equal(native.hasAttribute('data-rt-order-pending'), false);
  assert.equal(native.hidden, true);
  d.activityFilter = 'all';
  d.deduplicate();
  assert.equal(native.hasAttribute('data-rt-order-pending'), true);
  d.onSettings({ 'rt-settings-v1': { newValue: { postDiscovery: false } } }, 'local');
  assert.equal(native.hasAttribute('data-rt-order-pending'), false);
  assert.equal(native.hidden, false);
  assert.equal(native.parentElement, W.document.querySelector('shreddit-feed'));
  assert.equal(native.parentElement.hasAttribute('data-rt-merge-waiting'), false);
});

test('native pager detection ignores continuation markers embedded inside cards', async (t) => {
  const { W, d } = setup(t);
  await d.ready;
  await d.loadReddit();
  await new Promise((r) => setImmediate(r));
  const pager = () => {
    const node = W.document.createElement('faceplate-partial');
    node.slot = 'load-after';
    node.setAttribute('loading', 'programmatic');
    node.setAttribute('src', '/svc/shreddit/profiles/profile_posts-more-posts/new/?after=next');
    return node;
  };
  d.feed.firstElementChild.append(pager());
  d.nodes.get('abc12').append(pager());
  assert.equal(d.nativeContinuation(), null);
  const next = pager();
  d.feed.insertBefore(next, d.loading);
  assert.equal(d.nativeContinuation(), next);
});

test('failed automatic discovery releases retained native cards with a retryable status', async (t) => {
  const { d } = setup(t, {
    reddit: async () => {
      throw Error('Reddit returned an unrecognized profile response.');
    }
  });
  await d.ready;
  const native = d.feed.firstElementChild;
  arrivedLater(d);
  native.setAttribute('created-timestamp', new Date(1700000000 * 1000).toISOString());
  d.autoDiscover = true;
  d.deduplicate();
  assert.equal(native.hasAttribute('data-rt-order-pending'), true);
  await d.loadReddit();
  await new Promise((r) => setImmediate(r));
  assert.equal(native.hasAttribute('data-rt-order-pending'), false);
  assert.equal(d.feed.hasAttribute('data-rt-merge-waiting'), false);
  assert.equal(d.status.dataset.error, 'true');
  assert.match(d.status.textContent, /unrecognized/);
  assert.equal(d.discover.disabled, false);
});

test('a full older discovery buffer cannot strand the native prefix behind a shallower source', async (t) => {
  let intersect;
  const base = 1700000000,
    requests = [];
  const { W, d } = setup(t, {
    url: 'https://www.reddit.com/user/Example/',
    reddit: async (input) => {
      requests.push(input);
      return input.kind === 'post'
        ? {
            posts: [raw('native', { created_utc: base + 300 })],
            after: input.after ? null : 'next-post',
            hasMore: !input.after
          }
        : {
            posts: Array.from({ length: 25 }, (_, i) => ({
              ...comment(),
              id: 'older' + i,
              fullname: 't1_older' + i,
              created_utc: base + 100 - i
            })),
            hasMore: false
          };
    }
  });
  await d.ready;
  d.reset();
  W.IntersectionObserver = class {
    constructor(callback) {
      intersect = callback;
    }
    observe() {}
    disconnect() {}
  };
  d.scan();
  d.feed.firstElementChild.setAttribute('created-timestamp', new Date((base + 300) * 1000).toISOString());
  const older = W.document.createElement('shreddit-profile-comment');
  older.setAttribute('comment-id', 't1_nativeolder');
  older.setAttribute('created-timestamp', new Date((base + 200) * 1000).toISOString());
  d.feed.insertBefore(older, d.loading);
  const pager = W.document.createElement('shreddit-feed-load-more-observer');
  pager.setAttribute('cursor', 'native-next');
  d.feed.insertBefore(pager, d.loading);
  d.loading.getBoundingClientRect = () => ({ top: 10000, bottom: 10192 });
  await d.loadReddit();
  await new Promise((r) => setImmediate(r));
  assert.equal(d.pendingProfilePosts().length, 0);
  assert.equal(d.nodes.get('t1_older0').dataset.deferred, 'older');
  assert.equal(d.feed.hasAttribute('data-rt-merge-waiting'), true);
  d.loading.getBoundingClientRect = () => ({ top: W.innerHeight * 2, bottom: W.innerHeight * 2 + 192 });
  intersect([{ target: d.loading, isIntersecting: true }]);
  await new Promise((r) => setImmediate(r));
  assert.equal(requests.filter((r) => r.after === 'next-post').length, 1);
  assert.equal(d.feed.hasAttribute('data-rt-merge-waiting'), false);
  assert.equal(older.hasAttribute('data-rt-order-pending'), false);
  assert.equal(
    d.nodes.get('t1_older0').dataset.deferred,
    'older',
    'older discoveries still wait for the next native page'
  );
});

test('published native cards never disappear when a refresh or a deeper search begins', async (t) => {
  let finish;
  const { W, d } = setup(t, { reddit: () => new Promise((r) => (finish = r)) });
  await d.ready;
  const native = d.feed.firstElementChild;
  native.setAttribute('created-timestamp', new Date(1700000300 * 1000).toISOString());
  const initial = d.loadReddit();
  finish({ posts: [raw('first', { created_utc: 1700000200 })], hasMore: false });
  await initial;
  await new Promise((r) => setImmediate(r));
  assert.equal(native.hasAttribute('data-rt-order-pending'), false);
  assert.equal(d.publishedNative.has(native), true);
  const refresh = d.loadReddit();
  d.deduplicate();
  assert.equal(native.hasAttribute('data-rt-order-pending'), false);
  finish({ posts: [raw('newer', { created_utc: 1700000400 })], hasMore: false });
  await refresh;
  await new Promise((r) => setImmediate(r));
  assert.equal(native.hasAttribute('data-rt-order-pending'), false);
  assert.equal(native.parentElement, d.feed);
  assert.equal(d.nodes.get('newer').nextElementSibling, native);
  assert.equal(W.document.querySelectorAll('#t3_native').length, 1);
});

test('a batch preserves its reading anchor through enrichment and nested loader reconciliation', async (t) => {
  const { W, d } = setup(t, {
    reddit: async () => ({
      posts: [raw('above', { created_utc: 1700000200 }), raw('reader', { created_utc: 1700000100 })],
      hasMore: false
    })
  });
  await d.ready;
  await d.loadReddit();
  await new Promise((r) => setImmediate(r));
  const reader = d.nodes.get('reader'),
    moves = [],
    feed = d.feed;
  let extra = 0;
  Object.defineProperty(W, 'scrollY', { value: 700, writable: true });
  feed.getBoundingClientRect = () => ({ height: 1400 + extra });
  reader.getBoundingClientRect = () => ({
    top: 80 + extra - (W.scrollY - 700),
    bottom: 480 + extra - (W.scrollY - 700),
    height: 400
  });
  feed.style.setProperty('min-height', '20px', 'important');
  feed.style.setProperty('overflow-anchor', 'auto', 'important');
  W.scrollBy = ({ top }) => {
    moves.push(top);
    W.scrollY += top;
  };
  const decorate = d.decorateNative.bind(d);
  d.decorateNative = (post, node) => {
    if (post.id === 'above') extra = 120;
    return decorate(post, node);
  };
  d.render();
  assert.deepEqual(moves, [120], 'correct once after decoration, reconciliation and loader updates');
  assert.equal(reader.getBoundingClientRect().top, 80);
  assert.equal(feed.style.getPropertyValue('min-height'), '20px');
  assert.equal(feed.style.getPropertyPriority('min-height'), 'important');
  assert.equal(feed.style.getPropertyValue('overflow-anchor'), 'auto');
  assert.equal(feed.style.getPropertyPriority('overflow-anchor'), 'important');
  d.render();
  assert.deepEqual(moves, [120], 'unchanged batches cannot correct the viewport again');
});

test('loader updates protect the reading position while they write, and skip layout work when nothing changes', async (t) => {
  const { W, d } = setup(t);
  await d.ready;
  await d.loadReddit();
  await new Promise((r) => setImmediate(r));
  const reader = d.nodes.get('abc12'),
    feed = d.feed;
  let height = 1200;
  Object.defineProperty(W, 'innerHeight', { value: 500 });
  Object.defineProperty(W, 'scrollY', { value: 700, writable: true });
  feed.getBoundingClientRect = () => ({ height });
  reader.getBoundingClientRect = () => ({
    top: 80 - (W.scrollY - 700),
    bottom: 480 - (W.scrollY - 700),
    height: 400
  });
  d.moreReddit = true;
  const moves = [];
  W.scrollBy = ({ top }) => {
    moves.push(top);
    W.scrollY += top;
  };
  // A write that temporarily drops the feed height (moving the loader) must not clamp the viewport.
  feed.append(W.document.createElement('div'));
  const append = feed.append.bind(feed);
  feed.append = (...nodes) => {
    height = 500;
    const effective = Math.max(height, parseFloat(feed.style.minHeight) || 0);
    W.scrollY = Math.min(W.scrollY, Math.max(0, effective - W.innerHeight));
    append(...nodes);
    height = 1200;
  };
  d.updateProfileLoading();
  assert.equal(W.scrollY, 700, 'the protected write keeps the reader in place');
  assert.equal(reader.getBoundingClientRect().top, 80);
  assert.deepEqual(moves, []);
  assert.equal(feed.style.minHeight, '');
  assert.equal(feed.style.overflowAnchor, '');
  assert.equal(feed.lastElementChild, d.loading);
  await new Promise((r) => setImmediate(r));
  d.prefetchProfilePage = () => {};
  d.flushVirtualization = () => {};
  let transactions = 0;
  const run = d.withFeedViewport.bind(d);
  d.withFeedViewport = (fn) => {
    transactions++;
    return run(fn);
  };
  d.updateProfileLoading();
  assert.equal(transactions, 0, 'an unchanged loader runs no viewport transaction');
});

test('a gated native duplicate cannot collapse its already displayed peer during bottom pagination', async (t) => {
  const { W, d } = setup(t, {
    reddit: async () => ({
      posts: [raw('shown', { created_utc: 1700000200 }), raw('reader', { created_utc: 1700000100 })],
      hasMore: false
    })
  });
  await d.ready;
  await d.loadReddit();
  await new Promise((r) => setImmediate(r));
  const shown = d.nodes.get('shown'),
    reader = d.nodes.get('reader');
  d.sourceFrontiers.set('post', { more: true, floor: 1700000300 });
  d.moreReddit = true;
  const native = W.document.createElement('shreddit-post');
  native.id = 't3_shown';
  native.setAttribute('created-timestamp', new Date(1700000200 * 1000).toISOString());
  d.feed.insertBefore(native, d.loading);
  await new Promise((r) => setImmediate(r));
  assert.equal(native.hasAttribute('data-rt-order-pending'), true);
  assert.equal(shown.hidden, false, 'the peer remains visible until native content can actually appear');
  assert.ok(shown.compareDocumentPosition(reader) & W.Node.DOCUMENT_POSITION_FOLLOWING);
  assert.equal(reader.hidden, false);
  assert.equal(d.nodes.get('shown'), shown);
  d.sourceFrontiers.set('post', { more: false, floor: -Infinity });
  d.moreReddit = false;
  d.deduplicate();
  assert.equal(native.hasAttribute('data-rt-order-pending'), false);
  assert.equal(shown.hidden, true, 'normal deduplication resumes once the native card is visible');
});

test('profile loading suppresses supplemental progress bars while retaining halos and media controls', async (t) => {
  const { W, d } = setup(t);
  await d.ready;
  const css = W.document.createElement('style');
  css.textContent = fs.readFileSync('extension/post-discovery.css', 'utf8');
  W.document.head.append(css);
  const bar = W.document.createElement('faceplate-progress');
  d.feed.insertBefore(bar, d.loading);
  const pager = W.document.createElement('faceplate-partial');
  pager.slot = 'load-after';
  pager.innerHTML = '<faceplate-progress></faceplate-progress>';
  d.feed.insertBefore(pager, d.loading);
  const shadow = d.feed.attachShadow({ mode: 'open' });
  shadow.innerHTML =
    '<faceplate-progress></faceplate-progress><shreddit-loading></shreddit-loading><slot></slot>';
  const loader = d.loading.querySelector('shreddit-feed-page-loading');
  loader.attachShadow({ mode: 'open' }).innerHTML =
    '<progress></progress><shreddit-loading></shreddit-loading>';
  const native = d.feed.querySelector('shreddit-post');
  native.attachShadow({ mode: 'open' }).innerHTML = '<progress data-video-progress></progress>';
  assert.notEqual(W.getComputedStyle(bar).display, 'none', 'an unclaimed native feed keeps its loader');
  d.updateProfileLoading();
  d.observeNativeLoading();
  assert.equal(W.getComputedStyle(bar).display, 'none');
  assert.equal(W.getComputedStyle(pager.firstElementChild).display, 'none');
  assert.match(shadow.querySelector('style').textContent, /faceplate-progress,progress/);
  assert.ok(shadow.querySelector('shreddit-loading'));
  assert.ok(loader.shadowRoot.querySelector('shreddit-loading'));
  assert.equal(native.shadowRoot.querySelector('style'), null);
  const styles = [...d.nativeLoadingStyles];
  d.observeNativeLoading();
  assert.equal(d.nativeLoadingStyles.size, styles.length, 'repeated scans do not add styles repeatedly');
  d.onSettings({ 'rt-settings-v1': { newValue: { postDiscovery: false } } }, 'local');
  assert.equal(shadow.querySelector('style'), null);
  assert.equal(loader.shadowRoot.querySelector('style'), null);
  assert.notEqual(W.getComputedStyle(bar).display, 'none');
  assert.ok(native.shadowRoot.querySelector('[data-video-progress]'));
});

test('native separators remain visible around controls, feed and loader', async (t) => {
  const { W, d } = setup(t);
  await d.ready;
  const style = W.document.createElement('style');
  style.textContent = fs.readFileSync('extension/post-discovery.css', 'utf8');
  W.document.head.append(style);
  const rule = () => {
    const hr = W.document.createElement('hr');
    hr.className = 'border-0 border-b-sm border-solid border-b-neutral-border-weak';
    return hr;
  };
  const before = rule(),
    after = rule(),
    toolbar = rule(),
    leading = rule(),
    tail = rule();
  d.host.before(before);
  d.host.after(after);
  d.toolbar.append(toolbar);
  d.feed.prepend(leading);
  d.feed.insertBefore(tail, d.loading);
  d.busy = true;
  d.updateProfileLoading();
  const loader = d.loading.firstElementChild;
  loader.attachShadow({ mode: 'open' }).innerHTML =
    '<hr class="border-0 border-b-sm border-solid border-b-neutral-border-weak"><shreddit-loading></shreddit-loading>';
  d.observeNativeLoading();
  assert.doesNotMatch(loader.shadowRoot.querySelector('style').textContent, /hr/);
  assert.ok(loader.shadowRoot.querySelector('shreddit-loading'));
  for (const hr of [before, after, toolbar, leading, tail])
    assert.notEqual(W.getComputedStyle(hr).display, 'none');
});

test('native standalone rules follow hidden feed runs through filtering, virtualization and opt-out', async (t) => {
  const { W, d } = setup(t);
  await d.ready;
  arrivedLater(d);
  const css = W.document.createElement('style');
  css.textContent = fs.readFileSync('extension/post-discovery.css', 'utf8');
  W.document.head.append(css);
  const feed = d.feed,
    first = feed.querySelector('shreddit-post'),
    makeRule = () => {
      const rule = W.document.createElement('hr');
      rule.className = 'border-0 border-b-sm border-solid border-b-neutral-border-weak';
      return rule;
    },
    makeCard = (id) => {
      const node = W.document.createElement('shreddit-post');
      node.id = 't3_' + id;
      node.setAttribute('created-timestamp', new Date(1700000000 * 1000).toISOString());
      return node;
    };
  first.setAttribute('created-timestamp', new Date(1700000000 * 1000).toISOString());
  const second = makeCard('second'),
    third = makeCard('third'),
    a = makeRule(),
    b = makeRule(),
    c = makeRule(),
    unrelated = W.document.createElement('hr');
  feed.insertBefore(a, first);
  feed.insertBefore(second, d.loading);
  feed.insertBefore(b, second);
  feed.insertBefore(c, d.loading);
  feed.insertBefore(third, d.loading);
  feed.insertBefore(unrelated, d.loading);
  d.autoDiscover = true;
  d.deduplicate();
  for (const node of [a, b, c])
    assert.equal(W.getComputedStyle(node).display, 'none', 'empty gated run has no orphan rules');
  assert.notEqual(W.getComputedStyle(unrelated).display, 'none');
  const slot = W.document.createElement('div');
  slot.className = 'virtualized-placeholder';
  b.replaceWith(slot);
  d.trackVirtualization([{ target: feed, addedNodes: [slot], removedNodes: [b] }]);
  d.deduplicate();
  assert.equal(slot.hasAttribute('data-rt-rule-collapsed'), true);
  assert.equal(b.hasAttribute('data-rt-rule-collapsed'), false);
  slot.replaceWith(b);
  d.trackVirtualization([{ target: feed, addedNodes: [b], removedNodes: [slot] }]);
  d.deduplicate();
  assert.equal(slot.hasAttribute('data-rt-rule-collapsed'), false);
  assert.equal(b.hasAttribute('data-rt-rule-collapsed'), true);
  d.autoDiscover = false;
  d.activityFilter = 'deleted';
  third.setAttribute('item-state', 'deleted');
  d.deduplicate();
  assert.equal(first.hidden, true);
  assert.equal(second.hidden, true);
  assert.equal(third.hidden, false);
  assert.equal(a.hasAttribute('data-rt-rule-collapsed'), false);
  assert.equal(b.hasAttribute('data-rt-rule-collapsed'), true);
  assert.equal(c.hasAttribute('data-rt-rule-collapsed'), true);
  const cardSlot = W.document.createElement('div');
  cardSlot.className = 'virtualized-placeholder';
  second.replaceWith(cardSlot);
  d.trackVirtualization([{ target: feed, addedNodes: [cardSlot], removedNodes: [second] }]);
  d.deduplicate();
  assert.equal(cardSlot.hidden, true);
  assert.equal(b.hasAttribute('data-rt-rule-collapsed'), true);
  cardSlot.replaceWith(second);
  d.trackVirtualization([{ target: feed, addedNodes: [second], removedNodes: [cardSlot] }]);
  d.activityFilter = 'hidden';
  d.deduplicate();
  for (const node of [a, b, c]) assert.equal(node.hasAttribute('data-rt-rule-collapsed'), true);
  d.activityFilter = 'all';
  d.deduplicate();
  for (const node of [a, b, c]) assert.equal(node.hasAttribute('data-rt-rule-collapsed'), false);
  assert.equal(first.hidden, false);
  assert.equal(second.hidden, false);
  assert.equal(third.hidden, false);
  d.activityFilter = 'hidden';
  d.deduplicate();
  d.onSettings({ 'rt-settings-v1': { newValue: { postDiscovery: false } } }, 'local');
  for (const node of [a, b, c]) {
    assert.equal(node.hasAttribute('data-rt-rule-collapsed'), false);
    assert.equal(node.parentElement, feed);
  }
  assert.equal(second.hidden, false);
});

test('visible discovery cards and unrelated children preserve native rule boundaries', async (t) => {
  const { W, d } = setup(t);
  await d.ready;
  const feed = d.feed,
    first = feed.querySelector('shreddit-post'),
    a = W.document.createElement('hr'),
    b = W.document.createElement('hr'),
    card = W.document.createElement('div'),
    other = W.document.createElement('div');
  for (const node of [a, b])
    node.className = 'border-0 border-b-sm border-solid border-b-neutral-border-weak';
  card.dataset.rtUi = 'activity-item';
  feed.insertBefore(a, first);
  feed.insertBefore(card, d.loading);
  feed.insertBefore(b, d.loading);
  feed.insertBefore(other, d.loading);
  d.activityFilter = 'hidden';
  d.deduplicate();
  assert.equal(first.hidden, true);
  assert.equal(a.hasAttribute('data-rt-rule-collapsed'), false);
  assert.equal(b.hasAttribute('data-rt-rule-collapsed'), false);
  card.hidden = true;
  d.deduplicate();
  assert.equal(a.hasAttribute('data-rt-rule-collapsed'), true);
  assert.equal(b.hasAttribute('data-rt-rule-collapsed'), true);
  assert.equal(other.parentElement, feed);
});

test('merge waiting keeps native posts inside pager wrappers visible', async (t) => {
  const { W, d } = setup(t);
  await d.ready;
  const style = W.document.createElement('style');
  style.textContent = fs.readFileSync('extension/post-discovery.css', 'utf8');
  W.document.head.append(style);
  const batch = W.document.createElement('faceplate-batch'),
    makeCard = (id, tag = 'shreddit-post') => {
      const card = W.document.createElement('article');
      card.innerHTML = '<' + tag + ' id="' + id + '">Native content</' + tag + '>';
      return card;
    },
    rule = () => {
      const hr = W.document.createElement('hr');
      hr.className = 'border-0 border-b-sm border-solid border-b-neutral-border-weak';
      return hr;
    };
  const first = makeCard('first');
  first.firstElementChild.setAttribute('created-timestamp', '2023-11-14T22:20:00Z');
  batch.append(first);
  const wrappers = [],
    rules = [];
  for (let i = 0; i < 7; i++) {
    const hr = rule(),
      wrapper = W.document.createElement('shreddit-feed-load-more-observer');
    wrapper.append(makeCard('card' + i, i === 6 ? 'shreddit-profile-comment' : 'shreddit-post'));
    batch.append(hr, wrapper);
    rules.push(hr);
    wrappers.push(wrapper);
  }
  const last = rule(),
    empty = W.document.createElement('shreddit-feed-load-more-observer');
  batch.append(last, empty);
  const pending = W.document.createElement('shreddit-post');
  pending.id = 't3_pending';
  pending.setAttribute('created-timestamp', '2023-11-14T22:13:20Z');
  d.feed.replaceChildren(batch, pending, d.loading);
  d.publishedNative.add(batch);
  d.autoDiscover = true;
  d.deduplicate();
  assert.equal(batch.hasAttribute('data-rt-order-pending'), false);
  assert.notEqual(W.getComputedStyle(batch).display, 'none');
  assert.equal(pending.hasAttribute('data-rt-order-pending'), true);
  assert.equal(d.feed.hasAttribute('data-rt-merge-waiting'), true);
  for (const wrapper of wrappers)
    assert.notEqual(
      W.getComputedStyle(wrapper).display,
      'none',
      'a pager containing a native post or comment remains visible'
    );
  assert.equal(W.getComputedStyle(empty).display, 'none', 'an empty continuation remains paused');
  for (const hr of [...rules, last])
    assert.equal(
      hr.hasAttribute('data-rt-rule-collapsed'),
      false,
      'card-bearing wrappers preserve boundaries'
    );
});

test('nested native batches collapse repeated pager rules without crossing card or content boundaries', async (t) => {
  const { W, d } = setup(t);
  await d.ready;
  const feed = d.feed,
    batch = W.document.createElement('faceplate-batch'),
    rule = () => {
      const n = W.document.createElement('hr');
      n.className = 'border-0 border-b-sm border-solid border-b-neutral-border-weak';
      return n;
    },
    card = (id) => {
      const n = W.document.createElement('article');
      n.innerHTML =
        '<shreddit-post id="t3_' +
        id +
        '"><div slot="text-body"><hr class="border-0 border-b-sm border-solid border-b-neutral-border-weak"></div></shreddit-post>';
      return n;
    },
    pager = () => W.document.createElement('shreddit-feed-load-more-observer');
  const first = card('first'),
    second = card('second'),
    boundary = rule(),
    stack = Array.from({ length: 8 }, rule);
  batch.append(first, boundary, second);
  for (const hr of stack) batch.append(pager(), hr);
  feed.replaceChildren(batch, d.loading);
  d.deduplicate();
  assert.equal(boundary.hasAttribute('data-rt-rule-collapsed'), false);
  assert.equal(second.querySelector('hr').hasAttribute('data-rt-rule-collapsed'), false);
  assert.deepEqual(
    stack.map((n) => n.hasAttribute('data-rt-rule-collapsed')),
    [false, true, true, true, true, true, true, true]
  );
  const extra = rule();
  batch.append(pager(), extra);
  await new Promise((r) => setImmediate(r));
  assert.equal(
    extra.hasAttribute('data-rt-rule-collapsed'),
    true,
    'native reinsertion is reconciled asynchronously'
  );
  const slot = W.document.createElement('div');
  slot.className = 'virtualized-placeholder';
  stack[1].replaceWith(slot);
  await new Promise((r) => setImmediate(r));
  assert.equal(slot.hasAttribute('data-rt-rule-collapsed'), true);
  slot.replaceWith(stack[1]);
  await new Promise((r) => setImmediate(r));
  assert.equal(stack[1].hasAttribute('data-rt-rule-collapsed'), true);
  const other = W.document.createElement('div'),
    separate = rule(),
    renderedPager = pager(),
    afterPager = rule();
  other.textContent = 'unrelated content';
  renderedPager.getBoundingClientRect = () => ({ height: 20 });
  batch.append(other, separate, renderedPager, afterPager);
  await new Promise((r) => setImmediate(r));
  assert.equal(separate.hasAttribute('data-rt-rule-collapsed'), false);
  assert.equal(afterPager.hasAttribute('data-rt-rule-collapsed'), false, 'a rendered pager is a boundary');
  const pagerSlot = W.document.createElement('div');
  pagerSlot.className = 'virtualized-placeholder';
  pagerSlot.getBoundingClientRect = () => ({ height: 20 });
  renderedPager.replaceWith(pagerSlot);
  await new Promise((r) => setImmediate(r));
  assert.equal(
    afterPager.hasAttribute('data-rt-rule-collapsed'),
    false,
    'a rendered pager placeholder is a boundary'
  );
  stack[1].replaceWith(slot);
  await new Promise((r) => setImmediate(r));
  assert.equal(slot.hasAttribute('data-rt-rule-collapsed'), true);
  d.reset();
  assert.equal(slot.hasAttribute('data-rt-rule-collapsed'), false);
  for (const hr of [...stack, extra, separate, afterPager])
    assert.equal(hr.hasAttribute('data-rt-rule-collapsed'), false);
});

test('opt-out restores a native rule while its virtualization placeholder is still mounted', async (t) => {
  const { W, d } = setup(t);
  await d.ready;
  arrivedLater(d);
  const feed = d.feed,
    card = feed.querySelector('shreddit-post'),
    rule = W.document.createElement('hr');
  card.setAttribute('created-timestamp', new Date(1700000000 * 1000).toISOString());
  rule.className = 'border-0 border-b-sm border-solid border-b-neutral-border-weak';
  feed.insertBefore(rule, d.loading);
  d.autoDiscover = true;
  d.deduplicate();
  assert.equal(rule.hasAttribute('data-rt-rule-collapsed'), true);
  const slot = W.document.createElement('div');
  slot.className = 'virtualized-placeholder';
  rule.replaceWith(slot);
  await new Promise((r) => setImmediate(r));
  assert.equal(d.virtualNodes.get(slot), rule);
  assert.equal(slot.hasAttribute('data-rt-rule-collapsed'), true);
  assert.equal(rule.hasAttribute('data-rt-rule-collapsed'), false);
  d.onSettings({ 'rt-settings-v1': { newValue: { postDiscovery: false } } }, 'local');
  assert.equal(slot.hasAttribute('data-rt-rule-collapsed'), false);
  assert.equal(rule.hasAttribute('data-rt-rule-collapsed'), false);
  slot.replaceWith(rule);
  assert.equal(rule.parentElement, feed);
  assert.equal(rule.className, 'border-0 border-b-sm border-solid border-b-neutral-border-weak');
});

test('scrolled viewport style transactions do not feed back into the loading observer or starve timers', async (t) => {
  const { W, d } = setup(t);
  await d.ready;
  await d.loadReddit();
  await new Promise((r) => setImmediate(r));
  const reader = d.nodes.get('abc12');
  Object.defineProperty(W, 'scrollY', { value: 500, writable: true });
  d.feed.getBoundingClientRect = () => ({ height: 1200 });
  reader.getBoundingClientRect = () => ({ top: 80, bottom: 280, height: 200 });
  let updates = 0;
  const update = d.updateProfileLoading.bind(d);
  d.updateProfileLoading = () => {
    if (++updates > 5) d.nativeLoadingObserver.disconnect();
    return update();
  };
  d.render();
  updates = 0;
  let timerRan = false;
  await new Promise((resolve) =>
    W.setTimeout(() => {
      timerRan = true;
      resolve();
    }, 0)
  );
  assert.equal(timerRan, true);
  assert.equal(
    updates,
    0,
    'viewport min-height/overflow-anchor writes must not recursively schedule loader updates'
  );
  const native = W.document.createElement('shreddit-feed-page-loading');
  native.attachShadow({ mode: 'open' }).innerHTML = '<shreddit-loading></shreddit-loading>';
  d.feed.append(native);
  d.observeNativeLoading();
  await new Promise((r) => setImmediate(r));
  assert.ok(updates > 0, 'actual native loading changes remain observed');
  assert.ok(updates <= 3, 'native loading settles instead of restarting its own viewport transaction');
});

test('painted native cards stay visible while a later native page waits only for the bounded budget', async (t) => {
  let finish;
  const { W, d, clock } = setup(t, {
    clock: true,
    timing: { nativeWaitMs: 30, sourceWaitMs: 60000 },
    reddit: () => new Promise((r) => (finish = r))
  });
  await d.ready;
  const painted = d.feed.firstElementChild;
  painted.setAttribute('created-timestamp', new Date(1700000300 * 1000).toISOString());
  d.autoDiscover = true;
  const load = d.loadReddit();
  d.deduplicate();
  assert.equal(
    painted.hasAttribute('data-rt-order-pending'),
    false,
    'cards Reddit already painted are never hidden again'
  );
  const next = W.document.createElement('shreddit-post');
  next.id = 't3_next';
  next.setAttribute('created-timestamp', new Date(1700000100 * 1000).toISOString());
  d.feed.insertBefore(next, d.loading);
  d.deduplicate();
  assert.equal(
    next.hasAttribute('data-rt-order-pending'),
    true,
    'a later native page waits for discovery coverage'
  );
  await clock.tickAsync(90);
  assert.equal(
    next.hasAttribute('data-rt-order-pending'),
    false,
    'a silent source cannot hold the native page past its budget'
  );
  assert.equal(d.feed.hasAttribute('data-rt-merge-waiting'), false);
  finish({ posts: [raw('late', { created_utc: 1700000200 })], hasMore: false });
  await load;
  await new Promise((r) => setImmediate(r));
  assert.equal(d.nodes.get('late').hidden, false);
  assert.ok(
    d.nodes.get('late').compareDocumentPosition(next) & W.Node.DOCUMENT_POSITION_FOLLOWING,
    'a late discovery is still placed by date'
  );
  assert.ok(painted.compareDocumentPosition(d.nodes.get('late')) & W.Node.DOCUMENT_POSITION_FOLLOWING);
});

test('an unanswered source stops holding back the other sources after its budget', async (t) => {
  const { d, clock } = setup(t, {
    clock: true,
    timing: { sourceWaitMs: 30 },
    settings: { postDiscovery: true, archiveDiscovery: true },
    reddit: async () => ({ posts: [raw('found', { created_utc: 1700000200 })], hasMore: false }),
    archive: () => new Promise(() => {})
  });
  await d.ready;
  d.loadArchive();
  await d.loadReddit();
  await new Promise((r) => setImmediate(r));
  assert.equal(d.publishedCards.has('found'), false, 'a fresh archive request still bounds the date order');
  await clock.tickAsync(90);
  await new Promise((r) => setImmediate(r));
  assert.equal(d.publishedCards.has('found'), true);
  assert.equal(d.nodes.get('found').hidden, false);
  assert.equal(d.archiveBusy, true, 'the archive request itself is not cancelled');
});

test('automatic discovery and Refresh start Reddit search and the archive together', async (t) => {
  const archiveCalls = [];
  const { d, calls } = setup(t, {
    settings: { postDiscovery: true, archiveDiscovery: true },
    archive: async (input) => {
      archiveCalls.push(input);
      return { posts: [raw('old12', { created_utc: 1600000000 })], hasMore: false };
    }
  });
  await d.ready;
  d.reset();
  d.autoDiscover = true;
  d.scan();
  await new Promise((r) => setImmediate(r));
  await Promise.all([d.redditRun, d.archiveRun]);
  assert.equal(calls.filter((c) => c.action === 'profile').length, 1);
  assert.equal(archiveCalls.length, 1, 'no archive button click is needed');
  assert.equal(d.archiveLoaded, true);
  d.discover.click();
  await Promise.all([d.redditRun, d.archiveRun]);
  assert.equal(calls.filter((c) => c.action === 'profile').length, 2);
  assert.equal(archiveCalls.length, 2, 'Refresh reloads both providers');
  assert.equal(archiveCalls[1].before, undefined);
});

test('archive discovery stays off without the opt-in setting', async (t) => {
  let archived = 0;
  const { d } = setup(t, {
    archive: async () => {
      archived++;
      return { posts: [], hasMore: false };
    }
  });
  await d.ready;
  d.reset();
  d.autoDiscover = true;
  d.scan();
  await new Promise((r) => setImmediate(r));
  await d.redditRun;
  assert.equal(archived, 0);
});

test('one provider in flight does not block the other provider’s continuation', async (t) => {
  let finishArchive;
  const archiveCalls = [];
  const { d, calls } = setup(t, {
    settings: { postDiscovery: true, archiveDiscovery: true },
    reddit: async (input) => ({
      posts: [raw(input.after ? 'second' : 'first', { created_utc: input.after ? 1700000100 : 1700000300 })],
      after: input.after ? null : 'next',
      hasMore: !input.after
    }),
    archive: (input) => {
      archiveCalls.push(input);
      return input.before
        ? new Promise((r) => (finishArchive = r))
        : Promise.resolve({
            posts: [raw('archived', { created_utc: 1700000300 })],
            before: 1700000300,
            hasMore: true
          });
    }
  });
  await d.ready;
  await d.refreshActivity();
  await new Promise((r) => setImmediate(r));
  const archiveMore = d.loadArchive({ more: true });
  assert.equal(d.archiveBusy, true);
  d.continueProfile(true);
  await d.redditRun;
  assert.equal(
    calls.filter((c) => c.action === 'profile' && c.after === 'next').length,
    1,
    'Reddit search continues while the archive page is in flight'
  );
  assert.equal(
    d.loadArchive({ more: true }),
    archiveMore,
    'a repeated archive request joins the in-flight page'
  );
  finishArchive({ posts: [], hasMore: false });
  await archiveMore;
  assert.equal(archiveCalls.length, 2);
});

test('archive status checks send 25 IDs per request while the bridge answers in one read', async (t) => {
  const checks = [];
  const ids = Array.from({ length: 30 }, (_, i) => 'p' + i);
  const { d } = setup(t, {
    settings: { archiveDiscovery: true },
    archive: async () => ({
      posts: ids.map((id, i) => raw(id, { created_utc: 1700000000 - i })),
      hasMore: false
    }),
    reddit: async (input) => {
      if (input.action !== 'status') return { posts: [] };
      checks.push(input.ids.length);
      return {
        statuses: input.ids.map((id) => ({ fullname: 't3_' + id, status: 'available' })),
        unknownIds: [],
        via: 'info'
      };
    }
  });
  await d.ready;
  d.activityFilter = 'hidden'; // status is checked up front only in filtered views
  await d.loadArchive();
  for (let i = 0; i < 4; i++) await new Promise((r) => setImmediate(r));
  assert.deepEqual(checks, [25, 5]);
  assert.equal(d.metadataPending, 0);
  assert.equal(d.verifyQueue.length, 0);
  assert.equal(d.postStatuses.get('t3_p29'), 'available');
});

test('Deleted keeps one page of unchecked candidates ahead instead of waiting for every check', async (t) => {
  const pages = [];
  const { d } = setup(t, {
    settings: { archiveDiscovery: true },
    archive: async (input) => {
      pages.push(input.before);
      return { posts: [], hasMore: false };
    }
  });
  await d.ready;
  d.activityFilter = 'deleted';
  d.moreArchive = true;
  d.archiveMore = { post: true };
  d.metadataPending = 1;
  d.verifyQueue = Array.from({ length: 25 }, (_, i) => ({
    ...raw('q' + i),
    fullname: 't3_q' + i,
    kind: 'post'
  }));
  assert.equal(d.loadMore(), undefined, 'a full page of unchecked candidates is enough look-ahead');
  d.verifyQueue = d.verifyQueue.slice(0, 3);
  d.beforeByKind = { post: 1700000000 };
  await d.loadMore();
  assert.deepEqual(pages, [1700000000], 'pending checks no longer block the next archive page');
});

test('a deleted item Reddit no longer serves keeps its archive snapshot in a native-looking card', async (t) => {
  const { d } = setup(t, {
    url: 'https://www.reddit.com/user/Example/comments/',
    settings: { postDiscovery: true, archiveDiscovery: true },
    reddit: async (input) =>
      input.action === 'status' ? { statuses: [], unknownIds: [] } : { posts: [], hasMore: false },
    archive: async () => ({
      posts: [
        {
          ...comment(),
          id: 'gone1',
          fullname: 't1_gone1',
          body: 'Original archived words',
          title: 'The parent post',
          retrieved: 1700086400
        }
      ],
      hasMore: false
    }),
    nativeRender: async () => {
      throw Error('Reddit returned no matching native card.');
    }
  });
  await d.ready;
  await d.loadArchive();
  for (let i = 0; i < 3; i++) await new Promise((r) => setImmediate(r));
  const node = d.nodes.get('t1_gone1');
  assert.equal(node.dataset.rtArchiveFallback, 'true');
  assert.equal(node.querySelector('.rt-native-unavailable'), null);
  assert.equal(node.querySelector('details'), null);
  assert.ok(node.querySelector('shreddit-profile-comment'));
  assert.match(node.textContent, /Original archived words/);
  assert.match(node.textContent, /The parent post/);
  assert.match(node.querySelector('[data-rt-source]').title, /Arctic Shift snapshot.*Snapshot from/);
});

test('an archived comment Reddit no longer has is marked deleted in All activity, without a status request', async (t) => {
  const calls = [];
  const { d } = setup(t, {
    url: 'https://www.reddit.com/user/Example/comments/',
    settings: { postDiscovery: true, archiveDiscovery: true },
    reddit: async (input) => {
      calls.push(input.action);
      return input.action === 'status' ? { statuses: [], unknownIds: [] } : { posts: [], hasMore: false };
    },
    archive: async () => ({
      posts: [
        {
          ...comment(),
          id: 'gone2',
          fullname: 't1_gone2',
          body: 'Original archived words',
          title: 'The parent post',
          retrieved: 1700086400
        }
      ],
      hasMore: false
    }),
    nativeRender: async () => {
      throw Error('Reddit no longer has this comment.');
    }
  });
  await d.ready;
  await d.loadArchive();
  for (let i = 0; i < 3; i++) await new Promise((r) => setImmediate(r));
  const node = d.nodes.get('t1_gone2');
  assert.equal(node.dataset.rtArchiveFallback, 'true');
  assert.match(node.textContent, /Original archived words/);
  assert.equal(d.postStatuses.get('t1_gone2'), 'deleted');
  const badge = node.querySelector('.rt-post-indicator');
  assert.equal(badge.dataset.state, 'deleted');
  assert.match(badge.title, /^Deleted on Reddit/);
  assert.equal(calls.filter((a) => a === 'status').length, 0);
});

test('an archived comment Reddit still serves is shown as available, not as an unknown archive snapshot', async (t) => {
  const calls = [];
  const { d } = setup(t, {
    url: 'https://www.reddit.com/user/Example/comments/',
    settings: { postDiscovery: true, archiveDiscovery: true },
    reddit: async (input) => {
      calls.push(input.action);
      return input.action === 'status' ? { statuses: [], unknownIds: [] } : { posts: [], hasMore: false };
    },
    archive: async () => ({
      posts: [{ ...comment(), id: 'live3', fullname: 't1_live3', body: 'Still on Reddit' }],
      hasMore: false
    }),
    nativeRender: async (post, node) => {
      node.innerHTML =
        '<shreddit-profile-comment comment-id="t1_live3"><div id="t1_live3-post-rtjson-content">Still on Reddit</div></shreddit-profile-comment>';
      return { rendered: true, fullname: 't1_live3', status: 'available' };
    }
  });
  await d.ready;
  await d.loadArchive();
  for (let i = 0; i < 3; i++) await new Promise((r) => setImmediate(r));
  assert.equal(d.postStatuses.get('t1_live3'), 'available');
  const badge = d.nodes.get('t1_live3').querySelector('.rt-post-indicator');
  assert.equal(badge.dataset.state, 'available');
  assert.match(badge.title, /Available on Reddit/);
  assert.equal(calls.filter((a) => a === 'status').length, 0);
});

test('a card without archive text keeps a Reddit-styled retry row after a definitive failure', async (t) => {
  const { d } = setup(t, {
    nativeRender: async () => {
      throw Error('Reddit could not render this card (HTTP 404).');
    }
  });
  await d.ready;
  await d.loadReddit();
  await new Promise((r) => setImmediate(r));
  const node = d.nodes.get('abc12'),
    row = node.querySelector('.rt-native-unavailable');
  assert.equal(node.dataset.rtNativeState, 'failed');
  assert.ok(row);
  assert.equal(row.querySelector('details'), null);
  assert.match(row.querySelector('button').className, /button-bordered/);
  assert.match(row.textContent, /couldn’t load/);
});

test('Refresh lives in Reddit’s Feed options menu and reloads search and archive together', async (t) => {
  const archiveCalls = [];
  const { W, d, calls } = setup(t, {
    settings: { postDiscovery: true, archiveDiscovery: true },
    archive: async (input) => {
      archiveCalls.push(input);
      return { posts: [], hasMore: false };
    }
  });
  await d.ready;
  assert.equal(d.archiveButton, null, 'no separate archive button');
  assert.equal(d.host.hasAttribute('data-rt-menu-ready'), true);
  const mainMenu = W.document.querySelector('rpl-menu.main-menu-container');
  assert.equal(
    mainMenu.hasAttribute('data-rt-menu-ready'),
    true,
    'the grouped menu is marked so the pre-hide stops'
  );
  t.after(() =>
    assert.equal(mainMenu.hasAttribute('data-rt-menu-ready'), true, 'restored native rows stay visible')
  );
  const refresh = W.document.querySelector('[data-rt-ui="activity-refresh"]');
  assert.ok(refresh);
  assert.equal(refresh.closest('rpl-dropdown').querySelector('button[data-rt-feed-trigger]') != null, true);
  refresh.click();
  await Promise.all([d.redditRun, d.archiveRun]);
  assert.equal(calls.filter((c) => c.action === 'profile').length, 1);
  assert.equal(archiveCalls.length, 1);
  d.onSettings({ 'rt-settings-v1': { newValue: { postDiscovery: false } } }, 'local');
  assert.equal(
    W.document.querySelector('[data-rt-ui="activity-refresh"]'),
    null,
    'opt-out removes the menu row'
  );
});

test('Hot and Top keep Reddit ranking without automatic archive filler', async (t) => {
  for (const sort of ['hot', 'top']) {
    let archived = 0;
    const { d } = setup(t, {
      url: 'https://www.reddit.com/user/Example/submitted/?sort=' + sort,
      settings: { postDiscovery: true, archiveDiscovery: true },
      archive: async () => {
        archived++;
        return { posts: [], hasMore: false };
      }
    });
    await d.ready;
    await d.refreshActivity();
    assert.equal(archived, 0, sort);
    d.activityFilter = 'deleted';
    await d.refreshActivity();
    assert.equal(archived, 1, 'Deleted still uses the archive in ' + sort);
  }
});

test('a blocked logged-out comment search becomes a quiet note, not a failure, and pauses for the session', async (t) => {
  let publicCalls = 0;
  const { W, d } = setup(t, {
    url: 'https://www.reddit.com/user/Example/comments/',
    reddit: async () => ({ posts: [comment()], hasMore: false }),
    publicReddit: async () => {
      publicCalls++;
      throw Error('Reddit blocked logged-out comment search (HTTP 403).');
    }
  });
  await d.ready;
  await d.loadReddit();
  await new Promise((r) => setImmediate(r));
  assert.equal(d.status.dataset.error, 'false', 'a blocked supplement is not shown as an error');
  assert.equal(d.primaryFailure(), false);
  assert.equal(d.sourceErrors['comment-public'], undefined);
  assert.equal(d.notice.hidden, false);
  assert.match(d.notice.textContent, /Some comments may be missing/);
  assert.match(d.notice.title, /HTTP 403/);
  assert.equal(d.notice.getAttribute('role'), 'note');
  assert.equal(d.nodes.get(comment().fullname).hidden, false, 'signed-in results still appear');
  await d.loadReddit();
  assert.equal(publicCalls, 1, 'the blocked stream is skipped for a while');
  assert.equal(d.notice.hidden, false);
  d.publicBlockedUntil = 0;
  await d.loadReddit();
  assert.equal(publicCalls, 2, 'it is tried again after the pause');
});

test('other logged-out search failures stay explicit errors', async (t) => {
  const { d } = setup(t, {
    url: 'https://www.reddit.com/user/Example/comments/',
    reddit: async () => ({ posts: [], hasMore: false }),
    publicReddit: async () => {
      throw Error('Reddit couldn’t load logged-out comment search (HTTP 404).');
    }
  });
  await d.ready;
  await d.loadReddit();
  assert.equal(d.status.dataset.error, 'true');
  assert.match(d.status.textContent, /HTTP 404/);
  assert.equal(d.notice.hidden, true);
});
test('explicit Refresh activity retries the public supplement rather than retaining its blocked pause', async (t) => {
  let calls = 0,
    refreshed = false;
  const { d } = setup(t, {
    url: 'https://www.reddit.com/user/Example/comments/',
    reddit: async () => ({ posts: [], hasMore: false }),
    publicReddit: async (request) => {
      calls++;
      if (!request.refresh) throw Error('Reddit blocked logged-out comment search (HTTP 403).');
      refreshed = true;
      return { posts: [comment()], hasMore: false };
    }
  });
  await d.ready;
  await d.loadReddit();
  assert.equal(calls, 1);
  assert.ok(d.publicBlockedUntil > Date.now());
  d.discover.click();
  await d.redditRun;
  assert.equal(calls, 2);
  assert.equal(refreshed, true);
  assert.equal(d.publicBlockedUntil, 0);
});

test('Arctic Shift maintenance shows its own note, waits minutes and Retry now forces one probe', async (t) => {
  const requests = [];
  const { d } = setup(t, {
    timing: { retryUnitMs: 1000 },
    settings: { postDiscovery: true, archiveDiscovery: true },
    reddit: async (input) =>
      input.action === 'status' ? { statuses: [], unknownIds: [] } : { posts: [], hasMore: false },
    archive: async (input) => {
      requests.push(input);
      throw Object.assign(Error('Arctic Shift is down for maintenance.'), {
        code: 'maintenance',
        retryAt: Date.now() + 60000
      });
    }
  });
  await d.ready;
  d.activityFilter = 'deleted';
  await d.loadArchive();
  assert.equal(d.status.dataset.error, 'false', 'maintenance is not reported as a failure');
  const note = d.loading.querySelector('[data-rt-continuation-note]');
  assert.match(note.textContent, /Arctic Shift is down for maintenance\. Retrying in about 1 min\./);
  assert.doesNotMatch(note.textContent, /isn’t responding/);
  assert.equal(
    note.textContent.match(/down for maintenance/g).length,
    1,
    'one note per service, even with posts and comments both waiting'
  );
  const count = requests.length;
  assert.ok(requests.every((input) => !input.force));
  note.querySelector('button').click();
  await d.archiveRun;
  await new Promise((r) => setImmediate(r));
  assert.ok(
    requests.length > count && requests.slice(count).every((input) => input.force === true),
    'Retry now asks the broker to probe'
  );
  d.clearSourceRetries();
});
test('an Arctic Shift rate limit shows a quiet note and retries the same cursor with backoff', async (t) => {
  const requests = [];
  let limited = true;
  const { d, clock } = setup(t, {
    clock: true,
    timing: { retryUnitMs: 2 },
    settings: { postDiscovery: true, archiveDiscovery: true },
    reddit: async (input) =>
      input.action === 'status' ? { statuses: [], unknownIds: [] } : { posts: [], hasMore: false },
    archive: async (input) => {
      requests.push(input.before);
      if (limited) {
        limited = false;
        throw Object.assign(Error('Archive rate limit reached.'), { code: 'rate-limited' });
      }
      return { posts: [raw('old12', { created_utc: 1600000000 })], hasMore: false };
    }
  });
  await d.ready;
  d.activityFilter = 'deleted';
  await d.loadArchive();
  assert.equal(d.status.dataset.error, 'false', 'a rate limit is not a failure');
  assert.equal(d.primaryFailure(), false);
  const note = d.loading.querySelector('[data-rt-continuation-note]');
  assert.match(note.textContent, /Arctic Shift is limiting requests\. Retrying in/);
  assert.match(note.textContent, /Retry now/);
  assert.equal(d.loading.hidden, false);
  assert.equal(d.loading.querySelector('.rt-native-loading').hidden, true, 'no spinner while only waiting');
  await clock.tickAsync(80);
  await d.archiveRun;
  await new Promise((r) => setImmediate(r));
  assert.equal(requests.length, 2);
  assert.equal(d.archived.has('old12'), true);
  assert.equal(d.sourceRetries.size, 0);
  assert.equal(d.loading.querySelector('[data-rt-continuation-note]'), null);
});

test('backoff gives up after a bounded number of attempts and then reports the failure', async (t) => {
  let attempts = 0;
  const { d, clock } = setup(t, {
    clock: true,
    timing: { retryUnitMs: 1 },
    settings: { postDiscovery: true, archiveDiscovery: true },
    archive: async () => {
      attempts++;
      throw Object.assign(Error('Archive request timed out.'), { code: 'timeout' });
    }
  });
  await d.ready;
  d.activityFilter = 'deleted';
  await d.loadArchive();
  for (let i = 0; i < 10 && !d.sourceErrors['archive-post']; i++) {
    await clock.tickAsync(40);
    await d.archiveRun;
  }
  assert.equal(attempts, 6, 'one request plus five scheduled retries');
  assert.match(d.sourceErrors['archive-post'], /timed out/);
  assert.equal(d.sourceRetries.size, 0);
  assert.match(
    d.loading.querySelector('[data-rt-continuation-note]').textContent,
    /Some archived items couldn’t be loaded/
  );
});

test('Retry now runs a waiting retry immediately', async (t) => {
  let attempts = 0;
  const { d } = setup(t, {
    timing: { retryUnitMs: 60000 },
    reddit: async () => {
      if (++attempts === 1) throw Error('Reddit rate limit reached. Try again later.');
      return { posts: [raw()], hasMore: false };
    }
  });
  await d.ready;
  await d.loadReddit();
  const note = d.loading.querySelector('[data-rt-continuation-note]');
  assert.match(note.textContent, /Reddit search is limiting requests/);
  note.querySelector('button').click();
  await new Promise((r) => setImmediate(r));
  await d.redditRun;
  assert.equal(attempts, 2);
  assert.equal(d.sourceRetries.size, 0);
  assert.equal(d.nodes.has('abc12'), true);
});

test('the Deleted view never pauses on unrelated Reddit search errors', async (t) => {
  const { d } = setup(t, {
    settings: { postDiscovery: true, archiveDiscovery: true },
    reddit: async (input) => {
      if (input.action === 'status') return { statuses: [], unknownIds: [] };
      throw Error('Reddit’s post search format changed. Posts could not be read safely.');
    },
    archive: async () => ({ posts: [], before: 1600000000, hasMore: true })
  });
  await d.ready;
  await d.loadReddit();
  assert.equal(d.primaryFailure(), true, 'All activity still reports the search failure');
  d.activityFilter = 'deleted';
  d.batchAutoPaused = false;
  await d.loadArchive();
  d.updateProfileLoading();
  assert.equal(d.primaryFailure(), false);
  const note = d.loading.querySelector('[data-rt-continuation-note]');
  assert.ok(!note || !/search results/.test(note.textContent));
});

test('at the feed tail the reading position follows the last visible card, not the top one', async (t) => {
  const { W, d } = setup(t, {
    reddit: async () => ({
      posts: [raw('upper', { created_utc: 1700000300 }), raw('lower', { created_utc: 1700000100 })],
      hasMore: true,
      after: 'next'
    })
  });
  await d.ready;
  await d.loadReddit();
  await new Promise((r) => setImmediate(r));
  Object.defineProperty(W, 'scrollY', { value: 900, writable: true });
  const native = d.feed.querySelector('shreddit-post'),
    upper = d.nodes.get('upper'),
    lower = d.nodes.get('lower');
  for (const node of d.feed.children)
    node.getBoundingClientRect = () => ({ top: -500, bottom: -400, height: 100 });
  upper.getBoundingClientRect = () => ({ top: 60, bottom: 260, height: 200 });
  lower.getBoundingClientRect = () => ({ top: 300, bottom: 500, height: 200 });
  d.loading.hidden = false;
  d.loading.getBoundingClientRect = () => ({ top: 520, bottom: 640, height: 120 });
  assert.equal(d.captureFeedViewport().node, lower, 'the card just above the loader is the reading anchor');
  d.loading.getBoundingClientRect = () => ({ top: 3000, bottom: 3120, height: 120 });
  assert.equal(d.captureFeedViewport().node, upper, 'away from the tail the top visible card anchors');
  assert.ok(native);
});

test('only cards placed between cards Reddit already showed are animated', async (t) => {
  const { W, d } = setup(t, {
    reddit: async () => ({
      posts: [raw('newer', { created_utc: 1700000300 }), raw('tail', { created_utc: 1600000000 })],
      hasMore: false
    })
  });
  await d.ready;
  d.feed
    .querySelector('shreddit-post')
    .setAttribute('created-timestamp', new Date(1700000200 * 1000).toISOString());
  await d.loadReddit();
  await new Promise((r) => setImmediate(r));
  const newer = d.nodes.get('newer'),
    tail = d.nodes.get('tail');
  assert.ok(newer.classList.contains('rt-native-enter'));
  assert.ok(newer.classList.contains('rt-native-inserted'), 'placed above a native card');
  assert.equal(tail.classList.contains('rt-native-enter'), false, 'cards at the feed end are not animated');
  assert.equal(tail.classList.contains('rt-native-inserted'), false);
  const css = compactCss(fs.readFileSync('extension/post-discovery.css', 'utf8'));
  // structural: prefers-reduced-motion media and ::after styling are not computed by jsdom
  assert.match(
    css,
    /prefers-reduced-motion:reduce\)\{\.rt-native-enter\{animation:none\}\.rt-native-inserted::after\{display:none\}/
  );
  const profile = W.document.querySelector('main');
  W.history.pushState({}, '', '/r/example/');
  W.document.body.innerHTML = '<main id="main-content"></main>';
  d.scan();
  assert.equal(d.parked.size, 1);
  for (const card of [newer, tail])
    assert.equal(
      card.classList.contains('rt-native-enter') || card.classList.contains('rt-native-inserted'),
      false,
      'Back does not replay entrance animations'
    );
});

test('comment and archive cards without a native rule get one separator like Reddit’s cards', async (t) => {
  const { d } = setup(t, {
    url: 'https://www.reddit.com/user/Example/comments/',
    reddit: async () => ({
      posts: [comment(), { ...comment(), id: 'second1', fullname: 't1_second1', created_utc: 1699999000 }],
      hasMore: false
    })
  });
  await d.ready;
  d.feed.querySelector('shreddit-post').remove();
  await d.loadReddit();
  await new Promise((r) => setImmediate(r));
  for (const node of [d.nodes.get(comment().fullname), d.nodes.get('t1_second1')]) {
    assert.equal(node.dataset.rtNativeState, 'ready');
    const rules = node.querySelectorAll('hr');
    assert.equal(rules.length, 1);
    assert.equal(rules[0], node.lastElementChild);
    assert.equal(rules[0].className, 'border-0 border-b-sm border-solid border-b-neutral-border-weak');
  }
  const node = d.nodes.get(comment().fullname);
  d.decorateNative(d.postMetadata.get(comment().fullname), node);
  d.decorateNative(d.postMetadata.get(comment().fullname), node);
  assert.equal(node.querySelectorAll('hr').length, 1, 'repeated decoration never stacks rules');
});

test('profile cards with Reddit’s current notices show archived text, and removed posts get their title and body back', async (t) => {
  const archivedComment = {
    ...comment(),
    id: 'gone1',
    fullname: 't1_gone1',
    body: 'What I originally wrote',
    retrieved_on: 1700086400
  };
  const { d } = setup(t, {
    url: 'https://www.reddit.com/user/Example/',
    settings: { postDiscovery: true, archiveDiscovery: true, restoreDeletedContent: true },
    reddit: async (input) =>
      input.action === 'status' ? { statuses: [], unknownIds: [] } : { posts: [], hasMore: false },
    archive: async (input) =>
      input.kind === 'comment'
        ? { posts: [archivedComment], hasMore: false }
        : {
            posts: [raw('rem1', { title: 'My original title', selftext: 'My original body' })],
            hasMore: false
          },
    nativeRender: async (post, node) => {
      node.innerHTML =
        post.kind === 'comment'
          ? '<shreddit-profile-comment comment-id="t1_gone1" is-comment-deleted><div><span class="text-12 relative"></span><div><p>Comment deleted by user</p></div></div></shreddit-profile-comment>'
          : '<shreddit-post id="t3_rem1" post-title="[ Removed by moderator ]"><span slot="credit-bar"></span><h1 slot="title">[ Removed by moderator ]</h1><div slot="post-removed-banner">Sorry, this post has been removed.</div></shreddit-post>';
    }
  });
  await d.ready;
  await d.loadArchive();
  for (let i = 0; i < 4; i++) await new Promise((r) => setImmediate(r));
  const c = d.nodes.get('t1_gone1');
  assert.match(c.textContent, /What I originally wrote/);
  assert.doesNotMatch(c.textContent, /Comment deleted by user/);
  assert.match(
    c.querySelector('[data-rt-source]').title,
    /Deleted on Reddit.*Text recovered from Arctic Shift.*Snapshot from/
  );
  const p = d.nodes.get('rem1'),
    post = p.querySelector('shreddit-post');
  assert.equal(post.querySelector('[slot="title"]').textContent, 'My original title');
  assert.equal(post.querySelector('[slot="text-body"]').textContent, 'My original body');
  assert.match(p.querySelector('[data-rt-source]').title, /Removed on Reddit/);
  d.onSettings({ 'rt-settings-v1': { newValue: { postDiscovery: true, archiveDiscovery: false } } }, 'local');
});

test('a removed post page restores title and text inside Reddit’s post element, not a separate box', async (t) => {
  const { W, d } = setup(t, {
    url: 'https://www.reddit.com/r/example/comments/abc12/removed_by_moderator/',
    settings: { postDiscovery: true, archiveDiscovery: true, restoreDeletedContent: true },
    archive: async () => ({ posts: [raw('abc12', { title: 'Original title', selftext: 'Original body' })] }),
    reddit: async () => ({ posts: [] })
  });
  await d.ready;
  const native = W.document.querySelector('shreddit-post');
  native.id = 't3_abc12';
  native.setAttribute('author', 'Example');
  native.setAttribute('post-title', '[ Removed by moderator ]');
  native.innerHTML =
    '<h1 slot="title">[ Removed by moderator ]</h1><div slot="post-removed-banner">Sorry, this post has been removed.</div>';
  await d.loadDetail();
  assert.equal(native.querySelector('[slot="title"]').textContent, 'Original title');
  assert.equal(native.querySelector('[slot="text-body"]').textContent, 'Original body');
  assert.equal(d.results.querySelector('.rt-post-snapshot'), null, 'no separate snapshot box');
  d.restoreRecoveredBodies();
  assert.equal(native.querySelector('[slot="title"]').textContent, '[ Removed by moderator ]');
  assert.equal(native.querySelector('[slot="text-body"]'), null, 'opt-out removes the added body');
  const other = setup(t, {
    url: 'https://www.reddit.com/r/example/comments/abc12/x/',
    settings: { postDiscovery: true, archiveDiscovery: true, restoreDeletedContent: true },
    archive: async () => ({ posts: [raw('abc12', { author: 'Someone', title: 'Not theirs' })] }),
    reddit: async () => ({ posts: [] })
  });
  await other.d.ready;
  const n2 = other.W.document.querySelector('shreddit-post');
  n2.id = 't3_abc12';
  n2.setAttribute('author', 'Example');
  n2.innerHTML =
    '<h1 slot="title">[ Removed by moderator ]</h1><div slot="post-removed-banner">Removed.</div>';
  await other.d.loadDetail();
  assert.equal(
    n2.querySelector('[slot="title"]').textContent,
    '[ Removed by moderator ]',
    'a snapshot from another author is never shown in place'
  );
});

test('cards hidden by a filter do not count as the first batch, so Deleted keeps filling', async (t) => {
  const ids = Array.from({ length: 30 }, (_, i) => 'p' + i);
  let archiveCalls = 0;
  const { d } = setup(t, {
    settings: { postDiscovery: true, archiveDiscovery: true },
    reddit: async (input) =>
      input.action === 'status'
        ? {
            statuses: input.ids.map((id) => ({
              fullname: 't3_' + id,
              status: id === 'old1' ? 'deleted' : 'available'
            })),
            unknownIds: [],
            via: 'info'
          }
        : { posts: ids.map((id, i) => raw(id, { created_utc: 1700000300 - i })), hasMore: false },
    archive: async (input) => {
      archiveCalls++;
      return {
        posts: [raw('old1', { created_utc: 1600000000, selftext: 'Archived words' })],
        hasMore: false
      };
    }
  });
  await d.ready;
  await d.loadReddit();
  for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r));
  assert.ok(d.publishedCards.size >= 25, 'All activity published a full batch');
  d.activityMenu.querySelector('[data-rt-activity-filter="deleted"]').click();
  for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
  assert.equal(d.shownPublished() <= 1, true);
  assert.equal(
    d.nodes.get('old1').hidden,
    false,
    'the verified deleted item is published even though hidden All cards exceed a batch'
  );
});
