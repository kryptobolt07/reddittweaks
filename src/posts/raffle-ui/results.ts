import type { DrawResult, RaffleRuleSet, Winner } from '../raffle-ui-types';
import type { GLYPHS } from './constants';
import type { Raffle } from './controller';
import { env } from './env';
import { dateText, defaultAvatar, glyph, make, n, rafflerMark } from './helpers';

export const resultsMethods = {
  // Copied results list each winner's account facts once they are known (as Reddit Raffler's page does).
  syncMarkdown(this: Raffle) {
    const state = this.dialog;
    if (!state?.result || state.markdownBase == null) return;
    const lines = state.markdownBase.split('\n');
    state.result.winners.forEach((w, i) => {
      if (!Number.isFinite(w.accountAgeDays)) return;
      const at = lines.findIndex((line) => line.startsWith(i + 1 + '. u/' + w.author));
      if (at >= 0)
        lines[at] +=
          ' · ' +
          n(w.accountAgeDays) +
          ' ' +
          (w.accountAgeDays === 1 ? 'day' : 'days') +
          ' old, ' +
          n(w.commentKarma ?? 0) +
          ' comment karma, ' +
          n(w.linkKarma ?? 0) +
          ' post karma';
    });
    state.markdown = lines.join('\n');
    state.resultsView.dataset.markdown = state.markdown;
  },
  // Results header shared by both kinds: title and actions on one row, badge and details below at full width.
  resultsHeader(
    this: Raffle,
    {
      count,
      badge,
      verified,
      meta,
      proof
    }: {
      count: number;
      badge?: string;
      verified?: boolean;
      meta?: string;
      proof?: string;
    }
  ) {
    const state = this.dialog!,
      header = make('div', 'rt-raffle-banner'),
      top = make('div', 'rt-raffle-banner-row');
    const hero = make('span', 'rt-raffle-hero-icon');
    hero.setAttribute('aria-hidden', 'true');
    hero.append(glyph('trophy', 22));
    const title = make(
      'h3',
      'rt-raffle-banner-title m-0',
      n(count) + ' ' + (count === 1 ? 'winner' : 'winners')
    );
    title.tabIndex = -1;
    const actions = make('div', 'rt-raffle-banner-actions');
    // Reddit's small secondary/plain buttons: icon + label, the label alone changes.
    const action = <Tag extends 'a' | 'button'>(
      tag: Tag,
      cls: string,
      label: string,
      symbol: 'raffler' | 'copy'
    ) => {
      const el = make(
        tag,
        'rt-raffle-action ' + cls + ' button-small button inline-flex items-center justify-center'
      );
      el.append(
        symbol === 'raffler' ? rafflerMark(16) : glyph(symbol, 16),
        make('span', 'rt-raffle-action-label', label)
      );
      return el;
    };
    if (proof) {
      const link = action('a', 'rt-raffle-proof button-secondary', 'View proof', 'raffler');
      link.href = proof;
      link.target = '_blank';
      link.rel = 'noopener';
      link.title = 'Opens redditraffler.com in a new tab';
      actions.append(link);
    }
    const copy = action('button', 'rt-raffle-copy button-plain', 'Copy', 'copy');
    copy.type = 'button';
    const copyLabel = copy.querySelector('.rt-raffle-action-label')!;
    copy.addEventListener('click', async () => {
      let ok = true;
      try {
        await navigator.clipboard.writeText(state.markdown || '');
      } catch {
        ok = false;
      }
      copyLabel.textContent = ok ? 'Copied' : 'Couldn’t copy';
      if (ok) state.saved = true;
      this.say(ok ? 'Results copied.' : 'Couldn’t copy the results.');
      setTimeout(() => {
        if (copy.isConnected) copyLabel.textContent = 'Copy';
      }, 2000);
    });
    actions.append(copy);
    // Trophy, then the count over its badge and details; the actions sit at the end of the same row.
    const text = make('div', 'rt-raffle-banner-text'),
      info = make('div', 'rt-raffle-banner-info');
    if (badge) info.append(make('span', 'rt-raffle-badge' + (verified ? ' rt-raffle-verified' : ''), badge));
    info.append(make('span', 'rt-raffle-banner-meta', meta));
    text.append(title, info);
    top.append(hero, text, actions);
    header.append(top);
    return header;
  },
  // B6: private-draw winners as Reddit comment rows; each row opens its comment.
  renderResults(this: Raffle, result: DrawResult, rules: RaffleRuleSet, drawnAt: number) {
    const state = this.dialog!,
      box = state.resultsView;
    box.replaceChildren();
    const eligible = result.poolSize,
      count = result.winners.length;
    box.append(
      this.resultsHeader({
        count,
        badge: 'Private draw · not recorded',
        meta:
          'From ' +
          n(eligible) +
          ' eligible ' +
          (eligible === 1 ? 'person' : 'people') +
          ' · ' +
          dateText(drawnAt) +
          (state.draws > 1 ? ' · draw ' + n(state.draws) : '') +
          (result.shortBy ? ' · only ' + n(count) + ' passed the rules' : '')
      })
    );
    box.append(this.winnerList(result.winners));
    const reasons = {
      age: 'account too new',
      commentKarma: 'comment karma too low',
      postKarma: 'post karma too low',
      totalKarma: 'total karma too low',
      suspended: 'suspended',
      unavailable: 'deleted or unavailable',
      unchecked: 'couldn’t be checked'
    };
    const skipped = Object.entries(result.skipped).map(
      ([key, value]) => n(value) + ' ' + (reasons[key as keyof typeof reasons] || key)
    );
    box.append(
      this.details([
        this.coverageText(),
        'Random, one entry per person' +
          (state.draws > 1 ? '; this is draw ' + n(state.draws) + ' on this page' : ''),
        ...(skipped.length ? ['Skipped during the draw: ' + skipped.join(', ')] : []),
        'Rules: ' +
          env.R.resultsMarkdown({ winners: [], rules, poolSize: eligible, drawnAt })
            .split('Rules: ')[1]
            .split('\n')[0]
      ])
    );
    state.markdownBase =
      env.R.resultsMarkdown({
        winners: result.winners,
        rules,
        poolSize: eligible,
        drawnAt,
        postUrl: state.post.permalink ? 'https://www.reddit.com' + state.post.permalink : ''
      }) +
      (state.draws > 1
        ? '\nDraw ' + state.draws + ' (private, not recorded).'
        : '\nPrivate draw, not recorded.');
    this.syncMarkdown();
  },
  details(this: Raffle, lines: string[]) {
    const details = make('details', 'rt-raffle-details');
    details.append(make('summary', '', 'How this was drawn'));
    const facts = make('ul', 'rt-raffle-facts');
    for (const line of lines.filter(Boolean)) facts.append(make('li', '', line));
    details.append(facts);
    return details;
  },
  winnerList(this: Raffle, winners: Winner[]) {
    const list = make('ol', 'rt-raffle-winners');
    winners.forEach((winner, index) => list.append(this.winnerRow(winner, index + 1)));
    this.measureExcerpts(list);
    return list;
  },
  winnerRow(this: Raffle, winner: Winner, rank: number) {
    const li = make('li', 'rt-raffle-winner');
    li.dataset.rtWinner = winner.author;
    const cover = make('a', 'rt-raffle-cover');
    cover.href = winner.permalink || '#';
    cover.target = '_blank';
    cover.rel = 'noopener';
    cover.setAttribute('aria-label', 'u/' + winner.author + '’s comment (opens in a new tab)');
    const badge = make('span', 'rt-raffle-rank', String(rank));
    badge.setAttribute('aria-hidden', 'true');
    badge.dataset.rank = String(rank);
    const avatar = this.avatarEl(winner, 32);
    const main = make('div', 'rt-raffle-winner-main');
    const meta = make('div', 'rt-raffle-meta');
    const name = make('a', 'rt-raffle-name', 'u/' + winner.author);
    name.href = '/user/' + encodeURIComponent(winner.author) + '/';
    name.target = '_blank';
    name.rel = 'noopener';
    name.title = 'Profile, opens in a new tab';
    const time = make('faceplate-timeago', 'rt-raffle-time');
    time.setAttribute('ts', new Date(winner.created * 1000).toISOString());
    time.setAttribute('format', 'narrow');
    meta.append(name);
    if (winner.created) meta.append(make('span', 'rt-raffle-dot', '•'), time);
    // Account facts, as Reddit Raffler lists them (from Raffler for a public draw, from each winner's account
    // otherwise): short chips on the name line, with the full wording in their labels.
    const stats = make('span', 'rt-raffle-stats');
    meta.append(stats);
    if (Number.isFinite(winner.accountAgeDays))
      this.setStats(stats, {
        days: winner.accountAgeDays!,
        commentKarma: winner.commentKarma,
        postKarma: winner.linkKarma
      });
    else {
      stats.dataset.state = 'loading';
      stats.textContent = 'Checking account…';
    }
    const text = winner.body.trim(),
      excerpt = make(
        'p',
        'rt-raffle-excerpt',
        text ||
          (winner.official
            ? winner.loading
              ? 'Loading the comment…'
              : 'Open the comment to read it'
            : 'No text')
      );
    excerpt.dataset.rtClamped = 'true';
    if (!text && winner.official) excerpt.dataset.state = 'placeholder';
    const toggle = make('button', 'rt-raffle-more', 'Show more');
    toggle.type = 'button';
    toggle.setAttribute('aria-expanded', 'false');
    // Shown only when the text is actually cut off (measured after layout); a length guess covers layout-less hosts.
    toggle.hidden = !(text.length > 140 || text.includes('\n'));
    toggle.dataset.rtGuess = 'true';
    toggle.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      const open = excerpt.dataset.rtClamped === 'true';
      excerpt.dataset.rtClamped = String(!open);
      toggle.textContent = open ? 'Show less' : 'Show more';
      toggle.setAttribute('aria-expanded', String(open));
    });
    main.append(meta, excerpt, toggle);
    li.append(cover, badge, avatar, main);
    return li;
  },
  setStats(
    this: Raffle,
    box: HTMLElement,
    { days, commentKarma, postKarma }: { days: number; commentKarma?: number; postKarma?: number }
  ) {
    const compact = (value: unknown) =>
      new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(
        Number(value) || 0
      );
    const age =
      days < 31 ? days + 'd' : days < 365 ? Math.floor(days / 30.44) + 'mo' : Math.floor(days / 365.25) + 'y';
    const chip = (symbol: keyof typeof GLYPHS, text: string, label: string) => {
      const el = make('span', 'rt-raffle-stat');
      el.title = label;
      el.setAttribute('aria-label', label);
      el.append(glyph(symbol, 12), document.createTextNode(text));
      return el;
    };
    box.dataset.state = 'ready';
    box.dataset.new = String(days < 30);
    if (days < 30) box.title = 'This account is less than 30 days old';
    else box.removeAttribute('title');
    box.replaceChildren(
      chip('cake', age, 'Account ' + n(days) + ' ' + (days === 1 ? 'day' : 'days') + ' old'),
      chip('comment', compact(commentKarma), n(commentKarma ?? 0) + ' comment karma'),
      chip('post', compact(postKarma), n(postKarma ?? 0) + ' post karma')
    );
  },
  rowsFor(this: Raffle, winner: Winner): NodeListOf<HTMLElement> | HTMLElement[] {
    return (
      this.dialog?.dialog.querySelectorAll<HTMLElement>(
        '.rt-raffle-winner[data-rt-winner="' + CSS.escape(winner.author) + '"]'
      ) || []
    );
  },
  // A public winner's comment arrived: fill the time and text into the existing row, without rebuilding the list.
  refreshComment(this: Raffle, winner: Winner) {
    for (const li of this.rowsFor(winner)) {
      const meta = li.querySelector('.rt-raffle-meta')!;
      if (winner.created && !meta.querySelector('faceplate-timeago')) {
        const time = make('faceplate-timeago', 'rt-raffle-time');
        time.setAttribute('ts', new Date(winner.created * 1000).toISOString());
        time.setAttribute('format', 'narrow');
        meta.querySelector('.rt-raffle-name')!.after(make('span', 'rt-raffle-dot', '•'), time);
      }
      const excerpt = li.querySelector<HTMLElement>('.rt-raffle-excerpt')!,
        toggle = li.querySelector<HTMLButtonElement>('.rt-raffle-more')!,
        text = winner.body.trim();
      excerpt.textContent = text || (winner.loading ? 'Loading the comment…' : 'Open the comment to read it');
      if (text) delete excerpt.dataset.state;
      else excerpt.dataset.state = 'placeholder';
      toggle.hidden = !(text.length > 140 || text.includes('\n'));
    }
  },
  clearExcerptMeasurement(this: Raffle) {
    if (this.excerptFrame) cancelAnimationFrame(this.excerptFrame);
    this.excerptFrame = 0;
    this.excerptObserver?.disconnect();
    this.excerptObserver = null;
  },
  measureExcerpts(this: Raffle, list: HTMLElement) {
    this.clearExcerptMeasurement();
    const measure = () => {
      this.excerptFrame = 0;
      if (!list.isConnected) return;
      const changes: [HTMLElement, boolean][] = [];
      for (const li of list.querySelectorAll('.rt-raffle-winner')) {
        const excerpt = li.querySelector<HTMLElement>('.rt-raffle-excerpt')!,
          toggle = li.querySelector<HTMLButtonElement>('.rt-raffle-more')!;
        if (toggle.dataset.rtGuess !== 'true' || excerpt.dataset.rtClamped !== 'true') continue;
        const height = excerpt.clientHeight;
        if (height) changes.push([toggle, excerpt.scrollHeight <= height + 1]);
      }
      for (const [toggle, hidden] of changes) if (toggle.hidden !== hidden) toggle.hidden = hidden;
    };
    const schedule = () => {
      this.excerptFrame ||= requestAnimationFrame(measure);
    };
    schedule();
    if (globalThis.ResizeObserver) {
      this.excerptObserver = new ResizeObserver(schedule);
      this.excerptObserver.observe(list);
    }
  },
  avatarEl(this: Raffle, winner: { author: string; avatar?: string }, size: number) {
    const avatar = make('span', 'rt-raffle-avatar');
    avatar.dataset.rtAvatarFor = winner.author;
    const img = make('img');
    img.alt = '';
    img.width = size;
    img.height = size;
    img.decoding = 'async';
    img.referrerPolicy = 'no-referrer';
    img.src = winner.avatar || defaultAvatar(winner.author);
    img.addEventListener(
      'error',
      () => {
        if (img.src !== defaultAvatar(winner.author)) img.src = defaultAvatar(winner.author);
      },
      { once: true }
    );
    avatar.append(img);
    return avatar;
  },
  /* Each winner's account (Shreddit hover card, one read per winner and dialog, shared with account checks): the picture, and
     for a private draw the age and karma line. A public draw already has those facts from Reddit Raffler. */
  async fillAccounts(this: Raffle, winners: Winner[]) {
    const state = this.dialog;
    if (!state) return;
    const needed = winners.filter((w) => !w.avatar || !Number.isFinite(w.accountAgeDays));
    for (let i = 0; i < needed.length; i += 3)
      await Promise.all(
        needed.slice(i, i + 3).map(async (winner) => {
          const facts = !Number.isFinite(winner.accountAgeDays);
          let account = null;
          try {
            account = await this.account(winner.author);
          } catch {}
          if (this.dialog !== state) return;
          if (account?.avatar && !winner.avatar) {
            winner.avatar = account.avatar;
            for (const img of state.dialog.querySelectorAll<HTMLImageElement>(
              '[data-rt-avatar-for="' + CSS.escape(winner.author) + '"] img'
            ))
              img.src = account.avatar;
          }
          if (!facts) return;
          const ok =
            account &&
            !account.suspended &&
            Number.isFinite(Number(account.created)) &&
            Number(account.created) > 0;
          if (ok) {
            winner.accountAgeDays = Math.max(
              0,
              Math.floor((Date.now() / 1000 - Number(account!.created)) / 86400)
            );
            winner.commentKarma = Number(account!.commentKarma) || 0;
            winner.linkKarma = Number(account!.postKarma) || 0;
          }
          if (ok) this.syncMarkdown();
          for (const li of this.rowsFor(winner)) {
            const box = li.querySelector<HTMLElement>('.rt-raffle-stats')!;
            if (ok)
              this.setStats(box, {
                days: winner.accountAgeDays!,
                commentKarma: winner.commentKarma,
                postKarma: winner.linkKarma
              });
            else {
              box.dataset.state = 'unavailable';
              box.textContent = 'Account details unavailable';
            }
          }
        })
      );
  }
};
