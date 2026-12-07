import type { VisualSearchController } from './controller';
import type { ErrorLike, ParsedVisualUrl, VisualFilters } from './types';
import { postStill, redditImage } from '../post-stills';
import { MAX_POLLS, POLL_INTERVAL_MS, RETRY_CODES } from './constants';
import { env } from './env';
import { make } from './helpers';

export const loadMethods = {
  // ---- Top Orange Progress Bar -------------------------------------------------------------------------------
  ensureProgressBar(this: VisualSearchController) {
    if (this.progressBar?.isConnected) return this.progressBar;
    const bar = make('div', 'rt-vs-progress');
    bar.dataset.rtUi = 'visual-progress';
    bar.setAttribute('role', 'progressbar');
    bar.setAttribute('aria-label', 'Loading visual search results');
    (document.body || document.documentElement)?.append(bar);
    this.progressBar = bar;
    return bar;
  },

  startProgress(this: VisualSearchController) {
    clearTimeout(this.progressTimer);
    clearTimeout(this.settleTimer);
    const bar = this.ensureProgressBar();
    bar.classList.remove('is-finishing');
    bar.dataset.state = 'loading';
  },

  finishProgress(this: VisualSearchController) {
    const bar = this.progressBar;
    if (!bar) return;
    clearTimeout(this.progressTimer);
    bar.classList.add('is-finishing');
    this.progressTimer = setTimeout(() => {
      if (this.progressBar === bar) {
        bar.remove();
        this.progressBar = null;
      }
    }, 260);
  },

  // ---- Data Loading, Pagination & Upload Polling -------------------------------------------------------------
  stopPolling(this: VisualSearchController) {
    clearTimeout(this.pollTimer);
    this.pollTimer = 0;
  },

  async startLoad(this: VisualSearchController, parsed: ParsedVisualUrl, { force = false } = {}) {
    const myGen = ++this.gen;
    this.stopPolling();
    this.moreIO?.disconnect();
    this.state!.error = '';
    this.state!.code = '';
    this.state!.retryAt = 0;
    this.state!.skippedCount = 0;
    this.state!.page = 1;
    this.state!.hasMore = false;
    this.state!.nextPage = 0;
    this.state!.loadingMore = false;
    this.state!.loadMoreError = '';

    if (parsed.kind === 'post' && parsed.postSeed) {
      await this.loadSimilarFromPost(parsed, myGen, force);
      return;
    }

    if (parsed.kind === 'pending-upload' && parsed.uploadHash) {
      this.state!.status = 'embedding';
      this.state!.uploadStatusText = 'Finding images that look like yours…';
      this.state!.pollHash = parsed.uploadHash;
      this.state!.pollFilters = parsed.filters;
      this.state!.pollAttempt = 0;
      this.renderHost();
      this.runPollStep(myGen);
      return;
    }

    if (!parsed.spec) {
      this.finishProgress();
      this.state!.status = 'empty';
      this.renderHost();
      return;
    }

    this.startProgress();
    this.state!.status = 'fetching';
    this.renderHost();

    const relatedPromise =
      parsed.kind === 'search' && parsed.queryInfo.text
        ? this.send({ action: 'related', query: parsed.queryInfo.text }).catch(() => ({
            ok: true,
            items: []
          }))
        : Promise.resolve({ ok: true, items: [] });

    try {
      const ask = () =>
        this.send({
          action: 'query',
          kind: parsed.spec!.kind,
          target: parsed.spec!.target,
          slug: parsed.spec!.slug,
          filters: parsed.spec!.filters,
          page: 1,
          force
        });
      let result = await ask();
      if (this.dead || myGen !== this.gen) return;
      // A slow or dropped answer gets one quiet retry while the placeholders stay up.
      if (!result?.ok && RETRY_CODES.has(result?.code as string)) {
        await new Promise((r) => setTimeout(r, 1500));
        if (this.dead || myGen !== this.gen) return;
        result = await ask();
        if (this.dead || myGen !== this.gen) return;
      }

      const rel = await relatedPromise;
      if (this.dead || myGen !== this.gen) return;
      // The related-searches answer carries {label} items, not results.
      this.state!.related = Array.isArray(rel?.items)
        ? (rel.items as unknown as Array<{ label: string }>)
        : [];

      if (!result?.ok) {
        this.state!.status = result?.code === 'permission-required' ? 'permission-required' : 'error';
        this.state!.error = result?.error || 'Could not load visual search results.';
        this.state!.code = result?.code || 'visual-error';
        this.state!.retryAt = result?.retryAt || 0;
        this.renderHost();
        return;
      }

      this.state!.items = Array.isArray(result.items) ? result.items.slice(0, env.Model.MAX_PAGE_ITEMS) : [];
      this.state!.skippedCount = Number(result.skippedCount) || 0;
      this.state!.page = Number(result.page) || 1;
      this.state!.hasMore = Boolean(result.hasMore);
      this.state!.nextPage = Number(result.nextPage) || 0;
      this.state!.status = this.state!.items.length ? 'ready' : 'empty';
      this.renderHost();
    } catch (err) {
      if (this.dead || myGen !== this.gen) return;
      this.state!.status = 'error';
      this.state!.error = (err as ErrorLike | undefined)?.message || 'Unable to load visual search results.';
      this.renderHost();
    } finally {
      if (myGen === this.gen) this.finishProgress();
    }
  },

  async loadMore(this: VisualSearchController) {
    const st = this.state;
    if (
      this.dead ||
      !this.enabled ||
      !this.host?.isConnected ||
      !st ||
      st.status !== 'ready' ||
      !st.hasMore ||
      st.loadingMore ||
      !st.parsed?.spec
    )
      return;
    const myGen = this.gen;
    const page = st.nextPage || st.page + 1;
    if (page > env.Model.MAX_PAGE || st.items.length >= env.MAX_RESULTS) {
      st.hasMore = false;
      this.updateFooter();
      return;
    }
    st.loadingMore = true;
    st.loadMoreError = '';
    this.updateFooter();

    try {
      const res = await this.send({
        action: 'query',
        kind: st.parsed.spec.kind,
        target: st.parsed.spec.target,
        slug: st.parsed.spec.slug,
        filters: st.parsed.spec.filters,
        page
      });
      if (this.dead || myGen !== this.gen || this.state !== st) return;
      st.loadingMore = false;
      if (!res?.ok) {
        st.loadMoreError = res?.error || 'Could not load more results.';
        this.updateFooter();
        return;
      }
      const added = [];
      const addedIds = new Set();
      for (const it of (res.items || []).slice(0, env.Model.MAX_PAGE_ITEMS)) {
        if (st.items.length >= env.MAX_RESULTS) break;
        if (!st.seenUuids?.has(it.uuid) && !addedIds.has(it.uuid)) {
          addedIds.add(it.uuid);
          added.push(it);
          st.items.push(it);
        }
      }
      st.page = Number(res.page) || page;
      st.hasMore = Boolean(
        res.hasMore &&
          res.nextPage! > st.page &&
          res.nextPage! <= env.Model.MAX_PAGE &&
          st.items.length < env.MAX_RESULTS
      );
      st.nextPage = res.hasMore ? Number(res.nextPage) || 0 : 0;
      st.skippedCount += Number(res.skippedCount) || 0;
      if (added.length) this.masonry.append(added, st);
      this.updateFooter();
      this.settlePreviews();
    } catch (err) {
      if (this.dead || myGen !== this.gen || this.state !== st) return;
      st.loadingMore = false;
      st.loadMoreError = (err as ErrorLike | undefined)?.message || 'Could not load more results.';
      this.updateFooter();
    }
  },

  async loadSimilarFromPost(
    this: VisualSearchController,
    parsed: ParsedVisualUrl,
    myGen: number,
    force?: boolean
  ) {
    const { subreddit, postId } = parsed.postSeed!;
    this.startProgress();
    this.state!.status = 'fetching';
    this.renderHost();

    try {
      // infini.wtf knows a post by one picture. Another of its gallery images, or a frame of its video, is searched
      // with that picture itself.
      const own = Boolean(parsed.postSeed!.part && this.state!.postSeed?.fallbackImageUrl);
      const res = own
        ? { ok: true, indexed: false }
        : await this.send({ action: 'resolve-post', subreddit, postId, force });
      if (this.dead || myGen !== this.gen) return;

      if (!res?.ok) {
        this.state!.status = res?.code === 'permission-required' ? 'permission-required' : 'error';
        this.state!.error = res?.error || 'Could not look up that post on infini.wtf.';
        this.state!.code = res?.code || 'visual-error';
        this.renderHost();
        return;
      }

      if (res.indexed && res.viewId) {
        this.state!.indexedViewId = res.viewId;
        this.state!.parsed = { ...parsed, spec: { kind: 'view', target: res.viewId, filters: {} } };
        const queryRes = await this.send({
          action: 'query',
          kind: 'view',
          target: res.viewId,
          page: 1,
          force
        });
        if (this.dead || myGen !== this.gen) return;
        if (!queryRes?.ok) {
          this.state!.status = 'error';
          this.state!.error = queryRes?.error || 'Could not load similar visual results.';
          this.renderHost();
          return;
        }
        this.state!.items = Array.isArray(queryRes.items)
          ? queryRes.items.slice(0, env.Model.MAX_PAGE_ITEMS)
          : [];
        this.state!.skippedCount = Number(queryRes.skippedCount) || 0;
        this.state!.page = Number(queryRes.page) || 1;
        this.state!.hasMore = Boolean(queryRes.hasMore);
        this.state!.nextPage = Number(queryRes.nextPage) || 0;
        this.state!.status = this.state!.items.length ? 'ready' : 'empty';
        this.renderHost();
        return;
      }

      // When the page has no still or only a provider's copy, prefer Reddit's copy from the post data.
      // The source image and YouTube thumbnails already have supported read paths.
      const pageStill = this.state!.postSeed?.fallbackImageUrl || '';
      // Reddit's own copy first: the page can read it, where another site's (YouTube's included) needs the extension.
      if (!own && (!pageStill || !redditImage(pageStill))) {
        const still = await postStill(postId);
        if (this.dead || myGen !== this.gen) return;
        if (still) {
          this.state!.postSeed = {
            ...(this.state!.postSeed || { subreddit, postId, title: '' }),
            fallbackImageUrl: still
          };
          this.savePostSeed(this.state!.postSeed);
        }
      }
      // From the media lens the reader asked to search with this picture, so it is uploaded (resized, metadata
      // stripped) as an image search; from the ⋯ menu they choose.
      if (this.state!.postSeed?.autoUpload && this.state!.postSeed.fallbackImageUrl) {
        this.uploadAndSearch(this.state!.postSeed.fallbackImageUrl, { filters: parsed.filters });
        return;
      }
      this.state!.status = 'not-indexed';
      this.renderHost();
    } catch (err) {
      if (this.dead || myGen !== this.gen) return;
      this.state!.status = 'error';
      this.state!.error = (err as ErrorLike | undefined)?.message || 'Could not resolve that post.';
      this.renderHost();
    } finally {
      if (myGen === this.gen) this.finishProgress();
    }
  },

  schedulePoll(this: VisualSearchController, myGen: number) {
    this.stopPolling();
    if (document.visibilityState === 'hidden') return; // Paused in background; handleVisibility resumes immediately.
    this.pollTimer = setTimeout(() => this.runPollStep(myGen), POLL_INTERVAL_MS);
  },

  async runPollStep(this: VisualSearchController, myGen: number) {
    if (this.dead || myGen !== this.gen || !this.state?.pollHash) return;
    if (this.state.pollAttempt >= MAX_POLLS) {
      this.state.status = 'error';
      this.state.error = 'infini.wtf is taking longer than expected to analyze that image.';
      this.renderHost();
      return;
    }
    this.state.pollAttempt++;
    try {
      const res = await this.send({ action: 'check-image-query', hash: this.state.pollHash });
      if (this.dead || myGen !== this.gen) return;
      if (res?.ok && res.hasEmbedding && res.uuid) {
        this.saveUploadPreview(res.uuid, this.state.uploadPreviewUrl);
        this.commitUploadUuid(res.uuid, this.state.pollFilters);
        return;
      }
      if (res?.ok) {
        // A new picture can take infini.wtf up to half a minute: say so instead of an unexplained wait.
        if (this.state.pollAttempt === 5 && this.state.status === 'embedding') {
          this.state.uploadStatusText = 'Still analysing the picture. This can take up to half a minute…';
          this.renderHost();
        }
        this.schedulePoll(myGen);
        return;
      }
      this.state.status = 'error';
      this.state.error = res?.error || 'Could not check visual analysis status.';
      this.renderHost();
    } catch {
      if (this.dead || myGen !== this.gen) return;
      this.schedulePoll(myGen);
    }
  },

  commitUploadUuid(this: VisualSearchController, uuid: string, filters?: VisualFilters) {
    const cur = env.Model.parseVisualUrl(location.href);
    if (!cur?.active) return;
    const next = env.Model.buildVisualUrl(location.href, {
      basePath: cur?.scope?.surface === 'user' ? '/search/' : cur?.scope?.path || '/search/',
      q: this.currentQuery(),
      uploadUuid: uuid,
      filters,
      cleanNav: true
    });
    // A post's own image (lens or ⋯ menu) replaces that post's search entry: Back then returns to where the search
    // started, instead of to the post entry, which would upload and move forward again.
    if (cur?.kind === 'pending-upload' || cur?.kind === 'post') this.replaceVisualUrl(next);
    else this.pushVisualUrl(next);
  }
};
