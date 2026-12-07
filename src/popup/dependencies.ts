import { env } from './env';
import { settled } from './navigation';
import { syncUnsupported } from './platform';
import { applySearchFilter, clearSettingsSearch, topUnmetParentId } from './search';
import { closeAllMenus } from './settings';
import type { PulseTimer } from './types';

// Dependency & graceful conflict engine: checkbox parents, choice parents, permissions, and mutual/scoped conflicts.
export function isDeviceHidden(el: Element | null | undefined) {
  const scoped = el?.closest?.<HTMLElement>('[data-device]');
  return Boolean(scoped && scoped.dataset.device !== env.activeDevice);
}

export function controlLabel(el: Element | null | undefined) {
  const labelEl = el?.id ? document.querySelector('label[for="' + el.id + '"]') : null;
  return (labelEl?.childNodes?.[0]?.textContent || labelEl?.textContent || el?.id || 'that setting').trim();
}

export function ensureRequiresNote(row: Element | null | undefined, blockerId: string, blockerName: string) {
  const copy = row?.querySelector('.setting-copy');
  if (!copy) return;
  let note = copy.querySelector<HTMLElement>(
    '.requires-note:not([data-permission-note]):not([data-conflict-note])'
  );
  if (!blockerId) {
    note?.remove();
    return;
  }
  if (!note) {
    note = document.createElement('p');
    note.className = 'requires-note';
    const link = document.createElement('button');
    link.type = 'button';
    link.className = 'permission-link conflict-link';
    note.append('Requires ', link);
    copy.append(note);
  }
  const link = note.querySelector<HTMLElement>('.conflict-link');
  if (link) {
    link.dataset.jumpTarget = blockerId;
    link.textContent = blockerName;
  }
}

export function parseConflictRules(raw: unknown) {
  if (typeof raw !== 'string' || !raw.trim()) return [];
  const rules: Array<{ blockerId: string; kind: string; message: string }> = [];
  for (const part of raw.split(';')) {
    const m = part.trim().match(/^([a-z0-9-]+):(paused|scoped):([\s\S]+)$/i);
    if (m) rules.push({ blockerId: m[1], kind: m[2].toLowerCase(), message: m[3].trim() });
  }
  return rules;
}

export function isSettingControlActive(control: HTMLInputElement | null | undefined) {
  const row = control?.closest?.('.setting-row');
  if (!control || isDeviceHidden(control) || row?.classList.contains('is-inactive')) return false;
  if (control.hasAttribute('data-setting')) return Boolean(control.checked);
  if (control.hasAttribute('data-choice'))
    return Boolean(env.choiceViews.get(control.dataset.choice!)?.isModified());
  return false;
}

export function setConflictNote(
  row: HTMLElement,
  control: HTMLElement | null,
  {
    id,
    className,
    message,
    blockerId,
    blockerName
  }: { id: string; className: string; message: string; blockerId: string; blockerName: string }
) {
  const copy = row.querySelector('.setting-copy');
  if (!copy) return;
  let note = copy.querySelector<HTMLElement>('[data-conflict-note]');
  if (!note) {
    note = document.createElement('p');
    note.dataset.conflictNote = '';
    note.id = id;
    const link = document.createElement('button');
    link.type = 'button';
    link.className = 'permission-link conflict-link';
    note.append(document.createTextNode(''), link);
    copy.append(note);
  }
  note.className = className;
  note.firstChild!.textContent = message + ' ';
  const link = note.querySelector<HTMLElement>('.conflict-link')!;
  link.dataset.jumpTarget = blockerId;
  link.textContent = blockerName;
  const described = new Set((control?.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean));
  if (control && !described.has(id)) {
    described.add(id);
    control.setAttribute('aria-describedby', [...described].join(' '));
  }
}

export function clearConflictNote(row: HTMLElement, control: HTMLElement | null) {
  row.classList.remove('is-conflicted');
  delete row.dataset.conflictTarget;
  const note = row.querySelector('.setting-copy [data-conflict-note]');
  if (note) {
    const described = new Set((control?.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean));
    if (control && described.delete(note.id))
      control.setAttribute('aria-describedby', [...described].join(' '));
    note.remove();
  }
}

export function syncDependencies({ skipSearch = false } = {}) {
  const prereqInactive = new WeakSet<Element>();
  for (const drawer of document.querySelectorAll<HTMLElement>('.drawer-section[data-requires]')) {
    if (isDeviceHidden(drawer)) continue;
    const parent = document.getElementById(drawer.dataset.requires!) as HTMLInputElement | null,
      up = parent?.closest<HTMLElement>('.setting-row[data-requires]'),
      above = up && (document.getElementById(up.dataset.requires!) as HTMLInputElement | null);
    const choice = env.choiceViews.get(
      document.getElementById(drawer.dataset.requiresChoice || '')?.dataset.choice!
    );
    drawer.hidden =
      !parent?.checked ||
      Boolean(above && !above.checked) ||
      env.isUnsupported(drawer) ||
      Boolean(
        choice &&
          String(drawer.dataset.requiresNot || '')
            .split(',')
            .includes(String(choice.value))
      );
  }
  for (const row of document.querySelectorAll<HTMLElement>('.setting-row[data-requires]')) {
    if (isDeviceHidden(row)) continue;
    const parent = document.getElementById(row.dataset.requires!) as HTMLInputElement | null,
      ancestor = parent?.closest('.setting-row[data-requires]');
    const active = Boolean(parent?.checked) && (!ancestor || !ancestor.classList.contains('is-inactive'));
    row.classList.toggle('is-inactive', !active);
    if (!active) prereqInactive.add(row);
    let blocker: HTMLInputElement | null = null;
    for (let at = parent; at; ) {
      if (!at.checked) blocker = at;
      const up = at.closest<HTMLElement>('.setting-row[data-requires]');
      at = up ? (document.getElementById(up.dataset.requires!) as HTMLInputElement | null) : null;
    }
    row.hidden =
      !active && parent?.closest('.card') === row.closest('.card') && row.dataset.searchReveal !== '1';
    if (!active && blocker && !row.hidden) ensureRequiresNote(row, blocker.id, controlLabel(blocker));
    else ensureRequiresNote(row, '', '');
    const control = row.querySelector<HTMLInputElement>('[data-setting], .setting-choice[data-choice]');
    if (control && !control.classList.contains('is-unavailable')) {
      if (active) control.removeAttribute('aria-disabled');
      else control.setAttribute('aria-disabled', 'true');
    }
  }
  syncUnsupported();
  for (const row of document.querySelectorAll<HTMLElement>('.setting-row[data-requires-choice]')) {
    if (isDeviceHidden(row)) continue;
    const parent = document.getElementById(row.dataset.requiresChoice!);
    const parentView = parent ? env.choiceViews.get(parent.dataset.choice!) : null;
    const forbidden = String(row.dataset.requiresNot || '').split(',');
    const parentRow = parent?.closest('.setting-row');
    const active =
      Boolean(parentView) &&
      !forbidden.includes(String(parentView!.value)) &&
      (!parentRow || !parentRow.classList.contains('is-inactive'));
    row.classList.toggle('is-inactive', !active);
    if (!active) prereqInactive.add(row);
    row.hidden = !active && row.dataset.searchReveal !== '1';
    if (!active && parent && !row.hidden) ensureRequiresNote(row, parent.id, controlLabel(parent));
    else if (!row.hasAttribute('data-requires')) ensureRequiresNote(row, '', '');
    const control = row.querySelector<HTMLInputElement>('[data-setting], .setting-choice[data-choice]');
    if (control) {
      if (active) control.removeAttribute('aria-disabled');
      else control.setAttribute('aria-disabled', 'true');
    }
  }
  // Options that need an optional permission stay visible but dimmed until it is granted, saying what to enable; a
  // click (or Enter/Space) on them leads to the permission's own button. Hidden only where the permission API is.
  for (const row of document.querySelectorAll<HTMLElement>('.setting-row[data-requires-permission]')) {
    if (isDeviceHidden(row)) continue;
    const { available, granted, name } = permissionState(row.dataset.requiresPermission!);
    row.hidden = !available;
    row.classList.toggle('is-inactive', !granted);
    if (!granted) prereqInactive.add(row);
    row.classList.toggle('needs-permission', available && !granted);
    const control = row.querySelector<HTMLInputElement>('[data-setting], .setting-choice[data-choice]');
    if (control) {
      if (granted) control.removeAttribute('aria-disabled');
      else control.setAttribute('aria-disabled', 'true');
    }
    permissionNote(
      row,
      control,
      available && !granted ? 'Needs ' : '',
      name,
      'requires-note permission-note'
    );
  }
  // Options that work without it but reach some embeds only through it: a one-line hint, not dimmed.
  for (const row of document.querySelectorAll<HTMLElement>('.setting-row[data-permission-hint]')) {
    if (isDeviceHidden(row)) continue;
    const { available, granted, partial, name } = permissionState(row.dataset.permissionHint!);
    const control = row.querySelector<HTMLInputElement>('[data-setting], .setting-choice[data-choice]');
    const lead = !available
      ? ''
      : !granted
        ? row.dataset.permissionHintText || 'Some embedded players need'
        : partial
          ? 'Some other embedded players need'
          : '';
    permissionNote(row, control, lead ? lead + ' ' : '', name, 'permission-hint');
  }
  // Graceful conflict handling: paused overrides preserve stored state without mutating it; scoped rules explain active cooperation.
  const conflictRows = [...document.querySelectorAll<HTMLElement>('.setting-row[data-conflicts]')];
  for (const row of conflictRows) {
    if (prereqInactive.has(row)) continue;
    const control = row.querySelector<HTMLInputElement>('[data-setting], .setting-choice[data-choice]');
    row.classList.remove('is-inactive');
    clearConflictNote(row, control);
    if (control && !control.classList.contains('is-unavailable')) control.removeAttribute('aria-disabled');
  }
  for (const row of conflictRows) {
    if (isDeviceHidden(row)) continue;
    const control = row.querySelector<HTMLInputElement>('[data-setting], .setting-choice[data-choice]');
    if (prereqInactive.has(row)) {
      clearConflictNote(row, control);
      continue;
    }
    const rules = parseConflictRules(row.dataset.conflicts);
    const pausedRule = rules.find(
      (r) =>
        r.kind === 'paused' &&
        isSettingControlActive(document.getElementById(r.blockerId) as HTMLInputElement | null)
    );
    if (pausedRule) {
      const blocker = document.getElementById(pausedRule.blockerId);
      row.classList.add('is-inactive', 'is-conflicted');
      row.dataset.conflictTarget = pausedRule.blockerId;
      if (control) control.setAttribute('aria-disabled', 'true');
      setConflictNote(row, control, {
        id: (control?.id || pausedRule.blockerId) + '-conflict-note',
        className: 'requires-note conflict-note',
        message: pausedRule.message,
        blockerId: pausedRule.blockerId,
        blockerName: 'Go to ' + controlLabel(blocker)
      });
      continue;
    }
    const selfActive = isSettingControlActive(control);
    const scopedRule = selfActive
      ? rules.find(
          (r) =>
            r.kind === 'scoped' &&
            isSettingControlActive(document.getElementById(r.blockerId) as HTMLInputElement | null)
        )
      : null;
    if (scopedRule) {
      const blocker = document.getElementById(scopedRule.blockerId);
      setConflictNote(row, control, {
        id: (control?.id || scopedRule.blockerId) + '-conflict-note',
        className: 'permission-hint conflict-hint',
        message: scopedRule.message,
        blockerId: scopedRule.blockerId,
        blockerName: controlLabel(blocker)
      });
    } else clearConflictNote(row, control);
  }
  if (!skipSearch && env.searchInput?.value.trim()) applySearchFilter({ fromSync: true });
}

export function permissionState(id: string) {
  const button = document.getElementById(id),
    row = button?.closest<HTMLElement>('.setting-row');
  const available = Boolean(button) && !row?.hidden;
  const label = document.querySelector('label[for="' + id + '"]');
  return {
    available,
    granted: available && button!.dataset.granted === 'true',
    partial: available && button!.dataset.partial === 'true',
    name: (label?.textContent || 'the permission').trim(),
    target: id
  };
}

// The note under a row's description, with the permission's name as a link-style button, named by its control.
export function permissionNote(
  row: HTMLElement,
  control: HTMLElement | null,
  lead: string,
  name: string,
  className: string
) {
  const copy = row.querySelector('.setting-copy');
  let note = copy?.querySelector<HTMLElement>('[data-permission-note]');
  const id =
    (control?.id || row.dataset.requiresPermission || row.dataset.permissionHint) + '-permission-note';
  const described = new Set((control?.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean));
  if (!lead) {
    note?.remove();
    if (control && described.delete(id)) control.setAttribute('aria-describedby', [...described].join(' '));
    return;
  }
  if (!note) {
    note = document.createElement('p');
    note.dataset.permissionNote = '';
    note.id = id;
    const link = document.createElement('button');
    link.type = 'button';
    link.className = 'permission-link';
    link.dataset.permissionTarget = row.dataset.requiresPermission || row.dataset.permissionHint;
    note.append(document.createTextNode(''), link);
    copy?.append(note);
  }
  note.className = className;
  note.firstChild!.textContent = lead;
  note.lastChild!.textContent = name;
  if (control && !described.has(id)) {
    described.add(id);
    control.setAttribute('aria-describedby', [...described].join(' '));
  }
}

// Two clicks, no hunting: dimmed/conflicted/linked rows scroll to the controlling row, outline it briefly and focus it.
export function jumpToControl(id: string | undefined) {
  if (!id) return;
  if (env.searchInput?.value.trim()) clearSettingsSearch({ focusInput: false });
  const target = document.getElementById(id),
    row = target?.closest<HTMLElement & PulseTimer>('.setting-row');
  if (!target || !row || isDeviceHidden(row)) return;
  const drawerBody = row.closest<HTMLElement>('.drawer-body');
  if (drawerBody && env.drawerControllers.has(drawerBody.id))
    env.drawerControllers.get(drawerBody.id)!.setDrawer(true);
  if (row.hidden) row.hidden = false;
  closeAllMenus();
  const reduced = Boolean(globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
  row.scrollIntoView?.({ block: 'center', behavior: reduced ? 'auto' : 'smooth' });
  row.classList.remove('is-pulsing');
  void row.offsetWidth;
  row.classList.add('is-pulsing');
  clearTimeout(row.pulseTimer);
  row.pulseTimer = setTimeout(() => row.classList.remove('is-pulsing'), 1000);
  target.focus({ preventScroll: true });
}

// Where a search result is once the search is gone: itself, or the setting it depends on while that one hides it.
export function showInPlace(el: HTMLElement) {
  const root = document.documentElement;
  root.classList.add('rt-settling');
  if (env.searchInput?.value) clearSettingsSearch();
  let row: HTMLElement & PulseTimer = el;
  for (const seen = new Set<HTMLElement>(); row?.hidden && !seen.has(row); ) {
    seen.add(row);
    const up = row.classList.contains('setting-row')
      ? topUnmetParentId(row) || row.dataset.requires
      : row.dataset.requires;
    const parent = document.getElementById(up || '')?.closest<HTMLElement>('.setting-row');
    if (!parent) break;
    row = parent;
  }
  if (!row || row.hidden) row = el.closest<HTMLElement>('.card') || el;
  const body = row.classList.contains('drawer-section')
    ? row.querySelector<HTMLElement>('.drawer-body')
    : row.closest<HTMLElement>('.drawer-body');
  if (body) env.drawerControllers.get(body.id)?.setDrawer(true);
  closeAllMenus();
  const focus =
    row.querySelector<HTMLElement>(
      row.classList.contains('drawer-section')
        ? '.drawer-toggle'
        : '[data-setting]:not([hidden]),.setting-choice,button,input'
    ) || row.querySelector<HTMLElement>('button');
  const reduced = Boolean(globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
  // A drawer can be taller than the popup: its heading is what was looked for.
  row.scrollIntoView?.({
    block: row.classList.contains('setting-row') ? 'center' : 'start',
    behavior: reduced ? 'auto' : 'smooth'
  });
  row.classList.remove('is-pulsing');
  void row.offsetWidth;
  row.classList.add('is-pulsing');
  clearTimeout(row.pulseTimer);
  row.pulseTimer = setTimeout(() => row.classList.remove('is-pulsing'), 1000);
  focus?.focus({ preventScroll: true });
  env.frame(() => env.frame(() => root.classList.remove('rt-settling')));
  settled();
}

// While searching, a result is a way to its place. Its own switch, menu and links keep working where they are.
export function openSearchResult(event: MouseEvent) {
  if (!env.searchInput?.value.trim() || event.button || !env.settingsPanel!.contains(event.target as Node))
    return false;
  const toggle = (event.target as Element).closest?.<HTMLElement>('.drawer-toggle');
  if (toggle) {
    event.preventDefault();
    event.stopPropagation();
    showInPlace(toggle.closest<HTMLElement>('.drawer-section')!);
    return true;
  }
  if (
    (event.target as Element).closest?.<HTMLElement>(
      'button,a,input,select,textarea,[role="menu"],.drawer-inner .mute-form'
    )
  )
    return false;
  const row = (event.target as Element).closest?.<HTMLElement>('.setting-row');
  if (!row || row.hidden) return false;
  // A label would press its switch.
  event.preventDefault();
  event.stopPropagation();
  showInPlace(row);
  return true;
}

export function installDependencies() {
  env.jumpToPermission = jumpToControl;
  document.addEventListener(
    'click',
    (event) => {
      const conflictLink = (event.target as Element).closest?.<HTMLElement>('.conflict-link');
      if (conflictLink) {
        event.preventDefault();
        event.stopPropagation();
        jumpToControl(conflictLink.dataset.jumpTarget);
        return;
      }
      if (openSearchResult(event)) return;
      const link = (event.target as Element).closest?.<HTMLElement>('.permission-link'),
        permRow = (event.target as Element).closest?.<HTMLElement>('.setting-row.needs-permission');
      if (link || permRow) {
        event.preventDefault();
        event.stopPropagation();
        jumpToControl(link ? link.dataset.permissionTarget : permRow!.dataset.requiresPermission);
        return;
      }
      const confRow = (event.target as Element).closest?.<HTMLElement>('.setting-row.is-conflicted');
      if (confRow) {
        event.preventDefault();
        event.stopPropagation();
        jumpToControl(confRow.dataset.conflictTarget);
      }
    },
    true
  );
  document.addEventListener(
    'keydown',
    (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      if ((event.target as Element).closest?.<HTMLElement>('.permission-link, .conflict-link')) return;
      const permRow = (event.target as Element).closest?.<HTMLElement>('.setting-row.needs-permission');
      if (permRow) {
        event.preventDefault();
        event.stopPropagation();
        jumpToControl(permRow.dataset.requiresPermission);
        return;
      }
      const confRow = (event.target as Element).closest?.<HTMLElement>('.setting-row.is-conflicted');
      if (confRow) {
        event.preventDefault();
        event.stopPropagation();
        jumpToControl(confRow.dataset.conflictTarget);
      }
    },
    true
  );
}
