/* Popup Accounts card (docs/account-switcher-spec.md): saved accounts with Switch, Sign in again, Remove and Add account.
   The worker keeps the sessions; this page only receives names, avatars and states. */
interface PopupAccount {
  owner: string;
  username: string;
  avatar: string;
  savedAt?: number;
  expired: boolean;
  current: boolean;
  private: boolean;
}
interface PopupAccountsReply {
  ok: boolean;
  error?: string;
  unsaved?: boolean;
  accounts?: PopupAccount[];
  signedOut?: boolean;
  anonymous?: boolean;
  detecting?: boolean;
}

(() => {
  'use strict';
  const card = document.getElementById('accounts-home');
  if (!card) return;
  const list = card.querySelector<HTMLElement>('#account-list')!,
    add = card.querySelector<HTMLButtonElement>('#add-account')!,
    anonymous = card.querySelector<HTMLButtonElement>('#browse-signed-out'),
    status = card.querySelector<HTMLElement>('#accounts-status')!;
  let signedOut = false;
  const ask = (message: Record<string, unknown>): Promise<PopupAccountsReply> =>
    Promise.resolve()
      .then(() => chrome.runtime.sendMessage({ scope: 'rt-accounts', ...message }))
      .then(
        (r: PopupAccountsReply | undefined) => r || { ok: false, error: 'Accounts are unavailable.' },
        (error: { message?: string } | undefined) => ({
          ok: false,
          error: error?.message || 'Accounts are unavailable.'
        })
      );
  // A signed-in session the worker has not saved yet: it asks the open Reddit tabs to report it; try again shortly.
  const send = async (message: Record<string, unknown>) => {
    let result = await ask(message);
    for (let attempt = 0; attempt < 3 && result?.unsaved; attempt++) {
      say('Checking which account Reddit is signed in to…');
      await new Promise((resolve) => setTimeout(resolve, 700 * (attempt + 1)));
      result = await ask(message);
    }
    return result;
  };
  const say = (text: string, error = false) => {
    status.textContent = text;
    status.classList.toggle('error', error);
  };
  const make = <K extends keyof HTMLElementTagNameMap>(
    tag: K,
    cls?: string,
    text?: string | null
  ): HTMLElementTagNameMap[K] => {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text != null) el.textContent = text;
    return el;
  };
  const busy = (on: boolean) => {
    for (const b of card.querySelectorAll('button')) b.disabled = on || (b === anonymous && signedOut);
  };
  let detectRetries = 0,
    detectTimer: ReturnType<typeof setTimeout> | 0 = 0;
  async function refresh({ recheck = false } = {}): Promise<void> {
    clearTimeout(detectTimer);
    const result = await send({ action: 'list' });
    if (!result?.ok) {
      list.replaceChildren();
      say(result?.error || 'Accounts are unavailable.', true);
      return;
    }
    signedOut = result.signedOut === true || result.anonymous === true;
    if (anonymous) {
      anonymous.textContent = result.anonymous
        ? 'Browsing anonymously'
        : signedOut
          ? 'Signed out'
          : 'Anonymous browsing';
      anonymous.disabled = signedOut;
      anonymous.setAttribute('aria-pressed', String(signedOut));
    }
    add.textContent = signedOut ? 'Sign in' : 'Add account';
    if (!result.accounts!.length) {
      list.replaceChildren(
        make(
          'li',
          'account-empty',
          signedOut
            ? 'No saved accounts yet. Sign in to Reddit to save an account.'
            : result.detecting
              ? 'Detecting your signed-in Reddit account…'
              : 'No saved accounts yet. Accounts you’re signed in to on Reddit are saved automatically.'
        )
      );
    } else list.replaceChildren(...result.accounts!.map(row));
    if (result.detecting && detectRetries < 2) {
      detectRetries++;
      detectTimer = setTimeout(() => refresh({ recheck: true }), 800);
    } else if (!result.detecting) {
      detectRetries = 0;
      if (recheck && status.textContent === 'Detecting your signed-in Reddit account…') say('');
    }
  }
  async function addAccount() {
    busy(true);
    say('Opening Reddit sign-in…');
    const r = await send({ action: 'add' });
    busy(false);
    if (!r?.ok) say(r?.error || 'Could not open Reddit sign-in.', true);
    else say('Sign in on the Reddit tab. The new account is saved when you do.');
  }
  function row(account: PopupAccount) {
    const li = make('li');
    li.dataset.owner = account.owner;
    if (account.current) li.dataset.current = 'true';
    if (account.expired) li.dataset.expired = 'true';
    const fallback = make('span', 'account-avatar', (account.username || '?')[0]);
    fallback.setAttribute('aria-hidden', 'true');
    let avatar: HTMLElement = fallback;
    if (account.avatar) {
      avatar = make('img', 'account-avatar');
      (avatar as HTMLImageElement).alt = '';
      (avatar as HTMLImageElement).referrerPolicy = 'no-referrer';
      avatar.addEventListener('error', () => avatar.replaceWith(fallback), { once: true });
      (avatar as HTMLImageElement).src = account.avatar;
    }
    const copy = make('span', 'account-copy');
    copy.append(
      make('span', 'account-name', 'u/' + account.username),
      make(
        'span',
        'account-caption',
        account.current
          ? account.private
            ? 'Signed in · This private window'
            : 'Signed in'
          : account.expired
            ? 'Session expired'
            : account.private
              ? 'This private window'
              : 'Saved on this device'
      )
    );
    li.append(avatar, copy);
    if (account.private && !account.expired) {
      const keep = make('button', 'account-save', 'Save');
      keep.type = 'button';
      keep.setAttribute('aria-label', 'Save u/' + account.username + ' permanently on this device');
      keep.title = 'Save permanently on this device';
      let saveTimer: ReturnType<typeof setTimeout> | 0 = 0;
      keep.addEventListener('click', async () => {
        if (!keep.classList.contains('confirming')) {
          keep.classList.add('confirming');
          keep.textContent = 'Save permanently?';
          clearTimeout(saveTimer);
          saveTimer = setTimeout(() => {
            keep.classList.remove('confirming');
            keep.textContent = 'Save';
          }, 4000);
          return;
        }
        clearTimeout(saveTimer);
        busy(true);
        say('Saving u/' + account.username + ' permanently…');
        const r = await send({ action: 'save-permanent', owner: account.owner });
        busy(false);
        if (r?.ok) {
          say('Saved u/' + account.username + ' permanently on this device.');
          refresh();
        } else {
          keep.classList.remove('confirming');
          keep.textContent = 'Save';
          say(r?.error || 'Could not save this account permanently.', true);
        }
      });
      li.append(keep);
    }
    if (!account.current) {
      const go = make('button', 'account-switch', account.expired ? 'Sign in again' : 'Switch');
      go.type = 'button';
      go.addEventListener('click', async () => {
        if (account.expired) return addAccount();
        busy(true);
        say('Switching to u/' + account.username + '…');
        const r = await send({ action: 'switch', owner: account.owner });
        busy(false);
        if (r?.ok) {
          say('Switched to u/' + account.username + '. Open Reddit tabs reload as this account.');
          refresh();
        } else {
          say(r?.error || 'Could not switch accounts.', true);
          refresh();
        }
      });
      const remove = make('button', 'account-remove', '×');
      remove.type = 'button';
      remove.setAttribute('aria-label', 'Remove u/' + account.username + ' from this device');
      remove.title = 'Remove from this device';
      let timer: ReturnType<typeof setTimeout> | 0 = 0;
      remove.addEventListener('click', async () => {
        if (!remove.classList.contains('confirming')) {
          remove.classList.add('confirming');
          remove.textContent = 'Remove?';
          clearTimeout(timer);
          timer = setTimeout(() => {
            remove.classList.remove('confirming');
            remove.textContent = '×';
          }, 4000);
          return;
        }
        clearTimeout(timer);
        busy(true);
        const r = await send({ action: 'remove', owner: account.owner });
        busy(false);
        if (r?.ok) {
          say('Removed u/' + account.username + ' from this device. Its Reddit session was not signed out.');
          refresh();
        } else say(r?.error || 'Could not remove the account.', true);
      });
      li.append(go, remove);
    }
    return li;
  }
  add.addEventListener('click', addAccount);
  // Anonymous browsing signs Reddit out in this window (accounts stay saved), so it asks once more.
  let armed: ReturnType<typeof setTimeout> | 0 = 0;
  anonymous?.addEventListener('click', async () => {
    if (signedOut) return;
    if (!anonymous.classList.contains('confirming')) {
      anonymous.classList.add('confirming');
      anonymous.textContent = 'Sign out here?';
      clearTimeout(armed);
      armed = setTimeout(() => {
        anonymous.classList.remove('confirming');
        anonymous.textContent = 'Anonymous browsing';
      }, 4000);
      return;
    }
    clearTimeout(armed);
    anonymous.classList.remove('confirming');
    busy(true);
    say('Signing Reddit out here…');
    const r = await send({ action: 'anonymous' });
    busy(false);
    if (r?.ok) {
      say('Browsing Reddit signed out. Your accounts stay saved; switch back any time.');
      refresh();
    } else {
      anonymous.textContent = 'Anonymous browsing';
      say(r?.error || 'Could not sign out here.', true);
    }
  });
  const home = card.closest<HTMLElement>('#panel-home');
  if (home?.hidden) {
    const observer = new MutationObserver(() => {
      if (home.hidden) return;
      observer.disconnect();
      refresh();
    });
    observer.observe(home, { attributes: true, attributeFilter: ['hidden'] });
  } else refresh();
})();
