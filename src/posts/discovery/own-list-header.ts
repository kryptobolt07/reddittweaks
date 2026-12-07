import type { Discovery } from './controller';
import { env } from './env';
import { make } from './dom-helpers';
import { glyph, redditIcon } from './icons';
import { listLabel, ownListCandidate, pageRoute, rememberIdentity } from './route-identity';
import type { NativeIdentity } from '../native-removal';
import type { DiscoveryRoute, ProfileRoute } from './types';

type E = Element;
type H = HTMLElement;
type I = HTMLInputElement | HTMLTextAreaElement;
type K = KeyboardEvent;
type R = ProfileRoute & { list: string };

export const ownListHeaderMethods = {
  ensureOwnIdentity(
    this: Discovery,
    native: NativeIdentity | null | undefined = globalThis.RTNativeRemoval?.identity(document)
  ) {
    // Native account markup is already available on signed-in profile pages.
    if (native) {
      if (env.signedInName !== native.username) {
        env.signedInName = native.username;
        rememberIdentity(env.signedInName);
      }
      return;
    }
    if (document.querySelector('shreddit-app[user-logged-in="false"]')) {
      env.signedInName = '';
      rememberIdentity('');
      return;
    }
    // A profile search may be your own: learn the account once (cached for the tab) to offer the List switcher.
    const candidate =
      ownListCandidate() ||
      (!env.signedInName &&
        this.settings.archiveDiscovery &&
        location.pathname.match(/^\/user\/([\w-]{1,20})\/(search)\/?$/i)) ||
      null;
    if (!candidate || !this.settings.postDiscovery || this.settingsPending || this.settingsError) {
      this.ownIdentityError?.remove();
      this.ownIdentityController?.abort();
      this.ownIdentityChecked = false;
      return;
    }
    if (this.ownIdentityChecked || this.ownIdentityTask) return;
    // The chat directory owner is a Matrix ID and self labels are "You".
    // Resolve the actual authenticated Reddit name once on demand instead;
    // every list page independently rechecks it in the page world.
    const username = candidate[1],
      identityPage = location.href;
    this.ownIdentityTask = this.request({ action: 'own-list-identity', username })
      .then((result) => {
        if (this.dead || location.href !== identityPage) return;
        this.ownIdentityError?.remove();
        env.signedInName = env.M.validateUsername(result.username) ? result.username! : '';
        rememberIdentity(env.signedInName);
        this.ownIdentityChecked = true;
        if (
          env.signedInName.toLowerCase() !== username.toLowerCase() &&
          new URLSearchParams(location.search).has('rt_list')
        )
          this.showOwnListIdentityError('You can only search the lists of your signed-in Reddit account.');
      })
      .catch((error) => {
        if (this.dead || location.href !== identityPage) return;
        this.ownIdentityChecked = true;
        if (!ownListCandidate()) return;
        env.signedInName = '';
        rememberIdentity('');
        this.showOwnListIdentityError(
          (error as Error).message + ' List search is unavailable; no complete results were loaded.'
        );
      })
      .finally(() => {
        this.ownIdentityTask = null;
        if (this.dead) return;
        // Now known to be your own profile: rebuild Sort & filter so the List switcher appears.
        if (
          this.isSearch() &&
          !this.isOwnList() &&
          env.signedInName &&
          this.context?.username!.toLowerCase() === env.signedInName.toLowerCase() &&
          this.activityMenu &&
          !document.querySelector('[data-rt-ui="own-list-switch"]')
        )
          this.clearActivityMenu();
        this.scan();
      });
  },

  showOwnListIdentityError(this: Discovery, message: string) {
    const note = (this.ownIdentityError ||= make('p', 'rt-posts-notice'));
    note.dataset.rtUi = 'own-list-error';
    note.setAttribute('role', 'alert');
    note.textContent = message;
    (document.querySelector('main') || document.body).prepend(note);
  },

  clearOwnListHeader(this: Discovery) {
    this.ownHeaderObserver?.disconnect();
    this.ownHeaderObserver = null;
    this.ownHeaderWaitRoot = null;
    const state = this.ownHeader;
    if (!state) return;
    state.form?.removeEventListener('submit', this.onOwnSubmit, true);
    state.chip.remove();
    state.nativeRemove?.removeEventListener('click', state.onNativeRemove!);
    for (const [node, previous] of state.placeholders)
      if (node.getAttribute('placeholder') === state.placeholder) {
        if (previous == null) node.removeAttribute('placeholder');
        else node.setAttribute('placeholder', previous);
      }
    this.ownHeader = null;
  },

  syncOwnListHeader(this: Discovery) {
    const route = pageRoute() as R,
      routeKey = location.pathname + ':' + (new URLSearchParams(location.search).get('rt_list') || '');
    if (this.ownHeaderDismissed && this.ownHeaderDismissed !== routeKey) this.ownHeaderDismissed = '';
    if (!route?.list && !this.ownHeader && !this.ownHeaderObserver) return;
    const host = document.querySelector<H>('reddit-search-large'),
      root = host?.shadowRoot || host;
    const field = root?.querySelector('faceplate-search-input[name="q"]'),
      form = root?.querySelector<H>('form');
    let native = root?.querySelector<H>(
      'rpl-input-chip.scoped-search-pill,rpl-input-chip[slot="chips"],#search-input-chip,#search-input-remove-filter'
    );
    native = native?.closest<H>('rpl-input-chip') || native;
    let scope: { type?: string; name?: string; path?: string } | undefined;
    try {
      scope = JSON.parse(host?.getAttribute('scope')!);
    } catch {}
    const enabled =
      !this.dead &&
      !this.settingsPending &&
      !this.settingsError &&
      this.settings.postDiscovery &&
      route?.list &&
      route.username.toLowerCase() === env.signedInName.toLowerCase() &&
      scope?.type === 'profile' &&
      String(scope.name).toLowerCase() === route.username.toLowerCase() &&
      String(scope.path || '')
        .replace(/\/$/, '')
        .toLowerCase() ===
        '/user/' + route.username.toLowerCase() &&
      native &&
      !native.hasAttribute('data-rt-list-chip') &&
      this.ownHeaderDismissed !== routeKey;
    // Opening a result: the list pill stays with the parked results until Reddit swaps the page or the search scope.
    const leaving =
      !enabled &&
      this.ownHeader?.chip.isConnected &&
      this.ownHeader.native === native &&
      host?.getAttribute('scope') === this.ownHeader.scope &&
      ((this.context?.list === this.ownHeader.list && this.host?.isConnected) ||
        [...(this.searchParks?.values() || [])].some(
          (park) => park.state.context?.list === this.ownHeader!.list && park.feed!.isConnected
        ));
    if (leaving) {
      if (!this.ownHeaderObserver) {
        this.ownHeaderObserver = new MutationObserver(() => this.syncOwnListHeader());
        this.ownHeaderObserver.observe(root!, { childList: true, subtree: true });
        this.ownHeaderObserver.observe(host!, { attributes: true, attributeFilter: ['scope'] });
      }
      return;
    }
    if (!enabled) {
      const wait =
        root &&
        route?.list &&
        env.signedInName &&
        this.settings.postDiscovery &&
        !this.dead &&
        this.ownHeaderDismissed !== routeKey;
      // Already waiting on this header: keep that observer instead of rebuilding it on every header change.
      if (wait && !this.ownHeader && this.ownHeaderObserver && this.ownHeaderWaitRoot === root) return;
      this.clearOwnListHeader();
      if (wait) {
        this.ownHeaderWaitRoot = root;
        this.ownHeaderObserver = new MutationObserver(() => this.syncOwnListHeader());
        this.ownHeaderObserver.observe(root, { childList: true, subtree: true });
        this.ownHeaderObserver.observe(host!, { attributes: true, attributeFilter: ['scope'] });
      }
      return;
    }
    const input = (field?.shadowRoot || root)?.querySelector<I>('input[name="q"],textarea[name="q"]');
    if (
      this.ownHeader?.native === native &&
      this.ownHeader!.chip.isConnected &&
      this.ownHeader!.input === input &&
      this.ownHeader!.list === route.list
    )
      return;
    this.clearOwnListHeader();
    // Reddit's own scope pill markup: leading icon, label, trailing close icon; the whole pill removes it.
    // One pill element per list is kept and moved back after Reddit re-renders its header: a moved pill keeps
    // its rendering, while a fresh one is blank until Reddit's component draws it (a visible blink).
    this.listChips ||= new Map();
    let chip = this.listChips.get(route.list);
    const label = listLabel(route.list),
      placeholder =
        route.list === 'removed' ? 'Search your removed posts and comments' : 'Search your ' + route.list;
    if (!chip) {
      chip =
        globalThis.RTFeedFilters?.parsedElement?.('rpl-input-chip', native!.className) ||
        make('rpl-input-chip', native!.className);
      chip.dataset.rtListChip = route.list;
      chip.dataset.rtUi = 'own-list-chip';
      chip.setAttribute('aria-label', 'Remove ' + label + ' filter and search your whole profile');
      chip.style.marginInlineStart = '4px';
      chip.setAttribute('role', 'button');
      chip.tabIndex = 0;
      const lead = make('span');
      lead.slot = 'leading';
      const holder = make('div', 'w-full h-full flex justify-center items-center');
      holder.append(route.list === 'removed' ? glyph('removed') : redditIcon(env.listIcons[route.list], 16));
      lead.append(holder);
      const text = make('span', 'whitespace-nowrap overflow-hidden text-ellipsis text-label-2', label);
      text.setAttribute('aria-hidden', 'true');
      const trail = make('span', 'flex items-center ms-2xs');
      trail.slot = 'trailing';
      trail.append(redditIcon('close', 12));
      chip.append(lead, text, trail);
      const remove = (event: Event) => {
        event.preventDefault();
        event.stopImmediatePropagation();
        const now = pageRoute();
        this.ownHeaderDismissed =
          location.pathname + ':' + (new URLSearchParams(location.search).get('rt_list') || '');
        this.clearOwnListHeader();
        if (now?.view === 'search') this.navigateProfileSearch(now, now.q, false);
      };
      chip.addEventListener('click', remove, true);
      chip.addEventListener(
        'keydown',
        (event) => {
          if (
            event.key === 'Enter' ||
            event.key === ' ' ||
            event.key === 'Backspace' ||
            event.key === 'Delete'
          )
            remove(event);
        },
        true
      );
      this.listChips.set(route.list, chip);
    }
    chip.className = native!.className;
    chip.setAttribute('slot', native!.getAttribute('slot') || 'chips');
    for (const [key, value] of [
      ['appearance', 'bordered'],
      ['type', 'standalone'],
      ['selected', '']
    ])
      chip.setAttribute(key, native!.getAttribute(key) ?? value);
    if (native!.nextSibling !== chip) native!.after(chip);
    const placeholders = [...new Set([field, input].filter(Boolean))].map((node): [E, string | null] => [
      node!,
      node!.getAttribute('placeholder')
    ]);
    for (const [node] of placeholders) node.setAttribute('placeholder', placeholder);
    this.ownHeader = {
      chip,
      native: native!,
      host: host!,
      field,
      form,
      input,
      list: route!.list!,
      placeholder,
      placeholders,
      scope: host!.getAttribute('scope')
    };
    form?.addEventListener('submit', this.onOwnSubmit, true);
    this.ownHeaderObserver = new MutationObserver(() => this.syncOwnListHeader());
    this.ownHeaderObserver.observe(root!, { childList: true, subtree: true });
    this.ownHeaderObserver.observe(host!, { attributes: true, attributeFilter: ['scope'] });
    if (field?.shadowRoot)
      this.ownHeaderObserver.observe(field.shadowRoot, { childList: true, subtree: true });
    // Capture removal before Reddit hydrates/replaces its scope control.
    const nativeRemove = native!.querySelector('button,[aria-label^="Remove"]') || native!;
    this.ownHeader!.nativeRemove = nativeRemove;
    this.ownHeader!.onNativeRemove = () => {
      this.ownHeaderDismissed = routeKey;
      this.clearOwnListHeader();
    };
    nativeRemove.addEventListener('click', this.ownHeader!.onNativeRemove, { once: true });
    this.fitHeaderChips();
  },

  // Put text into Reddit's header search (as if typed) and focus it; nothing is submitted.
  fillHeaderSearch(this: Discovery, text: string) {
    const host = document.querySelector('reddit-search-large'),
      root = host?.shadowRoot || host,
      field = root?.querySelector('faceplate-search-input[name="q"]');
    const input = (field?.shadowRoot || root)?.querySelector<I>('input[name="q"],textarea[name="q"]');
    if (!input) return false;
    input.value = text;
    input.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    input.focus({ preventScroll: true });
    input.setSelectionRange?.(text.length, text.length);
    return true;
  },

  navigateProfileSearch(this: Discovery, route: DiscoveryRoute, q: string | undefined, withList = true) {
    const params = new URLSearchParams({ q: q! });
    // Removing the list changes that scope only; native and extension filters are independent.
    if (route.view === 'search' && !route.section)
      for (const [name, value] of new URLSearchParams(location.search))
        if (/^(?:sort|t|include_over_18|restrict_sr|safe_search|rt_(?:date|type|sub|sort))$/.test(name))
          params.set(name, value);
    if (withList && route.list) params.set('rt_list', route.list);
    if (route.view === 'search' || route.list)
      params.set('type', ['posts', 'comments', 'media'].includes(route.type!) ? route.type! : 'posts');
    const href = '/user/' + encodeURIComponent(route.username!) + '/search/?' + params;
    if (this.blockedProfile && this.navigateBlockedProfile(href)) return;
    const anchor = make('a');
    anchor.href = href;
    anchor.hidden = true;
    document.body.append(anchor);
    try {
      anchor.click();
    } finally {
      anchor.remove();
    }
  },

  navigateBlockedProfile(this: Discovery, href: string) {
    const next = new URL(href, location.href),
      route = pageRoute(next.pathname, next.search);
    if (
      !this.archiveNotice?.isConnected ||
      next.origin !== location.origin ||
      route?.username?.toLowerCase() !== this.context?.username!.toLowerCase()
    )
      return false;
    if (next.href === location.href) return true;
    try {
      history.pushState(history.state, '', next.href);
    } catch {
      return false;
    }
    this.onRoute();
    return true;
  },

  submitBlockedSearch(this: Discovery, event: Event) {
    if (
      !this.blockedProfile ||
      !this.archiveNotice?.isConnected ||
      event.defaultPrevented ||
      (event.type === 'keydown' &&
        ((event as K).key !== 'Enter' ||
          (event as K).repeat ||
          (event as K).isComposing ||
          (event as K).keyCode === 229 ||
          (event as K).altKey ||
          (event as K).ctrlKey ||
          (event as K).metaKey ||
          (event as K).shiftKey))
    )
      return false;
    const path = event.composedPath(),
      host = path.find((node) => (node as E).matches?.('reddit-search-large,reddit-search-small')) as
        | H
        | undefined,
      form = path.find((node) => (node as E).matches?.('form')) as H | undefined;
    if (!host || !form) return false;
    const root = host.shadowRoot || host;
    if (!root.querySelector('.scoped-search-pill,#search-input-chip,#search-input-remove-filter'))
      return false;
    const selector = 'input[name="q"],textarea[name="q"],input#search-input,textarea#search-input';
    const field = form.querySelector('faceplate-search-input'),
      input = (event.type === 'keydown' ? path[0] : (field?.shadowRoot || form).querySelector(selector)) as
        | I
        | null
        | undefined;
    if (!input?.matches?.(selector)) return false;
    let scope: { type?: string; name?: string; path?: string } | undefined;
    try {
      scope = JSON.parse(host.getAttribute('scope')!);
    } catch {
      return false;
    }
    const username = this.context!.username!.toLowerCase();
    if (
      scope?.type !== 'profile' ||
      String(scope.name).toLowerCase() !== username ||
      String(scope.path).replace(/\/$/, '').toLowerCase() !== '/user/' + username
    )
      return false;
    const q = input.value.trim();
    if (q.length > 300 || /[\u0000-\u001f]/.test(q)) return false;
    event.preventDefault();
    event.stopImmediatePropagation();
    input.blur();
    host.dispatchEvent(
      new CustomEvent('rt-blocked-profile-search-submitted', { bubbles: true, composed: true })
    );
    this.navigateProfileSearch(this.context as ProfileRoute, q);
    return true;
  },

  submitOwnList(this: Discovery, event: Event) {
    if (this.orphaned() || event.defaultPrevented) return false;
    if (
      event.type === 'keydown' &&
      ((event as K).key !== 'Enter' ||
        (event as K).repeat ||
        (event as K).isComposing ||
        (event as K).keyCode === 229 ||
        (event as K).altKey ||
        (event as K).ctrlKey ||
        (event as K).metaKey ||
        (event as K).shiftKey)
    )
      return false;
    this.syncOwnListHeader();
    const route = pageRoute(),
      filters =
        this.headerFilterRoot &&
        document.querySelector('reddit-search-large')?.shadowRoot?.querySelector('[data-rt-header-filter]')
          ? {
              host: document.querySelector<H>('reddit-search-large'),
              form: this.headerFilterForm,
              input: null
            }
          : null,
      state = route?.list ? this.ownHeader : filters;
    if (!state || !(route?.list || route?.view === 'search')) return false;
    const path = event.composedPath();
    if (
      !(path.includes(state.host!) || (event.type === 'submit' && path.includes(state.form!))) ||
      (event.type === 'keydown' && !(path[0] as E)?.matches?.('input[name="q"],textarea[name="q"]'))
    )
      return false;
    const input = (
        event.type === 'keydown'
          ? path[0]
          : state.input ||
            state.form?.querySelector('input[name="q"],textarea[name="q"]') ||
            state.form
              ?.querySelector('faceplate-search-input')
              ?.shadowRoot?.querySelector('input[name="q"],textarea[name="q"]')
      ) as I | null | undefined,
      q = String(input?.value || '').trim();
    if (q.length > 300 || /[\u0000-\u001f]/.test(q)) return false;
    event.preventDefault();
    event.stopImmediatePropagation();
    this.navigateProfileSearch(route as ProfileRoute, q);
    return true;
  }
};
