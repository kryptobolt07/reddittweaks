import { env } from './content/env';
import { installContentListeners } from './content/lifecycle';
import type { ChatAdapterApi, ChatCoreApi, ChatRecord } from './content/types';

(() => {
  if (globalThis.window?.credentialless === true) return;
  if (window.credentialless === true) return;
  if (globalThis.__rcsStarted) return;
  globalThis.__rcsStarted = true;
  env.A = globalThis.RCSAdapter as unknown as ChatAdapterApi;
  env.C = globalThis.RCSCore as unknown as ChatCoreApi;
  env.index = new env.C.MessageIndex(Infinity, (room) => env.completeRooms.delete(room));
  env.directory = new (class extends Map<string, ChatRecord> {
    set(id: string, record: ChatRecord) {
      const old = this.get(id);
      if (
        old?.identities !== record.identities ||
        old?.accountUnavailable !== record.accountUnavailable ||
        ((old?.accountUnavailable || record.accountUnavailable) &&
          (old?.name !== record.name ||
            old?.avatar !== record.avatar ||
            old?.accountState !== record.accountState ||
            old?.historicalName !== record.historicalName ||
            old?.type !== record.type ||
            old?.participantIds !== record.participantIds))
      ) {
        globalThis.RCSNativeLabels?.invalidate();
      }
      return super.set(id, record);
    }
    clear() {
      if (this.size) globalThis.RCSNativeLabels?.invalidate();
      super.clear();
    }
  })();
  for (const record of globalThis.RCSDirectory?.getStartup?.().entry?.records || [])
    env.directory.set(record.id, record);
  env.directoryComplete = Boolean(globalThis.RCSDirectory?.getStartup?.().entry?.directoryComplete);
  installContentListeners();
})();
