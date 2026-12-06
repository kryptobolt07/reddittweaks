/* Stateless helpers shared across extension script contexts. */
(() => {
  'use strict';
  if (globalThis.RTRuntime) return;

  function accountFromApp(app) {
    if (app?.getAttribute('user-logged-in') !== 'true') return '';
    const id = app.getAttribute('logged-in-user-id') || '';
    return /^t2_[a-z0-9]{1,13}$/i.test(id) ? id.toLowerCase() : '';
  }

  function account(doc = globalThis.document) {
    return accountFromApp(doc.querySelector('shreddit-app'));
  }

  function parseHtml(html, doc) {
    const Parser = doc?.defaultView?.DOMParser || globalThis.DOMParser;
    return new Parser().parseFromString(html, 'text/html');
  }

  // The caller adopts the inert element after setting its allowed attributes or validating its source.
  function parseElement(doc, html) {
    return parseHtml(html, doc).body.firstElementChild;
  }

  globalThis.RTRuntime = Object.freeze({
    SETTINGS_STORAGE_KEY: 'rt-settings-v1',
    account,
    accountFromApp,
    parseHtml,
    parseElement
  });
})();
