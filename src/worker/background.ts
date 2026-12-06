/* Centralized service worker entry point and message router.
   Static importScripts() statements for worker brokers are appended at top-level
   by scripts/build.mjs so scripts/package.py Chromium allowlisting and Firefox
   inline_worker() continue to work unchanged. */

import { createBackgroundRouter, runtimeApi } from './router';

if (!globalThis.RTBackground) {
  const router = createBackgroundRouter(runtimeApi);
  globalThis.RTBackground = router;
  runtimeApi()?.runtime?.onMessage?.addListener((message, sender, respond) =>
    router.dispatch(message, sender, respond)
  );
}
