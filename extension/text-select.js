/* Select and copy text on post and comment cards. Reddit lays a link over each card, so a press anywhere opens it and a
   drag drags that link. Here a drag that starts on a card's text selects text instead; a plain press is left alone, so
   everything the card does on a click (open, new tab, middle click, its menu) stays Reddit's own. Mouse and pen only:
   on touch a long press already belongs to the browser. */
(() => {
  'use strict';
  if (window.top !== window || globalThis.RTTextSelect) return;

  const UNITS = 'shreddit-post, shreddit-profile-comment, [data-testid="search-post-with-content-preview"], [data-testid="search-sdui-post"], [data-testid="search-post-unit"], [data-testid="sdui-post-unit"], [data-testid="search-sdui-comment-unit"], .rt-native-card, .rt-vs-tile';
  // Text that is never part of the post: buttons, menus, media controls and text for screen readers.
  const NOT_TEXT = 'button, [role="button"], [role="menu"], svg, script, style, template, [hidden], input, textarea, faceplate-screen-reader-content, shreddit-player, shreddit-player-2, rpl-dropdown, faceplate-hovercard > [slot="content"]';
  const CONTROLS = 'button, [role="button"], [role="menuitem"], input, textarea, select, video, audio, iframe, [contenteditable="true"], shreddit-player, shreddit-player-2';
  const BODY = '.md, [id$="-rtjson-content"]';
  const DRAG = 'data-rt-text-selecting', OVER = 'data-rt-text-selected';
  const START_PX = 4, MAX_NODES = 1500;

  class Controller {
    constructor({ win = window, doc = document } = {}) {
      this.win = win;
      this.doc = doc;
      this.on = false;
      this.press = null;     // a press on a card's text, not yet a drag
      this.dragging = false;
      this.unit = null;      // the card whose text is selected
      this.swallow = false;  // the click a drag ends with
      this.listeners = [
        ['pointerdown', e => { this.pointer = e.pointerType; }],
        ['mousedown', e => this.down(e)],
        ['mousemove', e => this.move(e)],
        ['mouseup', e => this.up(e)],
        ['dragstart', e => this.dragstart(e)],
        ['click', e => this.click(e)],
        ['blur', e => { if (e.target === win) this.end(); }]
      ];
      this.onSelection = () => { if (!this.dragging && this.unit && win.getSelection()?.isCollapsed !== false) this.forget(); };
    }

    configure(settings) {
      const on = settings ? settings.cardTextSelect !== false : false;
      if (on === this.on) return;
      this.on = on;
      // window, capture: before Reddit's own handlers, which open the post.
      for (const [type, fn] of this.listeners) this.win[on ? 'addEventListener' : 'removeEventListener'](type, fn, true);
      this.doc[on ? 'addEventListener' : 'removeEventListener']('selectionchange', this.onSelection);
      if (!on) { this.end(); this.forget(); }
    }

    // Which card a press is on, when that press would open the card. A press on something of its own (a name, a link
    // written in the text, a button, media) is none.
    unitAt(event) {
      const path = event.composedPath?.() || [];
      const end = path.findIndex(node => node?.matches?.(UNITS));
      if (end < 0) return null;
      const unit = path[end];
      if (unit.matches('shreddit-post[view-context="CommentsPage"]')) return null;
      let anchor = null;
      for (const node of path.slice(0, end)) {
        if (!node?.matches) continue;
        if (node.matches(CONTROLS)) return null;
        if (!anchor && node.localName === 'a') anchor = node;
      }
      if (!anchor) return { unit, anchor };
      const overlay = anchor.slot === 'full-post-link' || anchor.classList.contains('absolute') && anchor.classList.contains('inset-0');
      if (overlay || anchor.slot === 'title' || anchor.slot === 'text-body' || /^post-title/.test(anchor.dataset.testid || '')) return { unit, anchor };
      return /\/comments\/[a-z0-9]+/i.test(anchor.getAttribute('href') || '') && !anchor.closest(BODY) ? { unit, anchor } : null;
    }

    // The text drawn at a point of the card, whatever lies over it.
    textAt(unit, x, y) {
      const walker = this.doc.createTreeWalker(unit, 4 /* text */), range = this.doc.createRange();
      let node, seen = 0;
      while ((node = walker.nextNode()) && seen++ < MAX_NODES) {
        if (!node.data.trim()) continue;
        const parent = node.parentElement;
        if (!parent || parent.closest(NOT_TEXT)) continue;
        range.selectNodeContents(node);
        if (![...range.getClientRects()].some(r => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom)) continue;
        // Cut off by a line limit or a fixed height: it is there but not shown.
        for (let box = parent; box; box = box === unit ? null : box.parentElement) {
          const style = this.win.getComputedStyle(box);
          if (style.visibility === 'hidden') { node = null; break; }
          if (style.overflowY === 'visible' && style.overflowX === 'visible') continue;
          const r = box.getBoundingClientRect();
          if (r.height && (y < r.top || y > r.bottom || x < r.left || x > r.right)) { node = null; break; }
        }
        if (node) return node;
      }
      return null;
    }

    caretAt(x, y) {
      const at = this.doc.caretPositionFromPoint?.(x, y);
      const node = at ? at.offsetNode : null;
      if (node?.nodeType === 3) return { node, offset: at.offset };
      const range = this.doc.caretRangeFromPoint?.(x, y);
      return range?.startContainer?.nodeType === 3 ? { node: range.startContainer, offset: range.startOffset } : null;
    }

    overSelection(x, y) {
      const selection = this.win.getSelection();
      if (!selection?.rangeCount || selection.isCollapsed) return false;
      return [...selection.getRangeAt(0).getClientRects()].some(r => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom);
    }

    down(event) {
      this.end();
      this.swallow = false;
      if (event.button !== 0 || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey || event.detail > 1) return;
      // A press on the selection clears it, as anywhere else, instead of opening the card it is on.
      if (this.unit && this.overSelection(event.clientX, event.clientY)) { this.clearing = true; return; }
      this.clearing = false;
      if (this.pointer === 'touch' || event.defaultPrevented) return;
      const found = this.unitAt(event);
      if (!found || !this.textAt(found.unit, event.clientX, event.clientY)) return;
      this.press = { ...found, x: event.clientX, y: event.clientY };
    }

    dragstart(event) {
      // Reddit's card link would be dragged; from its text it is selected instead.
      if (!this.press) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    }

    move(event) {
      const press = this.press;
      if (!press) {
        if (this.unit) this.hover(event);
        return;
      }
      if (!(event.buttons & 1)) { this.end(); return; }
      if (!this.dragging) {
        if (Math.hypot(event.clientX - press.x, event.clientY - press.y) < START_PX) return;
        this.doc.documentElement.setAttribute(DRAG, '');
        press.from = this.caretAt(press.x, press.y);
        if (!press.from || !press.unit.contains(press.from.node)) { this.end(); return; }
        this.dragging = true;
      }
      event.preventDefault();
      const to = this.caretAt(event.clientX, event.clientY);
      if (!to || to.node.parentElement?.closest(NOT_TEXT)) return;
      try { this.win.getSelection().setBaseAndExtent(press.from.node, press.from.offset, to.node, to.offset); } catch {}
      this.unit = press.unit;
    }

    up(event) {
      if (event.button !== 0) return;
      const { dragging, press } = this;
      const selection = this.win.getSelection();
      const made = dragging || Boolean(press) && selection && !selection.isCollapsed && Math.hypot(event.clientX - press.x, event.clientY - press.y) >= START_PX;
      this.end();
      if (!made) return;
      // The click that follows belongs to the drag. It comes in this task or not at all.
      this.swallow = true;
      this.win.setTimeout(() => { this.swallow = false; }, 0);
      this.hover(event);
    }

    click(event) {
      if (!this.swallow && !this.clearing) return;
      if (event.button !== 0 || event.detail === 0) return;
      const clearing = this.clearing;
      this.swallow = this.clearing = false;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (clearing) this.win.getSelection()?.removeAllRanges();
    }

    // Over its own selection a card's link steps aside, so a right click offers Copy and everything else for text.
    hover(event) {
      const over = this.overSelection(event.clientX, event.clientY);
      if (over !== this.doc.documentElement.hasAttribute(OVER)) this.doc.documentElement.toggleAttribute(OVER, over);
    }

    end() {
      this.press = null;
      this.dragging = false;
      if (this.doc.documentElement.hasAttribute(DRAG)) this.doc.documentElement.removeAttribute(DRAG);
    }

    forget() {
      this.unit = null;
      if (this.doc.documentElement.hasAttribute(OVER)) this.doc.documentElement.removeAttribute(OVER);
    }
  }

  globalThis.RTTextSelect = Object.freeze({ Controller });
  if (globalThis.__rtTextSelectTest) return;
  const controller = new Controller();
  globalThis.RTCore?.settings?.subscribe(settings => controller.configure(settings));
})();
