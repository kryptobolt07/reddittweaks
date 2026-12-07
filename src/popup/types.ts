/* Shapes shared by the popup modules. */

export type ChoiceValue = string | number;

/** One custom overlay menu (History length, the Videos & Embeds selectors, ...). */
export interface PopupChoiceView {
  key: string;
  trigger: HTMLButtonElement;
  menu: HTMLElement;
  options: HTMLElement[];
  defaultValue: ChoiceValue;
  numeric: boolean;
  value: ChoiceValue;
  isModified(): boolean;
  paint(): void;
  close(focus?: boolean): void;
  open(): void;
}

export interface DrawerController {
  toggle: HTMLElement;
  body: HTMLElement;
  setDrawer(open: boolean): void;
  isOpen(): boolean;
}

/** The permissions API as the popup uses it (chrome or Firefox's browser). */
export interface ExtensionApi {
  extension?: { getViews?(filter: { type: string }): unknown[] | undefined };
  permissions?: {
    contains(query: { origins?: string[]; permissions?: string[] }): Promise<boolean>;
    request(query: { origins?: string[]; permissions?: string[] }): Promise<boolean>;
    remove(query: { origins?: string[]; permissions?: string[] }): Promise<boolean>;
    onAdded?: { addListener(listener: () => void): void };
    onRemoved?: { addListener(listener: () => void): void };
  };
  scripting?: { registerContentScripts?: unknown };
}

/** The embed-hosts helper that the popup reads for direct embed controls. */
export interface EmbedHostsApi {
  allOrigins: string[];
  access(api: ExtensionApi): Promise<{ core: boolean; hosts: unknown }>;
  missingProviders(hosts: unknown): string[];
}

export interface MessageStats {
  messages?: number;
  rooms?: number;
  approxBytes?: number;
}

export interface DataChat {
  owner: string;
  name?: string;
  avatar?: string;
  stats?: MessageStats;
}

export interface DataRequest {
  scope: string;
  action: string;
  owner?: string;
}

/** One kind of saved data, with the requests that delete it for one account. */
export interface DataKind {
  key: string;
  label: string;
  short?: string;
  detail: string;
  requests: DataRequest[];
  what: string;
  keeps: string;
  button?: string;
}

export interface DataAccount {
  owner: string;
  name: string;
  avatar: string;
  kinds: DataKind[];
  current?: boolean;
}

/** A worker reply to a data statistics request. */
export interface DataReply {
  ok?: boolean;
}
export interface ThreadStatsReply extends DataReply {
  byOwner?: Record<string, number>;
  posts?: number;
  retentionDays?: number;
}
export interface ViewStatsReply extends DataReply {
  accounts?: Record<string, number>;
}
export interface CheckStatsReply extends DataReply {
  accounts?: Record<string, { items?: number; username?: string } | undefined>;
}
export interface SavedAccountsReply extends DataReply {
  accounts?: Array<{ owner?: string; username?: string; avatar?: string; current?: boolean }>;
}

/** A settings backup that was read and waits for a second click to be applied. */
export interface PendingImport {
  settings: Record<string, unknown>;
  keyCount: number;
  muteRules: { rules?: unknown[] } | null;
  label: string | null;
  timer: ReturnType<typeof setTimeout>;
}

/** Rows remember the timer that ends their brief highlight. */
export interface PulseTimer {
  pulseTimer?: ReturnType<typeof setTimeout>;
}
