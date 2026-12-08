const test = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const { importSource } = require('../helpers/import-source.cjs');

const load = () => importSource('src/posts/redaction-writes.ts');
const doc = (html) => new JSDOM(html).window.document;

test('only post and comment fullnames with a known step and bounded text are writable', async () => {
  const { checkRedactInput } = await load();
  for (const [fullname, step, text] of [
    ['t2_abc', 'delete'],
    ['T1_abc', 'delete'],
    ['t1_', 'delete'],
    ['t1_' + 'a'.repeat(33), 'delete'],
    ['t1_abc/../x', 'delete'],
    [42, 'delete'],
    ['t1_abc', 'wipe'],
    ['t1_abc', undefined]
  ])
    assert.throws(
      () => checkRedactInput(fullname, step, text),
      /Invalid redaction request/,
      String(fullname)
    );
  for (const text of ['', '   \n', 'x'.repeat(1001), undefined, 5])
    assert.throws(() => checkRedactInput('t3_abc', 'overwrite', text), /Invalid replacement text/);
  assert.deepEqual(checkRedactInput('t3_abc', 'overwrite', 'x'.repeat(1000)), {
    fullname: 't3_abc',
    step: 'overwrite',
    text: 'x'.repeat(1000)
  });
  assert.deepEqual(checkRedactInput('t1_abc', 'delete', 'ignored'), {
    fullname: 't1_abc',
    step: 'delete',
    text: ''
  });
});

test('legacy requests keep the /api/editusertext and /api/del bodies', async () => {
  const { legacyRedactRequest } = await load();
  const edit = legacyRedactRequest('t1_abc', 'overwrite', 'a & b');
  assert.equal(edit.path, '/api/editusertext');
  assert.equal(String(edit.body), 'thing_id=t1_abc&text=a+%26+b&api_type=json');
  const del = legacyRedactRequest('t3_abc', 'delete', '');
  assert.equal(del.path, '/api/del');
  assert.equal(String(del.body), 'id=t3_abc');
});

test('legacy answers: success, refusals, rate limits and gone endpoints', async () => {
  const { readLegacyRedactAnswer } = await load();
  assert.deepEqual(readLegacyRedactAnswer('delete', 200, ''), { written: true });
  assert.deepEqual(readLegacyRedactAnswer('overwrite', 200, '{"json":{"errors":[]}}'), { written: true });
  assert.equal(
    readLegacyRedactAnswer(
      'overwrite',
      200,
      '{"json":{"errors":[["DELETED_COMMENT","that comment has been deleted"]]}}'
    ).reason,
    'Reddit refused the edit: that comment has been deleted.'
  );
  assert.equal(
    readLegacyRedactAnswer('delete', 200, '{"json":{"errors":[["RATELIMIT"]]}}').reason,
    'Reddit refused the delete: RATELIMIT.'
  );
  assert.equal(
    readLegacyRedactAnswer('delete', 200, '{"json":{"errors":["odd"]}}').reason,
    'Reddit refused the delete: unknown error.'
  );
  assert.equal(
    readLegacyRedactAnswer('delete', 200, '<html>').reason,
    'Reddit returned an unexpected answer.'
  );
  assert.equal(readLegacyRedactAnswer('delete', 200, 'null').reason, 'Reddit returned an unexpected answer.');
  for (const status of [403, 404, 410]) assert.equal(readLegacyRedactAnswer('delete', status, ''), 'gone');
  assert.deepEqual(readLegacyRedactAnswer('delete', 500, ''), {
    written: false,
    reason: 'Reddit refused the delete (HTTP 500).'
  });
  assert.equal(readLegacyRedactAnswer('overwrite', 401, '').reason, 'Reddit refused the edit (HTTP 401).');
  assert.deepEqual(readLegacyRedactAnswer('delete', 429, '', '42'), {
    written: false,
    rateLimited: true,
    retryAfterMs: 42000,
    reason: 'Reddit is limiting requests.'
  });
  for (const retry of [null, '', 'soon', '-3', '0'])
    assert.equal(readLegacyRedactAnswer('delete', 429, '', retry).retryAfterMs, 60000, String(retry));
});

test('Shreddit requests match the shapes Reddit’s own UI sends', async () => {
  const { nativeRedactRequest } = await load();
  assert.deepEqual(nativeRedactRequest('t3_abc', 'delete', ''), {
    kind: 'graphql',
    operation: 'DeletePost',
    key: 'deletePost',
    variables: { input: { postId: 't3_abc' } }
  });
  assert.deepEqual(nativeRedactRequest('t1_abc', 'delete', ''), {
    kind: 'graphql',
    operation: 'DeleteComment',
    key: 'deleteComment',
    variables: { input: { commentId: 't1_abc' } }
  });
  assert.deepEqual(nativeRedactRequest('t1_abc', 'overwrite', '**gone**'), {
    kind: 'graphql',
    operation: 'UpdateComment',
    key: 'updateComment',
    variables: { input: { commentId: 't1_abc', content: { markdown: '**gone**' } } }
  });
  assert.deepEqual(nativeRedactRequest('t3_abc', 'overwrite', 'gone'), {
    kind: 'edit-post',
    path: '/svc/shreddit/edit-post/t3_abc',
    fields: { content: 'gone', mode: 'markdown' }
  });
});

test('Shreddit GraphQL answers count only data.<operation>.ok === true', async () => {
  const { nativeRedactRequest, readNativeRedactAnswer } = await load();
  const del = nativeRedactRequest('t1_abc', 'delete', ''),
    read = (text, status = 200, retryAfter) =>
      readNativeRedactAnswer(del, 'delete', status, text, { retryAfter });
  assert.deepEqual(read('{"data":{"deleteComment":{"ok":true,"errors":null}}}'), { written: true });
  for (const text of [
    '{"data":{"deleteComment":{"ok":"true"}}}',
    '{"data":{"deleteComment":null}}',
    '{"data":{"deletePost":{"ok":true}}}',
    '{"data":null}',
    '{}'
  ])
    assert.equal(read(text).reason, 'Reddit refused the delete: unknown error.', text);
  assert.equal(
    read('{"data":{"deleteComment":{"ok":false,"errors":[{"message":"gone already"}]}}}').reason,
    'Reddit refused the delete: gone already.'
  );
  assert.equal(
    read(
      '{"errors":[{"message":"top first"}],"data":{"deleteComment":{"ok":false,"errors":[{"message":"x"}]}}}'
    ).reason,
    'Reddit refused the delete: top first.'
  );
  const edit = nativeRedactRequest('t1_abc', 'overwrite', 'x');
  assert.equal(
    readNativeRedactAnswer(
      edit,
      'overwrite',
      200,
      '{"data":{"updateComment":{"ok":false,"fieldErrors":[{"message":"too long"}],"errors":[{"message":"y"}]}}}'
    ).reason,
    'Reddit refused the edit: too long.'
  );
  assert.equal(
    read('{"data":{"deleteComment":{"ok":false,"errors":[{"message":"' + 'm'.repeat(300) + '"}]}}}').reason
      .length,
    'Reddit refused the delete: '.length + 200 + 1
  );
  assert.equal(read('not json').reason, 'Reddit returned an unexpected answer.');
  assert.equal(read('null').reason, 'Reddit returned an unexpected answer.');
  assert.equal(read('', 500).reason, 'Reddit refused the delete (HTTP 500).');
  assert.equal(read('', 403).reason, 'Reddit refused the delete (HTTP 403).');
  assert.equal(read('', 429, '9').retryAfterMs, 9000);
});

test('edit-post answers are read from div[data-edit-post-result]', async () => {
  const { nativeRedactRequest, readNativeRedactAnswer } = await load();
  const edit = nativeRedactRequest('t3_abc', 'overwrite', 'x'),
    read = (html, status = 200) =>
      readNativeRedactAnswer(edit, 'overwrite', status, html, { doc: html ? doc(html) : null });
  assert.deepEqual(read('<div data-edit-post-result="success"></div>'), { written: true });
  assert.equal(
    read('<div data-edit-post-result="error">\n  Post is not authored by\n the current user </div>').reason,
    'Reddit refused the edit: Post is not authored by the current user.'
  );
  assert.equal(
    read('<div data-edit-post-result="error"></div>').reason,
    'Reddit refused the edit: unknown error.'
  );
  assert.equal(
    read('<div data-edit-post-result="maybe"></div>').reason,
    'Reddit returned an unexpected answer.'
  );
  assert.equal(read('<p>Server Error</p>').reason, 'Reddit returned an unexpected answer.');
  assert.equal(read('').reason, 'Reddit returned an unexpected answer.');
  assert.equal(
    read('<div data-edit-post-result="success"></div>', 502).reason,
    'Reddit refused the edit (HTTP 502).'
  );
});
