/* Types shared by the redaction dialog, its preview and its run controls. */
import type {
  RedactionItem,
  RedactionRules,
  RedactionRunOptions,
  RedactionRunResult,
  RedactionSelection
} from '../redaction-types';

export type ReadOptions = { signal?: AbortSignal; timeout?: number };
export type ReadReply = Record<string, unknown> & {
  canWrite?: boolean;
  username?: string;
  unread?: number;
  items?: RedactionItem[];
  hasMore?: boolean;
  after?: string | null;
  unavailable?: boolean;
  entries?: RTSubredditCount[];
  written?: boolean;
  rateLimited?: boolean;
  retryAfterMs?: number;
  reason?: string;
};
export type RedactionRead = (
  parameters: { action: string; [key: string]: unknown },
  options?: ReadOptions
) => Promise<ReadReply>;
export type RedactionSleep = (ms: number, signal?: AbortSignal | null) => Promise<void>;
export type AggregateReply = { ok?: boolean; buckets?: { key: string; count: number }[] };
export interface RedactionOptions {
  read?: RedactionRead;
  sleep?: RedactionSleep;
  readSettings?: () => Promise<Partial<RTSettings>>;
  aggregate?: (args: {
    kind: string;
    author: string;
    by: string;
  }) => Promise<AggregateReply | undefined> | undefined;
  observe?: boolean;
}
export interface RedactionControl {
  button: HTMLButtonElement;
  caption: HTMLSpanElement;
  input: HTMLInputElement;
}
export interface FilterMenuElement extends HTMLDivElement {
  rtRemote?: RTSubredditCount[];
  rtSearching?: boolean;
  rtCommunityPanel?: RTSubredditPanel;
  rtNote?: HTMLParagraphElement;
  rtRefresh?: () => void;
}
export interface FilterChoiceRow {
  label: string;
  icon: string;
  value: string;
  choose: () => void;
}
export interface RedactionPopup {
  name: string;
  el: HTMLElement & { rtRefresh?: () => void };
  button: HTMLButtonElement;
  place?: () => void;
  outside?: (event: Event) => void;
  focus?: (event: Event) => void;
  follow?: () => void;
  searchTimer?: ReturnType<typeof setTimeout>;
  queryGeneration?: number;
  sheet?: RTFeedSheetHandle;
}
export interface PreviewGroup {
  kind: string;
  items: RedactionItem[];
  list: HTMLUListElement;
  tail: HTMLLIElement;
  selected: HTMLSpanElement;
  visible: number;
  observer?: IntersectionObserver;
}
export type RedactionForm = HTMLFormElement & {
  elements: HTMLFormControlsCollection & { text: HTMLTextAreaElement; operation: HTMLInputElement };
};
export interface RedactionState {
  media: MediaQueryList | undefined;
  onMedia: () => void;
  dialog: HTMLDialogElement;
  h2: HTMLHeadingElement;
  step: HTMLParagraphElement;
  steps: HTMLSpanElement;
  intro: HTMLParagraphElement;
  form: RedactionForm;
  messageField: HTMLLabelElement;
  controls: Record<string, RedactionControl>;
  dateButton: HTMLButtonElement;
  from: HTMLInputElement;
  to: HTMLInputElement;
  status: HTMLParagraphElement;
  preview: HTMLElement;
  confirmation: HTMLElement;
  confirm: HTMLInputElement;
  confirmWrap: HTMLLabelElement;
  confirmLabel: HTMLSpanElement;
  results: HTMLElement;
  primary: HTMLButtonElement;
  cancel: HTMLButtonElement;
  username: string;
  items: Map<string, RedactionItem>;
  selection: RedactionSelection | null;
  phase: string;
  controller: AbortController;
  stopController?: AbortController;
  finding: Promise<void> | null;
  running: Promise<void> | null;
  closeAsked: boolean;
  popup?: RedactionPopup | null;
  picker?: ReturnType<NonNullable<typeof globalThis.RCSDatePicker>['hosted']>;
  rowObserver?: { disconnect(): void };
  historyPromise?: Promise<void> | null;
  historyEntries?: Map<string, RTSubredditCount>;
  suggestionUsername?: string;
  historyReady?: boolean;
  historyFailed?: boolean;
  limited?: boolean;
  failures?: string[];
  unread?: number;
  candidates?: RedactionItem[];
  selected?: Set<string>;
  visibleRows?: number;
  groups?: PreviewGroup[];
  list?: HTMLUListElement;
  tail?: HTMLLIElement;
  selectionCount?: HTMLParagraphElement;
  selectAll?: HTMLButtonElement;
  replacementEditor?: HTMLTextAreaElement | null;
}
export interface RedactionModelApi {
  DEFAULT_TEXT: string;
  normalizeRules(raw?: Record<string, unknown>): RedactionRules;
  keepIds(value: unknown): Set<string>;
  select(
    items: RedactionItem[],
    rawRules?: RedactionRules | Record<string, unknown>,
    options?: { now?: number }
  ): RedactionSelection;
  overwritable(item: RedactionItem): boolean;
  confirmation(count: number, operation?: string): string;
  confirmed(typed: unknown, count: number, operation?: string): boolean;
  run(
    items: RedactionItem[],
    rules: RedactionRules,
    options?: RedactionRunOptions
  ): Promise<RedactionRunResult>;
  minutesLeft(items: RedactionItem[], operation?: string): number;
}
