import { env } from './env';
import type { MuteSettings } from './types';

export const STYLE_ID = 'rt-content-mute';
export function normalizeSettings(raw?: Partial<RTSettings> | Record<string, unknown> | null): MuteSettings {
  if (env.PostModel?.effectiveSettings) return env.PostModel.effectiveSettings(raw || {});
  return {
    contentMuting: raw?.contentMuting === true,
    muteCommentAction: ['placeholder', 'collapse', 'hide'].includes(raw?.muteCommentAction as string)
      ? (raw!.muteCommentAction as MuteSettings['muteCommentAction'])
      : 'placeholder',
    muteCommentReplies: ['keep', 'collapse', 'hide'].includes(raw?.muteCommentReplies as string)
      ? (raw!.muteCommentReplies as MuteSettings['muteCommentReplies'])
      : 'keep',
    muteShowPeek: raw?.muteShowPeek !== false,
    muteHidePostBody: raw?.muteHidePostBody === true,
    muteSelection: raw?.muteSelection !== false,
    ...(Object.fromEntries(
      ['Home', 'Subreddits', 'Profiles', 'Search', 'Comments'].map((s) => [
        'mute' + s,
        (raw as Record<string, unknown> | null | undefined)?.['mute' + s] !== false
      ])
    ) as Pick<RTSettings, 'muteHome' | 'muteSubreddits' | 'muteProfiles' | 'muteSearch' | 'muteComments'>)
  };
}

export function defaultSend(message: RTMuteBrokerMessage): Promise<RTMuteBrokerReply> {
  // After an extension update the page keeps this script without its runtime, and sending throws.
  if (!globalThis.chrome?.runtime?.id) return Promise.resolve({ ok: false });
  try {
    return Promise.resolve(chrome.runtime.sendMessage({ scope: 'rt-mutes', ...message })).catch(() => ({
      ok: false
    })) as Promise<RTMuteBrokerReply>;
  } catch {
    return Promise.resolve({ ok: false });
  }
}
