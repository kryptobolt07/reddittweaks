import type { Discovery } from './controller';
import { env } from './env';
import { make } from './dom-helpers';
import { glyph, redditIcon } from './icons';
import { listLabel, ownListCandidate, pageRoute, rememberIdentity } from './route-identity';

export const ownListHeaderMethods = {
  ensureOwnIdentity(this: Discovery, native: any = globalThis.RTNativeRemoval?.identity(document)) {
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
        env.signedInName = env.M.validateUsername(result.username) ? result.username : '';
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
          error.message + ' List search is unavailable; no complete results were loaded.'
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
          this.context?.username.toLowerCase() === env.signedInName.toLowerCase() &&
          this.activityMenu &&
          !document.querySelector('[data-rt-ui="own-list-switch"]')
        )
          this.clearActivityMenu();
        this.scan();
      });
  },

  showOwnListIdentityError(this: Discovery, message?) {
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
    state.nativeRemove?.removeEventListener('click', state.onNativeRemove);
    for (const [node, previous] of state.placeholders)
      if (node.getAttribute('placeholder') === state.placeholder) {
        if (previous == null) node.removeAttribute('placeholder');
        else node.setAttribute('placeholder', previous);
      }
    this.ownHeader = null;
  },

  syncOwnListHeader(this: Discovery) {
    const route = pageRoute(),
      routeKey = location.pathname + ':' + (new URLSearchParams(location.search).get('rt_list') || '');
    if (this.ownHeaderDismissed && this.ownHeaderDismissed !== routeKey) this.ownHeaderDismissed = '';
    if (!route?.list && !this.ownHeader && !this.ownHeaderObserver) return;
    const host = document.querySelector('reddit-search-large'),
      root = host?.shadowRoot || host;
    const field = root?.querySelector('faceplate-search-input[name="q"]'),
      form = root?.querySelector('form');
    let native = root?.querySelector(
      'rpl-input-chip.scoped-search-pill,rpl-input-chip[slot="chips"],#search-input-chip,#search-input-remove-filter'
    );
    native = native?.closest('rpl-input-chip') || native;
    let scope;
    try {
      scope = JSON.parse(host?.getAttribute('scope'));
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
          (park) => park.state.context?.list === this.ownHeader.list && park.feed.isConnected
        ));
    if (leaving) {
      if (!this.ownHeaderObserver) {
        this.ownHeaderObserver = new MutationObserver(() => this.syncOwnListHeader());
        this.ownHeaderObserver.observe(root, { childList: true, subtree: true });
        this.ownHeaderObserver.observe(host, { attributes: true, attributeFilter: ['scope'] });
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
        this.ownHeaderObserver.observe(host, { attributes: true, attributeFilter: ['scope'] });
      }
      return;
    }
    const input = (field?.shadowRoot || root)?.querySelector('input[name="q"],textarea[name="q"]');
    if (
      this.ownHeader?.native === native &&
      this.ownHeader.chip.isConnected &&
      this.ownHeader.input === input &&
      this.ownHeader.list === route.list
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
        (globalThis as any).RTFeedFilters?.parsedElement?.('rpl-input-chip', native.className) ||
        make('rpl-input-chip', native.className);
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
      const remove = (event?) => {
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
    chip.className = native.className;
    chip.setAttribute('slot', native.getAttribute('slot') || 'chips');
    for (const [key, value] of [
      ['appearance', 'bordered'],
      ['type', 'standalone'],
      ['selected', '']
    ])
      chip.setAttribute(key, native.getAttribute(key) ?? value);
    if (native.nextSibling !== chip) native.after(chip);
    const placeholders = [...new Set([field, input].filter(Boolean))].map((node) => [
      node,
      node.getAttribute('placeholder')
    ]);
    for (const [node] of placeholders) (node as any).setAttribute('placeholder', placeholder);
    this.ownHeader = {
      chip,
      native,
      host,
      field,
      form,
      input,
      list: route.list,
      placeholder,
      placeholders,
      scope: host.getAttribute('scope')
    };
    form?.addEventListener('submit', this.onOwnSubmit, true);
    this.ownHeaderObserver = new MutationObserver(() => this.syncOwnListHeader());
    this.ownHeaderObserver.observe(root, { childList: true, subtree: true });
    this.ownHeaderObserver.observe(host, { attributes: true, attributeFilter: ['scope'] });
    if (field?.shadowRoot)
      this.ownHeaderObserver.observe(field.shadowRoot, { childList: true, subtree: true });
    // Capture removal before Reddit hydrates/replaces its scope control.
    const nativeRemove = native.querySelector('button,[aria-label^="Remove"]') || native;
    this.ownHeader.nativeRemove = nativeRemove;
    this.ownHeader.onNativeRemove = () => {
      this.ownHeaderDismissed = routeKey;
      this.clearOwnListHeader();
    };
    nativeRemove.addEventListener('click', this.ownHeader.onNativeRemove, { once: true });
    this.fitHeaderChips();
  },

  // Put text into Reddit's header search (as if typed) and focus it; nothing is submitted.
  fillHeaderSearch(this: Discovery, text?) {
    const host = document.querySelector('reddit-search-large'),
      root = host?.shadowRoot || host,
      field = root?.querySelector('faceplate-search-input[name="q"]');
    const input = (field?.shadowRoot || root)?.querySelector('input[name="q"],textarea[name="q"]');
    if (!input) return false;
    (input as any).value = text;
    input.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    (input as any).focus({ preventScroll: true });
    (input as any).setSelectionRange?.(text.length, text.length);
    return true;
  },

  navigateProfileSearch(this: Discovery, route?, q?, withList = true) {
    const params = new URLSearchParams({ q });
    // Removing the list changes that scope only; native and extension filters are independent.
    if (route.view === 'search' && !route.section)
      for (const [name, value] of new URLSearchParams(location.search))
        if (/^(?:sort|t|include_over_18|restrict_sr|safe_search|rt_(?:date|type|sub|sort))$/.test(name))
          params.set(name, value);
    if (withList && route.list) params.set('rt_list', route.list);
    if (route.view === 'search' || route.list)
      params.set('type', ['posts', 'comments', 'media'].includes(route.type) ? route.type : 'posts');
    const href = '/user/' + encodeURIComponent(route.username) + '/search/?' + params;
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

  navigateBlockedProfile(this: Discovery, href?) {
    const next = new URL(href, location.href),
      route = pageRoute(next.pathname, next.search);
    if (
      !this.archiveNotice?.isConnected ||
      next.origin !== location.origin ||
      route?.username?.toLowerCase() !== this.context?.username.toLowerCase()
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

  submitBlockedSearch(this: Discovery, event?) {
    if (
      !this.blockedProfile ||
      !this.archiveNotice?.isConnected ||
      event.defaultPrevented ||
      (event.type === 'keydown' &&
        (event.key !== 'Enter' ||
          event.repeat ||
          event.isComposing ||
          event.keyCode === 229 ||
          event.altKey ||
          event.ctrlKey ||
          event.metaKey ||
          event.shiftKey))
    )
      return false;
    const path = event.composedPath(),
      host = path.find((node) => node.matches?.('reddit-search-large,reddit-search-small')),
      form = path.find((node) => node.matches?.('form'));
    if (!host || !form) return false;
    const root = host.shadowRoot || host;
    if (!root.querySelector('.scoped-search-pill,#search-input-chip,#search-input-remove-filter'))
      return false;
    const selector = 'input[name="q"],textarea[name="q"],input#search-input,textarea#search-input';
    const field = form.querySelector('faceplate-search-input'),
      input = event.type === 'keydown' ? path[0] : (field?.shadowRoot || form).querySelector(selector);
    if (!input?.matches?.(selector)) return false;
    let scope;
    try {
      scope = JSON.parse(host.getAttribute('scope'));
    } catch {
      return false;
    }
    const username = this.context.username.toLowerCase();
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
    this.navigateProfileSearch(this.context, q);
    return true;
  },

  submitOwnList(this: Discovery, event?) {
    if (this.orphaned() || event.defaultPrevented) return false;
    if (
      event.type === 'keydown' &&
      (event.key !== 'Enter' ||
        event.repeat ||
        event.isComposing ||
        event.keyCode === 229 ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey)
    )
      return false;
    this.syncOwnListHeader();
    const route = pageRoute(),
      filters =
        this.headerFilterRoot &&
        document.querySelector('reddit-search-large')?.shadowRoot?.querySelector('[data-rt-header-filter]')
          ? {
              host: document.querySelector('reddit-search-large'),
              form: this.headerFilterForm,
              input: null
            }
          : null,
      state = route?.list ? this.ownHeader : filters;
    if (!state || !(route?.list || route?.view === 'search')) return false;
    const path = event.composedPath();
    if (
      !(path.includes(state.host) || (event.type === 'submit' && path.includes(state.form))) ||
      (event.type === 'keydown' && !path[0]?.matches?.('input[name="q"],textarea[name="q"]'))
    )
      return false;
    const input =
        event.type === 'keydown'
          ? path[0]
          : state.input ||
            state.form?.querySelector('input[name="q"],textarea[name="q"]') ||
            state.form
              ?.querySelector('faceplate-search-input')
              ?.shadowRoot?.querySelector('input[name="q"],textarea[name="q"]'),
      q = String(input?.value || '').trim();
    if (q.length > 300 || /[\u0000-\u001f]/.test(q)) return false;
    event.preventDefault();
    event.stopImmediatePropagation();
    this.navigateProfileSearch(route, q);
    return true;
  }
};
