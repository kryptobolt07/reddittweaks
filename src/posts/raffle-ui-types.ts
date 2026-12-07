import type { bridgeRead } from './page-tool-request';

export interface RafflePost {
  id: string;
  author: string;
  subreddit: string;
  title: string;
  permalink: string;
  numComments?: number;
}

export interface RaffleRuleSet {
  winners: number;
  topLevelOnly: boolean;
  excludeAuthor: boolean;
  minAccountAgeDays: number;
  minCommentKarma: number;
  minPostKarma: number;
  minTotalKarma: number;
  mustInclude: string;
  excludeUsers: string[];
  postedBefore: number;
}

export interface Winner {
  id?: string;
  author: string;
  created: number;
  permalink: string;
  body: string;
  avatar: string;
  official?: boolean;
  loading?: boolean;
  accountAgeDays?: number;
  commentKarma?: number;
  linkKarma?: number;
}

export interface Entry extends Winner {
  id: string;
  topLevel: boolean;
  removed: boolean;
  score: number | null;
}

interface AccountFacts {
  userId?: string;
  avatar?: string;
  created?: number;
  suspended?: boolean;
  unavailable?: boolean;
  commentKarma?: number | null;
  postKarma?: number | null;
}

interface DrawOptions {
  lookup(name: string): Promise<AccountFacts>;
  random?: () => number;
  signal: AbortSignal;
  onProgress(progress: { checked: number; winners: number }): void;
}

export interface DrawResult {
  winners: Winner[];
  skipped: Record<string, number>;
  shortBy: number;
  poolSize: number;
}

interface Pool {
  candidates: Entry[];
}

interface MarkdownOptions {
  winners: Winner[];
  rules: RaffleRuleSet;
  poolSize: number;
  drawnAt: number;
  postUrl?: string;
}

export interface RaffleModel {
  MAX_WINNERS: number;
  normalizeRules(raw: Record<string, unknown>): RaffleRuleSet;
  entry(raw: unknown, options: { postId: string }): Entry | null;
  candidates(entries: Entry[], rawRules: RaffleRuleSet, options: { postAuthor: string }): Pool;
  needsAccount(rules: RaffleRuleSet): boolean;
  draw(pool: Entry[], rules: RaffleRuleSet, options: DrawOptions): Promise<DrawResult>;
  resultsMarkdown(options: MarkdownOptions): string;
}

export interface ThreadLoader {
  src: string;
  cursor: string;
  topLevel: boolean;
}

export interface ThreadPage {
  entries?: unknown[];
  loaders?: ThreadLoader[];
  post?: Partial<RafflePost>;
  missingTopLevel?: string[];
  missingReplies?: number;
  rateLimited?: boolean;
  retryAfterMs?: number;
}

interface ChatReply {
  sent?: boolean;
  reason?: string;
  existing?: boolean;
  failedInvites?: string[];
  rateLimited?: boolean;
}

interface PageResponses {
  'raffle-thread': ThreadPage;
  'raffle-tree': ThreadPage;
  'raffle-user': AccountFacts;
  'raffle-me': { username?: string };
  'raffle-winner-comments': { entries?: unknown[] };
  'user-avatar': { avatar?: string };
  'chat-status': { ready?: boolean };
  'chat-group': ChatReply;
  'chat-send': ChatReply;
}

export type RaffleRead = <Action extends keyof PageResponses>(
  request: { action: Action; [key: string]: unknown },
  options?: Parameters<typeof bridgeRead>[1]
) => Promise<PageResponses[Action]>;

interface PublicWinner {
  commentId?: string;
  username: string;
  commentUrl?: string;
  accountAgeDays?: number;
  commentKarma?: number;
  linkKarma?: number;
}

interface PublicCriteria {
  minAge?: number;
  minCombined?: number;
  minComment?: number;
  minLink?: number;
}

export interface PublicRaffle {
  winners: PublicWinner[];
  verified: boolean;
  url: string;
  created?: string;
  creator?: string;
  criteria?: PublicCriteria;
  ignored?: string[];
}

export interface RafflerReplies {
  status: { exists: true; raffle: PublicRaffle } | { exists: false; raffle?: never };
  session: { signedIn?: string; loginUrl?: string };
  create: { exists?: boolean };
  job: { missing?: boolean; error?: boolean; status: string };
}

type RafflerAction = keyof RafflerReplies;
export type RafflerRequest<Action extends RafflerAction> = { action: Action; [key: string]: unknown };
export type RafflerRead = <Action extends RafflerAction>(
  request: RafflerRequest<Action>
) => Promise<RafflerReplies[Action]>;

export interface RaffleOptions {
  read?: RaffleRead;
  readSettings?: () => Promise<Partial<RTSettings> | null>;
  observe?: boolean;
  random?: () => number;
  raffler?: RafflerRead;
}

export interface DialogShell {
  dialog: HTMLDialogElement;
  card: HTMLElement;
  h2: HTMLHeadingElement;
  media: MediaQueryList | undefined;
  narrow: boolean;
  trigger: HTMLElement | null;
  item?: HTMLElement;
  cancel?: () => void;
}

export type DrawMode = 'public' | 'private';
export type RaffleView = 'rules' | 'results' | 'message';

export interface DrawOption {
  label: HTMLLabelElement;
  radio: HTMLInputElement;
  sub?: HTMLElement;
}

export type FormControls = HTMLFormControlsCollection & Record<string, HTMLInputElement>;
type RaffleForm = HTMLFormElement & { elements: FormControls };

export interface Coverage {
  topLevelRead: number;
  stop: 'end' | 'cap' | 'error' | 'rate-limited';
  stopError: string;
  repliesLeft: number;
  topLevelOnly: boolean;
  replies: number;
  numComments?: number;
}

export interface ThreadCacheEntry {
  at: number;
  pending?: Promise<ThreadPage>;
}

export interface SuggestedPerson {
  author: string;
  avatar: string;
  count: number;
  typed?: boolean;
}

export interface UsersPopup {
  name: string;
  el: HTMLElement;
  button: HTMLButtonElement;
  render(): void;
  watch: IntersectionObserver | null;
  place?: () => void;
  outside?: (event: PointerEvent) => void;
  follow?: () => void;
  frame?: number;
}

interface RafflerState {
  phase: 'checking' | 'unavailable' | 'exists' | 'none' | 'creating' | 'error';
  signedIn: string;
  me: string;
  raffle: PublicRaffle | null;
  confirm: boolean;
  error: string;
  progress: string;
  override: boolean;
  generation?: number;
  loginUrl?: string;
}

export type SendOutcome = 'sent' | 'failed' | 'sending' | 'skipped';
interface ChatState {
  mode: 'direct' | 'group';
  confirm: boolean;
  sending: boolean;
  done: boolean;
  outcomes: Map<string, { state: SendOutcome; text: string }>;
  recipients: Winner[];
  excluded: Winner[];
  text: string;
  groupName: string;
  groupStarted?: boolean;
  summary?: string;
  failed?: number;
}

interface DialogResult extends DrawResult {
  rules?: RaffleRuleSet;
  drawnAt?: number;
  draw?: number;
  official?: PublicRaffle;
}

export interface RaffleDialog {
  dialog: HTMLDialogElement;
  card: HTMLElement;
  post: RafflePost;
  trigger: HTMLElement | null;
  h2: HTMLHeadingElement;
  form: RaffleForm;
  winners: HTMLInputElement;
  usersControl: HTMLButtonElement;
  usersCaption: HTMLElement;
  winnersRow: HTMLElement;
  minus: HTMLButtonElement;
  plus: HTMLButtonElement;
  status: HTMLElement;
  statusCard: HTMLElement;
  progress: HTMLElement;
  accountHint: HTMLElement;
  announce: HTMLElement;
  note: HTMLElement;
  ack: HTMLInputElement;
  ackWrap: HTMLElement;
  rulesView: HTMLElement;
  resultsView: HTMLElement;
  messageView: HTMLElement;
  views: Record<RaffleView, HTMLButtonElement[]>;
  drawButton: HTMLButtonElement;
  draw: HTMLButtonElement;
  back: HTMLButtonElement;
  message: HTMLButtonElement;
  again: HTMLButtonElement;
  msgBack: HTMLButtonElement;
  send: HTMLButtonElement;
  publicOption: DrawOption;
  privateOption: DrawOption;
  mode: DrawMode;
  raffler: RafflerState;
  controller: AbortController;
  entries: Map<string, Entry>;
  coverage: Coverage | null;
  reading: boolean;
  privateReady: boolean;
  preparing: boolean;
  drawing: boolean;
  accounts: Map<string, Promise<AccountFacts>>;
  generation: number;
  view: RaffleView;
  result: DialogResult | null;
  chat: ChatState | null;
  draws: number;
  againConfirm: boolean;
  closeAsked: boolean;
  touched: boolean;
  onMedia?: () => void;
  media?: MediaQueryList;
  qualifiedRange?: { key: string; count: number } | null;
  scanTopLevel?: boolean;
  error?: string;
  pool?: Pool | null;
  threads?: Map<string, ThreadCacheEntry>;
  pictures?: Map<string, string>;
  picturePending?: Set<string>;
  suggestLoading?: boolean;
  suggestFailed?: boolean;
  suggestEntries?: Entry[];
  markdown?: string;
  markdownBase?: string;
  popup?: UsersPopup | null;
  onSignInReturn?: () => void;
  saved?: boolean;
  winnerRead?: PublicRaffle;
  winnerEntries?: Map<string, Entry>;
}
