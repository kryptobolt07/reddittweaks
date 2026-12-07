import type { UnifiedSearch } from './controller';

export const menusMethods = {
  positionMenu(this: UnifiedSearch) {
    if (this.popover.hidden) return;
    const bar = this.bar?.getBoundingClientRect(),
      trigger = this.controlButtons.filter.getBoundingClientRect();
    if (!bar?.width) return;
    const scale = bar.width / (this.bar.offsetWidth || bar.width) || 1,
      width = bar.width / scale,
      isTips = this.filterSection === 'tips',
      narrowTips = isTips && width <= 360;
    if (narrowTips) {
      this.popover.style.left = '8px';
      this.popover.style.right = '8px';
      this.popover.style.width = 'auto';
    } else {
      this.popover.style.left = '';
      this.popover.style.width = '';
      const menuWidth =
        this.popover.getBoundingClientRect().width / scale || Math.min(isTips ? 320 : 260, width - 16);
      this.popover.style.right =
        Math.min(Math.max(8, width - menuWidth - 8), Math.max(8, (bar.right - trigger.right) / scale)) + 'px';
    }
    this.popover.style.top = (trigger.bottom - bar.top) / scale + 4 + 'px';
    const containerBottom = this.container?.getBoundingClientRect?.().bottom || 0,
      viewportBottom = globalThis.innerHeight || 0,
      limitBottom =
        containerBottom > 0 && viewportBottom > 0
          ? Math.min(containerBottom, viewportBottom)
          : containerBottom || viewportBottom;
    if (limitBottom > 0 && trigger.bottom > 0) {
      const avail = Math.max(160, Math.floor((limitBottom - trigger.bottom) / scale - 12));
      this.popover.style.maxHeight = Math.min(520, avail) + 'px';
    }
  },
  showMenu(this: UnifiedSearch, name = 'filter') {
    if (this.searchDismissed && !this.roomOnly) this.open(false);
    this.closeSuggestions();
    if (!this.popover.hidden) {
      this.closeMenu();
      return;
    }
    this.datePicker?.close(false);
    this.menuName = 'filter';
    this.filterSection = '';
    this.popover.hidden = false;
    this.popover.setAttribute('role', 'menu');
    this.popover.setAttribute('aria-label', 'Search filters');
    this.popover.replaceChildren();
    this.buildFilters();
    this.controlButtons.filter.setAttribute('aria-expanded', 'true');
    this.popover.style.left = 'auto';
    this.popover.style.right = '8px';
    this.popover.style.transform = 'none';
    this.positionMenu();
  },
  closeMenu(this: UnifiedSearch, focus = false) {
    const name = this.menuName;
    this.filterSection = '';
    this.popover.classList.remove('menu-popover-tips');
    this.popover.style.width = '';
    this.popover.style.maxHeight = '';
    this.popover.hidden = true;
    this.menuName = '';
    for (const [key, el] of Object.entries(this.controlButtons))
      if (key !== 'date') el.setAttribute('aria-expanded', 'false');
    if (focus && name) this.controlButtons[name].focus({ preventScroll: true });
  },
  toggleDate(this: UnifiedSearch) {
    if (this.searchDismissed) this.open(false);
    this.closeSuggestions();
    this.closeMenu();
    if (this.datePicker?.open) this.datePicker.close();
    else this.datePicker?.show();
    this.controlButtons.date?.setAttribute('aria-expanded', String(Boolean(this.datePicker?.open)));
  }
};
