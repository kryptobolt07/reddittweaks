// Closure state shared by the blocked-profile and unavailable-notice flows and the entry.
export const env = {
  notices: new Map<HTMLElement, Comment>(),
  blockedOn: true,
  blockedScope: '',
  blockedResult: undefined as boolean | undefined,
  blockedReady: false,
  blockedTimer: 0,
  blockedLoader: null as HTMLElement | null
};
