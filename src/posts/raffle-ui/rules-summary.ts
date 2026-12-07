import type { Raffle } from './controller';
import { env } from './env';
import { make, n } from './helpers';

export const rulesSummaryMethods = {
  poster(this: Raffle) {
    const s = this.dialog;
    return Boolean(
      s?.raffler.me && s.post.author && s.raffler.me.toLowerCase() === s.post.author.toLowerCase()
    );
  },
  unverifiedOwn(this: Raffle) {
    const r = this.dialog?.raffler;
    return Boolean(r && r.phase === 'exists' && r.raffle && !r.raffle.verified && this.poster());
  },
  runOurselves(this: Raffle) {
    const s = this.dialog,
      r = s?.raffler;
    if (!s || !r || !this.unverifiedOwn()) return;
    r.override = true;
    r.confirm = false;
    this.updateSummary();
    this.setNote(
      'Run the public draw to create a verified raffle. Reddit Raffler allows one official raffle per post, so it may refuse.',
      { alert: true }
    );
  },
  qualificationKey(this: Raffle) {
    const { winners, ...rules } = this.rules();
    return JSON.stringify(rules);
  },
  availableCount(this: Raffle) {
    const state = this.dialog;
    if (!state?.pool) return 0;
    return state.qualifiedRange?.key === this.qualificationKey()
      ? state.qualifiedRange.count
      : state.pool.candidates.length;
  },
  countText(this: Raffle) {
    if (!this.dialog?.pool) return '';
    const k = this.availableCount();
    return this.dialog.mode === 'public'
      ? 'Up to ' + n(k) + ' ' + (k === 1 ? 'person' : 'people') + ' can enter'
      : n(k) + ' ' + (k === 1 ? 'person' : 'people') + ' can win';
  },
  /* Rules Reddit Raffler can't follow (§4b). In public mode those rows are disabled with the reason beside them. */
  officialBlockers(this: Raffle) {
    const rules = this.rules(),
      why = [];
    if (rules.minTotalKarma && (rules.minCommentKarma || rules.minPostKarma))
      why.push('takes either total karma or comment and post karma, not both');
    if (rules.excludeUsers.length > 97) why.push('can ignore at most 100 users');
    return why;
  },
  updateSummary(this: Raffle, message?: string) {
    const state = this.dialog;
    if (!state) return;
    const rules = this.rules(),
      pub = state.mode === 'public',
      r = state.raffler;
    const active = [
      rules.minAccountAgeDays ? rules.minAccountAgeDays + ' days old' : '',
      rules.minCommentKarma ? n(rules.minCommentKarma) + ' comment karma' : '',
      rules.minPostKarma ? n(rules.minPostKarma) + ' post karma' : '',
      rules.minTotalKarma ? n(rules.minTotalKarma) + ' total karma' : ''
    ].filter(Boolean);
    const karmaConflict = pub && rules.minTotalKarma && (rules.minCommentKarma || rules.minPostKarma);
    state.accountHint.textContent = karmaConflict
      ? 'Reddit Raffler takes total karma or comment and post karma, not both'
      : active.length
        ? 'At least ' + active.join(', ')
        : 'None';
    state.accountHint.dataset.error = String(Boolean(karmaConflict));
    // Rows Reddit Raffler doesn't support: disabled in public mode, with the reason as their caption.
    const rowState = (name: string, unsupported: boolean, caption: string, normal: string) => {
      const row = state.form.querySelector<HTMLElement>('[data-rt-row="' + name + '"]');
      if (!row) return;
      row.dataset.unsupported = String(unsupported);
      const control = row.querySelector('input');
      if (control) control.disabled = unsupported;
      row.querySelector('.rt-raffle-row-caption')!.textContent = unsupported ? caption : normal;
    };
    rowState(
      'topLevelOnly',
      pub,
      'Reddit Raffler only counts top-level comments',
      'Replies don’t count as entries'
    );
    rowState('mustInclude', pub, 'Private draw only', 'Empty accepts any comment');
    // Winners stepper: bounds, and a warning when asking for more winners than people.
    const want = Number(state.winners.value),
      valid = Number.isInteger(want) && want >= 1 && want <= env.R.MAX_WINNERS;
    state.minus.disabled = !valid || want <= 1;
    state.plus.disabled = !valid || want >= env.R.MAX_WINNERS;
    const winnersCaption = state.winnersRow.querySelector<HTMLElement>('.rt-raffle-row-caption')!;
    // Status line: who can win (private) or who commented (public); the coverage detail only when it matters.
    let line = '',
      detail = '',
      tone = 'ready';
    if (state.error && !state.reading) {
      line = 'Couldn’t read the comments';
      detail = state.error.replace(/\.$/, '');
      tone = 'error';
    } else if (message || state.reading) {
      line = message || 'Reading comments…';
      tone = 'loading';
    } else if (!state.privateReady) {
      state.pool = null;
      line = pub ? 'Public draw by Reddit Raffler' : 'Ready for a private draw';
      detail = pub
        ? 'Reddit Raffler reads comments and checks eligibility when you run the draw'
        : 'Click Draw privately to read comments and check eligibility';
    } else {
      // A public draw ignores the rows it can't follow (they stay as typed for a private draw).
      state.pool = env.R.candidates(
        [...state.entries.values()],
        pub ? { ...rules, topLevelOnly: true, mustInclude: '' } : rules,
        { postAuthor: state.post.author }
      );
      line = this.countText();
      tone = !pub && this.incomplete() ? 'warning' : 'ready';
      if (tone === 'warning') detail = this.coverageText();
      else if (pub)
        detail = 'Reddit Raffler reads the comments itself and disqualifies anyone with more than one';
      else if (env.R.needsAccount(rules)) detail = 'Account minimums are checked during the draw';
    }
    if (state.status.dataset.line !== line + '|' + detail) {
      state.status.dataset.line = line + '|' + detail;
      state.status.replaceChildren(
        make('strong', '', line),
        ...(detail ? [document.createTextNode(' · ' + detail)] : [])
      );
    }
    state.statusCard.dataset.state = tone;
    const eligible = this.availableCount();
    winnersCaption.textContent = !valid
      ? 'Enter a number from 1 to ' + env.R.MAX_WINNERS
      : !pub && !state.reading && state.pool && want > eligible
        ? 'Only ' + n(eligible) + ' ' + (eligible === 1 ? 'person' : 'people') + ' can win'
        : 'Between 1 and ' + env.R.MAX_WINNERS;
    winnersCaption.dataset.error = String(
      !valid || (!pub && !state.reading && Boolean(state.pool) && want > eligible)
    );
    state.ackWrap.hidden = pub || !this.incomplete();
    // Choice captions: Reddit Raffler's state on the public option.
    const sub = state.publicOption.sub!,
      blockers = this.officialBlockers();
    sub.textContent =
      r.phase === 'checking'
        ? 'Checking Reddit Raffler…'
        : r.phase === 'unavailable'
          ? 'Reddit Raffler isn’t responding. You can still draw privately.'
          : r.phase === 'exists'
            ? 'This post already has a public raffle. View its results here.'
            : r.signedIn
              ? 'You’re signed in there as u/' +
                r.signedIn +
                (state.post.author && r.signedIn.toLowerCase() === state.post.author.toLowerCase()
                  ? ', so it’s marked verified.'
                  : '; only the post’s author gets a verified mark.')
              : 'As a guest (unverified).';
    sub.dataset.state = r.phase;
    sub.hidden = !pub;
    const busy = state.preparing || state.reading || state.drawing;
    state.publicOption.radio.disabled = r.phase === 'unavailable' || busy;
    state.privateOption.radio.disabled = busy;
    if (r.phase === 'unavailable') {
      const retry = make('button', 'rt-raffle-retry', 'Try again');
      retry.type = 'button';
      retry.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        r.phase = 'checking';
        this.updateSummary();
        this.checkRaffler();
      });
      sub.append(' ', retry);
    }
    const authorSignIn =
      this.unverifiedOwn() && (!r.signedIn || r.signedIn.toLowerCase() !== state.post.author.toLowerCase());
    if (authorSignIn || (!r.signedIn && ['none', 'error', 'unavailable'].includes(r.phase))) {
      const signIn = make(
        'a',
        'rt-raffle-retry',
        authorSignIn ? 'Sign in as u/' + state.post.author : 'Sign in with Reddit'
      );
      signIn.href = r.loginUrl || 'https://www.redditraffler.com/raffles/new';
      signIn.target = '_blank';
      signIn.rel = 'noopener noreferrer';
      signIn.title = 'Sign in to Reddit Raffler in a new tab';
      signIn.addEventListener('click', (event) => {
        event.stopPropagation();
        if (state.onSignInReturn) window.removeEventListener('focus', state.onSignInReturn!);
        state.onSignInReturn = () => {
          window.removeEventListener('focus', state.onSignInReturn!);
          if (this.dialog !== state || r.phase === 'creating') return;
          r.phase = 'checking';
          this.updateSummary();
          this.checkRaffler();
        };
        window.addEventListener('focus', state.onSignInReturn!);
      });
      sub.append(' ', signIn);
    }
    if (
      this.unverifiedOwn() &&
      r.signedIn &&
      r.signedIn.toLowerCase() === state.post.author.toLowerCase() &&
      !r.override
    ) {
      const run = make('a', 'rt-raffle-retry', 'Run it yourself');
      run.href = '#';
      run.title = 'Run a verified public draw as the post’s author';
      run.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        this.runOurselves();
      });
      sub.append(' ', run);
    }
    if (r.override && r.raffle) {
      const view = make('a', 'rt-raffle-retry', 'View public results');
      view.href = '#';
      view.title = 'Open the existing public results instead';
      view.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        this.showOfficial(r.raffle!);
      });
      sub.append(' ', view);
    }
    if (r.phase === 'unavailable' && pub) {
      this.setMode('private');
      return;
    }
    // The one main action.
    const b = state.drawButton;
    if (pub) {
      if (r.phase === 'exists' && !r.override) {
        b.textContent = 'View public results';
        b.disabled = !r.raffle;
      } else if (r.override) {
        b.textContent =
          r.phase === 'creating' ? 'Drawing…' : r.confirm ? 'Confirm public draw' : 'Run it yourself';
        b.disabled = r.phase === 'creating' || Boolean(blockers.length) || !valid;
      } else {
        b.textContent =
          r.phase === 'creating' ? 'Drawing…' : r.confirm ? 'Confirm public draw' : 'Run public draw';
        b.disabled = !['none', 'error'].includes(r.phase) || Boolean(blockers.length) || !valid;
      }
    } else {
      b.textContent = state.drawing
        ? 'Drawing…'
        : state.reading
          ? 'Reading comments…'
          : state.preparing
            ? 'Preparing draw…'
            : 'Draw privately';
      b.disabled =
        busy ||
        !valid ||
        (state.privateReady && (!eligible || want > eligible || (this.incomplete() && !state.ack.checked)));
    }
    b.classList.toggle('rt-raffle-confirm', pub && r.confirm);
    if (state.view === 'rules') {
      if (pub && r.phase === 'creating') this.setNote(r.progress || 'Reddit Raffler is drawing…');
      else if (pub && r.phase === 'error')
        this.setNote('Reddit Raffler: ' + String(r.error).replace(/\.$/, '') + '.', { alert: true });
      else if (pub && r.confirm)
        this.setNote('This creates a permanent public page on redditraffler.com and can’t be redone.', {
          alert: true
        });
      else if (pub && blockers.length && (r.phase === 'none' || r.override))
        this.setNote('Reddit Raffler ' + blockers.join(', ') + '.');
      else if (pub && this.unverifiedOwn() && !r.override)
        this.setNote(
          r.signedIn && r.signedIn.toLowerCase() === state.post.author.toLowerCase()
            ? 'This raffle is unverified. Run it yourself to create a verified draw; Reddit Raffler allows one per post.'
            : 'This raffle is unverified. Sign in as u/' + state.post.author + ' to run it yourself.'
        );
      else if (pub) this.setNote('');
    }
    state.again.disabled = state.drawing || !eligible;
  },
  primaryAction(this: Raffle) {
    const state = this.dialog;
    if (!state || state.drawButton.disabled) return;
    if (state.mode === 'public') this.runOfficial();
    else this.drawWinners();
  }
};
