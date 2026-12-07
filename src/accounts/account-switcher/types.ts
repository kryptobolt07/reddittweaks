/* Shared types for the Reddit account-menu switcher. */

export interface AccountIdentity {
  username: string;
  avatar: string;
}

export interface AccountContext extends AccountIdentity {
  owner: string;
}

export interface SavedAccount extends AccountContext {
  expired?: boolean;
  private?: boolean;
}

export type AccountRequest =
  | { action: 'remember' | 'list'; owner: string }
  | ({ action: 'save-current' | 'add' } & AccountContext)
  | { action: 'update-avatar'; owner: string; avatar: string }
  | { action: 'switch'; owner: string; from: string }
  | ({ action: 'anonymous'; from: string } & AccountIdentity);

export interface AccountResult {
  ok: boolean;
  error?: string;
  expired?: boolean;
  transient?: boolean;
  needsReload?: boolean;
  stay?: boolean;
  save?: boolean;
}

export type AccountListResult =
  | (AccountResult & { ok: false })
  | (AccountResult & {
      ok: true;
      accounts: SavedAccount[];
      signedOut?: boolean;
      anonymous?: boolean;
    });

export type AccountTransport = (request: AccountRequest) => Promise<AccountResult>;
export type AccountMessageListener = (response?: AccountResult) => void;
export type AccountRuntime = RTExtensionAPI['runtime'] & {
  sendMessage(message: AccountRequest & { scope: 'rt-accounts' }, callback: AccountMessageListener): void;
};

export interface SwitcherOptions {
  send?: AccountTransport;
  reconnected?: boolean;
}

export interface PendingList {
  owner: string;
  at: number | null;
  job?: Promise<AccountListResult>;
  saving?: Promise<AccountListResult> | null;
}

export interface PanelState {
  checking?: boolean;
  emptyUntil?: number;
  source?: HTMLElement;
  me?: AccountContext;
  open?: boolean;
  node?: HTMLUListElement | null;
  hidden?: [HTMLElement, string][] | null;
}

export type AccountIcon =
  | 'checkmark'
  | 'add'
  | 'swap'
  | 'next'
  | 'back'
  | 'signedOut'
  | 'logout'
  | 'switchAccount';

export interface RowOptions {
  label: string;
  caption: string;
  avatar?: string;
  keepAvatar?: boolean;
  check?: boolean;
  lead?: AccountIcon | '';
  tail?: AccountIcon | '';
  disabled?: boolean;
  owner?: string;
  confirm?: boolean;
  run?: (() => Promise<AccountResult>) | null;
}

export interface ReportMessage {
  scope?: string;
  action?: string;
}
