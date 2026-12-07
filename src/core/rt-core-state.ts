/* Shared state of the Reddit Tweaks runtime core, assigned by the rt-core.ts entry where needed. */
export interface NavBar {
  element: HTMLElement;
  destination: string;
  awaiting: boolean;
  started: number;
  outgoing: WeakRef<Element> | null;
  finishTimer: number;
  capTimer: number;
}

export interface RTCoreEnv {
  BOOT_SETTING_KEYS: ReadonlySet<string>;
  currentSettings: RTSettings | null;
  routeSubscribers: Set<(detail: RTRouteDetail) => void>;
  lastHref: string;
  navBar: NavBar | null;
}

export const env: RTCoreEnv = {
  BOOT_SETTING_KEYS: new Set<string>(),
  currentSettings: null,
  routeSubscribers: new Set<(detail: RTRouteDetail) => void>(),
  lastHref: '',
  navBar: null
};
