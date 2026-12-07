// Globals assigned by the chat page modules (src/chat/chat-filter-rail.ts and siblings).
interface RCSFilterRailApi {
  fit(rail: HTMLElement | null | undefined): void;
  release(rail: HTMLElement | null | undefined): void;
  close(): void;
  isOpen(): boolean;
}
declare var RCSFilterRail: Readonly<RCSFilterRailApi> | undefined;

interface RCSRoomHeaderActionsInstance {
  sync(knownWidth?: number): void;
  destroy(): void;
}
declare var RCSRoomHeaderActions:
  | {
      attach(
        container: HTMLElement,
        options?: { adapter?: { selectors?: { header?: string } } }
      ): RCSRoomHeaderActionsInstance;
    }
  | undefined;

interface RCSMediaDimensions {
  width?: number;
  height?: number;
}
interface RCSMediaRecord {
  id?: string;
  roomId?: string;
  timestamp?: number | string | null;
  text?: string | null;
  searchPreview?: unknown;
  attachmentMime?: string | null;
  attachmentPreview?: unknown;
  attachmentWidth?: number;
  attachmentHeight?: number;
}
interface RCSImageDimensionPatch {
  owner: string;
  roomId: string;
  eventId: string;
  preview: string;
  width: number;
  height: number;
}
interface RCSMediaPreviewView {
  size(thumb: HTMLElement, record: RCSMediaRecord, compact: boolean, beforeResize?: boolean): boolean;
  remember(thumb: HTMLElement): void;
  render(record: RCSMediaRecord, options?: { prefix?: string; compact?: boolean; owner?: string }): HTMLElement;
  clear(): void;
}
interface RCSMediaPreviewApi {
      View: new (options?: {
        onResize?: (record: RCSMediaRecord) => void;
        onBeforeResize?: (thumb: HTMLElement) => void;
        onDimensions?: (patch: RCSImageDimensionPatch) => unknown;
      }) => RCSMediaPreviewView;
      label(record: RCSMediaRecord): string;
      sourceURL(value: unknown): string;
      fitSize(
        dimensions: RCSMediaDimensions | null | undefined,
        compact?: boolean
      ): { width: number; height: number };
      styles: string;
      savedTitle(
        element: HTMLElement,
        record: RCSMediaRecord,
        owner: string | undefined,
        roomId?: string
      ): void;
}
declare var RCSMediaPreview: Readonly<RCSMediaPreviewApi> | undefined;

// Assigned by src/chat/content.ts.
declare var RCSContent: Readonly<{ setEnabled(next: unknown): void; isEnabled(): boolean }> | undefined;

interface Window {
  credentialless?: boolean;
  __rcsTrafficTimeoutMs?: number | string;
}
declare var __rcsStarted: boolean | undefined;

interface DocumentEventMap {
  'rcs-conversation-activity': CustomEvent<string>;
  'rcs-history-changed': CustomEvent<string>;
  'rcs-chat-present': Event;
  'rcs-chat-starting': Event;
  'rcs-chat-sync-ready': Event;
  'rcs-chat-sync-settings': CustomEvent<boolean>;
  'rcs-message-cache-listening': CustomEvent<string>;
  'rcs-traffic-response': CustomEvent<string>;
  'rcs-message-cache-reset': CustomEvent<string>;
  'rcs-message-cache-rejected': CustomEvent<string>;
  'rcs-v2-request': CustomEvent<string>;
  'rcs-store-control-response': CustomEvent<string>;
  'rcs-message-cache-flushed': CustomEvent<string>;
}
