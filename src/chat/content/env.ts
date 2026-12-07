/* Shared runtime state and adapter/core references for the chat search content script. */
import type { SearchControl } from './control';
import type {
  ChatAdapterApi,
  ChatCoreApi,
  ChatRecord,
  ChatSettingsMessage,
  CollapsedControl,
  MessageIndexApi
} from './types';

export interface RetainedSearchList {
  owner: string;
  control: SearchControl;
}

export interface ContentEnv {
  A: ChatAdapterApi;
  C: ChatCoreApi;
  index: MessageIndexApi;
  directory: Map<string, ChatRecord>;
  directoryComplete: boolean;
  completeRooms: Set<string>;
  controls: Map<HTMLElement, SearchControl>;
  retainedLists: Map<HTMLElement, RetainedSearchList>;
  observed: Map<Element, MutationObserver>;
  scheduled: boolean;
  refreshTimer: ReturnType<typeof setTimeout> | null;
  fastScheduled: boolean;
  navigationFrame: number;
  stopped: boolean;
  chatEnabled: boolean;
  collapsedControl: CollapsedControl | null;
  openListRequested: boolean;
  idle: boolean;
  probeDelay: number;
  probeAt: number;
  lastNativeScroll: number;
  pendingSince: number;
  routeSelector: string;
  heartbeat: number;
  hydrateUntil: number;
  stopDocumentObservation: (() => void) | null;
  onChatSettings: ((message: ChatSettingsMessage | undefined, sender?: { id?: string }) => void) | null;
  fasterChatSync: boolean;
}

export const env = {
  directoryComplete: false,
  completeRooms: new Set<string>(),
  controls: new Map<HTMLElement, SearchControl>(),
  retainedLists: new Map<HTMLElement, RetainedSearchList>(),
  observed: new Map<Element, MutationObserver>(),
  scheduled: false,
  refreshTimer: null,
  fastScheduled: false,
  navigationFrame: 0,
  stopped: false,
  chatEnabled: true,
  collapsedControl: null,
  openListRequested: false,
  idle: false,
  probeDelay: 1800,
  probeAt: 0,
  lastNativeScroll: 0,
  pendingSince: 0,
  heartbeat: 0,
  hydrateUntil: 0,
  stopDocumentObservation: null,
  onChatSettings: null,
  fasterChatSync: false
} as ContentEnv;
