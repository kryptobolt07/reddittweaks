import { isDeviceHidden } from './dependencies';
import { env } from './env';

// Accurate counters: count visible active booleans + visible overridden selectors; exclude historyLimit, clickAudio, action/permission buttons, and hidden device cards.
export const isCountable = (control: HTMLInputElement) =>
  !isDeviceHidden(control) &&
  (!env.isUnsupported(control) || control.dataset.usable === 'true') &&
  control.dataset.count !== 'exclude';

export function isControlActive(control: HTMLInputElement) {
  if (control.closest('.setting-row')?.classList.contains('is-inactive')) return false;
  if (control.hasAttribute('data-setting')) return Boolean(control.checked);
  if (control.hasAttribute('data-choice')) {
    const view = env.choiceViews.get(control.dataset.choice!);
    return Boolean(view && view.isModified());
  }
  return false;
}

export function syncSummary() {
  const switches = [...document.querySelectorAll<HTMLInputElement>('[data-setting]')];
  if (switches.some((c) => c.classList.contains('is-unavailable'))) {
    const summary = document.getElementById('feature-summary');
    if (summary) summary.textContent = 'Settings unavailable';
    return;
  }
  const allControls = [
    ...document.querySelectorAll<HTMLInputElement>(
      '#panel-settings [data-setting], #panel-settings .setting-choice[data-choice]'
    )
  ].filter(isCountable);
  const summary = document.getElementById('feature-summary');
  if (summary)
    summary.textContent =
      allControls.filter(isControlActive).length + ' of ' + allControls.length + ' active';

  for (const card of document.querySelectorAll<HTMLElement>('#panel-settings .card')) {
    if (isDeviceHidden(card)) continue;
    const own = [
      ...card.querySelectorAll<HTMLInputElement>('[data-setting], .setting-choice[data-choice]')
    ].filter(isCountable);
    const count = card.querySelector<HTMLElement>('.group-count');
    if (!count) continue;
    const activeCount = own.filter(isControlActive).length;
    if (count.dataset.countMode === 'media') {
      count.textContent = activeCount === 0 ? 'Default' : activeCount + ' of ' + own.length + ' active';
      count.classList.toggle('is-modified', activeCount > 0);
    } else {
      count.textContent = activeCount + ' of ' + own.length + ' on';
    }
  }

  // Count enabled switches in surface and check-trigger drawers, or choices that differ from their defaults.
  for (const drawer of document.querySelectorAll<HTMLElement>(
    '.drawer-section:is([data-surfaces],[data-triggers])'
  )) {
    const badge = drawer.querySelector<HTMLElement>('.drawer-title .badge')!,
      own = [
        ...drawer.querySelectorAll<HTMLInputElement>(
          '.drawer-body [data-setting], .drawer-body .setting-choice[data-choice]'
        )
      ];
    const active = own.filter(isControlActive).length;
    badge.hidden = !own.length;
    badge.textContent =
      drawer.dataset.surfaces === 'choices'
        ? active
          ? active + ' changed'
          : 'Default'
        : active + ' of ' + own.length + ' on';
  }
  // Enhancements drawer live badge & Videos & Embeds Reset button visibility.
  const enhBadge = document.getElementById('enhancements-badge');
  if (enhBadge && env.enhancementsBody) {
    const enhControls = [
      ...env.enhancementsBody.querySelectorAll<HTMLInputElement>(
        '[data-setting], .setting-choice[data-choice]'
      )
    ].filter(isCountable);
    const enhActive = enhControls.filter(isControlActive).length;
    enhBadge.hidden = enhActive === 0;
    enhBadge.textContent = enhActive > 0 ? enhActive + ' active' : '';
  }
  const resetBtn = document.getElementById('reset-video-defaults');
  const videosCard = document.getElementById('videos-card');
  if (resetBtn && videosCard) {
    const anyVideoModified = [
      ...videosCard.querySelectorAll<HTMLInputElement>('[data-setting], .setting-choice[data-choice]')
    ].some((c) => {
      if (isDeviceHidden(c) || c.closest('.setting-row')?.classList.contains('is-inactive')) return false;
      if (c.hasAttribute('data-setting'))
        return Boolean(c.checked) !== Boolean(env.VIDEO_DEFAULTS[c.dataset.setting!]);
      const view = env.choiceViews.get(c.dataset.choice!);
      return Boolean(view && view.isModified());
    });
    resetBtn.hidden = !anyVideoModified;
  }

  // Data tab Chat Search Paused indicator (Clear buttons stay active).
  const chatToggle = document.getElementById('chat-search') as HTMLInputElement | null,
    pausedPill = document.getElementById('chat-paused-pill'),
    statsBox = document.getElementById('chat-stats-box');
  if (chatToggle) {
    const paused = !chatToggle.checked;
    if (pausedPill) pausedPill.hidden = !paused;
    if (statsBox) statsBox.classList.toggle('is-paused', paused);
  }
}
