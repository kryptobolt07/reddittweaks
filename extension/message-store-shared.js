/* Validators shared by the saved-message worker and the isolated-world client. */
(() => {
  'use strict';
  const ownerOK = (value) => typeof value === 'string' && /^@[^:\s]{1,200}:[^\s]{1,200}$/.test(value);
  function previewURL(value) {
    if (typeof value !== 'string' || !value || value.length > 2000) return '';
    try {
      const url = new URL(value);
      if (url.protocol !== 'https:' || url.username || url.password || url.hash) return '';
      for (const key of url.searchParams.keys())
        if (/token|auth|signature|credential|password|(?:^|[_-])key(?:$|[_-])/i.test(key)) return '';
      return url.href;
    } catch {
      return '';
    }
  }
  globalThis.RCSMessageShared = Object.freeze({ ownerOK, previewURL });
})();
