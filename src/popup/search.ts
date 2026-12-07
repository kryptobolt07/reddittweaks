import {
  controlLabel,
  ensureRequiresNote,
  isDeviceHidden,
  permissionState,
  showInPlace,
  syncDependencies
} from './dependencies';
import { env } from './env';
import { settled } from './navigation';

export function rowSearchText(row: HTMLElement): string {
  if (env.searchTextByRow.has(row)) return env.searchTextByRow.get(row)!;
  const parts: Array<string | null | undefined> = [];
  const cardHeading = row.closest('.card')?.querySelector('.card-heading h2')?.textContent;
  if (cardHeading) parts.push(cardHeading);
  let prev = row.previousElementSibling;
  while (prev) {
    if (prev.classList.contains('sub-heading')) {
      parts.push(prev.textContent);
      break;
    }
    prev = prev.previousElementSibling;
  }
  const labelEl = row.querySelector('.setting-copy label');
  if (labelEl) parts.push(labelEl.textContent);
  for (const p of row.querySelectorAll(
    '.setting-copy p:not(.requires-note):not([data-permission-note]):not([data-conflict-note])'
  ))
    parts.push(p.textContent);
  if (row.dataset.keywords) parts.push(row.dataset.keywords);
  const choiceBtn = row.querySelector<HTMLElement>('.setting-choice[data-choice]');
  if (choiceBtn) {
    const view = env.choiceViews.get(choiceBtn.dataset.choice!);
    if (view) for (const opt of view.options) parts.push(opt.textContent, opt.dataset.short || '');
  }
  const text = parts.join(' ').toLowerCase();
  env.searchTextByRow.set(row, text);
  return text;
}

export function isRowPlatformHidden(row: HTMLElement) {
  if (isDeviceHidden(row)) return true;
  if (env.isUnsupported(row) && env.isUnsupported(document.getElementById(row.dataset.requires!)))
    return true;
  if (row.id === 'direct-embed-row' && !env.directEmbedAvailable) return true;
  if (
    row.hasAttribute('data-requires-permission') &&
    !permissionState(row.dataset.requiresPermission!).available
  )
    return true;
  return false;
}

export function topUnmetParentId(row: HTMLElement) {
  if (row.hasAttribute('data-requires')) {
    let blocker: HTMLInputElement | null = null;
    for (let at = document.getElementById(row.dataset.requires!) as HTMLInputElement | null; at; ) {
      if (!at.checked) blocker = at;
      const up = at.closest<HTMLElement>('.setting-row[data-requires]');
      at = up ? (document.getElementById(up.dataset.requires!) as HTMLInputElement | null) : null;
    }
    if (blocker) return blocker.id;
  }
  if (row.hasAttribute('data-requires-choice')) return row.dataset.requiresChoice!;
  return '';
}

export function applySearchFilter({ fromSync = false } = {}) {
  if (!env.searchInput || !env.settingsPanel) return;
  const tokens = env.searchInput.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!tokens.length) {
    clearSettingsSearch({ focusInput: false, alreadyEmpty: true, fromSync });
    return;
  }
  if (!env.preSearchDrawerState.size) {
    for (const [id, ctrl] of env.drawerControllers) env.preSearchDrawerState.set(id, ctrl.isOpen());
  }
  if (!fromSync) syncDependencies({ skipSearch: true });
  let totalMatches = 0;
  for (const card of env.settingsPanel.querySelectorAll<HTMLElement>('.card:not(.settings-search-empty)')) {
    if (isDeviceHidden(card)) {
      card.hidden = true;
      continue;
    }
    let cardMatches = 0;
    for (const row of card.querySelectorAll<HTMLElement>('.setting-row')) {
      if (isRowPlatformHidden(row)) {
        row.hidden = true;
        delete row.dataset.searchReveal;
        continue;
      }
      const matched = tokens.every((tok) => rowSearchText(row).includes(tok));
      if (matched) {
        cardMatches++;
        totalMatches++;
        row.hidden = false;
        if (row.classList.contains('is-inactive')) {
          row.dataset.searchReveal = '1';
          const bId = topUnmetParentId(row);
          if (bId) ensureRequiresNote(row, bId, controlLabel(document.getElementById(bId)));
        } else delete row.dataset.searchReveal;
      } else {
        row.hidden = true;
        delete row.dataset.searchReveal;
      }
    }
    for (const drawer of card.querySelectorAll<HTMLElement>('.drawer-section')) {
      const body = drawer.querySelector<HTMLElement>('.drawer-body');
      let hasMatch = [...drawer.querySelectorAll<HTMLElement>('.setting-row')].some((r) => !r.hidden);
      // A drawer that holds a form instead of rows (Mute rules) is found by its own words.
      if (!hasMatch && drawer.dataset.keywords && !isDeviceHidden(drawer)) {
        const text = (
          drawer.querySelector('.drawer-copy')?.textContent +
          ' ' +
          drawer.dataset.keywords
        ).toLowerCase();
        if (tokens.every((token) => text.includes(token))) {
          hasMatch = true;
          cardMatches++;
          totalMatches++;
        }
      }
      drawer.hidden = !hasMatch;
      if (hasMatch && body && env.drawerControllers.has(body.id))
        env.drawerControllers.get(body.id)!.setDrawer(true);
    }
    for (const sub of card.querySelectorAll<HTMLElement>('.sub-heading')) {
      let hasVisible = false;
      for (
        let el = sub.nextElementSibling as HTMLElement | null;
        el &&
        !el.classList.contains('sub-heading') &&
        !(
          el.classList.contains('drawer-section') &&
          !el.dataset.surfaces &&
          !el.hasAttribute('data-triggers')
        );
        el = el.nextElementSibling as HTMLElement | null
      ) {
        if ((el.classList.contains('setting-row') || el.dataset.surfaces) && !el.hidden) {
          hasVisible = true;
          break;
        }
      }
      sub.hidden = !hasVisible;
    }
    for (const extra of card.querySelectorAll<HTMLElement>('.group-note, .card-action-row'))
      extra.hidden = cardMatches === 0;
    card.hidden = cardMatches === 0;
  }
  if (env.searchClear) env.searchClear.hidden = false;
  if (env.searchStatus) {
    env.searchStatus.hidden = false;
    env.searchStatus.textContent =
      totalMatches === 0
        ? 'No matching settings'
        : (totalMatches === 1 ? '1 matching setting' : totalMatches + ' matching settings') +
          '. Select one to go to it.';
  }
  env.settingsPanel.toggleAttribute('data-searching', true);
  if (env.searchEmpty) env.searchEmpty.hidden = totalMatches > 0;
  settled();
}

export function clearSettingsSearch({ focusInput = false, alreadyEmpty = false, fromSync = false } = {}) {
  if (!env.searchInput) return;
  if (!alreadyEmpty && env.searchInput.value) env.searchInput.value = '';
  if (env.settingsPanel) {
    for (const row of env.settingsPanel.querySelectorAll<HTMLElement>('.setting-row')) {
      delete row.dataset.searchReveal;
      if (row.id === 'direct-embed-row') row.hidden = !env.directEmbedAvailable;
      else if (isDeviceHidden(row)) row.hidden = true;
      else if (
        !row.hasAttribute('data-requires') &&
        !row.hasAttribute('data-requires-choice') &&
        !row.hasAttribute('data-requires-permission')
      )
        row.hidden = false;
    }
    for (const sub of env.settingsPanel.querySelectorAll<HTMLElement>('.sub-heading'))
      sub.hidden = sub.id === 'embed-controls-heading' ? !env.directEmbedAvailable : false;
    for (const extra of env.settingsPanel.querySelectorAll<HTMLElement>('.group-note, .card-action-row'))
      extra.hidden = false;
    for (const drawer of env.settingsPanel.querySelectorAll<HTMLElement>('.drawer-section'))
      drawer.hidden = isDeviceHidden(drawer);
    for (const card of env.settingsPanel.querySelectorAll<HTMLElement>('.card:not(.settings-search-empty)'))
      card.hidden = isDeviceHidden(card);
  }
  if (env.preSearchDrawerState.size) {
    for (const [id, wasOpen] of env.preSearchDrawerState) {
      env.drawerControllers.get(id)?.setDrawer(wasOpen);
    }
    env.preSearchDrawerState.clear();
  }
  env.settingsPanel?.removeAttribute('data-searching');
  if (env.searchClear) env.searchClear.hidden = true;
  if (env.searchStatus) {
    env.searchStatus.hidden = true;
    env.searchStatus.textContent = '';
  }
  if (env.searchEmpty) env.searchEmpty.hidden = true;
  if (!fromSync) syncDependencies({ skipSearch: true });
  settled();
  if (focusInput) env.searchInput.focus({ preventScroll: true });
}

export function installSearch() {
  // Settings panel live search: filters across labels, descriptions, headings, menus, and keywords; opens matching drawers.
  env.searchInput = document.getElementById('settings-search') as HTMLInputElement | null;
  env.searchClear = document.getElementById('settings-search-clear');
  env.searchStatus = document.getElementById('settings-search-status');
  env.searchEmpty = document.getElementById('settings-search-empty');
  env.searchReset = document.getElementById('settings-search-reset');
  env.settingsPanel = document.getElementById('panel-settings');
  env.preSearchDrawerState = new Map<string, boolean>();
  env.searchTextByRow = new WeakMap<Element, string>();

  env.searchInput?.addEventListener('input', () => applySearchFilter());
  env.searchClear?.addEventListener('click', () => clearSettingsSearch({ focusInput: true }));
  env.searchReset?.addEventListener('click', () => clearSettingsSearch({ focusInput: true }));
  env.searchInput?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && env.searchInput!.value.trim() && !event.isComposing) {
      const first = [
        ...env.settingsPanel!.querySelectorAll<HTMLElement>(
          '.card:not([hidden]) .setting-row:not([hidden]),.card:not([hidden]) .drawer-section[data-keywords]:not([hidden])'
        )
      ].find((el) => !el.closest('[hidden]'));
      if (first) {
        event.preventDefault();
        showInPlace(first);
      }
      return;
    }
    if (event.key === 'Escape' && env.searchInput!.value) {
      event.preventDefault();
      event.stopPropagation();
      clearSettingsSearch({ focusInput: true });
    }
  });
  document.addEventListener('keydown', (event) => {
    if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey) return;
    if (env.selectedTab?.dataset.tab !== 'settings' || !env.searchInput) return;
    const active = document.activeElement as HTMLElement | null;
    if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.isContentEditable))
      return;
    event.preventDefault();
    if (env.settingsPanel) env.settingsPanel.scrollTop = 0;
    env.searchInput.focus({ preventScroll: true });
  });
}
