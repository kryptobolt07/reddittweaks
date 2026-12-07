import type { PublicRaffle } from '../raffle-ui-types';
import type { Raffle } from './controller';
import { env } from './env';
import { n, rafflerDate, wait } from './helpers';

export const rafflerMethods = {
  /* §4b: public draws on Reddit Raffler. An existing raffle stays on the rules screen as "View public results". */
  async checkRaffler(this: Raffle) {
    const state = this.dialog;
    if (!state) return;
    const r = state.raffler,
      generation = (r.generation || 0) + 1;
    r.generation = generation;
    try {
      const [status, session] = await Promise.all([
        this.raffler({ action: 'status', postId: state.post.id }),
        this.raffler({ action: 'session' }).catch((): { signedIn?: string; loginUrl?: string } => ({
          signedIn: ''
        }))
      ]);
      if (this.dialog !== state || r.generation !== generation) return;
      r.signedIn = session?.signedIn || '';
      r.loginUrl = session?.loginUrl || '';
      if (status.exists) {
        r.phase = 'exists';
        r.raffle = status.raffle;
        r.me = '';
        if (!status.raffle.verified) {
          this.updateSummary();
          try {
            const me = await this.read(
              { action: 'raffle-me' },
              { signal: state.controller.signal, timeout: 8000 }
            );
            if (this.dialog !== state || r.generation !== generation) return;
            r.me = me?.username || '';
          } catch {}
        }
      } else {
        r.phase = 'none';
        r.override = false;
      }
    } catch (error) {
      if (this.dialog !== state || r.generation !== generation) return;
      r.phase = 'unavailable';
      r.error = (error as Error).message;
    }
    this.updateSummary();
  },
  async runOfficial(this: Raffle) {
    const state = this.dialog;
    if (!state) return;
    const r = state.raffler;
    const ownRun =
      r.override &&
      this.unverifiedOwn() &&
      r.signedIn &&
      r.signedIn.toLowerCase() === state.post.author.toLowerCase();
    if (r.phase === 'exists' && r.raffle && !r.override) {
      this.showOfficial(r.raffle!);
      return;
    }
    if (r.override && !ownRun) return;
    if ((!r.override && !['none', 'error'].includes(r.phase)) || this.officialBlockers().length) return;
    if (!r.confirm) {
      r.confirm = true;
      this.updateSummary();
      return;
    }
    const rules = this.rules(),
      ignored = [
        ...new Set([
          'AutoModerator',
          ...(rules.excludeAuthor && state.post.author ? [state.post.author] : []),
          ...rules.excludeUsers
        ])
      ].slice(0, 100);
    const params = {
      winnerCount: rules.winners,
      minAge: rules.minAccountAgeDays,
      ignoredUsers: ignored,
      ...(rules.minTotalKarma
        ? { minCombined: rules.minTotalKarma }
        : { minComment: rules.minCommentKarma, minLink: rules.minPostKarma })
    };
    r.confirm = false;
    r.phase = 'creating';
    r.progress = 'Sending the draw to Reddit Raffler…';
    this.updateSummary();
    this.say(r.progress);
    const signal = state.controller.signal;
    try {
      const created = await this.raffler({ action: 'create', postId: state.post.id, params });
      if (this.dialog !== state) return;
      if (!created.exists) {
        const started = Date.now();
        let last = '';
        for (;;) {
          if (Date.now() - started > 180000)
            throw Error(
              'it’s taking longer than three minutes; open redditraffler.com/raffles/' +
                state.post.id +
                ' later'
            );
          await wait(1500, signal);
          if (this.dialog !== state) return;
          const job = await this.raffler({ action: 'job', postId: state.post.id });
          if (this.dialog !== state) return;
          if (job.missing) continue;
          if (job.error) throw Error(job.status.replace(/^Error:\s*/, '') || 'the draw failed');
          r.progress = 'Reddit Raffler: ' + (job.status || 'waiting…');
          if (job.status !== last) {
            last = job.status;
            this.updateSummary();
          }
          if (/^Done/.test(job.status)) break;
        }
      }
      const result = await this.raffler({ action: 'status', postId: state.post.id });
      if (this.dialog !== state) return;
      if (!result.exists)
        throw Error('the results page isn’t there yet; open redditraffler.com/raffles/' + state.post.id);
      r.phase = 'exists';
      r.raffle = result.raffle;
      r.override = false;
      this.updateSummary();
      this.showOfficial(result.raffle);
      this.say('Public draw done.');
    } catch (error) {
      if (this.dialog !== state || signal.aborted) return;
      r.phase = 'error';
      r.error = (error as Error).message;
      this.updateSummary();
      this.say('Reddit Raffler: ' + (error as Error).message);
    }
  },
  // Public results in our winner rows, with comment text from the comments we read when we have them.
  showOfficial(this: Raffle, raffle: PublicRaffle, { keepView = false } = {}) {
    const state = this.dialog;
    if (!state) return;
    const winners = raffle.winners.map((w) => {
      const entry = w.commentId
        ? state.winnerEntries?.get(w.commentId) || state.entries.get(w.commentId)
        : null;
      return {
        id: w.commentId,
        author: w.username,
        official: true,
        loading: !entry && Boolean(w.commentId) && state.winnerRead !== raffle,
        permalink: (w.commentUrl || '').replace(/^https:\/\/reddit\.com\//, 'https://www.reddit.com/'),
        created: entry?.created || 0,
        body: entry?.body || '',
        avatar: entry?.avatar || '',
        accountAgeDays: w.accountAgeDays,
        commentKarma: w.commentKarma,
        linkKarma: w.linkKarma
      };
    });
    const previous = state.result?.official === raffle ? state.result : null;
    state.result = { winners, official: raffle, shortBy: 0, skipped: {}, poolSize: 0 };
    state.saved = true;
    if (!previous) state.chat = null;
    const box = state.resultsView;
    box.replaceChildren();
    const when = rafflerDate(raffle.created);
    box.append(
      this.resultsHeader({
        count: winners.length,
        badge: raffle.verified ? 'Verified public raffle' : 'Public raffle',
        verified: raffle.verified,
        proof: raffle.url,
        meta:
          'Drawn by Reddit Raffler' +
          (when ? ' · ' + when : '') +
          (raffle.creator ? ' · created by u/' + raffle.creator : ' · created by a guest')
      })
    );
    box.append(this.winnerList(winners));
    const c = raffle.criteria || {};
    box.append(
      this.details([
        'Reddit Raffler read the post’s top-level comments itself and picked at random. On very large threads it may not read every comment.',
        'People with more than one top-level comment are disqualified by Reddit Raffler.',
        'Minimum account age: ' +
          n(c.minAge || 0) +
          ' days · ' +
          (c.minCombined != null
            ? 'total karma ' + n(c.minCombined)
            : 'comment karma ' + n(c.minComment || 0) + ', post karma ' + n(c.minLink || 0)),
        raffle.ignored?.length ? 'Ignored: ' + raffle.ignored.map((u) => 'u/' + u).join(', ') : '',
        raffle.verified
          ? 'Verified: created by the post’s author.'
          : 'Not verified: not created by the post’s author while signed in to Reddit Raffler.'
      ])
    );
    state.markdownBase = [
      '**Raffle results** (' +
        n(winners.length) +
        ' ' +
        (winners.length === 1 ? 'winner' : 'winners') +
        ', drawn by Reddit Raffler' +
        (raffle.verified ? ', verified' : '') +
        ')',
      '',
      ...winners.map(
        (w, i) => i + 1 + '. u/' + w.author + (w.permalink ? ' ([comment](' + w.permalink + '))' : '')
      ),
      '',
      'Proof: ' + raffle.url
    ].join('\n');
    this.syncMarkdown();
    state.message.disabled = !winners.length;
    if (!keepView) this.showView('results');
    else state.again.hidden = true;
    this.fillAccounts(winners);
    this.loadWinnerComments(raffle);
  },
  async loadWinnerComments(this: Raffle, raffle: PublicRaffle) {
    const state = this.dialog;
    if (!state || state.winnerRead === raffle) return;
    state.winnerRead = raffle;
    const ids = raffle.winners
      .filter((w) => w.commentId && !state.winnerEntries?.has(w.commentId) && !state.entries.has(w.commentId))
      .map((w) => w.commentId);
    if (!ids.length) return;
    try {
      const response = await this.read(
        { action: 'raffle-winner-comments', postId: state.post.id, ids },
        { signal: state.controller.signal, timeout: 15000 }
      );
      if (this.dialog !== state) return;
      state.winnerEntries ||= new Map();
      for (const raw of response.entries || []) {
        const entry = env.R.entry(raw, { postId: state.post.id });
        if (
          entry &&
          raffle.winners.some(
            (w) => w.commentId === entry.id && w.username!.toLowerCase() === entry.author.toLowerCase()
          )
        )
          state.winnerEntries.set(entry.id, entry);
      }
    } catch {
      /* Proof links stay usable if a winner's comment is unavailable. Never scan the thread as a fallback. */
    }
    if (this.dialog !== state || state.result?.official !== raffle) return;
    // Fill the rows already on screen (same layout as a private draw); unavailable comments keep a link to open them.
    for (const winner of state.result.winners) {
      const entry = winner.id ? state.winnerEntries?.get(winner.id) : null;
      winner.loading = false;
      if (entry) {
        winner.body = entry.body || '';
        winner.created = entry.created || 0;
        if (!winner.avatar && entry.avatar) winner.avatar = entry.avatar;
      }
      this.refreshComment(winner);
    }
  }
};
