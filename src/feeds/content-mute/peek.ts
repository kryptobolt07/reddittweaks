import type { Controller } from './controller';
import { isPhone, muteIconSvg } from './presentation';

export const peekMethods = {
  syncOpenPostBanner(
    this: Controller,
    postEl: Element | null | undefined,
    postId: string,
    hit: RTMuteHit | null | undefined
  ) {
    if (!postEl || !hit || !postId) {
      this.openPostBanner?.remove();
      this.openPostBanner = null;
      return;
    }
    if (!this.openPostBanner) {
      const banner = this.doc.createElement('div');
      banner.className = 'rt-mute-open-post-banner';
      banner.setAttribute('data-rt-ui', 'mute-open-banner');
      banner.setAttribute('role', 'status');
      const text = this.doc.createElement('span');
      const dismiss = this.doc.createElement('button');
      dismiss.type = 'button';
      dismiss.className = 'rt-mute-inline-btn';
      dismiss.textContent = 'Dismiss';
      dismiss.addEventListener('click', () => {
        this.dismissedBanners.add(postId);
        banner.remove();
        this.openPostBanner = null;
      });
      banner.append(text, dismiss);
      this.openPostBanner = banner;
    }
    const msg = `This post matches your mute rule (${hit.reason}).`;
    const span = this.openPostBanner.querySelector('span');
    if (span && span.textContent !== msg) span.textContent = msg;
    if (this.openPostBanner.nextElementSibling !== postEl) {
      postEl.before(this.openPostBanner);
    }
  },

  syncPeekBar(this: Controller, count: number, isPostPage: boolean) {
    if (!this.settings.muteShowPeek || count <= 0) {
      this.peekBar?.remove();
      this.peekBar = null;
      if (count <= 0 && this.peekActive && !this.peekLeaving) this.setPeek(false, { rescan: false });
      return;
    }

    // Phones: a small count in a row that is already there (Sort & filter, the new-comments bar), with the rest in a
    // sheet. Computers: a bar.
    const phone = isPhone(this.win) && Boolean(this.win.RTFeedSheet || globalThis.RTFeedSheet);
    const controlsRow = !isPostPage ? this.doc.querySelector('.rt-community-controls') : null;
    const unreadBar = isPostPage ? this.doc.querySelector('[data-rt-ui="unread-bar"]') : null;
    const mountTarget = isPostPage
      ? unreadBar || this.doc.querySelector('shreddit-comment-tree')
      : controlsRow ||
        this.doc.querySelector('shreddit-feed') ||
        this.doc.querySelector('[data-testid="search-sdui-post"]')?.parentElement;
    if (!mountTarget) return;

    if (!this.peekBar) {
      const bar = this.doc.createElement('div');
      bar.className = 'rt-mute-peek-bar';
      bar.setAttribute('data-rt-ui', 'mute-peek');
      const label = this.doc.createElement('span');
      label.className = 'rt-mute-peek-label';
      const showBtn = this.doc.createElement('button');
      showBtn.type = 'button';
      showBtn.className = 'rt-mute-peek-action';
      showBtn.dataset.rtMutePeekToggle = 'true';
      showBtn.addEventListener('click', () => {
        if (this.peekBar?.dataset.phone === 'true') this.openPeekSheet();
        else this.setPeek(!this.peekActive);
      });
      const manageBtn = this.doc.createElement('button');
      manageBtn.type = 'button';
      manageBtn.className = 'rt-mute-peek-action rt-mute-peek-action-subtle';
      manageBtn.dataset.rtMuteManage = 'true';
      manageBtn.textContent = 'Filters';
      manageBtn.title = 'Manage mute rules';
      manageBtn.addEventListener('click', () => this.openMuteManager());
      const chip = this.doc.createElement('button');
      chip.type = 'button';
      chip.className = 'rt-mute-peek-chip';
      chip.setAttribute('aria-haspopup', 'dialog');
      const chipCount = this.doc.createElement('span');
      const chipWord = this.doc.createElement('span');
      chipWord.className = 'rt-mute-peek-word';
      chip.append(muteIconSvg(this.doc, 14), chipCount, chipWord);
      chip.addEventListener('click', () => this.openPeekSheet());
      bar.append(muteIconSvg(this.doc, 15), label, showBtn, manageBtn, chip);
      this.peekBar = bar;
    }

    const noun = isPostPage ? (count === 1 ? 'comment' : 'comments') : count === 1 ? 'post' : 'posts';
    const label = this.peekBar.querySelector('.rt-mute-peek-label');
    const showBtn = this.peekBar.querySelector('[data-rt-mute-peek-toggle]');
    this.peekBar.dataset.active = this.peekActive ? 'true' : 'false';
    this.peekBar.dataset.phone = phone ? 'true' : 'false';
    const chip = this.peekBar.querySelector<HTMLElement>('.rt-mute-peek-chip')!,
      inBar = Boolean(phone && unreadBar);
    this.peekBar.dataset.inBar = String(inBar);
    const [chipCount, chipWord] = chip.querySelectorAll('span'),
      word = this.peekActive ? ' shown' : ' muted';
    if (chipCount.textContent !== String(count)) chipCount.textContent = String(count);
    if (chipWord.textContent !== word) chipWord.textContent = word;
    chip.setAttribute('aria-label', `${count} muted ${noun}${this.peekActive ? ', shown' : ''}`);
    if (label) {
      const text = this.peekActive ? `Showing ${count} muted ${noun}` : `${count} muted ${noun}`;
      if (label.textContent !== text) label.textContent = text;
    }
    const action = this.peekActive ? 'Hide' : 'Show';
    if (showBtn && showBtn.textContent !== action) showBtn.textContent = action;

    if (phone && unreadBar) {
      // After the cutoff button, before the bar's own actions.
      const actions = unreadBar.querySelector('.rt-unread-actions');
      if (this.peekBar.parentElement !== unreadBar || this.peekBar.nextElementSibling !== actions)
        unreadBar.insertBefore(this.peekBar, actions);
    } else if (controlsRow) {
      if (this.peekBar.parentElement !== controlsRow) controlsRow.append(this.peekBar);
    } else if (!this.peekBar.isConnected || this.peekBar.nextElementSibling !== mountTarget) {
      mountTarget.before(this.peekBar);
    }
  },

  openPeekSheet(this: Controller) {
    const Sheet = this.win.RTFeedSheet || globalThis.RTFeedSheet,
      chip = this.peekBar?.querySelector<HTMLElement>('.rt-mute-peek-chip');
    if (!Sheet || !chip) return;
    Sheet.open({
      title: chip
        .getAttribute('aria-label')!
        .replace(/, shown$/, '')
        .replace(/^./, (c) => c.toUpperCase()),
      returnFocus: chip,
      build: (_body, ui) => {
        ui.row({
          label: this.peekActive ? 'Hide them' : 'Show them',
          subtitle: 'On this page only',
          onSelect: () => {
            this.setPeek(!this.peekActive);
          }
        });
        ui.row({
          label: 'Mute words & filters',
          chevron: true,
          onSelect: () => {
            this.openMuteManager();
          }
        });
      }
    });
  },

  setPeek(this: Controller, active: boolean, { rescan = true }: { rescan?: boolean } = {}) {
    this.peekActive = Boolean(active);
    this.peekLeaving = null;
    if (this.peekActive) {
      this.doc.documentElement.setAttribute('data-rt-mute-peek', 'true');
      for (const el of this.doc.querySelectorAll('[data-rt-muted="true"]')) {
        globalThis.RTSmoothScroll?.reveal?.(el);
      }
    } else {
      this.doc.documentElement.removeAttribute('data-rt-mute-peek');
    }
    if (rescan && this.settings.contentMuting) this.applyAll();
    // The row it sits in may need to fit the other word.
    this.doc.dispatchEvent(new this.win.CustomEvent('rt:mutes-applied'));
  }

  // --- Quick Mute from Post ⋯ Menu + 5s Undo Toast ---
};
