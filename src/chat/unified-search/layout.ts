import type { UnifiedSearch } from './controller';

export const layoutMethods = {
  syncNativeAppearance(this: UnifiedSearch, force = false) {
    if (!this.adapter.chatListMetrics) return;
    const now = Date.now();
    if (!force && this.appearanceSignature && now - this.appearanceReadAt! < 250) return;
    this.appearanceReadAt = now;
    const metrics = this.adapter.chatListMetrics(this.container);
    if (!metrics) return;
    const signature = JSON.stringify(metrics);
    if (signature === this.appearanceSignature) return;
    for (const key of Object.keys(this.nativeAppearance || {}))
      if (!(key in metrics)) this.host.style.removeProperty(key);
    for (const [key, value] of Object.entries(metrics)) this.host.style.setProperty(key, value);
    // Colours never change a row's height: only sizes, fonts and spacing discard the measured heights. Font loads and
    // theme changes (opening a room loads fonts) re-read these metrics; they used to blank the signature first, so
    // every one cleared all heights and the list jumped and kept correcting itself while scrolling.
    const geometry = (values: Record<string, string> | undefined) =>
      JSON.stringify(Object.entries(values || {}).filter(([key]) => !/-color$/.test(key)));
    const resized = geometry(metrics) !== geometry(this.nativeAppearance);
    this.nativeAppearance = metrics;
    this.appearanceSignature = signature;
    this.nativeRowHeight = parseFloat(metrics['--rcs-row-min-height']) || 64;
    if (resized) this.invalidateHeights();
  },
  // Measured heights are about to be replaced by estimates: keep the row on screen where it is (restored in updateLayout).
  invalidateHeights(this: UnifiedSearch) {
    if (!this.layoutViewport && this.items?.length && this.panel && !this.panel.hidden)
      this.layoutViewport = this.captureViewport();
    this.messageHeights.clear();
    this.keyHeights?.clear();
    this.itemsStamp = '';
    this.renderedWindow = '';
  },
  updateLayout(this: UnifiedSearch, force = false) {
    if (this.queryPending) {
      this.layoutDirty = true;
      return;
    }
    this.layoutDirty = false;
    this.syncNativeAppearance(
      force
    ); /* The list's bar keeps Reddit's standard 52 px toolbar: the open conversation's header height varies per chat, and following it squeezed this bar on every switch. */
    this.host.style.removeProperty('--rcs-native-header-height');
    const containerRect = this.container.getBoundingClientRect(),
      available = containerRect.bottom - this.host.getBoundingClientRect().bottom,
      listHeight = `${available > 50 ? available : 320}px`,
      calendarHeight = `${Math.max(180, available > 50 ? available - 8 : 312)}px`;
    if (this.lastListHeight !== listHeight) {
      this.lastListHeight = listHeight;
      this.host.style.setProperty('--rcs-list-height', listHeight);
    }
    if (this.lastCalendarHeight !== calendarHeight) {
      this.lastCalendarHeight = calendarHeight;
      this.host.style.setProperty('--rcs-calendar-height', calendarHeight);
    }
    let compact = false;
    for (
      let current: Element | null = this.container;
      current;
      current = current.parentElement || current.getRootNode?.().host!
    ) {
      if (
        current.id === 'resizable' ||
        current.shadowRoot?.querySelector('#resizable,button[aria-label="Maximize chat view"]')
      )
        compact = true;
    }
    this.host.toggleAttribute('data-rcs-compact', compact);
    this.positionMenu();
    const width = containerRect.width || 280;
    if (this.messageWidth !== width) {
      this.messageWidth = width;
      this.invalidateHeights();
    }
    this.snippetMax = Math.max(48, Math.min(220, Math.floor((width - 100) / 6) * 3 - 8));
    if (this.itemsStamp === '' && this.items.length) {
      this.makeItems();
      this.renderWindow();
    }
    const viewport = this.layoutViewport;
    this.layoutViewport = null;
    if (viewport && this.items.length) this.restoreViewport(viewport);
  }
};
