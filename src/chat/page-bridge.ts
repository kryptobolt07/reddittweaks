/* Runs in Reddit's page world. Narrow read operations reuse its authenticated client.
 * Access tokens, cookies, and arbitrary URLs are never sent across this bridge. */
import { installCacheConsumer, installCacheRecovery } from './page-bridge/cache-consumer';
import { context, stampNativeEvent } from './page-bridge/context';
import { installDirectoryListeners } from './page-bridge/directory';
import { installDiscovery } from './page-bridge/discovery';
import { installRequests } from './page-bridge/requests';
import { env } from './page-bridge/state';

(() => {
  if (globalThis.window?.credentialless === true) return;
  if (window.credentialless === true) return;
  installCacheConsumer();
  env.histories = new RCSHistoryStore(20, (room) =>
    document.dispatchEvent(
      new CustomEvent('rcs-history-changed', {
        detail: JSON.stringify({ owner: room.owner, roomId: room.roomId, evicted: true })
      })
    )
  );
  RCSNativeIdentities!.configure(
    context as unknown as Parameters<NonNullable<typeof RCSNativeIdentities>['configure']>[0],
    stampNativeEvent
  );
  installDirectoryListeners();
  installCacheRecovery();
  installDiscovery();
  installRequests();
})();
