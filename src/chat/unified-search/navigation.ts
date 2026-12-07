import type { UnifiedSearch } from './controller';
import type { ChatRecord } from './types';

interface NavigationMethods {
  openChat(chat: ChatRecord): Promise<void>;
  clearJump(): void;
  cancelJump(): void;
  highlightMessage(record: RCSMessageRecord, generation: number, attempts?: number, nav?: number): void;
  openMessage(record: RCSMessageRecord): Promise<void>;
}

export const navigationMethods: NavigationMethods = {
  async openChat(this: UnifiedSearch, chat: ChatRecord) {
    this.cancelJump();
    this.returnViewport = this.captureViewport();
    this.lastScrollTop = this.results.scrollTop;
    this.navigating = false;
    this.saveRecent();
    this.selectedKey = 'chat:' + chat.id;
    this.selectedRoomId = chat.id;
    this.renderWindow();
    try {
      if (globalThis.RCSData) await RCSData!.request('open', { roomId: chat.id }).promise;
      else {
        const row = this.adapter.conversationNode?.(chat) || chat.element;
        if (!row?.isConnected) throw Error('This conversation cannot be opened yet.');
        (row as HTMLElement).click();
      }
    } catch (error) {
      this.notice = (error as Error).message;
      this.updateControls();
    }
  },
  clearJump(this: UnifiedSearch) {
    clearTimeout(this.jumpRetry!);
    this.jumpRetry = null;
    this.stopJumpScroll?.();
    this.stopJumpScroll = null;
    this.jumpTask = null;
  },
  cancelJump(this: UnifiedSearch) {
    this.navigationGeneration = (this.navigationGeneration || 0) + 1;
    this.jumpTask?.cancel?.();
    this.clearJump();
    this.navigationNotice = '';
  },
  highlightMessage(
    this: UnifiedSearch,
    record: RCSMessageRecord,
    generation: number,
    attempts = 40,
    nav: number | undefined = this.navigationGeneration
  ) {
    const isCurrent = () =>
      !this.destroyed && generation === this.generation && nav === this.navigationGeneration;
    if (!isCurrent()) return;
    const rooms = [
      ...new Set(
        (this.adapter.chatRoots?.() || []).flatMap((root) =>
          this.adapter.queryAll(this.adapter.selectors.room, root)
        )
      )
    ].filter((room) => this.adapter.roomKey(room) === record.roomId);
    const target = rooms
      .flatMap((room) => this.adapter.messages?.(room, { includeNontext: true }) || [])
      .find((message) => message.id === record.id)?.element;
    if (!target || !this.adapter.revealMessage?.(target, this.queryValue(), {}, isCurrent)) {
      if (attempts > 0)
        this.jumpRetry = setTimeout(() => this.highlightMessage(record, generation, attempts - 1, nav), 100);
      else {
        this.clearJump();
        this.navigationNotice = 'Message could not be displayed. Retry opening it.';
        this.updateControls();
      }
      return;
    }
    this.navigating = false;
    this.clearJump();
    this.selectedKey = 'message:' + record.roomId + ':' + record.id;
    this.navigationNotice = '';
    this.updateControls();
    this.renderWindow();
  },
  async openMessage(this: UnifiedSearch, record: RCSMessageRecord) {
    this.returnViewport = this.captureViewport();
    this.lastScrollTop = this.results.scrollTop;
    this.saveRecent();
    this.cancelJump();
    const generation = this.generation,
      nav: number | undefined = this.navigationGeneration;
    this.stopJumpScroll = this.adapter.watchJumpScroll?.(record.roomId!, () => {
      this.cancelJump();
      this.updateControls();
    });
    this.navigationNotice = 'Opening message…';
    this.updateControls();
    try {
      if (!globalThis.RCSData) throw Error('Native message navigation is unavailable.');
      const task = RCSData!.request(
        'jump',
        { roomId: record.roomId, eventId: record.id, thread: Boolean(record.thread) },
        (progress) => {
          if (this.destroyed || generation !== this.generation || nav !== this.navigationGeneration) return;
          this.navigationNotice = (progress as { label?: string } | undefined)?.label || 'Opening message…';
          this.updateControls();
        }
      );
      this.jumpTask = task;
      await task.promise;
      if (!this.destroyed && generation === this.generation && nav === this.navigationGeneration)
        this.highlightMessage(record, generation, 40, nav);
    } catch (error) {
      if (generation !== this.generation || this.destroyed || nav !== this.navigationGeneration) return;
      this.clearJump();
      this.navigationNotice = (error as Error).message;
      this.updateControls();
    }
  }
};
