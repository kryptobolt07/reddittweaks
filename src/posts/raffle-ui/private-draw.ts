import type { Raffle } from './controller';
import { env } from './env';
import { n } from './helpers';

export const privateDrawMethods = {
  // B5: private draw.
  async drawWinners(this: Raffle) {
    const state = this.dialog;
    if (!state || state.preparing || state.reading || state.drawing || state.chat?.sending) return;
    this.updateSummary();
    if (state.mode !== 'private' && state.view === 'rules') return;
    const rules = this.rules(),
      signal = state.controller.signal;
    state.preparing = true;
    state.form.inert = true;
    this.setNote('');
    this.updateSummary();
    try {
      if (!state.privateReady || state.scanTopLevel !== rules.topLevelOnly) await this.readEntries();
      if (this.dialog !== state || signal.aborted) return;
      this.updateSummary();
      if (state.error) return;
      if (this.incomplete() && !state.ack.checked) {
        this.setNote(
          'Some comments could not be read. Confirm that you want to draw from the loaded comments.',
          { alert: true }
        );
        return;
      }
      const pool = state.pool,
        available = this.availableCount();
      if (!pool?.candidates.length || rules.winners > available) {
        this.setNote(
          available
            ? 'Only ' +
                n(available) +
                ' ' +
                (available === 1 ? 'person is' : 'people are') +
                ' available. Choose between 1 and ' +
                n(available) +
                ' winners.'
            : 'No eligible entrants match these rules.',
          { alert: true }
        );
        return;
      }
      state.drawing = true;
      this.updateSummary();
      const drawnAt = Math.floor(Date.now() / 1000);
      const result = await env.R.draw(pool.candidates, rules, {
        lookup: (name) => this.account(name),
        random: this.random,
        signal,
        onProgress: ({ checked }) => {
          if (this.dialog === state && state.view === 'rules')
            this.setNote('Checking accounts… ' + n(checked));
        }
      });
      if (this.dialog !== state || signal.aborted) return;
      if (result.shortBy) {
        if (!result.skipped.unchecked)
          state.qualifiedRange = { key: this.qualificationKey(), count: result.winners.length };
        this.setNote(
          (result.winners.length
            ? 'Only ' +
              n(result.winners.length) +
              ' ' +
              (result.winners.length === 1 ? 'eligible person was' : 'eligible people were') +
              ' found. Choose between 1 and ' +
              n(result.winners.length) +
              ' winners.'
            : 'No eligible entrants match these rules.') +
            (result.skipped.unchecked ? ' Some accounts could not be checked; try again.' : ''),
          { alert: true }
        );
        return;
      }
      if (this.dialog !== state) return;
      state.drawing = false;
      state.draws++;
      state.saved = false;
      state.result = { ...result, rules, drawnAt, draw: state.draws };
      state.chat = null;
      this.renderResults(result, rules, drawnAt);
      this.showView('results');
      this.fillAccounts(result.winners);
      this.say(
        n(result.winners.length) + ' ' + (result.winners.length === 1 ? 'winner' : 'winners') + ' drawn.'
      );
    } catch (error) {
      if (this.dialog === state) {
        state.drawing = false;
        this.setNote('The draw stopped: ' + (error as Error).message.replace(/\.$/, '') + '.', {
          alert: true
        });
      }
    } finally {
      if (this.dialog === state) {
        state.preparing = false;
        state.drawing = false;
        state.form.inert = false;
        this.updateSummary();
        state.message.disabled = !state.result?.winners.length;
      }
    }
  },
  // Drawing again replaces the winners: it asks once, and the results say which draw this is.
  drawAgain(this: Raffle) {
    const state = this.dialog;
    if (!state || state.result?.official) return;
    if (!state.againConfirm) {
      state.againConfirm = true;
      state.again.textContent = 'Confirm: replace these winners';
      this.setNote(
        'A new draw replaces these winners. The results will say it’s draw ' + (state.draws + 1) + '.',
        { alert: true }
      );
      return;
    }
    state.againConfirm = false;
    state.again.textContent = 'Draw again';
    this.drawWinners();
  },
  // Account facts (age, karma, picture, chat ID), read once per dialog.
  account(this: Raffle, name: string) {
    const state = this.dialog!,
      key = name!.toLowerCase();
    if (!state.accounts.has(key)) {
      const pending = this.read(
        { action: 'raffle-user', username: name },
        { signal: state.controller.signal, timeout: 20000 }
      ).catch((error) => {
        if (state.accounts.get(key) === pending) state.accounts.delete(key);
        throw error;
      });
      state.accounts.set(key, pending);
    }
    return state.accounts.get(key)!;
  }
};
