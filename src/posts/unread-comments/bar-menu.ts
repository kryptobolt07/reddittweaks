import { VISIT_MENU_TITLE } from './constants';
import type { Controller } from './controller';
import { env } from './env';
import { isPermalinkPath, readCardCommentCount, svgGlyph } from './helpers';
import type { UnreadCutoffItem, UnreadCutoffOptions } from './types';

export const barMenuMethods = {
  buildBar(this: Controller): HTMLElement {
    const bar = this.doc.createElement('div');
    bar.className = 'rt-unread-bar';
    bar.setAttribute('data-rt-ui', 'unread-bar');
    bar.setAttribute('role', 'region');
    bar.setAttribute('aria-label', 'New comments');

    const trigger = this.doc.createElement('button');
    trigger.type = 'button';
    trigger.id = 'rt-unread-cutoff-trigger';
    trigger.className = 'rt-unread-trigger';
    trigger.setAttribute('aria-haspopup', 'menu');
    trigger.setAttribute('aria-expanded', 'false');
    trigger.setAttribute('aria-label', 'Highlight new comments');
    const dot = this.doc.createElement('span');
    dot.className = 'rt-unread-bar-dot';
    dot.setAttribute('aria-hidden', 'true');
    const triggerText = this.doc.createElement('span');
    triggerText.id = 'rt-unread-cutoff-value';
    triggerText.className = 'rt-unread-trigger-text';
    triggerText.textContent = 'Highlight new';
    // Phones show the count here, in place of the sentence and the separate count.
    const triggerShort = this.doc.createElement('span');
    triggerShort.className = 'rt-unread-trigger-short';
    triggerShort.textContent = 'New';
    trigger.append(dot, triggerText, triggerShort, svgGlyph(this.doc, 'caretDown', 16));
    trigger.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (this.menuPopup) this.closeCutoffMenu();
      else this.openCutoffMenu();
    });
    trigger.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        if (!this.menuPopup) this.openCutoffMenu();
      }
    });

    const countPill = this.doc.createElement('span');
    countPill.className = 'rt-unread-count';
    countPill.setAttribute('aria-live', 'polite');

    const actions = this.doc.createElement('div');
    actions.className = 'rt-unread-actions';

    const stepper = this.doc.createElement('div');
    stepper.className = 'rt-unread-stepper';
    stepper.setAttribute('role', 'group');
    stepper.setAttribute('aria-label', 'Jump between new comments');

    const prevBtn = this.doc.createElement('button');
    prevBtn.type = 'button';
    prevBtn.className = 'rt-unread-btn';
    prevBtn.setAttribute('data-rt-unread-action', 'prev');
    prevBtn.setAttribute('aria-label', 'Previous new comment');
    prevBtn.title = 'Previous new comment';
    prevBtn.append(svgGlyph(this.doc, 'prev', 16));
    prevBtn.addEventListener('click', () => this.stepNewComment(-1));

    const nextBtn = this.doc.createElement('button');
    nextBtn.type = 'button';
    nextBtn.className = 'rt-unread-btn';
    nextBtn.setAttribute('data-rt-unread-action', 'next');
    nextBtn.setAttribute('aria-label', 'Next new comment');
    nextBtn.title = 'Next new comment';
    nextBtn.append(svgGlyph(this.doc, 'next', 16));
    nextBtn.addEventListener('click', () => this.stepNewComment(1));

    stepper.append(prevBtn, nextBtn);

    const onlyNewBtn = this.doc.createElement('button');
    onlyNewBtn.type = 'button';
    onlyNewBtn.className = 'rt-unread-btn rt-unread-filter-btn';
    onlyNewBtn.setAttribute('data-rt-unread-action', 'only-new');
    onlyNewBtn.setAttribute('aria-pressed', 'false');
    onlyNewBtn.title = 'Show only new comments and their parent context';
    onlyNewBtn.setAttribute('aria-label', 'New only');
    const onlyNewText = this.doc.createElement('span');
    onlyNewText.className = 'rt-unread-btn-text';
    onlyNewText.textContent = 'New';
    const onlyNewRest = this.doc.createElement('span');
    onlyNewRest.className = 'rt-unread-btn-rest';
    onlyNewRest.textContent = ' only';
    onlyNewText.append(onlyNewRest);
    onlyNewBtn.append(svgGlyph(this.doc, 'filter', 14), onlyNewText);
    onlyNewBtn.addEventListener('click', () => this.toggleOnlyNew());

    const markBtn = this.doc.createElement('button');
    markBtn.type = 'button';
    markBtn.className = 'rt-unread-btn';
    markBtn.setAttribute('data-rt-unread-action', 'mark-read');
    markBtn.title = 'Mark all current comments as read';
    markBtn.append(svgGlyph(this.doc, 'check', 14), this.doc.createTextNode('Mark read'));
    markBtn.addEventListener('click', () => this.handleMarkRead());

    const searchBtn = this.doc.createElement('button');
    searchBtn.type = 'button';
    searchBtn.className = 'rt-unread-btn rt-unread-search-btn';
    searchBtn.hidden = true;
    const searchIcon = svgGlyph(this.doc, 'more', 14);
    const searchText = this.doc.createElement('span');
    searchBtn.append(searchIcon, searchText);
    searchBtn.addEventListener('click', () => {
      if (this.search?.timer) this.endSearch();
      else this.startSearch();
    });
    actions.append(onlyNewBtn, searchBtn, stepper, markBtn);
    bar.append(trigger, countPill, actions);

    this.bar = bar;
    this.barParts = {
      trigger,
      triggerText,
      triggerShort,
      countPill,
      actions,
      onlyNewBtn,
      stepper,
      prevBtn,
      nextBtn,
      markBtn,
      searchBtn,
      searchIcon,
      searchText
    };
    return bar;
  },

  buildCutoffOptions(this: Controller): UnreadCutoffOptions {
    if (!this.session) {
      return {
        latestVisit: null!,
        earlierVisits: [],
        presets: [],
        offItem: { value: 'off', label: 'Off', shortLabel: 'Highlight new' },
        currentVal: 'off',
        currentLabel: 'Highlight new',
        timeSummary: ''
      };
    }
    const s = this.session;
    const now = Date.now();
    const currentVal =
      s.mode === 'visit' ? 'visit:' + s.cutoffMs : s.mode === 'preset' ? 'preset:' + s.presetId : 'off';

    const uniqueVisits = [...new Set([...s.previousVisits, s.previousVisit])]
      .filter((ts) => ts > 0)
      .sort((a, b) => b - a)
      .slice(0, this.settings.unreadVisitLimit);

    const toVisitItem = (ts: number, index: number): UnreadCutoffItem => {
      const isLatest = index === 0;
      const shortRel = env.Model.formatShortDuration(ts, now);
      return {
        value: 'visit:' + ts,
        label: isLatest ? 'Last visit' : `${index + 1} visits ago`,
        timestamp: ts,
        shortLabel: isLatest ? `New since last visit (${shortRel})` : `New since ${index + 1} visits ago`
      };
    };

    const latestVisit: UnreadCutoffItem = uniqueVisits.length
      ? toVisitItem(uniqueVisits[0], 0)
      : {
          value: 'visit:none',
          disabled: true,
          label: VISIT_MENU_TITLE,
          hint: s.incognitoSkipped
            ? 'Visit history is paused in private tabs.'
            : 'This visit will appear here when you return.',
          shortLabel: 'Highlight new'
        };

    const earlierVisits = uniqueVisits.slice(1).map((ts, index) => toVisitItem(ts, index + 1));
    const presets: UnreadCutoffItem[] = env.Model.RELATIVE_PRESETS.map((preset) => ({
      value: 'preset:' + preset.id,
      label: preset.label,
      tail: preset.id,
      shortLabel: `New in ${preset.label.toLowerCase()}`
    }));
    const offItem: UnreadCutoffItem = {
      value: 'off',
      label: s.incognitoSkipped ? 'Off (private tab)' : 'Off',
      shortLabel: s.incognitoSkipped ? 'Highlight new (private)' : 'Highlight new'
    };

    const allItems = [latestVisit, ...presets, ...earlierVisits, offItem];
    const activeHit = allItems.find((it) => !it.disabled && it.value === currentVal);
    const currentLabel =
      activeHit?.shortLabel ||
      (s.mode === 'visit' && s.cutoffMs > 0
        ? `New since ${env.Model.formatShortDuration(s.cutoffMs, now)}`
        : offItem.shortLabel);
    const subHit = presets.find((it) => it.value === currentVal);
    const timeSummary = subHit ? subHit.label : '';

    return {
      latestVisit,
      visitItems: latestVisit.disabled ? [] : [latestVisit, ...earlierVisits],
      presets,
      offItem,
      currentVal,
      currentLabel,
      timeSummary
    };
  },

  closeCutoffMenu(this: Controller, restoreFocus = false): void {
    const popup = this.menuPopup;
    if (!popup) return;
    this.menuPopup = null;
    if (this.barParts?.trigger) this.barParts.trigger.setAttribute('aria-expanded', 'false');
    if (popup.sheet) {
      popup.sheet.close();
      return;
    }
    if (popup.outside) this.doc.removeEventListener('pointerdown', popup.outside, true);
    if (popup.onKey) this.doc.removeEventListener('keydown', popup.onKey, true);
    if (popup.place) {
      this.win.removeEventListener('resize', popup.place);
      this.win.removeEventListener('scroll', popup.place, true);
    }
    popup.el?.remove();
    if (restoreFocus && this.barParts?.trigger?.isConnected) {
      this.barParts.trigger.focus({ preventScroll: true });
    }
  },

  openCutoffMenu(this: Controller): void {
    if (!this.barParts?.trigger || !this.session) return;
    this.closeCutoffMenu(false);
    const { trigger } = this.barParts;
    const { latestVisit, visitItems, presets, offItem, currentVal, timeSummary } = this.buildCutoffOptions();
    const visitFormat = latestVisit.disabled
      ? null
      : new Intl.DateTimeFormat(undefined, {
          year: 'numeric',
          month: 'short',
          day: 'numeric',
          hour: 'numeric',
          minute: '2-digit'
        });
    const lastVisitSummary = visitFormat ? `Last visit · ${visitFormat.format(latestVisit.timestamp)}` : '';
    const Sheet = this.win.RTFeedSheet || globalThis.RTFeedSheet;
    const isPhone = Boolean(
      Sheet &&
        (this.win.matchMedia?.('(max-width: 767.98px)')?.matches || (this.win.innerWidth || 1024) <= 767)
    );

    const makeInfoRow = (item: UnreadCutoffItem, iconSize = 18) => {
      const info = this.doc.createElement('div');
      info.className = 'rt-unread-menu-info';
      info.setAttribute('role', 'presentation');
      info.setAttribute('aria-disabled', 'true');
      const copy = this.doc.createElement('span');
      copy.className = 'rt-unread-menu-info-copy';
      const t = this.doc.createElement('span');
      t.className = 'rt-unread-menu-info-title';
      t.textContent = item.label;
      const h = this.doc.createElement('span');
      h.className = 'rt-unread-menu-info-hint';
      h.textContent = item.hint || '';
      copy.append(t, h);
      info.append(svgGlyph(this.doc, 'clock', iconSize), copy);
      return info;
    };

    if (isPhone && Sheet) {
      trigger.setAttribute('aria-expanded', 'true');
      const buildSubmenu = (items: UnreadCutoffItem[]) => (_body: HTMLElement, ui: RTFeedSheetUi) => {
        for (const item of items)
          ui.row({
            label: item.label,
            subtitle: item.timestamp ? visitFormat!.format(item.timestamp) : '',
            selected: item.value === currentVal,
            onSelect: () => this.onSelectCutoff(item.value)
          });
      };
      const addSubmenu = (ui: RTFeedSheetUi, title: string, subtitle: string, items: UnreadCutoffItem[]) =>
        ui.row({
          label: title,
          subtitle,
          icon: svgGlyph(this.doc, 'clock', 20),
          chevron: true,
          keepOpen: true,
          onSelect: () => {
            ui.push({ title, build: buildSubmenu(items) });
            return { stay: true };
          }
        });

      const sheet = Sheet.open({
        title: 'Highlight new comments',
        className: 'rt-unread-sheet',
        returnFocus: trigger,
        build: (sheetBody, ui) => {
          if (latestVisit.disabled) sheetBody.append(makeInfoRow(latestVisit, 20));
          else addSubmenu(ui, VISIT_MENU_TITLE, lastVisitSummary, visitItems!);
          addSubmenu(ui, 'Time window', timeSummary || 'Recent', presets);
          ui.divider();
          ui.row({
            label: offItem.label,
            icon: null,
            selected: offItem.value === currentVal,
            onSelect: () => this.onSelectCutoff(offItem.value)
          });
          if (
            this.session &&
            this.session.mode !== 'off' &&
            this.session.cutoffMs > 0 &&
            !this.session.incognitoSkipped
          ) {
            ui.divider();
            ui.row({
              label: 'Mark all as read',
              icon: svgGlyph(this.doc, 'check', 20),
              onSelect: () => {
                this.handleMarkRead();
              }
            });
          }
        },
        onClose: () => {
          trigger.setAttribute('aria-expanded', 'false');
          if (this.menuPopup?.sheet === sheet) this.menuPopup = null;
        }
      });
      this.menuPopup = { sheet };
      return;
    }

    // Desktop unified filter-style drill-down menu (.rt-inline-menu.rt-community-feed-menu)
    const F = this.win.RTFeedFilters || globalThis.RTFeedFilters;
    const menu = this.doc.createElement('div');
    menu.className = 'rt-inline-menu rt-community-feed-menu rt-unread-popover';
    menu.setAttribute('role', 'menu');
    menu.setAttribute('data-rt-ui', 'unread-menu');
    menu.setAttribute('data-rt-feed-options', '');
    menu.setAttribute('aria-label', 'Highlight new comments');

    const glyph = (name: string, size = 16) =>
      F?.svgIcon
        ? F.svgIcon(name, size)
        : svgGlyph(
            this.doc,
            name === 'checkmark'
              ? 'check'
              : name === 'chevron-right'
                ? 'chevronRight'
                : name === 'arrow-back'
                  ? 'arrowBack'
                  : 'clock',
            size
          );
    const navCtx = F?.plainContext
      ? F.plainContext((name: string) => glyph(name, 16), { role: 'menuitem' })
      : null;
    const radioCtx = F?.plainContext
      ? F.plainContext((name: string) => glyph(name, 16), { role: 'menuitemradio' })
      : null;

    const makeSection = (text: string) => {
      if (F?.sectionLabel) return F.sectionLabel(text);
      const h = this.doc.createElement('div');
      h.className = 'rt-menu-section';
      h.setAttribute('role', 'presentation');
      h.textContent = text;
      return h;
    };

    const makeSubHead = (titleText: string, onBack: () => void) => {
      if (F?.submenuHeader) return F.submenuHeader(titleText, onBack);
      const head = this.doc.createElement('div');
      head.className = 'rt-sub-head';
      const backBtn = this.doc.createElement('button');
      backBtn.type = 'button';
      backBtn.className = 'rt-sub-back';
      backBtn.setAttribute('aria-label', 'Back');
      backBtn.append(svgGlyph(this.doc, 'arrowBack', 16));
      backBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        onBack();
      });
      const title = this.doc.createElement('span');
      title.className = 'rt-sub-title';
      title.textContent = titleText;
      head.append(backBtn, title);
      return { head, back: backBtn };
    };

    const makeRadioRow = (item: UnreadCutoffItem) => {
      const checked = item.value === currentVal;
      const choose = () => {
        this.closeCutoffMenu(true);
        this.onSelectCutoff(item.value);
      };
      if (radioCtx && F?.menuOption) {
        return F.menuOption(radioCtx, {
          label: item.label,
          icon: false,
          checked,
          value: item.value,
          slot: true,
          onSelect: choose
        });
      }
      const row = this.doc.createElement('button');
      row.type = 'button';
      row.className = 'rt-menu-row';
      row.setAttribute('role', 'menuitemradio');
      row.setAttribute('aria-checked', String(checked));
      row.dataset.rtOption = item.value;
      row.tabIndex = -1;
      row.textContent = item.label;
      row.addEventListener('click', choose);
      return row;
    };

    const addVisitTime = (row: HTMLElement, timestamp: number, text: string) => {
      const caption = row.querySelector('.rt-menu-caption') || row;
      const copy = this.doc.createElement('span');
      copy.className = 'rt-unread-visit-copy';
      const time = this.doc.createElement('time');
      time.className = 'rt-unread-visit-time';
      time.dateTime = new Date(timestamp).toISOString();
      time.textContent = text;
      copy.append(caption.lastChild!, time);
      caption.append(copy);
      row.classList.add('rt-unread-visit-row');
      if (row.hasAttribute('aria-label')) row.setAttribute('aria-description', text);
    };

    let submenu = '';
    const place = () => {
      if (!trigger.isConnected) {
        this.closeCutoffMenu(false);
        return;
      }
      const a = trigger.getBoundingClientRect();
      const vw = this.win.innerWidth || 1024;
      const vh = this.win.innerHeight || 768;
      const width = Math.min(272, vw - 16);
      menu.style.width = width + 'px';
      const h = Math.min(menu.getBoundingClientRect().height || 220, vh - 24);
      const left = Math.max(8, Math.min(a.left, vw - width - 8));
      const below = a.bottom + 4;
      const top = below + h <= vh - 8 ? below : Math.max(8, a.top - h - 4);
      menu.style.left = Math.round(left) + 'px';
      menu.style.top = Math.round(top) + 'px';
    };

    const pages: Record<string, { title: string; items: UnreadCutoffItem[] }> = {
      time: { title: 'Time window', items: presets },
      visits: { title: VISIT_MENU_TITLE, items: visitItems! }
    };
    const focusRow = (row: HTMLElement) => {
      row.focus({ preventScroll: true });
      const body = row.closest<HTMLElement>('.rt-community-menu-body');
      if (!body) return;
      const viewport = body.getBoundingClientRect(),
        bounds = row.getBoundingClientRect();
      if (bounds.top < viewport.top) body.scrollTop += bounds.top - viewport.top;
      else if (bounds.bottom > viewport.bottom) body.scrollTop += bounds.bottom - viewport.bottom;
    };
    const backToMenu = () => {
      const from = submenu;
      renderMenu();
      menu.querySelector<HTMLElement>(`[data-rt-submenu="${from}"]`)?.focus({ preventScroll: true });
    };
    const renderMenu = (sub = '') => {
      submenu = sub;
      menu.replaceChildren();
      menu.toggleAttribute('data-rt-drill', Boolean(sub));
      const body = this.doc.createElement('div');
      body.className = 'rt-community-menu-body';
      body.addEventListener(
        'wheel',
        (event) => {
          const top = body.scrollTop,
            left = body.scrollLeft;
          const vertical = Math.abs(event.deltaY) >= Math.abs(event.deltaX);
          const atEdge = vertical
            ? (event.deltaY < 0 && top <= 0) ||
              (event.deltaY > 0 && top + body.clientHeight >= body.scrollHeight - 1)
            : (event.deltaX < 0 && left <= 0) ||
              (event.deltaX > 0 && left + body.clientWidth >= body.scrollWidth - 1);
          if (atEdge) event.preventDefault();
          event.stopPropagation();
        },
        { passive: false }
      );
      if (sub) {
        const page = pages[sub];
        const header = makeSubHead(page.title, backToMenu);
        for (const item of page.items) {
          const row = makeRadioRow(item);
          if (item.timestamp) addVisitTime(row, item.timestamp, visitFormat!.format(item.timestamp));
          body.append(row);
        }
        menu.append(header.head, body);
        place();
        const focus =
          body.querySelector<HTMLElement>('[aria-checked="true"]') ||
          body.querySelector<HTMLElement>('[role="menuitemradio"]') ||
          header.back;
        focus.tabIndex = 0;
        focusRow(focus);
        return;
      }

      const addNavigationRow = (id: string, summary: string, icon: Node | null, timestamp = 0) => {
        const title = pages[id].title;
        const row = (
          navCtx ? navCtx.row(title, icon) : this.doc.createElement('button')
        ) as HTMLButtonElement;
        row.type = 'button';
        row.setAttribute('aria-haspopup', 'menu');
        row.dataset.rtSubmenu = id;
        if (navCtx) {
          if (!timestamp) {
            const tail = this.doc.createElement('span');
            tail.className = 'rt-menu-value text-12 text-neutral-content-weak';
            tail.dataset.rtMenuValue = '';
            tail.textContent = summary;
            row.firstElementChild!.append(tail);
          }
          row.firstElementChild!.append(glyph('chevron-right', 16)!);
          navCtx.activate(row, () => renderMenu(id));
        } else {
          row.className = 'rt-menu-row';
          row.setAttribute('role', 'menuitem');
          row.tabIndex = -1;
          row.textContent = timestamp ? title : `${title} · ${summary}`;
          row.addEventListener('click', () => renderMenu(id));
        }
        if (timestamp) addVisitTime(row, timestamp, summary);
        body.append(row);
      };
      if (latestVisit.disabled) body.append(makeInfoRow(latestVisit, 16));
      else
        addNavigationRow('visits', lastVisitSummary, svgGlyph(this.doc, 'clock', 16), latestVisit.timestamp);
      addNavigationRow(
        'time',
        timeSummary || 'Recent',
        glyph('calendar', 16) || svgGlyph(this.doc, 'clock', 16)
      );
      body.append(makeRadioRow(offItem));
      menu.append(makeSection('Highlight new'), body);
      place();
    };

    const outside = (event: Event) => {
      const path = event.composedPath?.() || [event.target];
      if (!path.includes(menu) && !path.includes(trigger)) this.closeCutoffMenu(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        if (submenu) {
          backToMenu();
        } else {
          this.closeCutoffMenu(true);
        }
        return;
      }
      if (event.key === 'ArrowLeft' && submenu) {
        event.preventDefault();
        event.stopPropagation();
        backToMenu();
        return;
      }
      const nextPage = (this.doc.activeElement as HTMLElement | null)?.dataset?.rtSubmenu;
      if (event.key === 'ArrowRight' && !submenu && nextPage) {
        event.preventDefault();
        event.stopPropagation();
        renderMenu(nextPage);
        return;
      }
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
      const rows = [...menu.querySelectorAll<HTMLElement>('[role="menuitemradio"], [role="menuitem"]')];
      if (!rows.length) return;
      event.preventDefault();
      event.stopPropagation();
      const at = rows.indexOf(this.doc.activeElement as HTMLElement);
      const next =
        event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? rows.length - 1
            : at < 0
              ? 0
              : (at + (event.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length;
      rows.forEach((r) => {
        r.tabIndex = -1;
      });
      rows[next].tabIndex = 0;
      focusRow(rows[next]);
    };

    this.doc.body.append(menu);
    trigger.setAttribute('aria-expanded', 'true');
    renderMenu();
    this.doc.addEventListener('pointerdown', outside, true);
    this.doc.addEventListener('keydown', onKey, true);
    this.win.addEventListener('resize', place);
    this.win.addEventListener('scroll', place, true);
    this.menuPopup = { el: menu, place, outside, onKey };

    const activeRow =
      menu.querySelector<HTMLElement>('[aria-checked="true"]') ||
      menu.querySelector<HTMLElement>('[role="menuitemradio"], [role="menuitem"]');
    if (activeRow) {
      activeRow.tabIndex = 0;
      activeRow.focus({ preventScroll: true });
    }
  },

  syncTriggerLabel(this: Controller): void {
    if (!this.barParts || !this.session) return;
    const { currentLabel } = this.buildCutoffOptions();
    if (this.barParts.triggerText.textContent !== currentLabel) {
      this.barParts.triggerText.textContent = currentLabel;
    }
  },

  mountOrUpdateBar(this: Controller): void {
    if (!this.activePostId || !this.session) return;
    const tree = this.doc.querySelector('shreddit-comment-tree');
    if (!tree) return;
    if (!this.bar?.isConnected) this.watchThreadIdentity();

    if (!this.bar) this.buildBar();
    if (this.bar!.nextElementSibling !== tree) {
      tree.before(this.bar!);
    }

    const active = this.session.mode !== 'off' && this.session.cutoffMs > 0;
    const compact = active ? 'false' : 'true';
    if (this.bar!.dataset.compact !== compact) this.bar!.dataset.compact = compact;
    this.syncTriggerLabel();
    this.updateBarStats();
  },

  updateBarStats(this: Controller): void {
    this.paintBarStats();
    this.scheduleFit();
  },

  paintBarStats(this: Controller): void {
    if (!this.barParts || !this.session) return;
    const { countPill, onlyNewBtn, stepper, prevBtn, nextBtn, markBtn, triggerShort } = this.barParts;
    const short = (text: string) => {
      if (triggerShort.textContent !== text) triggerShort.textContent = text;
    };
    const active = this.session.mode !== 'off' && this.session.cutoffMs > 0;

    if (!active) {
      this.endSearch(true);
      short('New');
      countPill.hidden = true;
      if (onlyNewBtn) {
        onlyNewBtn.hidden = true;
        onlyNewBtn.setAttribute('aria-pressed', 'false');
      }
      stepper.hidden = true;
      markBtn.hidden = true;
      return;
    }

    const unreadList = this.getUnreadComments();
    const shownNew = unreadList.length;
    const postEl = this.findActivePostElement(this.activePostId);
    const liveTotal = postEl ? readCardCommentCount(postEl) : null;
    const totalDelta =
      this.session.mode === 'visit' && this.session.previousCount != null && liveTotal != null
        ? Math.max(0, liveTotal - this.session.previousCount)
        : 0;
    const permalink = isPermalinkPath(this.win.location?.pathname || '', this.win.location?.search || '');

    let summary;
    if (permalink) {
      summary = `${shownNew} new (single thread)`;
    } else if (totalDelta > shownNew) {
      summary = `${shownNew} of ${totalDelta} new`;
    } else if (shownNew > 0) {
      summary = `${shownNew} new`;
    } else {
      summary = 'No new comments';
    }

    short(
      shownNew
        ? totalDelta > shownNew && !permalink
          ? `${shownNew} of ${totalDelta} new`
          : `${shownNew} new`
        : 'None new'
    );
    countPill.hidden = false;
    if (countPill.textContent !== summary) {
      countPill.textContent = summary;
      countPill.title = summary;
    }
    if (onlyNewBtn) {
      onlyNewBtn.hidden = false;
      onlyNewBtn.setAttribute('aria-pressed', String(Boolean(this.session.onlyNew)));
    }
    stepper.hidden = false;
    markBtn.hidden = this.session.incognitoSkipped === true;
    prevBtn.disabled = shownNew === 0;
    nextBtn.disabled = shownNew === 0;
    const expected =
      this.session.mode === 'visit' && this.session.previousCount != null && liveTotal != null
        ? totalDelta
        : null;
    this.syncSearch(this.session.onlyNew && shownNew === 0 && !permalink, expected);
  },

  scheduleFit(this: Controller): void {
    if (this.fitFrame || this.dead || !this.bar?.isConnected) return;
    if (typeof this.win.requestAnimationFrame !== 'function') {
      this.fitBar();
      return;
    }
    this.fitFrame = this.win.requestAnimationFrame(() => {
      this.fitFrame = 0;
      if (!this.dead) this.fitBar();
    });
  },

  // Phones: every control says what it is, on one line. Words are left out only while the row truly doesn't fit, in
  // this order: the funnel (its label stays), "muted", "only". "New" and the counts always stay.
  fitBar(this: Controller): void {
    const bar = this.bar;
    if (!bar?.isConnected || !this.barParts) return;
    const phone = Boolean(this.win.matchMedia?.('(max-width: 767.98px)')?.matches);
    const { triggerShort, stepper, searchBtn } = this.barParts;
    const key = phone
      ? [
          this.win.innerWidth,
          triggerShort.textContent,
          bar.querySelector('.rt-mute-peek-chip')?.textContent || '',
          stepper.hidden,
          searchBtn.hidden
        ].join('|')
      : '';
    if (this.fitKey === key && this.fitFor === bar) return;
    this.fitKey = key;
    this.fitFor = bar;
    if (!phone) {
      bar.removeAttribute('data-fit');
      return;
    }
    for (let level = 0; level <= 3; level++) {
      bar.dataset.fit = String(level);
      if (bar.scrollWidth <= bar.clientWidth && triggerShort.scrollWidth <= triggerShort.clientWidth) break;
    }
  }
};
