import type { VisualSearchController } from './controller';
import type { ParsedVisualUrl, VisualState } from './types';
import { MEDIA_LABELS, TIME_LABELS } from './constants';
import { env } from './env';
import { icon, lensIcon, make, nsfwIcon, urlKey } from './helpers';

export const hostViewMethods = {
  // ---- Rendering (Pure DOM APIs only — zero innerHTML) -------------------------------------------------------
  buildHost(this: VisualSearchController) {
    const host = make('section', 'rt-vs-root');
    host.dataset.rtUi = 'visual-search';
    host.setAttribute('aria-label', 'Visual search results');
    host.addEventListener('dragover', (e) => {
      if (![...(e.dataTransfer?.types || [])].includes('Files')) return;
      e.preventDefault();
      host.dataset.dragging = 'true';
    });
    host.addEventListener('dragleave', () => {
      delete host.dataset.dragging;
    });
    host.addEventListener('drop', (e) => {
      delete host.dataset.dragging;
      const file = [...(e.dataTransfer?.files || [])].find((f) => f.type?.startsWith('image/'));
      if (!file) return;
      e.preventDefault();
      this.uploadAndSearch(file);
    });
    return host;
  },

  renderHost(this: VisualSearchController) {
    const host = this.host;
    const st = this.state;
    if (!host || !st) return;
    this.masonry.disconnect();
    this.watchPreviewCandidates(null);
    const parsed = st.parsed;
    const parts = [];

    // 1. Controls bar
    parts.push(this.buildControls(parsed));

    // 2. Scope / seed / stripped-operators banner
    const banner = this.buildBanner(parsed, st);
    if (banner) parts.push(banner);

    // 3. Related searches chips
    if (st.related?.length && st.status !== 'permission-required') {
      const row = make('div', 'rt-vs-related');
      row.setAttribute('aria-label', 'Related visual searches');
      row.append(make('span', 'rt-vs-related-label', 'Related:'));
      for (const item of st.related) {
        const pill = make('button', 'rt-vs-related-pill', item.label);
        pill.type = 'button';
        pill.addEventListener('click', () => {
          const dest = env.Model.buildVisualUrl(location.href, {
            basePath: '/search/',
            q: item.label,
            filters: parsed.filters,
            cleanNav: true
          });
          if (urlKey(dest.href) === urlKey(location.href)) return;
          this.savePark();
          this.startProgress();
          const dp = env.Model.parseVisualUrl(dest.href);
          if (dp?.spec) {
            this.send({
              action: 'query',
              kind: dp.spec.kind,
              target: dp.spec.target,
              slug: dp.spec.slug,
              filters: dp.spec.filters,
              page: 1
            }).catch(() => {});
          }
          this.navigateUrl(dest.href);
        });
        row.append(pill);
      }
      parts.push(row);
    }

    // 4. Body state
    this.moreIO?.disconnect();
    if (['hashing', 'uploading', 'embedding', 'fetching'].includes(st.status)) {
      if (st.uploadStatusText) {
        const status = make('div', 'rt-community-state');
        const head = make('div', 'rt-community-state-head');
        const spin = make('span', 'rt-community-spinner');
        spin.append(icon('camera', 18));
        head.append(spin, make('span', 'rt-community-state-title', st.uploadStatusText));
        status.append(head);
        if (st.status === 'embedding') {
          const actions = make('div', 'rt-community-state-actions');
          const cancelBtn = make('button', 'rt-community-action', 'Cancel');
          cancelBtn.type = 'button';
          cancelBtn.addEventListener('click', () => {
            this.stopPolling();
            this.gen++;
            const popular = env.Model.buildVisualUrl(location.href, {
              q: this.currentQuery(),
              popular: true,
              filters: parsed.filters
            });
            this.replaceVisualUrl(popular);
          });
          actions.append(cancelBtn);
          status.append(actions);
        }
        parts.push(status);
      }
      parts.push(this.buildSkeletonGrid());
    } else if (st.status === 'not-indexed') {
      parts.push(this.buildNotIndexedCard(parsed, st));
    } else if (st.status === 'permission-required' || st.status === 'error') {
      parts.push(this.buildErrorCard(st));
    } else if (st.status === 'empty') {
      parts.push(this.buildEmptyCard(parsed));
    } else if (st.status === 'ready') {
      parts.push(this.masonry.build(st.items, st));
      const foot = this.buildLimitFooter(parsed, st);
      st.footEl = foot;
      parts.push(foot);
    }

    host.replaceChildren(...parts);
    if (this.hoveredPreview && !this.hoveredPreview.media.isConnected) this.stopVideoPreview();
    if (st.status === 'ready') {
      this.observeMoreSentinel();
      this.settlePreviews();
    }
  },

  hasHeaderLens(this: VisualSearchController) {
    const lens = '[data-rt-ui="visual-search-trigger"]';
    if (document.querySelector(lens)) return true;
    return [...document.querySelectorAll('reddit-search-large, reddit-search-small')].some((host) =>
      host.shadowRoot?.querySelector?.(lens)
    );
  },

  buildControls(this: VisualSearchController, parsed: ParsedVisualUrl) {
    const bar = make('div', 'rt-vs-controls');
    bar.dataset.rtUi = 'visual-controls';

    const uploadBtn = make('button', 'rt-search-inline-filter');
    uploadBtn.type = 'button';
    uploadBtn.dataset.rtVisualControl = 'upload';
    uploadBtn.classList.add('rt-vs-lens-btn');
    uploadBtn.setAttribute('aria-haspopup', 'dialog');
    const lensLabel = parsed.kind === 'upload' ? 'Change image' : 'Search with an image';
    uploadBtn.title = lensLabel;
    uploadBtn.setAttribute('aria-label', lensLabel);
    uploadBtn.append(lensIcon(18));
    uploadBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.openUploadUi(uploadBtn);
    });
    // The lens in Reddit's search bar opens the same image search: only when it is missing does the row get one.
    if (!this.hasHeaderLens()) bar.append(uploadBtn);

    const supportsFilter = parsed.kind !== 'view' && parsed.kind !== 'post';
    if (supportsFilter) {
      const mediaText = MEDIA_LABELS.find(([v]) => v === parsed.filters.mediaType)?.[1] || 'All media';
      const mediaBtn = make('button', 'rt-search-inline-filter');
      mediaBtn.type = 'button';
      mediaBtn.dataset.rtVisualControl = 'media';
      mediaBtn.dataset.active = String(Boolean(parsed.filters.mediaType));
      mediaBtn.setAttribute('aria-haspopup', 'true');
      mediaBtn.setAttribute('aria-expanded', 'false');
      mediaBtn.append(
        make('span', '', parsed.filters.mediaType ? mediaText : 'Media type'),
        icon('caret', 14)
      );
      mediaBtn.addEventListener('click', () =>
        this.openChoiceMenu(
          mediaBtn,
          'media',
          'Media type',
          MEDIA_LABELS,
          parsed.filters.mediaType,
          (value) => {
            this.applyFilterPatch({ mediaType: value });
          }
        )
      );

      const timeText = TIME_LABELS.find(([v]) => v === parsed.filters.time)?.[1] || 'All time';
      const timeBtn = make('button', 'rt-search-inline-filter');
      timeBtn.type = 'button';
      timeBtn.dataset.rtVisualControl = 'time';
      timeBtn.dataset.active = String(Boolean(parsed.filters.time));
      timeBtn.setAttribute('aria-haspopup', 'true');
      timeBtn.setAttribute('aria-expanded', 'false');
      timeBtn.append(make('span', '', parsed.filters.time ? timeText : 'Time'), icon('caret', 14));
      timeBtn.addEventListener('click', () =>
        this.openChoiceMenu(timeBtn, 'time', 'Time', TIME_LABELS, parsed.filters.time, (value) => {
          this.applyFilterPatch({ time: value });
        })
      );

      const nsfwBtn = make('button', 'rt-search-inline-filter rt-vs-filter-nsfw');
      nsfwBtn.type = 'button';
      nsfwBtn.dataset.rtVisualControl = 'nsfw';
      nsfwBtn.setAttribute('aria-pressed', String(parsed.filters.nsfw));
      nsfwBtn.title = 'Include NSFW visual results (uses a separate infini.wtf index)';
      nsfwBtn.append(nsfwIcon(14), make('span', 'rt-community-nsfw-tag', 'NSFW'));
      nsfwBtn.addEventListener('click', () => {
        const nextNsfw = !parsed.filters.nsfw;
        if (!nextNsfw) {
          this.send({ action: 'clear-cache', nsfwOnly: true }).catch(() => {});
        }
        this.applyFilterPatch({ nsfw: nextNsfw });
      });

      bar.append(mediaBtn, timeBtn, nsfwBtn);

      if (parsed.filters.mediaType || parsed.filters.time || parsed.filters.nsfw) {
        const clearBtn = make('button', 'rt-search-inline-filter rt-vs-clear-btn');
        clearBtn.type = 'button';
        clearBtn.dataset.rtVisualControl = 'clear';
        clearBtn.append(make('span', '', 'Clear'));
        clearBtn.addEventListener('click', () => {
          if (parsed.filters.nsfw) this.send({ action: 'clear-cache', nsfwOnly: true }).catch(() => {});
          this.applyFilterPatch({ mediaType: '', time: '', nsfw: false });
        });
        bar.append(clearBtn);
      }
    } else if (parsed.kind === 'view') {
      const noteBtn = make('button', 'rt-search-inline-filter');
      noteBtn.type = 'button';
      noteBtn.title =
        'infini.wtf similarity views cannot be filtered; switch to popular or image search to filter.';
      noteBtn.append(make('span', '', 'Browse popular (filterable)'));
      noteBtn.addEventListener('click', () => {
        const dest = env.Model.buildVisualUrl(location.href, {
          basePath: '/search/',
          q: this.currentQuery(),
          popular: true,
          filters: parsed.filters
        });
        this.pushVisualUrl(dest);
      });
      bar.append(noteBtn);
    }

    return bar;
  },

  buildBanner(this: VisualSearchController, parsed: ParsedVisualUrl, st: VisualState) {
    // Show context banner for upload searches, similar-post searches, scoped notices, or stripped operators.
    if (parsed.kind === 'upload') {
      const banner = make('div', 'rt-vs-banner');
      const lead = make('div', 'rt-vs-banner-lead');
      if (st.uploadPreviewUrl) {
        const img = make('img', 'rt-vs-seed-thumb');
        img.src = st.uploadPreviewUrl;
        img.alt = 'Your image';
        lead.append(img);
      }
      const copy = make('div', 'rt-vs-banner-copy');
      copy.append(
        make('span', 'rt-vs-banner-title', 'Your image'),
        make('span', 'rt-vs-banner-sub', 'Posts with images and videos that look like it')
      );
      lead.append(copy);
      const actions = make('div', 'rt-vs-banner-actions');
      const remove = make('button', 'rt-community-action', 'Remove image');
      remove.type = 'button';
      remove.addEventListener('click', () => {
        // Back to the words searched for, or to popular posts when there were none.
        const q = this.currentQuery();
        const dest = env.Model.buildVisualUrl(
          location.href,
          q
            ? { basePath: '/search/', q, filters: parsed.filters }
            : { basePath: '/search/', q: '', popular: true, filters: parsed.filters }
        );
        this.pushVisualUrl(dest);
      });
      actions.append(remove);
      banner.append(lead, actions);
      const sites = this.buildSitesRow(parsed, st);
      if (sites) banner.append(sites);
      return banner;
    }

    if (parsed.kind === 'view' || parsed.kind === 'post') {
      const banner = make('div', 'rt-vs-banner');
      const lead = make('div', 'rt-vs-banner-lead');
      if (st.postSeed?.fallbackImageUrl) {
        const img = make('img', 'rt-vs-seed-thumb');
        img.src = st.postSeed.fallbackImageUrl;
        img.alt = '';
        img.referrerPolicy = 'no-referrer';
        lead.append(img);
      }
      const copy = make('div', 'rt-vs-banner-copy');
      const heading = st.postSeed?.title
        ? 'Visually similar to “' + st.postSeed.title + '”'
        : parsed.postSeed
          ? 'Visually similar to r/' + parsed.postSeed.subreddit + ' post'
          : 'Visually similar results';
      const subline =
        parsed.kind === 'view'
          ? 'infini.wtf similarity matches do not apply Safe/Media/Time filters.'
          : ['hashing', 'uploading', 'embedding'].includes(st.status)
            ? /^f/.test(st.postSeed?.part || '')
              ? 'Searching with the frame you were on'
              : st.postSeed?.part
                ? 'Searching with the picture you chose'
                : 'Not in infini.wtf’s index yet: searching with its picture'
            : st.status === 'ready' || st.status === 'empty'
              ? 'Searched with this post’s picture'
              : st.status === 'error' || st.status === 'permission-required' || st.status === 'not-indexed'
                ? ''
                : 'Checking infini.wtf index…';
      copy.append(make('span', 'rt-vs-banner-title', heading), make('span', 'rt-vs-banner-sub', subline));
      lead.append(copy);
      const actions = make('div', 'rt-vs-banner-actions');
      if (st.postSeed?.fallbackImageUrl && parsed.kind === 'view') {
        const filterable = make('button', 'rt-community-action', 'Filterable image search');
        filterable.type = 'button';
        filterable.addEventListener('click', () =>
          this.uploadAndSearch(st.postSeed!.fallbackImageUrl!, { filters: parsed.filters })
        );
        actions.append(filterable);
      }
      if (parsed.postSeed) {
        const openPost = make('a', 'rt-community-action', 'Source post');
        openPost.href =
          'https://www.reddit.com/r/' +
          encodeURIComponent(parsed.postSeed.subreddit) +
          '/comments/' +
          encodeURIComponent(parsed.postSeed.postId) +
          '/';
        actions.append(openPost);
      }
      banner.append(lead, actions);
      const sites = this.buildSitesRow(parsed, st);
      if (sites) banner.append(sites);
      return banner;
    }

    // Keyword search inside a community/profile or with stripped Reddit operators: explain scope honestly.
    const needsScopeNote =
      (parsed.scope.surface === 'subreddit' || parsed.scope.surface === 'user') && parsed.kind === 'search';
    if (needsScopeNote || parsed.queryInfo.stripped.length) {
      const banner = make('div', 'rt-vs-banner');
      const lead = make('div', 'rt-vs-banner-lead');
      const copy = make('div', 'rt-vs-banner-copy');
      const title = needsScopeNote
        ? 'Visual keyword search covers all of Reddit'
        : 'Reddit search filters omitted from visual query';
      const sub = parsed.queryInfo.stripped.length
        ? 'Ignored Reddit syntax: ' + parsed.queryInfo.stripped.join(', ')
        : 'infini.wtf supports keyword search globally or community browsing without keywords.';
      copy.append(make('span', 'rt-vs-banner-title', title), make('span', 'rt-vs-banner-sub', sub));
      lead.append(copy);
      banner.append(lead);
      if (parsed.scope.surface === 'subreddit') {
        const actions = make('div', 'rt-vs-banner-actions');
        const browseSub = make(
          'button',
          'rt-community-action',
          'Browse r/' + parsed.scope.name + ' visually'
        );
        browseSub.type = 'button';
        browseSub.addEventListener('click', () => {
          const dest = env.Model.buildVisualUrl(location.href, {
            basePath: parsed.scope.path,
            q: '',
            filters: parsed.filters
          });
          this.pushVisualUrl(dest);
        });
        actions.append(browseSub);
        banner.append(actions);
      }
      return banner;
    }

    return null;
  },

  // The picture being searched, on the reverse image search sites too. Its address is ready by now: an upload has been
  // analysed (its signed address lasts minutes, so it is asked for at the press), and a post's picture has its own.
  buildSitesRow(this: VisualSearchController, parsed: ParsedVisualUrl, st: VisualState) {
    const Sites = globalThis.RTReverseSites,
      settings = this.reverseSettings || {};
    if (!Sites || settings.reverseImageSearch !== true) return null;
    const sites = Sites.PROVIDERS.filter((p) =>
      typeof settings[p.setting] === 'boolean' ? settings[p.setting] : p.on
    );
    const still = st.postSeed?.fallbackImageUrl || '';
    const image = parsed.kind === 'upload' ? '' : still.startsWith('https:') ? Sites.publicImage(still) : '';
    if (!sites.length || !((parsed.kind === 'upload' && parsed.uploadUuid) || image)) return null;
    const row = make('div', 'rt-vs-sites');
    row.setAttribute('role', 'group');
    row.setAttribute('aria-label', 'Search this picture on');
    row.append(make('span', 'rt-vs-sites-label', 'Also search on'));
    for (const site of sites) {
      const btn = make('button', 'rt-vs-site');
      btn.type = 'button';
      btn.title = site.name + (site.note ? ' · ' + site.note : '');
      const src = globalThis.RTSearchIcons?.[site.key];
      if (src) {
        const img = make('img', 'rt-vs-site-icon');
        img.src = src;
        img.alt = '';
        img.width = img.height = 18;
        btn.append(img);
      }
      btn.append(make('span', '', site.name));
      btn.addEventListener('click', async () => {
        if (btn.dataset.busy) return;
        btn.dataset.busy = 'true';
        try {
          const address =
            image || (await this.send({ action: 'upload-address', uuid: parsed.uploadUuid }))?.url || '';
          const opened = address
            ? await this.send({ action: 'open-site', site: site.key, image: address })
            : null;
          if (!opened?.ok) btn.title = 'This picture could not be sent to ' + site.name + '. Try again.';
        } finally {
          delete btn.dataset.busy;
        }
      });
      row.append(btn);
    }
    return row;
  }
};
