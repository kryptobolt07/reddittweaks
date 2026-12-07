import { updateDataTab } from './data-tab';
import { syncDependencies } from './dependencies';
import { env } from './env';
import { loadDirectEmbedControls } from './permissions';
import { closeAllMenus } from './settings';
import { syncSummary } from './summary';

export function showTab(name: string | undefined, { focus = false } = {}) {
  const tab = env.tabs.find((t) => t.dataset.tab === name) || env.tabs[0];
  if (env.selectedTab === tab) {
    if (focus) tab.focus({ preventScroll: true });
    return;
  }
  closeAllMenus();
  env.selectedTab = tab;
  for (const t of env.tabs) {
    const on = t === tab;
    t.setAttribute('aria-selected', String(on));
    t.tabIndex = on ? 0 : -1;
    document.getElementById(t.getAttribute('aria-controls')!)!.hidden = !on;
  }
  const statusBar = document.getElementById('settings-status');
  if (statusBar)
    statusBar.dataset.inactive = String(
      tab.dataset.tab !== 'settings' && !statusBar.classList.contains('error')
    );
  if (focus) tab.focus({ preventScroll: true });
  if (tab.dataset.tab === 'data' && !env.messageStatsRead) updateDataTab();
  if (tab.dataset.tab === 'settings') {
    loadDirectEmbedControls();
    loadRemovalAccount();
  }
  settled();
}

export function syncFade(panel: HTMLElement | null) {
  if (!panel) return;
  const room = panel.scrollHeight - panel.clientHeight,
    top = panel.scrollTop;
  panel.dataset.more = room <= 1 ? 'none' : top <= 1 ? 'end' : top >= room - 1 ? 'start' : 'both';
}

export function settled() {
  if (env.isTouch || env.fadePending) return;
  env.fadePending = true;
  env.frame(() => {
    env.fadePending = false;
    syncFade(document.querySelector<HTMLElement>('.panel:not([hidden])'));
  });
}

export async function loadRemovalAccount() {
  const clear = document.getElementById('clear-removal-history') as HTMLButtonElement | null;
  if (!clear) return;
  const read = ++env.removalRead;
  env.removalAccount = null;
  env.removalTab = null;
  clear.disabled = true;
  clearTimeout(env.removalClearTimer!);
  env.removalClearTimer = null;
  clear.textContent = 'Clear this account’s checks';
  try {
    const [tab] = await chrome.tabs!.query({ active: true, currentWindow: true });
    if (!Number.isInteger(tab?.id) || !/^https:\/\/(?:www\.|new\.|sh\.)?reddit\.com\//.test(tab.url || ''))
      throw Error('Open a signed-in Reddit tab to manage your checks.');
    const result = await chrome.runtime.sendMessage({
      scope: 'rt-removal',
      action: 'identity',
      tabId: tab.id
    });
    if (read !== env.removalRead || !result?.ok || !/^[\w-]{1,20}$/.test(result.value?.username || ''))
      return;
    env.removalTab = tab.id;
    env.removalAccount = result.value;
    clear.disabled = env.removalClearing;
  } catch {}
}

export function installNavigation() {
  try {
    const manifest = globalThis.chrome?.runtime?.getManifest?.();
    const version = document.querySelector('#version');
    if (manifest && version)
      version.textContent = 'v' + (manifest.version_name || manifest.version).replace(/ preview$/, '');
  } catch {}

  // Redaction launcher
  document.getElementById('open-redaction')?.addEventListener('click', async (event) => {
    const button = event.currentTarget as HTMLButtonElement;
    button.disabled = true;
    try {
      const [tab] = await chrome.tabs!.query({ active: true, currentWindow: true });
      let url: URL | undefined;
      try {
        url = new URL(tab?.url);
      } catch {}
      if (
        tab?.id != null &&
        url?.protocol === 'https:' &&
        ['reddit.com', 'www.reddit.com', 'new.reddit.com', 'sh.reddit.com'].includes(url.hostname)
      ) {
        let opened = false;
        try {
          opened =
            (await chrome.tabs!.sendMessage(tab.id, { scope: 'rt-redact', action: 'open' }, { frameId: 0 }))
              ?.opened === true;
        } catch {}
        if (!opened) {
          url.hash = 'rt-redact';
          await chrome.tabs!.update(tab.id, { url: url.href });
        }
      } else await chrome.tabs!.create({ url: 'https://www.reddit.com/user/me/#rt-redact' });
      window.close?.();
    } catch {
      button.disabled = false;
      document.getElementById('redaction-open-status')!.textContent =
        'Couldn’t open Redaction. Open a Reddit page and try again.';
    }
  });

  // Tabs & scroll-fade
  env.tabs = [...document.querySelectorAll<HTMLElement>('[role="tab"]')];
  env.selectedTab = undefined;
  env.fadePending = false;
  for (const panel of document.querySelectorAll<HTMLElement>('.panel'))
    panel.addEventListener('scroll', settled, { passive: true });
  for (const tab of env.tabs) {
    tab.addEventListener('click', () => showTab(tab.dataset.tab));
    tab.addEventListener('keydown', (event) => {
      const at = env.tabs.indexOf(tab),
        next = {
          ArrowRight: (at + 1) % env.tabs.length,
          ArrowLeft: (at - 1 + env.tabs.length) % env.tabs.length,
          Home: 0,
          End: env.tabs.length - 1
        }[event.key];
      if (next == null) return;
      event.preventDefault();
      showTab(env.tabs[next].dataset.tab, { focus: true });
    });
  }
  document
    .getElementById('manage-features')
    ?.addEventListener('click', () => showTab('settings', { focus: true }));
  document.addEventListener('change', (event) => {
    if ((event.target as Element).matches?.('[data-setting]')) {
      syncDependencies();
      syncSummary();
      settled();
    }
  });

  env.removalTab = null;
  env.removalAccount = null;
  env.removalClearTimer = null;
  env.removalRead = 0;
  env.removalClearing = false;
  document.getElementById('clear-removal-history')?.addEventListener('click', async (event) => {
    const button = event.currentTarget as HTMLButtonElement;
    if (env.removalTab == null) return;
    if (!env.removalClearTimer) {
      button.textContent = 'Confirm clear for u/' + env.removalAccount!.username;
      env.removalClearTimer = setTimeout(() => {
        env.removalClearTimer = null;
        button.textContent = 'Clear this account’s checks';
      }, 6000);
      return;
    }
    clearTimeout(env.removalClearTimer);
    env.removalClearTimer = null;
    env.removalClearing = true;
    button.disabled = true;
    try {
      const result = await chrome.runtime.sendMessage({
        scope: 'rt-removal',
        action: 'clear',
        tabId: env.removalTab,
        owner: env.removalAccount?.owner
      });
      if (!result?.ok) throw Error(result?.error);
      document.getElementById('removal-status')!.textContent =
        'This account’s checks cleared. New observations start a fresh baseline.';
      await loadRemovalAccount();
    } catch {
      document.getElementById('removal-status')!.textContent = 'Could not clear checks. Please retry.';
    } finally {
      env.removalClearing = false;
      button.disabled = env.removalTab == null;
      button.textContent = 'Clear this account’s checks';
    }
  });
}
