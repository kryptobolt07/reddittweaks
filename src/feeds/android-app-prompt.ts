/* Keep mobile visitors on the web when Reddit presents an app promotion. */
import { watchDocumentChildren } from '../core/document-observer';

type MobileNavigator = Navigator & { userAgentData?: { platform?: string } };
type PromotionRoot = Document | ShadowRoot | Element;
type PromotionAction = HTMLElement &
  Partial<Pick<HTMLInputElement, 'disabled' | 'form'>> &
  Partial<Pick<HTMLAnchorElement, 'href' | 'target'>>;
type PromotionPreferences = Partial<Pick<RTSettings, 'hideMatureOverlay' | 'revealNsfwPostMedia'>> | null;

interface PromotionSettingsMessage {
  scope?: string;
  action?: string;
  settings?: PromotionPreferences;
}

(() => {
  'use strict';
  const mobile = /\b(?:Android|iOS|iPhone|iPad|iPod)\b/i;
  if (
    window.top !== window ||
    !(
      mobile.test((navigator as MobileNavigator).userAgentData?.platform!) || mobile.test(navigator.userAgent)
    )
  )
    return;

  const APP_ONLY =
    'configured-xpromo-modal > rpl-dialog[dialog-id="configured-xpromo-blocking_xpromo_nsfw_blocking"][blocking], configured-xpromo-modal > rpl-dialog[dialog-id*="unreviewed" i][blocking]';
  const PAGE_FADE = '.configured-xpromo-bottom-sheet';
  const APP_LINK = 'a.app-link[href], a[href*="reddit.onelink.me"]';
  const POST_PROMO = 'xpromo-nsfw-blocking-container';
  const POST_MEDIA = '[slot="post-media-container"]';
  const HIDE_POST_PROMO = 'data-rt-hide-post-app-prompt';
  const SHEET =
    'configured-xpromo-modal rpl-dialog[open], xpromo-bottom-sheet, shreddit-xpromo-bottom-sheet, shreddit-async-loader[bundlename*="xpromo" i], [data-testid*="xpromo" i]';
  const DIALOG = 'rpl-dialog[open], rpl-dialog[blocking], dialog[open], [role="dialog"], [aria-modal="true"]';
  const MEDIA = 'shreddit-blurred-container[reason="nsfw"][blurred], [data-rt-nsfw-media]';
  const CANDIDATE = [APP_ONLY, PAGE_FADE, POST_PROMO, SHEET, DIALOG, MEDIA].join(', ');
  const HEADING = 'h1, h2, h3, h4, [role="heading"], [slot="title"], [slot="heading"]';
  const TITLE =
    /^(?:open in (?:the )?(?:reddit )?app|see (?:this post|this community|reddit) in (?:the )?(?:reddit )?app|(?:the )?reddit app|reddit is better in the app)$/i;
  const UNREVIEWED_TITLE = /^unreviewed content$/i;
  const APP = /^(?:open|use|view)(?: (?:in|the))?(?: (?:the )?(?:reddit )?app| reddit)?$/i;
  const WEB =
    /^(?:continue|view|stay|open) (?:in|on|with) (?:the |your )?(?:web(?: browser)?|browser|chrome|firefox|reddit\.com)$/i;
  const GO_HOME = /^(?:no,?\s*)?(?:take me (?:to )?home|go home)$/i;
  const BROWSER = /^(?:google chrome|chrome|firefox|samsung internet|web browser|browser)$/i;
  const BUTTON = 'button, [role="button"], a[href]';
  const OBSERVER_ATTRS = [
    'open',
    'blocking',
    'dialog-id',
    'blurred',
    'reason',
    'role',
    'aria-modal',
    'aria-label',
    'aria-hidden',
    'hidden',
    'disabled',
    'aria-disabled',
    'data-testid',
    'bundlename'
  ];
  const handled = new WeakSet();
  let observed = new WeakSet();
  const clearedDialogs = new WeakSet();
  const pendingPromotions = new WeakSet();
  let hideMatureOverlay: boolean | undefined;
  let revealNsfwPostMedia = false;
  let observingDoc = false;
  const pendingDialogs = new Set<Element>();
  const pendingScans = new Set<Element>();
  let flushQueued = false;
  let flushFrame = 0;

  const anyEnabled = () => hideMatureOverlay === true || revealNsfwPostMedia === true;
  const isExtensionUi = (node: Node) =>
    Boolean(
      (node as Element)?.closest?.('[data-rt-ui]') ||
        (node?.getRootNode?.() as ShadowRoot | undefined)?.host?.closest?.('[data-rt-ui]')
    );

  function normalized(value: string | null) {
    return (value || '')
      .replace(/[\s\u00a0]+/g, ' ')
      .trim()
      .replace(/[.!?]+$/, '');
  }

  function label(node: Element) {
    return normalized(node.getAttribute('aria-label') || node.textContent);
  }

  function visible(node: Element) {
    if (node.checkVisibility?.({ checkVisibilityCSS: true }) === false) return false;
    for (
      let element = node as HTMLElement;
      element;
      element = element.parentElement || ((element.getRootNode() as ShadowRoot).host as HTMLElement)
    ) {
      if (element.hidden || element.getAttribute('aria-hidden') === 'true' || element.inert) return false;
      if (element.localName === 'dialog' && !(element as HTMLDialogElement).open) return false;
    }
    const style = getComputedStyle(node);
    return style.visibility !== 'hidden' && style.display !== 'none';
  }

  function browserRow(action: Element) {
    const row = action.closest('li, [role="listitem"]') || action.parentElement;
    return [...(row?.querySelectorAll('[aria-label], span, p, strong, img[alt]') || [])].some(
      (node) =>
        node !== action && !action.contains(node) && BROWSER.test(node.getAttribute('alt') || label(node))
    );
  }

  function safeAction(action: PromotionAction) {
    if (action.disabled || action.getAttribute('aria-disabled') === 'true' || !visible(action)) return false;
    if (!action.matches('a[href]')) return true;
    return (
      action.href === location.href &&
      (!action.target || action.target === '_self') &&
      !action.hasAttribute('download')
    );
  }

  function isOpenedPost(node: Element) {
    const id = /^\/(?:(?:r|user|u)\/[^/]+\/)?comments\/([a-z0-9]+)(?:\/|$)/i.exec(location.pathname)?.[1];
    return Boolean(id && node.closest('main shreddit-post')?.id === 't3_' + id);
  }

  function updatePostPromotion(promo: Element) {
    const hide =
      hideMatureOverlay === true &&
      isOpenedPost(promo) &&
      promo.closest(POST_MEDIA) &&
      promo.querySelector('shreddit-blurred-container[reason="nsfw"] > [slot="revealed"]');
    promo.toggleAttribute(HIDE_POST_PROMO, Boolean(hide));
    if (!hide) return;
    const root = promo.shadowRoot;
    if (!root) {
      // Upgrading a custom element can attach its shadow without a light-DOM mutation.
      if (pendingPromotions.has(promo)) return;
      pendingPromotions.add(promo);
      let checks = 0;
      const waitForShadow = () => {
        if (promo.isConnected && promo.hasAttribute(HIDE_POST_PROMO) && !promo.shadowRoot && ++checks < 20) {
          setTimeout(waitForShadow, 150);
          return;
        }
        pendingPromotions.delete(promo);
        if (promo.isConnected && promo.shadowRoot) updatePostPromotion(promo);
      };
      setTimeout(waitForShadow, 150);
      return;
    }
    if (root.querySelector('style[' + HIDE_POST_PROMO + ']')) return;
    const style = document.createElement('style');
    style.setAttribute(HIDE_POST_PROMO, '');
    style.textContent =
      ':host([' +
      HIDE_POST_PROMO +
      ']) .prompt:has(slot[name="view-in-app-button"]) { display:none!important; }';
    root.append(style);
  }

  function visibleSheet() {
    return [
      ...document.querySelectorAll(
        'rpl-dialog[open], dialog[open], rpl-bottom-sheet[open], shreddit-sheet[open], faceplate-modal[open], [data-rt-modal-open], [aria-modal="true"]'
      )
    ].some((node) => {
      const style = getComputedStyle(node);
      return style.display !== 'none' && style.visibility !== 'hidden';
    });
  }

  function removePromo(node: Element) {
    node.remove();
    if (document.body.classList.contains('rpl-scroll-lock') && !visibleSheet())
      document.body.classList.remove('rpl-scroll-lock');
  }

  function revealPostMedia(gate: Element) {
    const promo = gate.parentElement;
    if (promo?.matches(POST_PROMO)) updatePostPromotion(promo);
    if (!revealNsfwPostMedia || !isOpenedPost(gate) || !gate.closest(POST_MEDIA + ', [slot="text-body"]'))
      return;
    if (gate.shadowRoot) observe(gate.shadowRoot);
    const button = gate.matches('shreddit-blurred-container')
      ? gate.shadowRoot?.querySelector('button')
      : gate.querySelector<PromotionAction>('.rt-sensitive-reveal');
    if (!button || handled.has(button) || button.form || !safeAction(button)) return;
    // Reddit can reapply the blur during hydration and render a fresh control.
    handled.add(button);
    button.click();
  }

  function inspect(dialog: Element) {
    if (!anyEnabled() || handled.has(dialog) || !dialog.isConnected || isExtensionUi(dialog)) return;
    if (dialog.matches(APP_ONLY)) {
      // Disconnect the promotion owner before its asynchronous showModal can mount the blocking dialog.
      if (hideMatureOverlay === true) removePromo(dialog.parentElement!);
      return;
    }
    if (dialog.matches(PAGE_FADE)) {
      if (hideMatureOverlay === true && dialog.querySelector(APP_LINK)) removePromo(dialog);
      return;
    }
    if (dialog.matches(POST_PROMO)) {
      updatePostPromotion(dialog);
      return;
    }
    if (dialog.matches(MEDIA)) {
      revealPostMedia(dialog);
      return;
    }
    if (hideMatureOverlay !== true || clearedDialogs.has(dialog)) return;
    if (dialog.shadowRoot) observe(dialog.shadowRoot);
    const roots = dialog.shadowRoot ? [dialog, dialog.shadowRoot] : [dialog];
    const allRoots: ParentNode[] = [...roots];
    for (const root of roots) {
      for (const tpl of root.querySelectorAll('template')) if (tpl.content) allRoots.push(tpl.content);
    }
    const title = normalized(dialog.getAttribute('aria-label'));
    const allHeadings = allRoots.flatMap((root) => [...root.querySelectorAll(HEADING)]);
    const allButtons = allRoots.flatMap((root) => [...root.querySelectorAll<PromotionAction>(BUTTON)]);
    const isUnreviewed =
      UNREVIEWED_TITLE.test(title) || allHeadings.some((node) => UNREVIEWED_TITLE.test(label(node)));
    if (
      isUnreviewed &&
      allButtons.some((button) => APP.test(label(button)) && !WEB.test(label(button))) &&
      !allButtons.some((button) => WEB.test(label(button))) &&
      (dialog.hasAttribute('blocking') ||
        allButtons.some((button) => GO_HOME.test(label(button))) ||
        allRoots.some((root) => root.querySelector(APP_LINK)))
    ) {
      handled.add(dialog);
      const owner =
        dialog.closest('configured-xpromo-modal') ||
        (dialog.parentElement?.matches('shreddit-async-loader[bundlename*="xpromo" i]')
          ? dialog.parentElement
          : dialog);
      removePromo(owner);
      return;
    }
    const headings = roots.flatMap((root) => [...root.querySelectorAll(HEADING)]);
    const isPromoTitle = TITLE.test(title) || headings.some((node) => TITLE.test(label(node)));
    if (!isPromoTitle) {
      // Cache non-promo dialogs (e.g. search modal) once hydrated and visible so typing does not re-scan them.
      if (
        !isUnreviewed &&
        visible(dialog) &&
        (allHeadings.length ||
          allButtons.length ||
          roots.some((root) => root.querySelector('input, textarea, form')))
      ) {
        clearedDialogs.add(dialog);
      }
      return;
    }
    const buttons = roots.flatMap((root) => [...root.querySelectorAll<PromotionAction>(BUTTON)]);
    if (!buttons.some((button) => APP.test(label(button)) && !WEB.test(label(button)))) return;
    const browser = buttons.find(
      (button) =>
        safeAction(button) &&
        (WEB.test(label(button)) || (/^continue$/i.test(label(button)) && browserRow(button)))
    );
    if (!browser || handled.has(browser) || !visible(dialog)) return;
    handled.add(dialog);
    handled.add(browser);
    browser.click();
  }

  function scan(root: PromotionRoot) {
    if (!anyEnabled() || !root || isExtensionUi(root)) return;
    if ((root as Element).matches?.(CANDIDATE)) inspect(root as Element);
    for (const dialog of root.querySelectorAll?.(CANDIDATE) || []) inspect(dialog);
  }

  function flushPending() {
    flushQueued = false;
    flushFrame = 0;
    if (!anyEnabled()) {
      pendingDialogs.clear();
      pendingScans.clear();
      return;
    }
    const dialogs = [...pendingDialogs];
    const scans = [...pendingScans];
    pendingDialogs.clear();
    pendingScans.clear();
    for (const dialog of dialogs) if (dialog.isConnected) inspect(dialog);
    for (const node of scans) if (node.isConnected) scan(node);
  }

  function queueFlush() {
    if (flushQueued) return;
    flushQueued = true;
    if (typeof requestAnimationFrame === 'function' && document.visibilityState !== 'hidden') {
      flushFrame = requestAnimationFrame(flushPending);
    } else {
      queueMicrotask(flushPending);
    }
  }

  function clearPending() {
    if (flushFrame && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(flushFrame);
    flushFrame = 0;
    flushQueued = false;
    pendingDialogs.clear();
    pendingScans.clear();
  }

  const onRecords = (records: MutationRecord[]) => {
    if (!anyEnabled()) return;
    let queued = false;
    for (const record of records) {
      const target =
        record.target.nodeType === Node.ELEMENT_NODE
          ? (record.target as Element)
          : record.target.parentElement;
      if (target && isExtensionUi(target)) continue;
      const root = record.target.getRootNode() as ShadowRoot;
      const dialog = target?.closest(CANDIDATE) || root.host?.closest?.(CANDIDATE);
      if (dialog && !handled.has(dialog)) {
        if (record.type === 'attributes' && target === dialog) clearedDialogs.delete(dialog);
        if (!clearedDialogs.has(dialog)) {
          pendingDialogs.add(dialog);
          queued = true;
        }
      }
      for (const node of record.addedNodes) {
        if (node.nodeType === Node.ELEMENT_NODE && !isExtensionUi(node)) {
          pendingScans.add(node as Element);
          queued = true;
        }
      }
    }
    if (queued) queueFlush();
  };
  const shadowObserver = new MutationObserver(onRecords);
  let stopDocumentObservation: (() => void) | undefined;

  function observe(root: PromotionRoot) {
    if (!anyEnabled() || observed.has(root)) return;
    observed.add(root);
    if (root === document) {
      stopDocumentObservation = watchDocumentChildren(onRecords, OBSERVER_ATTRS);
      observingDoc = true;
    } else {
      shadowObserver.observe(root, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: OBSERVER_ATTRS
      });
    }
    scan(root);
  }

  function syncObserver() {
    if (anyEnabled()) {
      if (!observingDoc) observe(document);
    } else if (observingDoc) {
      stopDocumentObservation?.();
      stopDocumentObservation = undefined;
      shadowObserver.disconnect();
      observingDoc = false;
      observed = new WeakSet();
      clearPending();
    }
  }

  window.addEventListener('pageshow', () => {
    if (anyEnabled()) scan(document);
  });
  const revealCurrentPost = () => {
    if (revealNsfwPostMedia) for (const gate of document.querySelectorAll(MEDIA)) inspect(gate);
  };
  const refreshPostPromotions = () => {
    for (const promo of document.querySelectorAll(POST_PROMO)) inspect(promo);
  };
  const refreshPost = () => {
    if (!anyEnabled()) return;
    refreshPostPromotions();
    revealCurrentPost();
  };
  document.addEventListener('reddit:route', refreshPost);
  window.addEventListener('popstate', refreshPost);

  function applyPreferences(settings?: PromotionPreferences) {
    const enabled = settings?.hideMatureOverlay !== false;
    const changed = hideMatureOverlay !== enabled;
    hideMatureOverlay = enabled;
    const reveal = settings?.revealNsfwPostMedia === true;
    const revealChanged = revealNsfwPostMedia !== reveal;
    revealNsfwPostMedia = reveal;
    const wasObserving = observingDoc;
    syncObserver();
    if (changed) {
      if (enabled && wasObserving) {
        for (const dialog of document.querySelectorAll(
          APP_ONLY + ', ' + PAGE_FADE + ', ' + SHEET + ', ' + DIALOG
        ))
          inspect(dialog);
      }
      for (const promo of document.querySelectorAll(POST_PROMO)) updatePostPromotion(promo);
    }
    if (revealChanged && reveal && wasObserving) revealCurrentPost();
  }
  const runtime = (globalThis.browser || globalThis.chrome)?.runtime;
  if (globalThis.RTCore?.settings) {
    globalThis.RTCore.settings.subscribe((settings) => applyPreferences(settings));
    return;
  }
  if (!runtime?.id) return;
  runtime.onMessage.addListener((message: PromotionSettingsMessage, sender) => {
    if (sender?.id === runtime.id && message?.scope === 'rt-posts' && message.action === 'settings-changed') {
      applyPreferences(message.settings);
    }
  });
  // The worker owns local storage. Reuse the document-start settings request when present.
  Promise.resolve()
    .then(
      () =>
        globalThis.RTProfileNoticeGuard?.settings ||
        globalThis.RTCore?.settings.getResponse() ||
        runtime.sendMessage({ scope: 'rt-posts', action: 'get-settings' })
    )
    .then(
      (response: RTSettingsResponse | undefined) => {
        if (hideMatureOverlay === undefined && response?.ok) applyPreferences(response.settings);
      },
      () => {}
    );
})();
