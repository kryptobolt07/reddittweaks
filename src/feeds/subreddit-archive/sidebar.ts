import { defaultAvatar } from './avatars';
import type { SubredditArchive } from './controller';
import { day, glyph, make } from './dom';
import { arcticLink } from './icons';
import { hold, unavailable } from './notice';

export const sidebarMethods = {
  // Reddit's community sidebar: one rounded column of sections (12px uppercase headers, 14px body) split by
  // rules. Only what the extension honestly knows: the community state, what the archive is, what has been
  // loaded so far (never presented as complete), the most frequent authors among loaded posts, Reddit's links.
  renderSidebar(this: SubredditArchive) {
    if (!this.sidebarEl) return;
    const content = make('div', 'right-sidebar-contents flex-auto'),
      panel = make('section', 'rt-sra-sidebar-panel rt-sra-sidebar');
    panel.setAttribute('aria-label', 'Archived community information');
    const community = make('div', 'rt-sra-sidebar-section');
    community.append(this.communityPanel(this.name, this.kind, { note: false }));
    const about = this.sidebarSection('About this archive', 'archive-about'),
      aboutText = make('p', 'rt-sra-sidebar-text');
    aboutText.append(
      document.createTextNode('These posts come from '),
      arcticLink('Arctic Shift'),
      document.createTextNode(
        ', an independent archive of public Reddit data. Reddit no longer shows this community, so nothing here is live.'
      )
    );
    if (this.sidebarThread) {
      const note = make(
        'p',
        'rt-sra-sidebar-text',
        'Archived thread from Arctic Shift · Coverage may be partial · Posting and voting are unavailable.'
      );
      note.dataset.rtUi = 'archive-thread-notice';
      about.append(note);
    }
    about.append(
      aboutText,
      make(
        'p',
        'rt-sra-sidebar-text',
        'Coverage may be partial: the archive may be missing posts, edits, scores and deletions. Voting, joining and posting are unavailable.'
      )
    );
    const coverage = (this.coverageEl = this.sidebarSection('Archive coverage', 'archive-coverage'));
    const posters = (this.postersEl = this.sidebarSection('Most active posters', 'archive-posters'));
    this.statsSignature = null;
    panel.append(community, make('hr', 'rt-sra-sidebar-rule'), about);
    // A thread page loads no feed: there is nothing to count, so those sections stay out.
    if (!this.sidebarThread)
      panel.append(make('hr', 'rt-sra-sidebar-rule'), coverage, make('hr', 'rt-sra-sidebar-rule'), posters);
    panel.append(make('hr', 'rt-sra-sidebar-rule'), this.legalLinks());
    content.append(panel);
    this.sidebarEl.replaceChildren(content);
    this.renderArchiveStats();
  },

  sidebarSection(this: SubredditArchive, title: string, ui: string) {
    const section = make('div', 'rt-sra-sidebar-section');
    section.dataset.rtUi = ui;
    section.append(
      make('h2', 'rt-sra-sidebar-heading text-12 font-semibold uppercase text-neutral-content-weak', title)
    );
    return section;
  },

  // Every loaded feed post (any sort or date window), each counted once.
  loadedPosts(this: SubredditArchive) {
    const posts = new Map();
    for (const state of this.states?.values() || [])
      if (state.scope === 'feed')
        for (const item of state.items)
          if (item?.kind !== 'comment' && Number.isFinite(item.created)) posts.set(item.fullname, item);
    return [...posts.values()];
  },

  renderArchiveStats(this: SubredditArchive) {
    const coverage = this.coverageEl,
      posters = this.postersEl;
    if (!coverage?.isConnected && !posters?.isConnected) return;
    const posts = this.loadedPosts(),
      state = this.states?.get(this.feedKey()) || null,
      loading = Boolean(state?.loading),
      failed = Boolean(state?.error);
    const authors = new Map();
    for (const post of posts) {
      const name = post.author;
      if (!globalThis.RTPostModel?.validateUsername?.(name) || /^automoderator$/i.test(name)) continue;
      const key = name.toLowerCase(),
        seen = authors.get(key);
      if (seen) seen.count++;
      else authors.set(key, { name, count: 1 });
    }
    const top = [...authors.values()]
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
      .slice(0, 5);
    let oldest = Infinity,
      newest = -Infinity;
    for (const post of posts) {
      if (post.created < oldest) oldest = post.created;
      if (post.created > newest) newest = post.created;
    }
    const signature = JSON.stringify([posts.length, oldest, newest, loading, failed, top]);
    if (signature === this.statsSignature) return;
    this.statsSignature = signature;
    const heading = (section: HTMLElement) => section.querySelector('.rt-sra-sidebar-heading');
    coverage!.replaceChildren(heading(coverage!)!);
    if (!posts.length)
      coverage!.append(
        make(
          'p',
          'rt-sra-sidebar-text',
          loading
            ? 'Loading archived posts…'
            : failed
              ? 'No archived posts loaded. The archive could not be reached.'
              : 'No archived posts loaded yet.'
        )
      );
    else {
      const stats = make('dl', 'rt-sra-sidebar-stats'),
        stat = (value: number | string, label: string) => {
          const item = make('div', 'rt-sra-sidebar-stat');
          item.append(make('dd', '', value), make('dt', '', label));
          stats.append(item);
        };
      stat(new Intl.NumberFormat().format(posts.length), posts.length === 1 ? 'Post loaded' : 'Posts loaded');
      stat(
        String(new Date(oldest * 1000).getFullYear()) +
          (new Date(newest * 1000).getFullYear() !== new Date(oldest * 1000).getFullYear()
            ? '–' + new Date(newest * 1000).getFullYear()
            : ''),
        'Years spanned'
      );
      coverage!.append(stats);
      const range = make('p', 'rt-sra-sidebar-fact');
      range.dataset.rtUi = 'archive-coverage-range';
      range.append(
        glyph('calendar'),
        make('span', '', oldest === newest ? day(oldest) : day(oldest) + ' – ' + day(newest))
      );
      coverage!.append(range);
      coverage!.append(
        make(
          'p',
          'rt-sra-sidebar-note',
          'Among loaded posts only. ' +
            (loading ? 'Loading more… ' : state?.hasMore ? 'More load as you scroll. ' : '') +
            'The archive may not hold every post.'
        )
      );
    }
    posters!.replaceChildren(heading(posters!)!);
    if (!top.length) {
      posters!.append(
        make(
          'p',
          'rt-sra-sidebar-text',
          posts.length ? 'No named authors among loaded posts.' : 'Appears once posts load.'
        )
      );
    } else {
      const list = make('ul', 'rt-sra-posters');
      for (const author of top) {
        const li = make('li'),
          link = make('a', 'rt-sra-poster');
        link.href = '/user/' + encodeURIComponent(author.name) + '/';
        const text = make('span', 'rt-sra-poster-text');
        text.append(
          make('span', 'rt-sra-poster-name', 'u/' + author.name),
          make('span', 'rt-sra-poster-count', author.count + (author.count === 1 ? ' post' : ' posts'))
        );
        link.append(defaultAvatar(author.name, 32, ''), text);
        li.append(link);
        list.append(li);
      }
      posters!.append(list, make('p', 'rt-sra-sidebar-note', 'Counted among loaded posts only.'));
    }
    if (this.mobileAboutEl) {
      const panel = this.sidebarEl?.querySelector('.rt-sra-sidebar-panel');
      if (panel) this.mobileAboutEl.replaceChildren(panel.cloneNode(true));
    }
  },

  // Reddit's own sidebar footer links.
  legalLinks(this: SubredditArchive) {
    const footer = make('div', 'rt-sra-sidebar-section rt-sra-legal');
    footer.dataset.rtUi = 'archive-legal';
    const links = make('div', 'rt-sra-legal-links');
    for (const [label, href] of [
      ['Reddit Rules', 'https://www.redditinc.com/policies/content-policy'],
      ['Privacy Policy', 'https://www.reddit.com/policies/privacy-policy'],
      ['User Agreement', 'https://www.redditinc.com/policies/user-agreement'],
      ['Accessibility', 'https://support.reddithelp.com/hc/sections/38303584022676-Accessibility']
    ]) {
      const a = make('a', '', label);
      a.href = href;
      a.target = '_blank';
      a.rel = 'noopener';
      links.append(a);
    }
    footer.append(
      links,
      make('p', 'rt-sra-legal-copy', 'Reddit, Inc. © ' + new Date().getFullYear() + '. All rights reserved.')
    );
    return footer;
  }
};
