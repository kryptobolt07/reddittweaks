import type { Controller } from './controller';
import { env } from './env';
import type { CommunityEntry } from './types';
import { collectPageCommunities } from './dom';

export const brokerMethods = {
  handleBrokerMessage(
    this: Controller,
    message: Record<string, unknown> | undefined,
    sender: RTMessageSender | undefined,
    respond: ((response: unknown) => void) | undefined
  ) {
    if (this.dead) return;
    const ownId = globalThis.chrome?.runtime?.id;
    if (sender?.id && ownId && sender.id !== ownId) return;

    if (message?.scope === 'rt-mutes' && message.action === 'rules-changed' && message.store) {
      // Off and never read: nothing to keep up to date.
      if (!this.settings.contentMuting && !this.storeLoaded) return;
      this.setStore(message.store, { scan: true });
      this.manager?.sync?.();
      return;
    }

    if (message?.scope === 'rt-mutes-page') {
      if (message.action === 'mute-selection') {
        this.muteSelection(message.text as string);
        return;
      }
      if (message.action === 'open-manager') {
        this.openMuteManager();
        respond?.({ ok: true, opened: true });
        return;
      }
      if (message.action === 'community-icons') {
        const names = (Array.isArray(message.names) ? message.names : [])
          .map(env.Model.normalizeSubreddit)
          .filter(Boolean)
          .slice(0, 40);
        const Icons = globalThis.RTCommunityIcons;
        Promise.all(names.map(async (name) => [name, await Icons?.get?.(name)])).then(
          (entries) =>
            respond?.({ ok: true, icons: Object.fromEntries(entries.filter((entry) => entry[1])) }),
          () => respond?.({ ok: false })
        );
        return true;
      }
      if (message.action === 'community-suggestions') {
        const toPayload = (list: CommunityEntry[]) => {
          const entries = list.slice(0, 40);
          const items = entries.map((e) => ({
            name: e.key,
            key: e.key,
            count: e.count || 0,
            matched: Boolean(e.matched),
            icon: e.icon || globalThis.RTCommunityIcons?.peek?.(e.key) || ''
          }));
          return { ok: true, entries, items };
        };
        this.fetchCommunitySuggestions((message.query as string) || '').then(
          (entries) => respond?.(toPayload(entries)),
          () => respond?.(toPayload(collectPageCommunities(this.doc, this.win)))
        );
        return true;
      }
    }
  }
};
