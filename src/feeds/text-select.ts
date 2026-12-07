/* Select and copy text on post and comment cards. Reddit lays a link over each card, so a press anywhere opens it and a
   drag drags that link. Here a drag that starts on a card's text selects text instead; a plain press is left alone, so
   everything the card does on a click (open, new tab, middle click, its menu) stays Reddit's own. Mouse and pen only:
   on touch a long press already belongs to the browser. */
(() => {
  'use strict';
  if (window.top !== window || globalThis.RTTextSelect) return;

  const UNITS =
    'shreddit-post, shreddit-ad-post, shreddit-profile-comment, [data-testid="search-post-with-content-preview"], [data-testid="search-sdui-post"], [data-testid="search-post-unit"], [data-testid="sdui-post-unit"], [data-testid="search-sdui-comment-unit"], .rt-native-card, .rt-vs-tile';
  // Text that is never part of the post: buttons, menus, media controls and text for screen readers.
  const NOT_TEXT =
    'button, [role="button"], [role="menu"], svg, script, style, template, [hidden], input, textarea, faceplate-screen-reader-content, shreddit-player, shreddit-player-2, rpl-dropdown, faceplate-hovercard > [slot="content"]';
  const CONTROLS =
    'button, [role="button"], [role="menuitem"], input, textarea, select, video, audio, iframe, [contenteditable="true"], shreddit-player, shreddit-player-2';
  const BODY = '.md, [id$="-rtjson-content"]';
  // The words a reader means to select: a press anywhere along their lines counts, not only one on a letter. Other text
  // on a card (its age, its votes) has to be hit exactly.
  const MAIN =
    '[slot="title"], [slot="text-body"], [data-testid^="post-title"], [id^="search-post-title"], h2, h3, .md, [id$="-rtjson-content"], [data-testid="search-comment-content"], search-telemetry-tracker > a, delegated-link, .rt-vs-tile';
  const DRAG = 'data-rt-text-selecting',
    OVER = 'data-rt-text-selected';
  const START_PX = 4,
    MAX_NODES = 4000,
    REACH_X = 12,
    REACH_Y = 5;

  interface TextLine {
    node: Text;
    left: number;
    right: number;
    top: number;
    bottom: number;
    from: number;
    to: number;
    reach: number;
  }
  interface Caret {
    node: Node;
    offset: number;
  }
  interface Press {
    unit: Element;
    anchor: Element | null;
    x: number;
    y: number;
    lines?: TextLine[];
    scroll?: number;
    from?: Caret | null;
  }
  type Listener = [string, (event: Event) => unknown];

  class Controller {
    declare win: Window;
    declare doc: Document;
    declare on: boolean;
    declare press: Press | null;
    declare dragging: boolean;
    declare unit: Element | null;
    declare swallow: boolean;
    declare clearing: boolean;
    declare pointer: string | undefined;
    declare listeners: Listener[];
    declare onRoute: () => void;
    declare onSelection: () => void;
    constructor({ win = window, doc = document }: RTTextSelectControllerOptions = {}) {
      this.win = win;
      this.doc = doc;
      this.on = false;
      this.press = null; // a press on a card's text, not yet a drag
      this.dragging = false;
      this.unit = null; // the card whose text is selected
      this.swallow = false; // the click a drag ends with
      this.listeners = <Listener[]>[
        [
          'pointerdown',
          (e) => {
            this.pointer = (e as PointerEvent).pointerType;
          }
        ],
        ['mousedown', (e) => this.down(e as MouseEvent)],
        ['mousemove', (e) => this.move(e as MouseEvent)],
        ['mouseup', (e) => this.up(e as MouseEvent)],
        ['dragstart', (e) => this.dragstart(e as DragEvent)],
        ['click', (e) => this.click(e as MouseEvent)],
        [
          'blur',
          (e) => {
            if (e.target === win) this.end();
          }
        ]
      ];
      this.onRoute = () => {
        this.end();
        this.forget();
      };
      this.onSelection = () => {
        if (!this.dragging && this.unit && win.getSelection()?.isCollapsed !== false) this.forget();
      };
    }

    configure(settings: Partial<RTSettings> | null | undefined) {
      const on = settings ? settings.cardTextSelect !== false : false;
      if (on === this.on) return;
      this.on = on;
      // window, capture: before Reddit's own handlers, which open the post.
      for (const [type, fn] of this.listeners)
        this.win[on ? 'addEventListener' : 'removeEventListener'](type, fn, true);
      const listen = on ? 'addEventListener' : 'removeEventListener';
      this.doc[listen]('selectionchange', this.onSelection);
      this.doc[listen]('reddit:route', this.onRoute);
      this.win[listen]('popstate', this.onRoute);
      if (!on) {
        this.end();
        this.forget();
      }
    }

    // Which card a press is on, when that press would open the card. A press on something of its own (a name, a link
    // written in the text, a button, media) is none.
    unitAt(event: Event): { unit: Element; anchor: HTMLElement | null } | null {
      const path = (event.composedPath?.() || []) as Element[];
      const end = path.findIndex((node) => node?.matches?.(UNITS));
      if (end < 0) return null;
      const unit = path[end];
      if (unit.matches('shreddit-post[view-context="CommentsPage"]')) return null;
      let anchor: HTMLElement | null = null,
        words = false;
      for (const node of path.slice(0, end)) {
        if (!node?.matches) continue;
        if (node.matches(CONTROLS)) return null;
        if (!anchor && node.localName === 'a') anchor = node as HTMLElement;
        if (node.slot === 'title' || node.localName === 'delegated-link') words = true;
      }
      // An ad's title is a link to its advertiser inside Reddit's own link element.
      if (!anchor || words) return { unit, anchor };
      const overlay =
        anchor.slot === 'full-post-link' ||
        (anchor.classList.contains('absolute') && anchor.classList.contains('inset-0'));
      if (
        overlay ||
        anchor.slot === 'title' ||
        anchor.slot === 'text-body' ||
        /^post-title/.test(anchor.dataset.testid || '')
      )
        return { unit, anchor };
      return /\/comments\/[a-z0-9]+/i.test(anchor.getAttribute('href') || '') && !anchor.closest(BODY)
        ? { unit, anchor }
        : null;
    }

    // Every drawn line of the card's text: its box, and for the main text how far along it a press still counts.
    lines(unit: Element): TextLine[] {
      const found: TextLine[] = [],
        walker = this.doc.createTreeWalker(unit, 4 /* text */),
        range = this.doc.createRange();
      const clips = new Map<Element, { hidden: boolean; rect: DOMRect | null }>(),
        bounds = new Map<Element, DOMRect>();
      const rectFor = (element: Element): DOMRect => {
        if (!bounds.has(element)) bounds.set(element, element.getBoundingClientRect());
        return bounds.get(element)!;
      };
      const clipFor = (element: Element) => {
        if (clips.has(element)) return clips.get(element)!;
        const style = this.win.getComputedStyle(element);
        const clip = {
          hidden: style.visibility === 'hidden',
          rect: style.overflowY === 'visible' && style.overflowX === 'visible' ? null : rectFor(element)
        };
        clips.set(element, clip);
        return clip;
      };
      let node: Text | null,
        seen = 0;
      while ((node = walker.nextNode() as Text | null) && seen++ < MAX_NODES) {
        if (!/\S/.test(node.data)) continue;
        const parent = node.parentElement;
        if (!parent || parent.closest(NOT_TEXT)) continue;
        range.selectNodeContents(node);
        const rects = [...range.getClientRects()].filter((r) => r.width > 0 && r.height > 0);
        if (!rects.length) continue;
        // Cut off by a line limit or a fixed height: it is there but not shown.
        let shown = true,
          top = -Infinity,
          bottom = Infinity,
          left = -Infinity,
          right = Infinity;
        for (let box: Element | null = parent; box && shown; box = box === unit ? null : box.parentElement) {
          const clip = clipFor(box);
          if (clip.hidden) shown = false;
          const b = clip.rect;
          if (!b?.height) continue;
          top = Math.max(top, b.top);
          bottom = Math.min(bottom, b.bottom);
          left = Math.max(left, b.left);
          right = Math.min(right, b.right);
        }
        if (!shown) continue;
        const main = parent.closest(MAIN),
          around = main && unit.contains(main) ? rectFor(main) : null;
        for (const box of rects) {
          if (box.bottom <= top || box.top >= bottom || box.right <= left || box.left >= right) continue;
          found.push({
            node,
            left: Math.max(box.left, left),
            right: Math.min(box.right, right),
            top: Math.max(box.top, top),
            bottom: Math.min(box.bottom, bottom),
            from: around ? Math.min(around.left, box.left) - REACH_X : box.left,
            to: around ? Math.max(around.right, box.right) + REACH_X : box.right,
            reach: around ? REACH_Y : 0
          });
        }
      }
      return found;
    }

    // The line a press is on, and the nearest one to a point: a drag may run past the end of the text.
    lineAt(lines: TextLine[], x: number, y: number) {
      const hit = lines.filter(
        (l) => x >= l.from && x <= l.to && y >= l.top - l.reach && y <= l.bottom + l.reach
      );
      return this.nearest(hit, x, y);
    }

    nearest(lines: TextLine[], x: number, y: number) {
      let best: TextLine | null = null,
        least = Infinity;
      for (const l of lines) {
        const dy = y < l.top ? l.top - y : y > l.bottom ? y - l.bottom : 0,
          dx = x < l.left ? l.left - x : x > l.right ? x - l.right : 0;
        // Lines first, then along the line.
        const far = dy * 1000 + dx;
        if (far < least) {
          least = far;
          best = l;
        }
      }
      return best;
    }

    caretAt(x: number, y: number): Caret | null {
      const at = this.doc.caretPositionFromPoint?.(x, y);
      const node = at ? at.offsetNode : null;
      if (node?.nodeType === 3) return { node, offset: at!.offset };
      const range = this.doc.caretRangeFromPoint?.(x, y);
      return range?.startContainer?.nodeType === 3
        ? { node: range.startContainer, offset: range.startOffset }
        : null;
    }

    // The place in the text for a point: in the line it is on, or at the start or end of the nearest one.
    caretNear(lines: TextLine[], x: number, y: number): Caret | null {
      const line = this.nearest(lines, x, y);
      if (!line) return null;
      const inside = Math.min(Math.max(x, line.left + 0.5), line.right - 0.5),
        middle = (line.top + line.bottom) / 2;
      const at = this.caretAt(inside, middle);
      if (at && at.node === line.node)
        return x > line.right
          ? { node: at.node, offset: Math.max(at.offset, this.lineEnd(line, at.offset)) }
          : at;
      return this.measure(line, x);
    }

    // Something lies over the text, so the browser can't say which letter is there: the letters of the line are measured.
    measure(line: TextLine, x: number): Caret {
      const range = this.doc.createRange(),
        length = line.node.data.length;
      let first = -1,
        last = 0;
      for (let i = 0; i < length; i++) {
        range.setStart(line.node, i);
        range.setEnd(line.node, i + 1);
        const box = range.getClientRects()[0];
        if (!box || box.bottom <= line.top || box.top >= line.bottom) {
          if (first >= 0) break;
          continue;
        }
        if (first < 0) first = i;
        if (x < (box.left + box.right) / 2) return { node: line.node, offset: i };
        last = i + 1;
      }
      return { node: line.node, offset: first < 0 ? 0 : last };
    }

    // Past the last letter of a line a caret lands before or after it, by half a letter: after it.
    lineEnd(line: TextLine, offset: number) {
      const range = this.doc.createRange();
      if (offset >= line.node.data.length) return offset;
      range.setStart(line.node, offset);
      range.setEnd(line.node, offset + 1);
      const box = range.getClientRects()[0];
      return box && box.top < line.bottom && box.bottom > line.top && box.right <= line.right + 1
        ? offset + 1
        : offset;
    }

    overSelection(x: number, y: number) {
      const selection = this.win.getSelection();
      if (!selection?.rangeCount || selection.isCollapsed) return false;
      return [...selection.getRangeAt(0).getClientRects()].some(
        (r) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom
      );
    }

    down(event: MouseEvent) {
      this.end();
      this.swallow = false;
      if (event.button !== 0 || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return;
      // A press on the selection clears it, as anywhere else, instead of opening the card it is on.
      // Dragged, it starts a new one.
      this.clearing = Boolean(this.unit && this.overSelection(event.clientX, event.clientY));
      if (this.pointer === 'touch' || event.defaultPrevented) return;
      const found = this.unitAt(event);
      if (!found) return;
      this.press = { ...found, x: event.clientX, y: event.clientY };
    }

    prepareDrag(press: Press) {
      if (!press.lines) {
        press.scroll = this.win.scrollY || 0;
        press.lines = this.lines(press.unit);
      }
      if (this.lineAt(press.lines!, press.x, press.y)) return true;
      this.end();
      return false;
    }

    dragstart(event: DragEvent) {
      // Reddit's card link would be dragged; from its text it is selected instead.
      if (!this.press || !this.prepareDrag(this.press)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    }

    move(event: MouseEvent) {
      const press = this.press;
      if (!press) {
        if (this.unit) this.hover(event);
        return;
      }
      if (!(event.buttons & 1)) {
        this.end();
        return;
      }
      if (!this.dragging) {
        if (Math.hypot(event.clientX - press.x, event.clientY - press.y) < START_PX) return;
        if (!this.prepareDrag(press)) return;
        press.from = this.caretNear(press.lines!, press.x, press.y);
        if (!press.from) {
          this.end();
          return;
        }
        this.doc.documentElement.setAttribute(DRAG, '');
        this.dragging = true;
      }
      event.preventDefault();
      // The wheel moves the page under a drag: the lines are measured again.
      if ((this.win.scrollY || 0) !== press.scroll) {
        press.scroll = this.win.scrollY || 0;
        press.lines = this.lines(press.unit);
      }
      const to = this.caretNear(press.lines!, event.clientX, event.clientY);
      if (!to) return;
      try {
        this.win.getSelection()!.setBaseAndExtent(press.from!.node, press.from!.offset, to.node, to.offset);
      } catch {}
      this.unit = press.unit;
    }

    up(event: MouseEvent) {
      if (event.button !== 0) return;
      const { dragging, press } = this;
      const selection = this.win.getSelection();
      const made =
        dragging ||
        (Boolean(press?.lines) &&
          selection &&
          !selection.isCollapsed &&
          Math.hypot(event.clientX - press!.x, event.clientY - press!.y) >= START_PX);
      this.end();
      if (!made) return;
      this.clearing = false;
      // The click that follows belongs to the drag. It comes in this task or not at all.
      this.swallow = true;
      this.win.setTimeout(() => {
        this.swallow = false;
      }, 0);
      this.hover(event);
    }

    click(event: MouseEvent) {
      if (!this.swallow && !this.clearing) return;
      if (event.button !== 0 || event.detail === 0) return;
      const clearing = this.clearing;
      this.swallow = this.clearing = false;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (clearing) this.win.getSelection()?.removeAllRanges();
    }

    // Over its own selection a card's link steps aside, so a right click offers Copy and everything else for text.
    hover(event: MouseEvent) {
      const over = this.overSelection(event.clientX, event.clientY);
      if (over !== this.doc.documentElement.hasAttribute(OVER))
        this.doc.documentElement.toggleAttribute(OVER, over);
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
  if ((globalThis as { __rtTextSelectTest?: boolean }).__rtTextSelectTest) return;
  const controller = new Controller();
  globalThis.RTCore?.settings?.subscribe((settings) => controller.configure(settings));
})();
