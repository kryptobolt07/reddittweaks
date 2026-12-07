import { disarmImport } from './backup';
import { env } from './env';
import { settled } from './navigation';
import type {
  CheckStatsReply,
  DataAccount,
  DataChat,
  DataKind,
  DataReply,
  DataRequest,
  MessageStats,
  SavedAccountsReply,
  ThreadStatsReply,
  ViewStatsReply
} from './types';

// Data tab: chat message stats, two-click clear actions, and About popover.
export const MESSAGE_STATS_KEY = 'rt-message-stats-v1';
export const CONFIRM_MS = 5000;

export function formatMessageStats(stats: MessageStats | null | undefined) {
  return `${(stats?.messages || 0).toLocaleString()} saved messages · ${(stats?.rooms || 0).toLocaleString()} chats · ${formatBytes(stats?.approxBytes || 0)} estimated data`;
}

export function formatBytes(bytes: number) {
  return bytes < 1048576
    ? `${Math.ceil(bytes / 1024).toLocaleString()} KB`
    : `${(bytes / 1048576).toFixed(1)} MB`;
}

// One group per Reddit account: what is kept for it, with its own Delete for each kind (docs/popup-settings-spec.md, 7).
export const plural = (n: number, one: string, many = one + 's') =>
  n.toLocaleString() + ' ' + (n === 1 ? one : many);

export function dataAccounts({
  chats = [],
  threads = {},
  views = {},
  checks = {},
  saved = []
}: {
  chats?: DataChat[];
  threads?: Record<string, number>;
  views?: Record<string, number>;
  checks?: Record<string, { items?: number; username?: string } | undefined>;
  saved?: Array<{ owner?: string; username?: string; avatar?: string; current?: boolean }>;
}): DataAccount[] {
  const found = new Map<string, DataAccount>(),
    at = (owner: string) => {
      if (!found.has(owner)) found.set(owner, { owner, name: '', avatar: '', kinds: [] });
      return found.get(owner)!;
    };
  for (const chat of chats) {
    const account = at(String(chat.owner).replace(/^@/, '').split(':')[0]),
      s = chat.stats || {};
    account.name = chat.name || '';
    account.avatar = chat.avatar || '';
    account.kinds.push({
      key: 'chats',
      label: 'Saved chats',
      short: plural(s.messages || 0, 'message'),
      detail: `${plural(s.messages || 0, 'message')} · ${plural(s.rooms || 0, 'chat')} · ${formatBytes(s.approxBytes || 0)}`,
      requests: ['rcs-messages', 'rcs-directory'].map((scope) => ({
        scope,
        action: 'clear',
        owner: chat.owner
      })),
      what: 'saved chat data',
      keeps: 'Your Reddit chats and other accounts stay.'
    });
  }
  const add = (owner: string, n: number, kind: DataKind) => {
    if (n > 0 && (owner === 'anon' || /^t2_[a-z0-9]{1,13}$/i.test(owner))) at(owner).kinds.push(kind);
  };
  for (const [owner, n] of Object.entries(threads))
    add(owner, n, {
      key: 'threads',
      label: 'Thread visits',
      short: plural(n, 'thread'),
      detail: plural(n, 'post') + ' with visit times and comment counts',
      requests: [{ scope: 'rt-thread-visits', action: 'clear', owner }],
      what: 'thread visits',
      keeps: '“N new” and highlights start over.'
    });
  for (const [owner, n] of Object.entries(views))
    add(owner, n, {
      key: 'views',
      label: 'Viewed posts',
      short: n.toLocaleString() + ' viewed',
      detail: plural(n, 'post') + ' in your longer History',
      requests: [{ scope: 'rt-viewed', action: 'clear', owner }],
      what: 'viewed posts',
      keeps: 'Reddit’s own History stays.'
    });
  for (const [owner, value] of Object.entries(checks))
    if (value?.items! > 0) {
      add(owner, value!.items!, {
        key: 'checks',
        label: 'Removal checks',
        short: plural(value!.items!, 'check'),
        detail: plural(value!.items!, 'post or comment', 'posts and comments') + ' checked',
        requests: [{ scope: 'rt-removal', action: 'clear-account', owner }],
        what: 'removal checks',
        keeps: 'New checks start a fresh baseline.'
      });
      if (found.has(owner)) at(owner).name ||= value!.username || '';
    }
  for (const account of saved)
    if (found.has(account?.owner!)) {
      const row = at(account.owner!);
      row.name = account.username || row.name;
      row.avatar = account.avatar || row.avatar;
      row.current = account.current === true;
    }
  const rank = (a: DataAccount) => (a.owner === 'anon' ? 3 : a.current ? 0 : a.name ? 1 : 2);
  return [...found.values()].sort(
    (a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name) || a.owner.localeCompare(b.owner)
  );
}

export const dataCopy = (name: string, detail: string) => {
  const copy = document.createElement('span');
  copy.className = 'data-copy';
  for (const [cls, text] of [
    ['data-name', name],
    ['data-detail', detail]
  ]) {
    const el = document.createElement('span');
    el.className = cls;
    el.textContent = text;
    copy.append(el);
  }
  return copy;
};

export function renderDataAccounts(accounts: DataAccount[]) {
  const list = document.querySelector('#data-accounts');
  if (!list) return;
  if (env.armed && list.contains(env.armed.button)) disarm();
  const status = document.querySelector<HTMLElement>('#cache-status')!,
    told = status.closest<HTMLElement>('.data-account')?.dataset.owner;
  const make = <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    cls: string,
    text?: string | null
  ): HTMLElementTagNameMap[K] => {
    const el = document.createElement(tag);
    el.className = cls;
    if (text != null) el.textContent = text;
    return el;
  };
  const focused = list.contains(document.activeElement)
    ? document.activeElement!.closest<HTMLElement>('[data-owner]')?.dataset.owner
    : '';
  list.replaceChildren(
    ...accounts.map((account, index) => {
      const name =
        account.owner === 'anon'
          ? 'Signed out'
          : account.name
            ? 'u/' + account.name
            : 'Account ' + account.owner;
      const li = make('li', 'data-account'),
        toggle = make('button', 'data-toggle'),
        initial = make('span', 'account-avatar', account.owner === 'anon' ? '–' : account.name?.[0] || '?'),
        body = make('ul', 'data-kinds');
      li.dataset.owner = account.owner;
      initial.setAttribute('aria-hidden', 'true');
      let avatar: HTMLElement = initial;
      if (account.avatar) {
        const image = (avatar = make('img', 'account-avatar'));
        image.alt = '';
        image.referrerPolicy = 'no-referrer';
        image.addEventListener('error', () => image.replaceWith(initial), { once: true });
        image.src = account.avatar;
      }
      const title = dataCopy(name, account.kinds.map((kind) => kind.short).join(' · '));
      if (account.current)
        (title.firstChild as HTMLElement).append(make('span', 'badge badge-muted', 'Signed in'));
      toggle.type = 'button';
      toggle.append(avatar, title);
      toggle.insertAdjacentHTML(
        'beforeend',
        '<svg class="drawer-chevron" aria-hidden="true" viewBox="0 0 20 20"><path d="m5 7 5 5 5-5"/></svg>'
      );
      body.id = 'data-account-' + index;
      toggle.setAttribute('aria-controls', body.id);
      const setOpen = (open: boolean) => {
        toggle.setAttribute('aria-expanded', String(open));
        body.hidden = !open;
        env.dataOpen.set(account.owner, open);
      };
      setOpen(env.dataOpen.get(account.owner) ?? (accounts.length === 1 || account.current === true));
      toggle.addEventListener('click', () => {
        setOpen(body.hidden as boolean);
        settled();
      });
      const row = (kind: DataKind, cls = '') => {
        const item = make('li', cls),
          button = make('button', 'data-delete', kind.button || 'Delete');
        button.type = 'button';
        button.setAttribute('aria-label', `Delete ${kind.what} for ${name}`);
        item.dataset.kind = kind.key;
        item.append(dataCopy(kind.label, kind.detail), button);
        clearAction(button, {
          requests: kind.requests,
          confirm: 'Delete?',
          place: () => body.after(status),
          warning: `Deletes ${kind.what} for ${name} on this device only. ${kind.keeps} Select Delete? to proceed.`,
          done: `Deleted ${kind.what} for ${name}.`,
          failed: `Could not delete ${kind.what} for ${name}. Please retry.`,
          after: reloadData
        });
        return item;
      };
      body.append(...account.kinds.map((kind) => row(kind)));
      if (account.kinds.length > 1)
        body.append(
          row(
            {
              key: 'all',
              label: 'Everything above',
              detail: 'For this account only',
              button: 'Delete all',
              what: 'everything saved',
              keeps: 'Your Reddit account and other accounts stay.',
              requests: account.kinds.flatMap((kind) => kind.requests)
            },
            'data-everything'
          )
        );
      li.append(toggle, body);
      return li;
    })
  );
  // What was just done stays next to where it was done.
  if (told !== undefined) {
    const row = ([...list.children] as HTMLElement[]).find((li) => li.dataset.owner === told);
    if (row) row.append(status);
    else list.after(status);
  }
  list.removeAttribute('aria-busy');
  const empty = document.querySelector<HTMLElement>('#data-empty');
  if (empty) empty.hidden = accounts.length > 0;
  if (focused)
    (
      list.querySelector<HTMLElement>(`[data-owner="${CSS.escape(focused)}"] .data-toggle`) ||
      list.querySelector<HTMLElement>('.data-toggle')
    )?.focus({ preventScroll: true });
}

export const askData = <T extends DataReply = DataReply>(message: Record<string, unknown>) =>
  Promise.resolve()
    .then(() => chrome.runtime.sendMessage(message))
    .then(
      (result: T | undefined) => (result?.ok ? result : null),
      () => null
    );

export async function updateDataTab({ fresh = false } = {}) {
  const read = env.messageStatsRead + 1,
    [chats, threads, views, checks, saved] = await Promise.all([
      updateMessageStats({ fresh }),
      askData<ThreadStatsReply>({ scope: 'rt-thread-visits', action: 'stats' }),
      askData<ViewStatsReply>({ scope: 'rt-viewed', action: 'stats' }),
      askData<CheckStatsReply>({ scope: 'rt-removal', action: 'stats' }),
      askData<SavedAccountsReply>({ scope: 'rt-accounts', action: 'list' })
    ]);
  if (read !== env.messageStatsRead) return;
  const count = (values: Record<string, unknown> | undefined) =>
      Object.values(values || {}).reduce<number>((sum, n) => sum + (Number(n) || 0), 0),
    say = (id: string, result: unknown, n: unknown, words: string) => {
      const el = document.getElementById(id);
      if (el)
        el.textContent = !result ? 'Statistics unavailable. Reopen to retry.' : n ? words : 'None saved';
    };
  say(
    'thread-visits-stats',
    threads?.byOwner && threads,
    threads?.posts,
    plural(threads?.posts || 0, 'post') +
      (threads?.retentionDays === -1
        ? ' · no age limit'
        : threads?.retentionDays
          ? ' · kept ' + threads.retentionDays + ' days'
          : '')
  );
  say(
    'viewed-posts-stats',
    views?.accounts && views,
    count(views?.accounts),
    plural(count(views?.accounts), 'post') + ' in longer History'
  );
  renderDataAccounts(
    dataAccounts({
      chats: chats || [],
      threads: threads?.byOwner,
      views: views?.accounts,
      checks: checks?.accounts,
      saved: Array.isArray(saved?.accounts) ? saved.accounts : []
    })
  );
  settled();
}

export const reloadData = () => {
  writeCachedMessageStats(null);
  return updateDataTab({ fresh: true });
};

export function readCachedMessageStats() {
  try {
    const parsed = JSON.parse(localStorage.getItem(MESSAGE_STATS_KEY) || 'null');
    if (
      parsed &&
      Number.isFinite(parsed.messages) &&
      Number.isFinite(parsed.rooms) &&
      Number.isFinite(parsed.approxBytes)
    )
      return parsed;
  } catch {}
  return null;
}

export function writeCachedMessageStats(stats: MessageStats | null) {
  try {
    if (!stats) localStorage.removeItem(MESSAGE_STATS_KEY);
    else
      localStorage.setItem(
        MESSAGE_STATS_KEY,
        JSON.stringify({
          messages: stats.messages || 0,
          rooms: stats.rooms || 0,
          approxBytes: stats.approxBytes || 0
        })
      );
  } catch {}
}

export async function updateMessageStats({ fresh = false } = {}) {
  const read = ++env.messageStatsRead;
  let list: DataChat[] = [];
  const element = document.querySelector<HTMLElement>('#message-stats')!;
  const cached = fresh ? null : readCachedMessageStats();
  element.textContent = cached ? formatMessageStats(cached) : 'Checking saved messages…';
  try {
    const result = await chrome.runtime.sendMessage({ scope: 'rcs-messages', action: 'stats' });
    if (!result?.ok) throw Error('Cache unavailable');
    const stats = result.stats || {};
    writeCachedMessageStats(stats);
    if (read === env.messageStatsRead) {
      element.textContent = formatMessageStats(stats);
      list = Array.isArray(result.list) ? result.list : [];
    }
  } catch {
    if (read === env.messageStatsRead) element.textContent = 'Statistics unavailable. Reopen to retry.';
  }
  return list;
}

export function disarm() {
  if (!env.armed) return;
  clearTimeout(env.armed.timer);
  env.armed.button.classList.remove('confirming');
  env.armed.button.textContent = env.armed.label;
  const status = document.querySelector<HTMLElement>('#cache-status')!;
  if (status.dataset.confirming) status.textContent = '';
  delete status.dataset.confirming;
  env.armed = null;
}

export function clearAction(
  target: string | HTMLButtonElement,
  {
    requests,
    place,
    confirm = 'Confirm clear',
    warning,
    done,
    failed,
    after
  }: {
    requests: DataRequest[];
    place?: () => void;
    confirm?: string;
    warning: string;
    done: string;
    failed: string;
    after?: () => unknown;
  }
) {
  const button = typeof target === 'string' ? document.querySelector<HTMLButtonElement>(target) : target,
    status = document.querySelector<HTMLElement>('#cache-status')!;
  if (!button) return;
  button.addEventListener('click', async () => {
    if (env.armed?.button !== button) {
      disarm();
      env.armed = { button, label: button.textContent, timer: setTimeout(disarm, CONFIRM_MS) };
      button.classList.add('confirming');
      button.textContent = confirm;
      place?.();
      status.dataset.confirming = '1';
      status.textContent = warning;
      return;
    }
    disarm();
    status.textContent = '';
    button.disabled = true;
    try {
      let ok = true;
      for (const request of requests) ok = (await chrome.runtime.sendMessage(request))?.ok === true && ok;
      status.textContent = ok ? done : failed;
      if ((ok || requests.length > 1) && after) await after();
    } catch {
      status.textContent = failed;
    } finally {
      button.disabled = false;
    }
  });
}

export const underAll = () =>
  document.querySelector('#data-all-card')!.append(document.querySelector('#cache-status')!);

export const clearAll = (
  id: string,
  scope: string,
  text: { warning: string; done: string; failed: string }
) =>
  clearAction(id, {
    requests: [{ scope, action: 'clear' }],
    place: underAll,
    after: scope === 'rcs-directory' ? undefined : reloadData,
    ...text
  });

export function setAbout(open: boolean, restoreFocus = false) {
  if (!env.aboutPanel || !env.aboutButton) return;
  if (open) {
    for (const view of env.choiceViews.values()) if (!view.menu.hidden) view.close();
  }
  env.aboutPanel.hidden = !open;
  env.aboutButton.setAttribute('aria-expanded', String(open));
  if (open) env.aboutPanel.querySelector<HTMLElement>('.popover-close')?.focus({ preventScroll: true });
  else if (restoreFocus) env.aboutButton.focus({ preventScroll: true });
}

export function installDataTab() {
  env.messageStatsRead = 0;
  env.dataOpen = new Map<string, boolean>();
  env.armed = null;
  clearAll('#clear-cache', 'rcs-directory', {
    warning:
      'Clears saved usernames for every Reddit account on this device. Click Confirm clear to proceed.',
    done: 'Saved usernames cleared. Refresh Reddit to rebuild.',
    failed: 'Could not clear the cache. Please retry.'
  });
  clearAll('#clear-messages', 'rcs-messages', {
    warning: 'Clears saved messages for every Reddit account on this device. Click Confirm clear to proceed.',
    done: 'Saved messages cleared. Open chats can save newly received messages.',
    failed: 'Could not clear saved messages. Please retry.'
  });
  clearAll('#clear-thread-visits', 'rt-thread-visits', {
    warning:
      'Clears visit times and comment counts for every Reddit account on this device. Click Confirm clear to proceed.',
    done: 'Thread visits cleared.',
    failed: 'Could not clear thread visits. Please retry.'
  });
  clearAll('#clear-viewed-posts', 'rt-viewed', {
    warning: 'Clears viewed posts for every Reddit account on this device. Click Confirm clear to proceed.',
    done: 'Viewed posts cleared.',
    failed: 'Could not clear viewed posts. Please retry.'
  });
}

export function installDataPopover() {
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      disarm();
      disarmImport();
    }
  });
  document.addEventListener('click', (event) => {
    if (env.armed && event.target !== env.armed.button) disarm();
    if (env.pendingImport && event.target !== env.importBtn && event.target !== env.importFile)
      disarmImport();
  });

  env.aboutWrap = document.querySelector<HTMLElement>('#cache-about');
  env.aboutButton = document.querySelector<HTMLElement>('#cache-info-toggle');
  env.aboutPanel = document.querySelector<HTMLElement>('#cache-info-panel');
  env.aboutButton?.addEventListener('click', () => setAbout(env.aboutPanel!.hidden as boolean));
  env.aboutPanel?.querySelector('.popover-close')?.addEventListener('click', () => setAbout(false, true));
  env.aboutWrap?.addEventListener('focusout', (event) => {
    if (
      !env.aboutPanel!.hidden &&
      !env.aboutWrap!.contains((event as FocusEvent).relatedTarget as Node | null)
    )
      setAbout(false);
  });
  document.addEventListener('click', (event) => {
    if (env.aboutPanel && !env.aboutPanel.hidden && !env.aboutWrap!.contains(event.target as Node))
      setAbout(false);
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && env.aboutPanel && !env.aboutPanel.hidden) setAbout(false, true);
  });
}
