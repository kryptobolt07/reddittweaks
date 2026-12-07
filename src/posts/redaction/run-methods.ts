/* Finding items, running the redaction and rendering its results. */
import type { Redaction } from '../redaction-ui';
import { env } from './env';
import { PAGES_PER_LIST, SOURCES, make, n } from './helpers';
import type { RedactionItem, RedactionRunResult } from '../redaction-types';

export const runMethods = {
  // B2/B3: confirm the account, read your own lists (several sorts, union by ID), then select.
  async find(this: Redaction) {
    const state = this.state;
    if (!state) return;
    const signal = state.controller.signal,
      current = () => this.state === state && !signal.aborted;
    const rules = this.rules();
    if (rules.operation !== 'delete' && !state.form.elements.text.value.trim()) {
      state.status.textContent = 'Enter a replacement message before finding matches.';
      state.status.dataset.error = 'true';
      return;
    }
    if (rules.from != null && rules.to != null && rules.from > rules.to) {
      state.status.textContent = 'The start date must be on or before the end date.';
      state.status.dataset.error = 'true';
      return;
    }
    this.closeFilter(false);
    state.phase = 'finding';
    state.form.inert = true;
    const loading = make('div', 'rt-redact-loading');
    loading.append(make('shreddit-loading'));
    loading.setAttribute('aria-label', 'Finding matching items');
    state.preview.replaceChildren(loading);
    this.showStep('review');
    state.primary.textContent = 'Finding matching items…';
    this.syncPrimary();
    state.status.textContent = 'Confirming your account…';
    try {
      const me = await this.read({ action: 'redact-identity' }, { signal });
      if (!current()) return;
      if (!me.canWrite)
        throw Error(
          'Reddit didn’t provide the token needed to edit or delete. Reload the page and try again.'
        );
      state.items.clear();
      state.limited = false;
      state.failures = [];
      state.unread = 0;
      state.username = me.username!;
      state.status.textContent = 'Finding your posts and comments…';
      const bounded = rules.from != null || rules.to != null;
      const sources = bounded
        ? ([
            [
              rules.kinds === 'comments' ? 'comments' : rules.kinds === 'posts' ? 'submitted' : 'overview',
              'new'
            ]
          ] as const)
        : SOURCES;
      let successful = 0;
      for (const [source, sort] of sources) {
        if (
          (rules.kinds === 'posts' && source === 'comments') ||
          (rules.kinds === 'comments' && source === 'submitted')
        )
          continue;
        let after: string | null = null;
        const cursors = new Set<string>();
        try {
          for (let page = 0; page < PAGES_PER_LIST; page++) {
            const result = await this.read(
              {
                action: 'redact-list',
                username: state.username,
                source,
                sort,
                after,
                native: true
              },
              { signal }
            );
            if (!current()) return;
            successful++;
            state.unread! += Number(result.unread) || 0;
            for (const item of result.items || [])
              if (!state.items.has(item.fullname)) state.items.set(item.fullname, item);
            state.status.textContent = 'Finding your posts and comments… ' + n(state.items.size) + ' found';
            // Only newest-first lists are chronological. Top/controversial pages may still contain newer matches.
            if (
              sort === 'new' &&
              rules.from != null &&
              result.items?.some((item) => !item.pinned && item.created < rules.from!)
            )
              break;
            after = result.hasMore ? result.after! : null;
            if (!after || cursors.has(after)) break;
            cursors.add(after);
            if (page === PAGES_PER_LIST - 1) state.limited = true;
          }
        } catch (error) {
          if (!current()) return;
          state.failures!.push(String((error as Error).message).replace(/\.$/, ''));
        }
      }
      if (!successful && state.failures!.length) throw Error(state.failures!.join('; '));
      state.selection = env.X!.select([...state.items.values()], rules);
      state.phase = 'previewed';
      this.renderPreview();
    } catch (error) {
      if (current()) {
        state.phase = 'error';
        state.status.textContent =
          'Couldn’t find your items: ' + String((error as Error).message).replace(/\.$/, '') + '.';
        state.status.dataset.error = 'true';
      }
    } finally {
      if (current()) {
        state.form.inert = false;
        if (state.phase === 'error') {
          this.showStep('filters');
          state.primary.textContent = 'Find matching items';
        } else delete state.status.dataset.error;
        this.syncPrimary();
      }
    }
  },
  download(this: Redaction) {
    const state = this.state;
    if (!state?.selection) return;
    const data = JSON.stringify(
      {
        account: state.username,
        exportedAt: new Date().toISOString(),
        items: state.selection.matches.map(
          ({ fullname, kind, subreddit, created, score, title, body, permalink }) => ({
            fullname,
            kind,
            subreddit,
            created,
            score,
            title,
            body,
            permalink: permalink ? 'https://www.reddit.com' + permalink : ''
          })
        )
      },
      null,
      2
    );
    const url = URL.createObjectURL(new Blob([data], { type: 'application/json' })),
      a = make('a');
    a.href = url;
    a.download = 'reddit-' + state.username + '-redaction-copy.json';
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  },
  // B4–B6
  async runRedaction(this: Redaction) {
    const state = this.state;
    if (!state || state.phase !== 'confirming') return;
    const items = [...state.selection!.matches],
      rules = state.selection!.rules;
    if (
      !env.X!.confirmed(state.confirm.value, items.length, rules.operation) ||
      (rules.operation !== 'delete' && (!rules.text.trim() || rules.text.length > 1000))
    )
      return;
    state.phase = 'running';
    state.form.inert = true;
    state.preview.inert = true;
    state.confirm.disabled = true;
    state.primary.textContent = 'Redacting…';
    this.syncPrimary();
    state.cancel.textContent = 'Stop';
    if (state.replacementEditor) state.replacementEditor.disabled = true;
    const signal = state.controller.signal;
    state.stopController = new AbortController();
    const stopOnClose = () => state.stopController!.abort();
    signal.addEventListener('abort', stopOnClose, { once: true });
    const combined = state.stopController.signal;
    const write = async (item: RedactionItem, step: string, text: string) => {
      // No abort signal: Stop and Close take effect after the current request, so Reddit's answer is never lost.
      const r = await this.read(
        { action: 'redact-item', fullname: item.fullname, step, text, username: state.username },
        { timeout: 30000 }
      );
      return {
        ok: r.written === true,
        rateLimited: r.rateLimited === true,
        retryAfterMs: r.retryAfterMs,
        error: r.reason
      };
    };
    state.status.textContent = 'Starting… about ' + env.X!.minutesLeft(items, rules.operation) + ' min';
    const result = await env.X!.run(items, rules, {
      write,
      sleep: this.sleep,
      signal: combined,
      onProgress: ({ done, failed, total }) => {
        if (this.state === state)
          state.status.textContent =
            'Done ' +
            n(done) +
            ' of ' +
            n(total) +
            ' · ' +
            n(failed) +
            ' failed · about ' +
            env.X!.minutesLeft(items.slice(done + failed), rules.operation) +
            ' min left';
      }
    });
    signal.removeEventListener('abort', stopOnClose);
    if (this.state !== state) return;
    state.phase = 'done';
    state.form.inert = false;
    state.preview.inert = false;
    state.confirm.disabled = false;
    state.cancel.textContent = 'Close';
    state.closeAsked = false;
    if (state.replacementEditor) state.replacementEditor.disabled = false;
    this.renderResults(result, items.length);
    this.showStep('results');
    this.syncPrimary();
    state.primary.textContent = 'Find matching items';
    state.primary.classList.remove('rt-redact-danger');
    state.confirmWrap.hidden = true;
  },
  renderResults(this: Redaction, result: RedactionRunResult, total: number) {
    const state = this.state!,
      box = state.results;
    box.replaceChildren();
    box.hidden = false;
    const verb = state.selection!.rules.operation === 'overwrite' ? 'Overwritten' : 'Deleted';
    state.status.textContent =
      verb +
      ' ' +
      n(result.done.length) +
      ' of ' +
      n(total) +
      '. ' +
      n(result.failed.length + result.overwrittenOnly.length) +
      ' failed.' +
      (result.stopped ? ' ' + result.stopped : '') +
      (result.remaining ? ' ' + n(result.remaining) + ' not processed.' : '');
    const group = (title: string, entries: { item: RedactionItem; error: string | undefined }[]) => {
      if (!entries.length) return;
      box.append(make('h3', 'text-14 font-semibold m-0 text-neutral-content-strong', title));
      const ul = make('ul', 'rt-redact-rows');
      for (const { item, error } of entries.slice(0, 200)) {
        const li = make('li', 'rt-redact-row'),
          a = make(
            'a',
            'rt-redact-link',
            (item.kind === 'post' ? item.title : item.body!.split('\n')[0]) || item.fullname
          );
        a.href = item.permalink || '#';
        a.target = '_blank';
        a.rel = 'noopener';
        li.append(a, make('span', 'text-12 text-neutral-content-weak', error));
        ul.append(li);
      }
      box.append(ul);
    };
    group(
      verb + ' items',
      result.done.map((item) => ({ item, error: verb }))
    );
    group('Failed', result.failed);
    group('Text overwritten, delete failed', result.overwrittenOnly);
    state.preview.hidden = true;
    state.selection = null;
  }
};
