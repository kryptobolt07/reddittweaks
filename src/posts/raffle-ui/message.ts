import type { SendOutcome, Winner } from '../raffle-ui-types';
import { MOBILE } from './constants';
import type { Raffle } from './controller';
import { make, n, wait } from './helpers';

export const messageMethods = {
  /* B7: message the winners through Reddit chat, as you. Separate chats (one private chat each, reusing an existing
     one) or one group chat. Sending needs a second, explicit confirmation and reports each recipient's outcome. */
  openMessage(this: Raffle) {
    const state = this.dialog;
    if (!state?.result?.winners.length) return;
    if (!state.chat) {
      const title = (state.post.title || 'this post').slice(0, 120);
      state.chat = {
        mode: 'direct',
        confirm: false,
        sending: false,
        done: false,
        outcomes: new Map(),
        recipients: [...state.result.winners],
        excluded: [],
        text: 'Congratulations {user}! You won the raffle on this post: {link}',
        groupName: ('Raffle: ' + title).slice(0, 64)
      };
    }
    this.renderMessage();
    this.showView('message');
  },
  fill(this: Raffle, template: string, winners: Winner[]) {
    const title = (this.dialog!.post.title || 'this post').slice(0, 300),
      link = this.dialog!.post.permalink ? 'https://www.reddit.com' + this.dialog!.post.permalink : '';
    return template
      .replace(/\{user\}/g, winners.map((w) => 'u/' + w.author).join(', '))
      .replace(/\{title\}/g, title)
      .replace(/\{link\}/g, link)
      .slice(0, 10000);
  },
  renderMessage(this: Raffle) {
    const state = this.dialog!,
      chat = state.chat!,
      winners = state.result!.winners,
      box = state.messageView;
    box.replaceChildren();
    const field = (label: string, control: HTMLElement, hint?: string) => {
      const wrap = make('label', 'rt-raffle-mini');
      wrap.append(make('span', 'rt-raffle-row-caption rt-raffle-field-title', label), control);
      if (hint) {
        const h = make('span', 'rt-raffle-row-caption', hint);
        h.id = 'rt-raffle-hint-' + label.replace(/\W+/g, '').toLowerCase();
        control.setAttribute('aria-describedby', h.id);
        wrap.append(h);
      }
      return wrap;
    };
    const locked = chat.sending || chat.done;
    // Two sections, winners only: who gets the message (× removes), and who doesn't (click to add back).
    const person = (winner: Winner, section: 'to' | 'out') => {
      const li = make('li', 'rt-raffle-person');
      li.dataset.rtRecipient = winner.author;
      const outcome = chat.outcomes.get(winner.author),
        movable = !locked && outcome?.state !== 'sent';
      const move = () => {
        if (section === 'to') {
          chat.recipients = chat.recipients.filter((w) => w !== winner);
          chat.excluded.push(winner);
        } else {
          chat.excluded = chat.excluded.filter((w) => w !== winner);
          chat.recipients.push(winner);
        }
        chat.confirm = false;
        this.renderMessage();
      };
      if (section === 'out' && movable) {
        const chip = make('button', 'rt-raffle-person-chip');
        chip.type = 'button';
        chip.setAttribute('aria-label', 'Add u/' + winner.author + ' back');
        chip.append(this.avatarEl(winner, 24), make('span', 'rt-raffle-person-name', 'u/' + winner.author));
        chip.addEventListener('click', move);
        li.append(chip);
      } else
        li.append(this.avatarEl(winner, 24), make('span', 'rt-raffle-person-name', 'u/' + winner.author));
      if (outcome) {
        const tag = make('span', 'rt-raffle-person-state', outcome.text);
        tag.dataset.state = outcome.state;
        li.append(tag);
      }
      if (section === 'to' && movable) {
        const b = make('button', 'rt-raffle-person-action', '×');
        b.type = 'button';
        b.setAttribute('aria-label', 'Remove u/' + winner.author);
        b.addEventListener('click', move);
        li.append(b);
      }
      return li;
    };
    const toLabel = make(
      'span',
      'rt-raffle-row-caption rt-raffle-field-title',
      'Sending to (' + n(chat.recipients.length) + ')'
    );
    toLabel.tabIndex = -1;
    const people = make('ul', 'rt-raffle-people');
    people.setAttribute('aria-label', 'Recipients');
    for (const winner of chat.recipients) people.append(person(winner, 'to'));
    if (!chat.recipients.length)
      people.append(make('li', 'rt-raffle-row-caption', 'No one. Click a winner below to add them back.'));
    const toWrap = make('div', 'rt-raffle-mini');
    toWrap.append(toLabel, people);
    const outWrap = make('div', 'rt-raffle-mini');
    outWrap.hidden = !chat.excluded.length;
    outWrap.append(
      make('span', 'rt-raffle-row-caption rt-raffle-field-title', 'Not included · click to add back')
    );
    const others = make('ul', 'rt-raffle-people rt-raffle-people-out');
    others.setAttribute('aria-label', 'Not included');
    for (const winner of chat.excluded) others.append(person(winner, 'out'));
    outWrap.append(others);
    const modes = make('div', 'rt-raffle-modes');
    modes.setAttribute('role', 'radiogroup');
    modes.setAttribute('aria-label', 'How to send');
    for (const [value, label, caption] of [
      ['direct', 'Separate chats', 'Each winner gets a private chat with you'],
      ['group', 'One group chat', 'Winners can see each other']
    ] as const) {
      const option = make('label', 'rt-raffle-row rt-raffle-mode');
      const text = make('span', 'rt-raffle-row-text');
      text.append(make('span', 'rt-raffle-row-label', label), make('span', 'rt-raffle-row-caption', caption));
      const radio = make('input');
      radio.type = 'radio';
      radio.name = 'rt-raffle-mode';
      radio.value = value;
      radio.checked = chat.mode === value;
      radio.disabled =
        chat.sending || chat.done || [...chat.outcomes.values()].some((o) => o.state === 'sent');
      radio.addEventListener('change', () => {
        chat.mode = value;
        chat.confirm = false;
        this.renderMessage();
      });
      option.append(text, radio);
      modes.append(option);
      if (chat.recipients.length > 100 && value === 'group') radio.disabled = true;
    }
    const name = make('input', 'rt-raffle-input');
    name.type = 'text';
    name.maxLength = 64;
    name.dataset.rtField = 'group-name';
    name.value = chat.groupName;
    name.disabled = chat.sending || chat.done;
    name.addEventListener('input', () => {
      chat.groupName = name.value;
      chat.confirm = false;
      this.syncSend();
    });
    const area = make('textarea', 'rt-raffle-input rt-raffle-textarea');
    area.rows = 3;
    area.maxLength = 2000;
    area.value = chat.text;
    area.disabled = chat.sending || chat.done;
    const preview = make('p', 'rt-raffle-preview m-0');
    const updatePreview = () => {
      const to = chat.recipients.length ? chat.recipients : winners;
      preview.textContent = this.fill(chat.text, chat.mode === 'group' ? to : to.slice(0, 1));
    };
    area.addEventListener('input', () => {
      chat.text = area.value;
      chat.confirm = false;
      updatePreview();
      this.syncSend();
    });
    updatePreview();
    const previewWrap = make('details', 'rt-raffle-mini rt-raffle-preview-wrap');
    previewWrap.open = !globalThis.matchMedia?.(MOBILE)?.matches;
    previewWrap.append(
      make(
        'summary',
        'rt-raffle-row-caption rt-raffle-field-title',
        chat.mode === 'group' ? 'Preview' : 'Preview for u/' + (chat.recipients[0] || winners[0]).author
      ),
      preview
    );
    box.append(toWrap, outWrap, modes);
    if (chat.mode === 'group') box.append(field('Group name', name));
    box.append(field('Message', area, '{user}, {title} and {link} are filled in for each chat'), previewWrap);
    this.syncSend();
  },
  syncSend(this: Raffle) {
    const state = this.dialog,
      chat = state?.chat;
    if (!chat) return;
    const remaining = chat.recipients.filter((w) => chat.outcomes.get(w.author)?.state !== 'sent'),
      count = remaining.length,
      retry = count < chat.recipients.length;
    state.send.disabled =
      chat.sending ||
      chat.done ||
      !chat.text.trim() ||
      !count ||
      (chat.mode === 'group' && chat.groupStarted!);
    state.send.textContent = chat.done
      ? 'Sent'
      : chat.sending
        ? 'Sending…'
        : chat.confirm
          ? 'Confirm: send ' +
            (chat.mode === 'group' ? 'to the group' : n(count) + ' ' + (count === 1 ? 'message' : 'messages'))
          : chat.mode === 'group'
            ? 'Start group chat'
            : retry
              ? 'Send to the remaining ' + n(count)
              : 'Send to ' + n(count) + ' ' + (count === 1 ? 'winner' : 'winners');
    state.send.classList.toggle('rt-raffle-confirm', chat.confirm);
    state.msgBack.disabled = chat.sending;
    // The footer note (beside the button, in view on phones) holds the warning or the last send's outcome.
    if (state.view !== 'message') return;
    if (chat.confirm)
      this.setNote('Messages are sent from your account and can’t be unsent.', { alert: true });
    else if (chat.summary) this.setNote(chat.summary, { alert: Boolean(chat.failed) });
    else if (!chat.sending) this.setNote('');
  },
  async sendMessages(this: Raffle) {
    const state = this.dialog,
      chat = state?.chat;
    if (!chat || chat.sending || chat.done) return;
    if (!chat.confirm) {
      chat.confirm = true;
      this.syncSend();
      return;
    }
    chat.sending = true;
    chat.confirm = false;
    chat.summary = '';
    this.renderMessage();
    // Only people not reached yet: a second send (after failures) never repeats a delivered message.
    const winners = chat.recipients.filter((w) => chat.outcomes.get(w.author)?.state !== 'sent'),
      set = (winner: Winner, stateName: SendOutcome, text: string) => {
        chat.outcomes.set(winner.author, { state: stateName, text });
        const li = state.messageView.querySelector('[data-rt-recipient="' + CSS.escape(winner.author) + '"]');
        if (li) {
          li.querySelector('.rt-raffle-person-state')?.remove();
          const tag = make('span', 'rt-raffle-person-state', text);
          tag.dataset.state = stateName;
          li.append(tag);
        }
      };
    let sent = 0,
      failed = 0,
      stopped = '';
    try {
      const ready = await this.read({ action: 'chat-status' }, { timeout: 15000 });
      if (!ready?.ready)
        throw Error('Reddit chat isn’t available on this page. Reload the page and try again.');
      // Chat IDs come from each winner's account (the bridge only messages accounts it resolved here).
      const ids = new Map<string, string>();
      for (const winner of winners) {
        if (this.dialog !== state) return;
        try {
          const account = await this.account(winner.author);
          if (account?.userId) ids.set(winner.author, account.userId);
          else set(winner, 'failed', 'Account unavailable');
        } catch {
          set(winner, 'failed', 'Couldn’t look up the account');
        }
      }
      if (chat.mode === 'group') {
        const targets = winners.filter((w) => ids.has(w.author));
        this.setNote('Starting the group chat…');
        const result = await this.read(
          {
            action: 'chat-group',
            userIds: targets.map((w) => ids.get(w.author)),
            name: chat.groupName.trim(),
            text: this.fill(chat.text, targets)
          },
          { timeout: 60000 }
        );
        if (this.dialog !== state) return;
        const missed = new Set(result.failedInvites || []);
        for (const w of targets) {
          if (!result.sent) {
            set(w, 'failed', result.reason || 'Not sent');
            failed++;
          } else if (missed.has(ids.get(w.author)!)) {
            set(w, 'failed', 'Couldn’t be invited');
            failed++;
          } else {
            set(w, 'sent', 'In the group');
            sent++;
          }
        }
        if (!result.sent) stopped = result.reason || '';
        else chat.groupStarted = true;
      } else {
        let first = true;
        for (const winner of winners) {
          if (this.dialog !== state) return;
          if (!ids.has(winner.author)) {
            failed++;
            continue;
          }
          if (stopped) {
            set(winner, 'skipped', 'Not sent');
            continue;
          }
          if (!first) await wait(1500, state.controller.signal);
          first = false;
          set(winner, 'sending', 'Sending…');
          this.setNote('Sending ' + n(sent + failed + 1) + ' of ' + n(winners.length) + '…');
          let result;
          try {
            result = await this.read(
              { action: 'chat-send', userId: ids.get(winner.author), text: this.fill(chat.text, [winner]) },
              { timeout: 45000 }
            );
          } catch (error) {
            result = { sent: false, reason: (error as Error).message };
          }
          if (this.dialog !== state) return;
          if (result.sent) {
            sent++;
            set(winner, 'sent', result.existing ? 'Sent in your existing chat' : 'Sent');
          } else {
            failed++;
            set(winner, 'failed', result.reason || 'Not sent');
            if (result.rateLimited) stopped = result.reason!;
          }
        }
      }
    } catch (error) {
      if (this.dialog !== state) return;
      stopped = (error as Error).message;
      for (const w of winners) if (!chat.outcomes.has(w.author)) set(w, 'skipped', 'Not sent');
    }
    chat.sending = false;
    chat.done =
      chat.recipients.length > 0 &&
      chat.recipients.every((w) => chat.outcomes.get(w.author)?.state === 'sent');
    if (sent) state.saved = true;
    chat.failed = failed;
    chat.summary =
      (chat.mode === 'group'
        ? sent
          ? 'Group chat started with ' + n(sent) + ' ' + (sent === 1 ? 'winner' : 'winners') + '.'
          : 'The group chat wasn’t started.'
        : 'Sent to ' +
          n(sent) +
          ' of ' +
          n(winners.length) +
          ' ' +
          (winners.length === 1 ? 'winner' : 'winners') +
          '.') +
      (failed ? ' ' + n(failed) + ' failed.' : '') +
      (stopped ? ' ' + stopped : '');
    this.say(chat.summary);
    this.syncSend();
  }
};
