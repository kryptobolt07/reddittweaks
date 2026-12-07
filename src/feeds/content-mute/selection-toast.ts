import type { Controller } from './controller';
import { env } from './env';
import { UNITS } from './dom';
import { muteIconSvg } from './presentation';

export const selectionToastMethods = {
  // Text picked on the page, from the right-click menu or the button beside a touch selection. A word or short phrase
  // is muted at once, with Undo and Edit; a longer one opens the manager, since few posts repeat it word for word.
  muteSelection(this: Controller, text: unknown) {
    if (this.dead || !this.settings.contentMuting || !this.settings.muteSelection) return;
    const rule = env.Model.ruleFromText(text);
    if (!rule) {
      this.showToast('There is no word in that selection to mute.');
      return;
    }
    if (rule.long) this.openMuteManager({ prefill: rule });
    else this.quickMute(rule);
  },

  // Touch: there is no right-click menu to add to, so a button waits while text of a post or comment is selected.
  onSelectionChange(this: Controller) {
    clearTimeout(this.selectionTimer);
    this.selectionTimer = this.win.setTimeout(() => this.syncSelectionButton(), 250);
  },

  syncSelectionButton(this: Controller) {
    const selection =
      this.settings.contentMuting && this.settings.muteSelection && !this.dead
        ? this.win.getSelection?.()
        : null;
    const node = selection && !selection.isCollapsed ? selection.anchorNode : null;
    const host = node && ((node.nodeType === 1 ? node : node.parentElement) as Element | null);
    const rule =
      host?.closest(UNITS) &&
      !host.closest('[contenteditable="true"], textarea, input, [data-rt-ui^="mute-"]')
        ? env.Model.ruleFromText(String(selection))
        : null;
    if (!rule) {
      this.selectionButton?.remove();
      this.selectionButton = null;
      return;
    }
    if (!this.selectionButton) {
      const btn = this.doc.createElement('button');
      btn.type = 'button';
      btn.className = 'rt-mute-selection';
      btn.setAttribute('data-rt-ui', 'mute-selection');
      // A press would clear the selection before the click could read it.
      for (const type of ['pointerdown', 'mousedown']) btn.addEventListener(type, (e) => e.preventDefault());
      btn.addEventListener('click', () => {
        const text = btn.dataset.rtText || '';
        this.win.getSelection?.()?.removeAllRanges?.();
        btn.remove();
        this.selectionButton = null;
        this.muteSelection(text);
      });
      btn.append(muteIconSvg(this.doc, 16), this.doc.createElement('span'));
      (this.doc.body || this.doc.documentElement).append(btn);
      this.selectionButton = btn;
    }
    this.selectionButton.dataset.rtText = String(selection).slice(0, 1000);
    this.selectionButton.lastElementChild!.textContent =
      'Mute ' + (rule.kind === 'keyword' ? `“${rule.pattern}”` : env.Model.reasonLabel(rule as RTMuteRule));
  },

  watchSelection(this: Controller, on: boolean) {
    if (on === Boolean(this.onSelection)) return;
    if (on) {
      this.onSelection = () => this.onSelectionChange();
      this.doc.addEventListener('selectionchange', this.onSelection);
      return;
    }
    this.doc.removeEventListener('selectionchange', this.onSelection!);
    this.onSelection = null;
    clearTimeout(this.selectionTimer);
    this.selectionButton?.remove();
    this.selectionButton = null;
  },

  // One message at a time, at the bottom of the window, gone after a few seconds.
  showToast(this: Controller, text: string, buttons: [string, string, () => unknown][] = []) {
    this.toast?.remove();
    clearTimeout(this.toastTimer);
    const toast = this.doc.createElement('div');
    toast.className = 'rt-mute-toast';
    toast.setAttribute('data-rt-ui', 'mute-toast');
    toast.setAttribute('role', 'status');
    toast.setAttribute('aria-live', 'polite');

    const label = this.doc.createElement('span');
    label.textContent = text;
    toast.append(label);
    for (const [name, cls, run] of buttons) {
      const btn = this.doc.createElement('button');
      btn.type = 'button';
      btn.className = cls;
      btn.textContent = name;
      btn.addEventListener('click', () => {
        clearTimeout(this.toastTimer);
        toast.remove();
        if (this.toast === toast) this.toast = null;
        run();
      });
      toast.append(btn);
    }
    (this.doc.body || this.doc.documentElement).append(toast);
    this.toast = toast;
    this.toastTimer = this.win.setTimeout(() => {
      toast.remove();
      if (this.toast === toast) this.toast = null;
    }, 6000);
  },

  showUndoToast(this: Controller, rule: RTMuteRule, { duplicate = false }: { duplicate?: boolean } = {}) {
    const label =
      rule.kind === 'keyword' && rule.matchMode !== 'regex'
        ? `“${rule.pattern}”`
        : env.Model.reasonLabel(rule);
    this.showToast(
      duplicate ? `${label} is already muted` : `Muted ${label}`,
      (
        [
          ['Edit', 'rt-mute-toast-edit', () => this.openMuteManager({ edit: rule.id })],
          [
            'Undo',
            'rt-mute-toast-undo',
            async () => {
              const res = await this.send({ action: 'remove-rule', id: rule.id });
              if (res?.ok && res.store) this.setStore(res.store, { scan: true });
            }
          ]
        ] as [string, string, () => unknown][]
      ).filter(([name]) => !duplicate || name === 'Edit')
    );
  }

  // --- Native Reddit Mute Rules Manager (rpl-modal-card + RTFeedFilters.subredditPanel + RTFeedSheet) ---
};
