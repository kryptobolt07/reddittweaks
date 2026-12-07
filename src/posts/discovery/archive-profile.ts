import type { Discovery } from './controller';
import { env } from './env';
import { button, link, make, navClass, navSkeleton } from './dom-helpers';
import { accountStateLine, defaultAvatar, redditIcon, unavailableAvatar } from './icons';
import { styleProfileTab } from './profile-tabs';
import type { BlockedProfileMeta, ProfileRoute } from './types';

type H = HTMLElement;

export const archiveProfileMethods = {
  mountArchiveProfile(
    this: Discovery,
    context: ProfileRoute,
    notice: HTMLElement,
    anchor: HTMLElement | Comment = notice,
    state = 'deleted',
    profileMeta: BlockedProfileMeta | null = null
  ) {
    this.accountState = state === 'unverified' ? '' : state;
    this.blockedProfile = state === 'blocked';
    this.archiveOnly = !this.blockedProfile;
    this.archiveNotice = notice;
    this.archiveNoticeAnchor = anchor;
    const layout = (this.archiveShell = make('div', 'grid-container theme-rpl grid ' + navClass()));
    layout.dataset.rtUi = 'archive-profile';
    layout.dataset.rtUsername = context.username;
    layout.dataset.rtAccountState = state;
    layout.dir = 'ltr';
    const subgrid = make(
      'div',
      'subgrid-container m:col-start-2 box-border flex flex-col order-2 w-full m:w-[1120px] xs:px-md m:px-lg mx-auto min-h-[calc(100dvh_-_var(--shreddit-header-height))] justify-stretch'
    );
    subgrid.id = 'subgrid-container';
    const columns = make(
      'div',
      'main-container gap-lg w-full flex-1 grid place-content-between grid-cols-[minmax(0,1fr)] fixed-sidebar xs:[&.fixed-sidebar]:grid-cols-[minmax(0,756px)_minmax(0,316px)] xs:[&.flex-sidebar]:grid-cols-[minmax(0,756px)_auto]'
    );
    const shell = (this.archiveMain = make('main', 'main w-full min-w-0'));
    shell.id = 'main-content';
    const displayName =
      this.blockedProfile && profileMeta?.displayName ? profileMeta.displayName : context.username;
    const header = make('div', 'rt-profile-header px-md relative pt-md flex pb-md items-center'),
      copy = make('div', 'w-full min-w-0'),
      title = make('h1', 'text-24 font-bold m-0 break-words', displayName),
      name = make('p', 'm-0 text-14 text-neutral-content-weak font-semibold', 'u/' + context.username);
    title.dataset.testid = 'profile-display-name';
    name.dataset.testid = 'profile-prefixed-name';
    copy.append(title, name, accountStateLine(state, notice));
    this.avatarSlot = make(
      'div',
      'rt-profile-avatar flex items-center justify-center shrink-0 w-[74px] min-h-4xl overflow-hidden pe-md relative'
    );
    this.avatarPlaceholder = make(
      'span',
      'flex items-center justify-center text-neutral-content-weak w-4xl h-4xl'
    );
    this.avatarPlaceholder.setAttribute('role', 'img');
    let profileIcon;
    if (this.blockedProfile) {
      this.avatarPlaceholder.setAttribute('aria-label', context.username + ' profile picture');
      const avatarSrc = env.M.avatarUrl(profileMeta?.avatar || '');
      if (avatarSrc) {
        profileIcon = make('img', 'rounded-full w-full h-full object-cover rt-avatar-img');
        profileIcon.src = avatarSrc;
        profileIcon.width = profileIcon.height = 64;
        profileIcon.alt = '';
        profileIcon.decoding = 'async';
        profileIcon.referrerPolicy = 'no-referrer';
      } else profileIcon = defaultAvatar(context.username, 64);
    } else {
      this.avatarPlaceholder.setAttribute(
        'aria-label',
        (state === 'banned' ? 'Banned or suspended' : 'Deleted') + ' account · Profile picture unavailable'
      );
      profileIcon = unavailableAvatar(state, 64, notice);
      if (state === 'unverified') {
        profileIcon = defaultAvatar(context.username, 64);
        this.avatarPlaceholder.setAttribute('aria-label', context.username + ' profile picture');
      }
    }
    profileIcon.id = 'profile-icon';
    profileIcon.dataset.testid = 'profile-icon';
    this.avatarPlaceholder.append(profileIcon);
    this.avatarSlot.append(this.avatarPlaceholder);
    header.append(this.avatarSlot, copy);
    const mobileAbout = this.buildMobileAbout(context, state, profileMeta);
    const tabsContainer = make('div', 'rt-profile-tabs mx-2xs my-md'),
      tabs = make('faceplate-tabgroup', 'nd:flex nd:gap-xs nd:w-fit');
    tabs.id = 'profile-feed-tabgroup';
    tabs.setAttribute('slot', 'tabs');
    tabs.setAttribute('for', 'profile-feed-tabs');
    const views =
        context.view === 'search'
          ? [
              ['posts', 'Posts', ''],
              ['comments', 'Comments', ''],
              ['media', 'Media', '']
            ]
          : [
              ['overview', 'Overview', ''],
              ['posts', 'Posts', 'submitted/'],
              ['comments', 'Comments', 'comments/']
            ],
      index =
        views.findIndex(([view]) => view === (context.view === 'search' ? context.type : context.view)) + 1;
    if (context.view === 'search') tabs.id = 'search-results-page-tabgroup';
    tabs.setAttribute('pageindex', String(index));
    for (const [i, [view, label, suffix]] of views.entries()) {
      const searchParams = new URLSearchParams(location.search);
      searchParams.set('type', view);
      const tab = link(
          '',
          context.view === 'search'
            ? '/user/' + context.username + '/search/?' + searchParams
            : '/user/' + context.username + '/' + suffix
        ),
        selected = view === (context.view === 'search' ? context.type : context.view);
      if (this.blockedProfile)
        tab.addEventListener('click', (event) => {
          if (
            event.defaultPrevented ||
            event.button !== 0 ||
            event.metaKey ||
            event.ctrlKey ||
            event.shiftKey ||
            event.altKey ||
            this.context !== context ||
            !this.archiveNotice?.isConnected
          )
            return;
          const focused = document.activeElement === tab;
          if (!selected && !this.navigateBlockedProfile(tab.href)) return;
          event.preventDefault();
          if (focused) this.archiveMain?.querySelector<H>('#' + tab.id)?.focus({ preventScroll: true });
        });
      tab.className =
        'button-medium px-[calc(var(--rem12)-var(--button-border-width,0px))] button-plain items-center justify-center button inline-flex';
      tab.setAttribute('rpl', '');
      tab.setAttribute('slot', 'page-' + (i + 1));
      tab.id = context.view === 'search' ? 'search-results-page-tab-' + view : 'profile-tab-' + view + '_tab';
      const content = make('span', 'flex items-center justify-center'),
        text = make('span', 'flex items-center gap-xs', label);
      content.append(text);
      tab.append(content);
      styleProfileTab(tab, selected);
      tabs.append(tab);
    }
    for (const direction of ['back', 'forward']) {
      const control = make(
        'button',
        '!px-sm button-small px-[calc(var(--rem10)-var(--button-border-width,0px))] button-plain icon items-center justify-center button inline-flex'
      );
      control.type = 'button';
      control.slot = direction + '-button';
      control.tabIndex = -1;
      const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      for (const [key, value] of Object.entries({
        rpl: '',
        class: 'rpl-rtl-icon',
        fill: 'currentColor',
        height: '16',
        width: '16',
        viewBox: '0 0 20 20',
        'icon-name': direction === 'back' ? 'caret-left' : 'caret-right'
      }))
        icon.setAttribute(key, value);
      const path = document.createElementNS(icon.namespaceURI, 'path');
      path.setAttribute(
        'd',
        direction === 'back'
          ? 'M6.3 10c0-.23.088-.46.264-.636l4.6-4.6a.9.9 0 111.273 1.272L8.474 10l3.963 3.964a.9.9 0 01-1.273 1.272l-4.6-4.6A.897.897 0 016.3 10Z'
          : 'M13.7 10c0 .23-.088.46-.264.636l-4.6 4.6a.9.9 0 11-1.273-1.272L11.526 10 7.563 6.036a.9.9 0 011.273-1.272l4.6 4.6A.897.897 0 0113.7 10Z'
      );
      icon.append(path);
      control.append(icon, make('faceplate-screen-reader-content', '', direction));
      tabs.append(control);
    }
    // The native tab group owns selection/keyboard styling. It can navigate
    // through Reddit's SPA router; archive authorization accepts these scopes.
    const panel = make('faceplate-tabpanel');
    panel.id = 'profile-feed-tabs';
    panel.setAttribute('pages', '3');
    panel.setAttribute('pageindex', String(index));
    tabsContainer.append(tabs, panel);
    const feed = make('shreddit-feed', 'nd:visible');
    feed.dataset.rtArchiveFeed = 'true';
    this.archiveEmpty = make(
      'p',
      'rt-archive-empty text-14 text-neutral-content-weak',
      this.blockedProfile || this.settings.archiveDiscovery
        ? ''
        : 'Enable “Use the archive” in Reddit Tweaks to look up this username.'
    );
    this.archiveEmpty.hidden = this.blockedProfile || this.settings.archiveDiscovery;
    shell.append(header, mobileAbout, tabsContainer);
    if (this.blockedProfile && context.view !== 'search') {
      const divider = make('hr', 'border-0 border-b-sm border-solid border-b-neutral-border-weak');
      divider.dataset.rtUi = 'profile-feed-rule';
      shell.append(divider);
    }
    if (this.blockedProfile) {
      const region = make('div', 'rt-blocked-profile-activity'),
        activity = make('div');
      activity.dataset.rtProfileActivity = '';
      activity.append(this.archiveEmpty, feed);
      region.append(activity);
      shell.append(region);
    } else shell.append(this.archiveEmpty, feed);
    columns.append(shell, this.archiveSidebar(context, state, profileMeta));
    subgrid.append(columns);
    layout.append(subgrid, this.navigationTarget());
    anchor.before(layout);
    notice.setAttribute('data-rt-archive-notice', 'true');
    return shell;
  },

  buildMobileAbout(
    this: Discovery,
    context: ProfileRoute,
    state = 'deleted',
    profileMeta: BlockedProfileMeta | null = null
  ) {
    // Reddit's own phone About row (measured on a native profile): a 16px-rounded weak box holding a details whose
    // summary is an rpl list row, "About" in the weak text colour and a 20px caret at the far end.
    const wrap = make('div', 'rt-mobile-about my-xs'),
      box = make('div', 'rounded-4 bg-neutral-background-weak py-xs');
    const details = make('details', 'p-0 m-0 bg-transparent border-none rounded-none');
    details.dataset.rtUi = 'mobile-about';
    const bodyId = 'rt-profile-about-' + crypto.randomUUID();
    const summary = make('summary', 'font-normal'),
      item = make('li', 'relative list-none mt-0'),
      row = make(
        'div',
        'flex justify-between relative px-md gap-xs text-secondary-plain hover:text-secondary-plain-hover hover:bg-neutral-background-hover hover:no-underline cursor-pointer py-2xs -outline-offset-1'
      );
    summary.setAttribute('aria-controls', bodyId);
    item.setAttribute('role', 'presentation');
    row.tabIndex = -1;
    row.style.paddingInlineEnd = '16px';
    const text = make('span', 'flex items-center gap-xs min-w-0 shrink'),
      label = make('span', 'flex flex-col justify-center min-w-0 shrink py-[0.375rem]');
    label.append(make('span', 'text-body-2 text-neutral-content-weak', 'About'));
    text.append(label);
    const end = make('span', 'flex items-center shrink-0'),
      caret = make('span', 'rt-mobile-about-caret flex items-center justify-center h-lg');
    caret.append(redditIcon('caret', 20));
    end.append(caret);
    row.append(text, end);
    item.append(row);
    summary.append(item);
    const body = make('div', 'rt-mobile-about-body');
    body.id = bodyId;
    if (state === 'blocked' && profileMeta) {
      if (profileMeta.bio) body.append(make('p', 'm-0 text-12 text-neutral-content', profileMeta.bio));
      const metaDl = make('dl', 'rt-mobile-about-stats');
      for (const [label, val] of [
        ['Post karma', profileMeta.postKarma != null ? profileMeta.postKarma.toLocaleString('en-US') : '—'],
        [
          'Comment karma',
          profileMeta.commentKarma != null ? profileMeta.commentKarma.toLocaleString('en-US') : '—'
        ],
        ...(profileMeta.cakeDay ? [['Cake day', profileMeta.cakeDay]] : [])
      ]) {
        const cell = make('div');
        cell.append(make('dd', '', String(val)), make('dt', '', label));
        metaDl.append(cell);
      }
      body.append(metaDl);
    }
    const stats = make('dl', 'rt-mobile-about-stats');
    this.mobileArchiveStats = {};
    for (const [key, label] of [
      ['posts', 'Posts loaded'],
      ['comments', 'Comments loaded'],
      ['oldest', 'Oldest loaded'],
      ['newest', 'Newest loaded']
    ]) {
      const item = make('div'),
        value = make('dd', '', key === 'posts' || key === 'comments' ? '0' : '—');
      item.append(value, make('dt', '', label));
      stats.append(item);
      this.mobileArchiveStats[key] = value;
    }
    body.append(
      stats,
      make(
        'p',
        'm-0 mt-xs text-12 text-neutral-content-weak',
        state === 'blocked'
          ? 'Public signed-out activity. Counts and dates describe loaded records.'
          : 'Partial archive coverage. Counts and dates describe loaded records, not the complete account history.'
      )
    );
    details.append(summary, body);
    box.append(details);
    wrap.append(box);
    return wrap;
  },

  navigationTarget(this: Discovery) {
    if (this.profileNavigation) return this.profileNavigation;
    const target = (this.profileNavigation = make('div', 'contents'));
    target.id = 'rt-nav-' + crypto.randomUUID();
    target.dataset.rtUi = 'profile-navigation';
    target.dataset.state = 'idle';
    const reserve = make('div', 'left-sidebar theme-rpl order-first hidden m:block');
    reserve.setAttribute('aria-hidden', 'true');
    reserve.append(navSkeleton());
    target.append(reserve);
    return target;
  },

  navigationFallback(this: Discovery, target: HTMLElement) {
    const left = make(
      'flex-left-nav-container',
      'left-sidebar theme-rpl isolate order-first hidden m:block border-0 border-solid s:border-e-sm border-e-neutral-border'
    );
    left.id = 'left-sidebar-container';
    left.setAttribute('expanded', '1');
    left.setAttribute('parent-grid-selector', '.grid-container');
    const content = make(
        'reddit-sidebar-nav',
        'nd:visible block w-full h-screen-without-header styled-scrollbars overflow-y-scroll overflow-x-hidden bg-neutral-background box-border px-md overscroll-contain'
      ),
      nav = make(
        'nav',
        'z-2 box-border flex flex-col mt-0 mb-0 pt-md shrink-0 s:shrink w-full min-h-screen-without-header select-none'
      );
    nav.setAttribute('aria-label', 'Primary');
    const top = make('left-nav-top-section', 'block');
    for (const flag of ['home', 'popular', 'news', 'explore', 'is-desktop']) top.setAttribute(flag, '');
    top.setAttribute('selectedpagetype', 'unknown');
    // Native components replace these ordinary links once their modules load.
    // Navigation remains usable if the native shell request fails.
    for (const [name, path] of [
      ['Home', '/?feed=home'],
      ['Popular', '/r/popular/'],
      ['News', '/news/'],
      ['Explore', '/explore/']
    ])
      top.append(
        link(
          name,
          path,
          'flex items-center px-md py-sm text-secondary-plain hover:bg-neutral-background-hover hover:no-underline s:rounded-2'
        )
      );
    nav.append(top);
    content.append(nav);
    left.append(content);
    target.replaceChildren(left);
  },

  loadNavigation(this: Discovery) {
    const target = this.profileNavigation;
    if (!target || ['ready', 'loading', 'failed'].includes(target.dataset.state!)) return;
    const generation = this.generation;
    target.dataset.state = 'loading';
    this.request({
      action: 'render-navigation',
      username: this.context!.username,
      target: target.id,
      navigationLease: this.navigationLease
    })
      .then((result) => {
        if (generation === this.generation) {
          if (!result?.rendered) throw Error('Native navigation is unavailable.');
          target.dataset.state = 'ready';
        }
      })
      .catch(() => {
        if (generation !== this.generation) return;
        target.dataset.state = 'failed';
        this.navigationFallback(target);
        const retry = button('Retry navigation', () => {
          target.dataset.state = 'idle';
          this.loadNavigation();
        });
        retry.className = 'button button-small button-plain px-md';
        target.querySelector('nav')!.append(retry);
      });
  },

  archiveSidebar(
    this: Discovery,
    context: ProfileRoute,
    state = 'deleted',
    profileMeta: BlockedProfileMeta | null = null
  ) {
    const sidebar = make(
      'aside',
      'right-sidebar mt-md min-w-0 w-[316px] max-w-[316px] hidden xs:block styled-scrollbars xs:sticky xs:top-[56px] xs:max-h-screen-without-header xs:overflow-y-auto xs:overflow-x-hidden'
    );
    sidebar.id = 'right-sidebar-container';
    const content = make('div', 'right-sidebar-contents flex-auto');
    content.id = 'right-sidebar-contents';
    const panel = make('section', 'bg-neutral-background-weak rounded-4');
    panel.setAttribute(
      'aria-label',
      state === 'blocked' ? 'Public profile information' : 'Archived profile information'
    );
    const padding = make('div', 'p-md');
    padding.append(
      make(
        'h2',
        'inline-flex items-center m-0 text-headline text-neutral-content-strong font-bold truncate',
        state === 'blocked' && profileMeta?.displayName ? profileMeta.displayName : context.username
      ),
      make(
        'p',
        'text-12 text-neutral-content-weak',
        state === 'blocked' ? 'Public signed-out activity' : 'Archived public activity'
      )
    );
    if (state === 'blocked' && profileMeta) {
      if (profileMeta.bio)
        padding.append(make('p', 'text-12 text-neutral-content mt-xs mb-0', profileMeta.bio));
      if (profileMeta.postKarma != null || profileMeta.commentKarma != null || profileMeta.cakeDay) {
        const kStats = make('dl', 'grid grid-cols-2 gap-md mt-md');
        for (const [label, val] of [
          ['Post karma', profileMeta.postKarma != null ? profileMeta.postKarma.toLocaleString('en-US') : '—'],
          [
            'Comment karma',
            profileMeta.commentKarma != null ? profileMeta.commentKarma.toLocaleString('en-US') : '—'
          ],
          ...(profileMeta.cakeDay ? [['Cake day', profileMeta.cakeDay]] : [])
        ]) {
          const item = make('div');
          item.append(
            make('dd', 'm-0 text-14 font-semibold text-neutral-content-strong', String(val)),
            make('dt', 'text-12 text-neutral-content-weak', label)
          );
          kStats.append(item);
        }
        padding.append(kStats);
      }
    }
    const stats = make('dl', 'grid grid-cols-2 gap-md mt-md');
    this.archiveStats = {};
    for (const [key, label] of [
      ['posts', 'Posts loaded'],
      ['comments', 'Comments loaded'],
      ['oldest', 'Oldest loaded'],
      ['newest', 'Newest loaded']
    ]) {
      const item = make('div'),
        value = make(
          'dd',
          'm-0 text-14 font-semibold text-neutral-content-strong',
          key === 'posts' || key === 'comments' ? '0' : '—'
        );
      item.append(value, make('dt', 'text-12 text-neutral-content-weak', label));
      stats.append(item);
      this.archiveStats[key] = value;
    }
    padding.append(
      stats,
      make(
        'p',
        'text-12 text-neutral-content-weak',
        state === 'blocked'
          ? 'Public signed-out activity. Counts and dates describe loaded records.'
          : 'Partial archive coverage. Counts and dates describe loaded records, not the complete account history.'
      ),
      ...(state === 'blocked' && !this.settings.archiveDiscovery
        ? []
        : [link('Arctic Shift', 'https://arctic-shift.photon-reddit.com/', 'text-12 hover:underline')])
    );
    panel.append(padding);
    content.append(panel);
    sidebar.append(content);
    return sidebar;
  }
};
