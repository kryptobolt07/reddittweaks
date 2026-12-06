/* Install the dispatcher before loading brokers that register with it. */

import { createBackgroundRouter, runtimeApi } from './router';

if (!globalThis.RTBackground) {
  const router = createBackgroundRouter(runtimeApi);
  globalThis.RTBackground = router;
  runtimeApi()?.runtime?.onMessage?.addListener((message, sender, respond) =>
    router.dispatch(message, sender, respond)
  );
}
