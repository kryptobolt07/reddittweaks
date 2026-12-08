import { setAbout } from './data-tab';
import { syncDependencies } from './dependencies';
import { env } from './env';
import { settled } from './navigation';
import { syncUnsupported } from './platform';
import { askAccess } from './permissions';
import { syncSummary } from './summary';
import type { ChoiceValue, DrawerController, PopupChoiceView } from './types';

export const DEPRECATED_KEYS = [
  'videoStartTouch',
  'embedStartTouch',
  'gifStartTouch',
  'videoPreviews',
  'videoPreviewsInView',
  'videoPreviewClick',
  'videoPreviewClickPlays',
  'videoPreviewFrom',
  'videoPreviewRestart',
  'videoUnmutePreview'
];

export function mergeStored(raw: unknown, patch: Record<string, unknown>) {
  const source = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const merged: Record<string, unknown> = { ...source, ...env.normalizeSettings(source), ...patch };
  for (const key of DEPRECATED_KEYS) delete merged[key];
  return merged;
}

// Synchronous mirror keeps switches and choices accurate on the first paint before async storage resolves.
export const SETTINGS_MIRROR = 'rt-settings-mirror-v1';
export const readMirror = () => {
  try {
    return JSON.parse(localStorage.getItem(SETTINGS_MIRROR) || 'null');
  } catch {
    return null;
  }
};
export const writeMirror = (settings: unknown) => {
  try {
    localStorage.setItem(SETTINGS_MIRROR, JSON.stringify(settings));
  } catch {}
};

export function setStatus(text: string, { error = false } = {}) {
  const status = globalThis.document?.querySelector?.<HTMLElement>('#settings-status');
  if (!status) return;
  status.classList.toggle('error', error);
  status.textContent = text;
  if (error) status.dataset.inactive = 'false';
}

export function closeAllMenus(except: PopupChoiceView | string | null = null) {
  for (const view of env.choiceViews.values()) {
    if (view !== except && !view.menu.hidden) view.close();
  }
  if (env.aboutPanel && !env.aboutPanel.hidden) setAbout(false);
  if (except !== 'mute') globalThis.RTPopupMutes?.closeMenus?.();
}

// Unified custom overlay menu controller for History length and all Videos & Embeds selectors.
export function initChoices() {
  const triggers = [...document.querySelectorAll<HTMLButtonElement>('.setting-choice[data-choice]')];
  if (!triggers.length) return;
  for (const trigger of triggers) {
    const key = trigger.dataset.choice!,
      menu = document.getElementById(trigger.getAttribute('aria-controls')!);
    if (!menu) continue;
    document.body.append(menu); // Escape .panel scroll mask so menus are never clipped.
    const options = [...menu.querySelectorAll<HTMLElement>('[role="menuitemradio"]')];
    const labelEl = document.querySelector('label[for="' + trigger.id + '"]');
    const label = (labelEl?.childNodes?.[0]?.textContent || labelEl?.textContent || key).trim();
    const numeric = trigger.dataset.valueType === 'number';
    const parseVal = (raw: string | undefined) => (numeric ? Number(raw) : raw!);
    const defaultValue = parseVal(trigger.dataset.default ?? String(env.SETTINGS_DEFAULTS[key] ?? ''));
    const view = {
      key,
      trigger,
      menu,
      options,
      defaultValue,
      numeric,
      value: defaultValue
    } as PopupChoiceView;
    view.isModified = () => String(view.value) !== String(view.defaultValue);
    view.paint = () => {
      const chosen = options.find((o) => String(o.dataset.value) === String(view.value)) || options[0];
      if (!chosen) return;
      trigger.querySelector('[data-choice-value]')!.textContent = chosen.dataset.short || chosen.textContent;
      trigger.setAttribute('aria-label', label + ': ' + chosen.textContent!.trim());
      trigger.dataset.modified = String(view.isModified());
      for (const option of options) {
        option.setAttribute('aria-checked', String(option === chosen));
        option.tabIndex = -1;
      }
    };
    view.close = (focus = false) => {
      menu.hidden = true;
      trigger.setAttribute('aria-expanded', 'false');
      if (focus) trigger.focus({ preventScroll: true });
    };
    view.open = () => {
      if (trigger.disabled || trigger.getAttribute('aria-disabled') === 'true') return;
      closeAllMenus(view);
      view.paint();
      const baseWidth = Number(trigger.dataset.menuWidth) || (env.isTouch ? 320 : 236);
      const width = Math.max(
        0,
        Math.min(env.isTouch ? Math.max(baseWidth, 220) : baseWidth, innerWidth - 16)
      );
      const maxHeight = Math.max(0, innerHeight - 16);
      menu.style.width = width + 'px';
      menu.style.maxHeight = maxHeight + 'px';
      menu.hidden = false;
      const rect = trigger.getBoundingClientRect();
      const height = Math.min(menu.getBoundingClientRect().height || 140, maxHeight);
      menu.style.left = Math.max(8, Math.min(rect.right - width, innerWidth - width - 8)) + 'px';
      const below = rect.bottom + 4,
        above = (rect.top ?? rect.bottom) - 4 - height;
      const top =
        below + height <= innerHeight - 8
          ? below
          : above >= 8
            ? above
            : Math.max(8, innerHeight - height - 8);
      menu.style.top = top + 'px';
      trigger.setAttribute('aria-expanded', 'true');
      (options.find((o) => o.getAttribute('aria-checked') === 'true') || options[0])?.focus({
        preventScroll: true
      });
    };
    trigger.addEventListener('click', () => (menu.hidden ? view.open() : view.close()));
    trigger.addEventListener('keydown', (event) => {
      if (['ArrowDown', 'ArrowUp'].includes(event.key)) {
        event.preventDefault();
        view.open();
      }
    });
    menu.addEventListener('keydown', (event) => {
      const index = options.indexOf(document.activeElement as HTMLElement);
      if (event.key === 'Escape') {
        event.preventDefault();
        view.close(true);
      } else if (event.key === 'Tab') view.close();
      else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
        event.preventDefault();
        const next =
          event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? options.length - 1
              : (index + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length;
        options[next]?.focus();
      }
    });
    document.addEventListener('click', (event) => {
      if (!menu.hidden && !menu.contains(event.target as Node) && !trigger.contains(event.target as Node))
        view.close();
    });
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && !menu.hidden) view.close(true);
    });
    document.addEventListener(
      'scroll',
      (event) => {
        if (!menu.hidden && !menu.contains(event.target as Node)) view.close();
      },
      true
    );
    for (const option of options)
      option.addEventListener('click', () => {
        if (trigger.disabled || !env.storedSettings) return;
        const next = parseVal(option.dataset.value),
          previous = view.value;
        view.close(true);
        if (next === previous) return;
        view.value = next;
        view.paint();
        syncDependencies();
        syncSummary();
        settled();
        trigger.disabled = true;
        setStatus('Saving…');
        env.settingsWrite = env.settingsWrite
          .catch(() => {})
          .then(async () => {
            const latest = await env.storage!.get(env.SETTINGS_KEY);
            const merged = mergeStored(latest?.[env.SETTINGS_KEY], { [key]: next });
            await env.storage!.set({ [env.SETTINGS_KEY]: merged });
            writeMirror(env.normalizeSettings(merged));
          })
          .then(
            () => {
              setStatus('Settings saved automatically.');
            },
            () => {
              view.value = previous;
              view.paint();
              syncDependencies();
              syncSummary();
              settled();
              setStatus('Could not save this setting. Please retry.', { error: true });
            }
          )
          .finally(() => {
            trigger.disabled = false;
          });
      });
    env.choiceViews.set(key, view);
  }
}

export function applySettingsToUI(settings: Record<string, unknown>, { enable = false } = {}) {
  for (const control of document.querySelectorAll<HTMLInputElement>('[data-setting]')) {
    if (env.isUnsupported(control)) {
      env.storedSignedOut[control.dataset.setting!] = Boolean(settings[control.dataset.setting!]);
      if (enable) control.dataset.ready = '1';
      control.checked = false;
      control.disabled = true;
      continue;
    }
    const value = Boolean(settings[control.dataset.setting!]) !== control.hasAttribute('data-invert');
    if (control.checked !== value) control.checked = value;
    if (enable) control.disabled = false;
  }
  for (const view of env.choiceViews.values()) {
    view.value = (settings[view.key] ?? view.defaultValue) as ChoiceValue;
    view.paint();
    if (enable) view.trigger.disabled = false;
  }
}

export async function loadSettings() {
  const controls = [...document.querySelectorAll<HTMLInputElement>('[data-setting]')];
  if (!controls.length) return;
  const markUnavailable = () => {
    for (const control of controls) {
      control.disabled = true;
      control.indeterminate = true;
      control.classList.add('is-unavailable');
      control.setAttribute('aria-disabled', 'true');
    }
    for (const view of env.choiceViews.values()) view.trigger.disabled = true;
  };
  if (!env.storedSettings) {
    markUnavailable();
    setStatus('Settings storage unavailable.', { error: true });
    syncDependencies();
    syncSummary();
    return;
  }
  document.documentElement.classList.add('rt-settling');
  applySettingsToUI(env.initialSettings, { enable: Boolean(env.mirror) });
  if (!env.mirror) for (const control of controls) control.disabled = true;
  syncDependencies();
  syncSummary();
  settled();
  env.frame(() => env.frame(() => document.documentElement.classList.remove('rt-settling')));
  for (const control of controls) control.addEventListener('change', () => saveSetting(control));
  try {
    const settings = await env.storedSettings;
    applySettingsToUI(settings, { enable: true });
    writeMirror(settings);
    setStatus('Settings saved automatically.');
  } catch {
    markUnavailable();
    setStatus('Could not load settings. Reopen the popup to retry.', { error: true });
  }
  syncDependencies();
  syncSummary();
  settled();
}

// Ask from the toggle's user gesture for service access and for stills the background may need to read.
export const VISUAL_ORIGINS = [
  'https://infini.wtf/*',
  'https://video.infini.wtf/*',
  'https://i.redd.it/*',
  'https://preview.redd.it/*',
  'https://cf.preview.redd.it/*',
  'https://external-preview.redd.it/*',
  'https://i.ytimg.com/*'
];

export async function readVisualAccess() {
  try {
    env.visualMissing = !(await env.extensionApi.permissions!.contains({ origins: VISUAL_ORIGINS }));
  } catch {}
}

export function saveSetting(control: HTMLInputElement) {
  const key = control.dataset.setting!,
    next = Boolean(control.checked) !== control.hasAttribute('data-invert');
  if (key === 'visualSearch' && next && env.extensionApi?.permissions?.request) {
    return askAccess(VISUAL_ORIGINS, { missing: env.visualMissing, want: 'visualSearch' }).then((granted) => {
      readVisualAccess();
      if (granted) return writeSetting(control, key, next);
      control.checked = false;
      syncDependencies();
      syncSummary();
      settled();
      setStatus(
        'Visual search needs access to infini.wtf and image hosts. Turn it on again and choose Allow.',
        { error: true }
      );
    });
  }
  // Notify me (spec §35): the browser asks for the notifications permission from this click; without it, the switch stays off.
  if (key === 'removalNotify' && next) {
    control.disabled = true;
    let ask;
    try {
      ask = Promise.resolve(env.extensionApi?.permissions?.request?.({ permissions: ['notifications'] }));
    } catch {
      ask = Promise.resolve(false);
    }
    return ask
      .catch(() => false)
      .then((granted) => {
        control.disabled = false;
        if (granted === true && (document.getElementById('own-removal') as HTMLInputElement | null)?.checked)
          return writeSetting(control, key, next);
        control.checked = false;
        syncDependencies();
        syncSummary();
        settled();
        setStatus('Notifications need your permission. Turn “Notify me” on again and choose Allow.', {
          error: true
        });
      });
  }
  return writeSetting(control, key, next);
}

export function writeSetting(control: HTMLInputElement, key: string, next: boolean) {
  if (env.isUnsupported(control)) env.storedSignedOut[key] = next;
  syncDependencies();
  syncSummary();
  settled();
  control.disabled = true;
  setStatus('Saving…');
  env.settingsWrite = env.settingsWrite
    .catch(() => {})
    .then(async () => {
      if (!env.storage?.get || !env.storage?.set) throw Error('storage unavailable');
      const latest = await env.storage.get(env.SETTINGS_KEY);
      const merged = mergeStored(latest?.[env.SETTINGS_KEY], { [key]: next });
      await env.storage.set({ [env.SETTINGS_KEY]: merged });
      writeMirror(env.normalizeSettings(merged));
      setStatus('Settings saved automatically.');
    })
    .catch(() => {
      control.checked = next === control.hasAttribute('data-invert');
      if (env.isUnsupported(control)) env.storedSignedOut[key] = !next;
      syncDependencies();
      syncSummary();
      settled();
      setStatus('Could not save this setting. Please retry.', { error: true });
    })
    .finally(() => {
      control.disabled = false;
      if (env.isUnsupported(control)) syncUnsupported();
    });
  return env.settingsWrite;
}

export function installSettings() {
  env.mirror = readMirror();
  env.initialSettings = env.normalizeSettings(env.mirror);
  env.storage = globalThis.chrome?.storage?.local;
  env.storedSettings =
    (env.storage as Partial<RTStorageArea> | undefined)?.get &&
    (env.storage as Partial<RTStorageArea> | undefined)?.set
      ? Promise.resolve()
          .then(() => env.storage!.get(env.SETTINGS_KEY))
          .then((stored) => env.normalizeSettings(stored?.[env.SETTINGS_KEY]))
      : null;
  // Called as env.frame(): a bare requestAnimationFrame would run with env as `this`, which Firefox rejects, and that
  // stopped a fresh install's popup before it enabled its settings.
  env.frame = (callback: () => void) =>
    typeof globalThis.requestAnimationFrame === 'function'
      ? requestAnimationFrame(callback)
      : setTimeout(callback, 16);

  env.choiceViews = new Map<string, PopupChoiceView>();
  env.settingsWrite = Promise.resolve();
  globalThis.RTPopupCloseMenus = closeAllMenus as (except?: string) => void;

  // Known ahead of the click, which has no time to ask: whether the browser will prompt.
  env.visualMissing = true;

  // One-click Reset for Videos & Embeds back to passive Reddit/Provider defaults.
  document.getElementById('reset-video-defaults')?.addEventListener('click', async (event) => {
    if (!env.storedSettings) return;
    const button = event.currentTarget as HTMLButtonElement;
    const previous: Record<string, unknown> = {};
    for (const key of Object.keys(env.VIDEO_DEFAULTS)) {
      if (env.choiceViews.has(key)) previous[key] = env.choiceViews.get(key)!.value;
      else {
        const el = document.querySelector<HTMLInputElement>(`[data-setting="${key}"]`);
        if (el) previous[key] = el.checked;
      }
    }
    button.disabled = true;
    closeAllMenus();
    for (const [key, def] of Object.entries(env.VIDEO_DEFAULTS)) {
      if (env.choiceViews.has(key)) {
        const view = env.choiceViews.get(key)!;
        view.value = def as ChoiceValue;
        view.paint();
      } else {
        const el = document.querySelector<HTMLInputElement>(`[data-setting="${key}"]`);
        if (el) el.checked = Boolean(def);
      }
    }
    syncDependencies();
    syncSummary();
    settled();
    setStatus('Resetting video defaults…');
    env.settingsWrite = env.settingsWrite
      .catch(() => {})
      .then(async () => {
        const latest = await env.storage!.get(env.SETTINGS_KEY);
        const merged = mergeStored(latest?.[env.SETTINGS_KEY], env.VIDEO_DEFAULTS);
        await env.storage!.set({ [env.SETTINGS_KEY]: merged });
        writeMirror(env.normalizeSettings(merged));
      })
      .then(
        () => {
          setStatus('Video defaults restored.');
        },
        () => {
          for (const [key, val] of Object.entries(previous)) {
            if (env.choiceViews.has(key)) {
              const view = env.choiceViews.get(key)!;
              view.value = val as ChoiceValue;
              view.paint();
            } else {
              const el = document.querySelector<HTMLInputElement>(`[data-setting="${key}"]`);
              if (el) el.checked = Boolean(val);
            }
          }
          syncDependencies();
          syncSummary();
          settled();
          setStatus('Could not reset video defaults. Please retry.', { error: true });
        }
      )
      .finally(() => {
        button.disabled = false;
      });
  });

  // Collapsible drawers (Smooth scrolling surfaces & Videos Enhancements)
  env.enhancementsBody = document.getElementById('video-enhancements');
  env.drawerControllers = new Map<string, DrawerController>();
  for (const toggle of document.querySelectorAll<HTMLElement>('.drawer-toggle[aria-controls]')) {
    const body = document.getElementById(toggle.getAttribute('aria-controls')!);
    if (!body) continue;
    const inner = body.querySelector('.drawer-inner');
    const setDrawer = (open: boolean) => {
      toggle.setAttribute('aria-expanded', String(open));
      body.dataset.open = String(open);
      if (inner) {
        if (open) inner.removeAttribute('inert');
        else inner.setAttribute('inert', '');
      }
      if (open && body.id === 'mute-rules-drawer') globalThis.RTPopupMutes?.open();
      settled();
    };
    env.drawerControllers.set(body.id, {
      toggle,
      body,
      setDrawer,
      isOpen: () => toggle.getAttribute('aria-expanded') === 'true'
    });
    toggle.addEventListener('click', () => setDrawer(toggle.getAttribute('aria-expanded') !== 'true'));
    body.addEventListener('transitionend', () => settled());
  }
}
