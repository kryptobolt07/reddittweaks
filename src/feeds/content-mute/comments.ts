import type { Controller } from './controller';
import { directDetails, ownCommentSlot, ownCommentMeta } from './dom';
import { muteIconSvg } from './presentation';

export const commentsMethods = {
  applyCommentMute(
    this: Controller,
    comment: Element,
    hit: RTMuteHit,
    { isTargetPermalink = false }: { isTargetPermalink?: boolean } = {}
  ) {
    let action = this.settings.muteCommentAction;
    const replies = this.settings.muteCommentReplies;
    // Never silently vanish a directly linked permalink comment; downgrade to 1-tap placeholder.
    if (isTargetPermalink && action === 'hide') action = 'placeholder';

    const details = directDetails(comment);
    const mark = (kind: string) => {
      if (
        comment.getAttribute('data-rt-muted-comment') === kind &&
        comment.getAttribute('data-rt-muted-reason') === hit.reason
      )
        return false;
      comment.setAttribute('data-rt-muted-comment', kind);
      comment.setAttribute('data-rt-muted-reason', hit.reason);
      return true;
    };
    let changed = false;

    if (
      (action === 'hide' && replies !== 'keep') ||
      (action === 'placeholder' && replies === 'hide' && !isTargetPermalink)
    ) {
      this.removeCommentPlaceholder(comment);
      this.removeCommentMetaChip(comment);
      comment.removeAttribute('data-rt-muted-comment');
      return this.setHidden(comment, hit);
    }

    if (comment.hasAttribute('data-rt-muted')) {
      comment.removeAttribute('data-rt-muted');
      comment.removeAttribute('data-rt-muted-reason');
      changed = true;
    }

    if (action === 'collapse' || (action === 'placeholder' && replies === 'collapse')) {
      this.removeCommentPlaceholder(comment);
      if (details && details.open) {
        details.open = false;
        details.removeAttribute('open');
        this.autoCollapsedComments.add(comment);
        changed = true;
      }
      if (mark('collapsed')) changed = true;
      this.ensureCommentMetaChip(comment, `Muted (${hit.reason})`);
      return changed;
    }

    // Hide only this comment's body/actionRow via placeholder while keeping #comment-children intact!
    this.removeCommentMetaChip(comment);
    if (mark('placeholder')) changed = true;
    this.ensureCommentPlaceholder(comment, hit.reason);
    return changed;
  },

  ensureCommentPlaceholder(this: Controller, comment: Element, reason: string) {
    const slot = ownCommentSlot(comment);
    if (!slot || !slot.parentElement) return;
    let bar = slot.parentElement.querySelector<HTMLElement>(':scope > [data-rt-mute-placeholder="true"]');
    if (!bar) {
      bar = this.doc.createElement('div');
      bar.className = 'rt-mute-comment-placeholder';
      bar.setAttribute('data-rt-mute-placeholder', 'true');
      bar.setAttribute('data-rt-ui', 'mute-placeholder');
      const label = this.doc.createElement('span');
      label.className = 'rt-mute-placeholder-text';
      const btn = this.doc.createElement('button');
      btn.type = 'button';
      btn.className = 'rt-mute-inline-btn';
      btn.textContent = 'Show';
      btn.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        this.revealedComments.add(comment);
        this.restoreComment(comment);
        this.refreshPeekBar();
        this.doc.dispatchEvent(new this.win.CustomEvent('rt:mutes-applied'));
      });
      bar.append(muteIconSvg(this.doc, 15), label, btn);
      slot.before(bar);
    }
    const text = `Muted comment (${reason})`;
    const label = bar.querySelector('.rt-mute-placeholder-text');
    if (label && label.textContent !== text) label.textContent = text;
  },

  removeCommentPlaceholder(this: Controller, comment: Element) {
    const slot = ownCommentSlot(comment);
    slot?.parentElement?.querySelector(':scope > [data-rt-mute-placeholder="true"]')?.remove();
  },

  ensureCommentMetaChip(this: Controller, comment: Element, text: string) {
    const meta = ownCommentMeta(comment);
    if (!meta) return;
    let chip = meta.querySelector<HTMLElement>('[data-rt-mute-chip="true"]');
    if (!chip) {
      chip = this.doc.createElement('span');
      chip.className = 'rt-mute-meta-chip';
      chip.setAttribute('data-rt-mute-chip', 'true');
      meta.append(chip);
    }
    if (chip.textContent !== text) chip.textContent = text;
  },

  removeCommentMetaChip(this: Controller, comment: Element) {
    const meta = ownCommentMeta(comment);
    meta?.querySelector('[data-rt-mute-chip="true"]')?.remove();
  },

  restoreComment(this: Controller, comment: Element) {
    this.trackMuted(comment, false);
    let changed = false;
    this.applied.delete(comment);
    if (comment.hasAttribute('data-rt-muted')) {
      comment.removeAttribute('data-rt-muted');
      comment.removeAttribute('data-rt-muted-reason');
      changed = true;
    }
    if (comment.hasAttribute('data-rt-muted-comment')) {
      comment.removeAttribute('data-rt-muted-comment');
      comment.removeAttribute('data-rt-muted-reason');
      changed = true;
    }
    this.removeCommentPlaceholder(comment);
    this.removeCommentMetaChip(comment);
    if (this.autoCollapsedComments.has(comment)) {
      this.autoCollapsedComments.delete(comment);
      const details = directDetails(comment);
      if (details && !details.open) {
        details.open = true;
        details.setAttribute('open', '');
        changed = true;
      }
    }
    return changed;
  },

  handleDetailsToggle(this: Controller, event: Event) {
    if (this.dead || !this.settings.contentMuting) return;
    const details = event?.target as HTMLDetailsElement | null;
    if (!details || details.tagName !== 'DETAILS' || !details.open) return;
    const comment = details.parentElement;
    if (comment?.tagName === 'SHREDDIT-COMMENT' && this.autoCollapsedComments.has(comment)) {
      // User manually expanded a mute-collapsed comment; respect their choice for this view!
      this.autoCollapsedComments.delete(comment);
      this.revealedComments.add(comment);
      this.restoreComment(comment);
      this.refreshPeekBar();
    }
  }
};
