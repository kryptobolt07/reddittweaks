/** A node the adapter walks: an element, a document or a shadow root, with its shadow root when it has one. */
type AdapterRoot = (Element | Document | ShadowRoot) & { shadowRoot?: ShadowRoot | null };
type AdapterSelectors = Record<
  'list' | 'row' | 'room' | 'header' | 'message' | 'body' | 'name' | 'author' | 'introduction' | 'scroller',
  string
>;
/** An element whose root node, when it is a shadow root, names its host. */
interface RootedElement extends HTMLElement {
  getRootNode(options?: GetRootNodeOptions): Node & { host: RootedElement };
}
interface AdapterConversation {
  id: string;
  name: string;
  href: string;
  avatar: string;
  element?: Element | null;
  link?: Element | null;
  [conversationRefs: symbol]: { element: WeakRef<Element> | null; link: WeakRef<Element> | null } | undefined;
}
interface AdapterListRefs {
  frame: HTMLElement;
  name: HTMLElement;
  preview: HTMLElement | null;
  time: HTMLElement | null;
  body: HTMLElement | null;
  icon: HTMLElement | null;
  avatar: HTMLElement | null;
  [key: string]: HTMLElement | null;
}
interface AdapterToolbarRef {
  header: HTMLElement | null;
  room: boolean;
  checked: number;
}
interface AdapterMountPoint {
  parent: ParentNode | null;
  before: ChildNode | null;
  ready: boolean;
  header: Element | null;
}
interface AdapterMessage {
  id: string;
  text: string;
  author: string;
  avatar?: string;
  sender?: string;
  authorSelf?: boolean;
  provisional: boolean;
  timestamp: string;
  element: Element;
}
interface AdapterCore {
  highlightRanges(text: string, query?: string, options?: object): Array<[number, number]>;
}
interface AdapterSearchLayer {
  header: HTMLElement;
  styles: Array<[string, string, string, string]>;
}

/* DOM adapter: deliberately scoped to Reddit's chat custom elements. */
(() => {
  if ((globalThis.window as (Window & { credentialless?: boolean }) | undefined)?.credentialless === true)
    return;
  const selectors: AdapterSelectors = {
    list: 'rs-rooms-nav, rs-room-list, rs-room-list-panel, [data-testid="chat-room-list"]',
    row: 'rs-rooms-nav-room, rs-room-list-item, [data-testid="chat-room-list-item"]',
    room: 'rs-room, [data-testid="chat-room"]',
    header: 'main > header, rs-room-header, [data-testid="chat-room-header"]',
    message: 'rs-timeline-event, [data-testid="chat-message"]',
    body: '.room-message-text, rs-text-message, rs-message-content, .message-body, .message-text, .message-content, [data-testid="message-content"]',
    name: '.room-name, [data-testid="room-name"], .username-text',
    author:
      '.user-name, rs-username, rs-timeline-event-hovercard-display-name, .username-text, [data-testid="message-author"]',
    introduction: 'rs-room-info',
    scroller: 'rs-virtual-scroll-dynamic, rs-virtual-scroll, [data-testid="message-scroller"]'
  };
  // Traverse element children directly instead of querySelectorAll('*') to avoid allocating
  // Blink NodeLists on every shadow root during chat scans.
  function roots(root?: AdapterRoot | null): AdapterRoot[] {
    if (!root) return [];
    const output: AdapterRoot[] = [];
    const seen = new Set<AdapterRoot>();
    const push = (part?: AdapterRoot | null) => {
      if (part && !seen.has(part)) {
        seen.add(part);
        output.push(part);
      }
    };
    push(root);
    if (root.shadowRoot) push(root.shadowRoot);
    for (let i = 0; i < output.length; i++) {
      const stack: Array<Element | null> = [output[i].firstElementChild];
      while (stack.length) {
        const element = stack.pop();
        if (!element) continue;
        if (element.nextElementSibling) stack.push(element.nextElementSibling);
        if (element.hasAttribute?.('data-rcs-ui')) continue;
        if (element.shadowRoot) push(element.shadowRoot);
        if (element.firstElementChild) stack.push(element.firstElementChild);
      }
    }
    return output;
  }
  const structuralTags = new Set([
    'rs-app',
    'rs-rooms-nav',
    'rs-room-list',
    'rs-room-list-panel',
    'rs-room',
    'rs-timeline',
    'rs-virtual-scroll',
    'rs-virtual-scroll-dynamic',
    'rs-room-list-header',
    'rs-rooms-nav-filter'
  ]);
  // Exclude leaf widget shadow roots (timeline events, icons, poppers, badges) from broad observers.
  function structuralChatRoots(list: AdapterRoot[] = chatRoots()) {
    return list.filter((root) => {
      const host = ((root as ShadowRoot)?.host || root) as Element;
      const tag = host?.localName || '';
      if (!tag || structuralTags.has(tag)) return true;
      if (host.matches?.('[data-testid="chat-room-list"], [data-testid="chat-room"], reddit-chat-host'))
        return true;
      return (
        !tag.startsWith('rs-') &&
        !tag.startsWith('faceplate-') &&
        !tag.startsWith('rpl-') &&
        !tag.startsWith('shreddit-')
      );
    });
  }
  const shellCandidates = 'shreddit-app > div, body > div, reddit-chat-host > div';
  // A node that may be (part of) chat: a chat element, or a shadow-root div where the floating shell lives.
  const chatNode = (node?: (Node & Partial<Element>) | null) =>
    node?.nodeType === 1 &&
    (node.localName?.startsWith('rs-') ||
      node.matches?.('[data-testid="chat-room-list"], [data-testid="chat-room"], reddit-chat-host') ||
      Boolean(node.shadowRoot && node.localName === 'div' && node.matches?.(shellCandidates)));
  // One lookup per frame: content.js, native-labels.js and chat-startup.js all ask after the same DOM changes.
  let cachedRoots: AdapterRoot[] | null = null;
  function chatRoots() {
    if (cachedRoots) return cachedRoots;
    cachedRoots = findChatRoots();
    (globalThis.requestAnimationFrame || ((fn: () => void) => setTimeout(fn, 16)))(() => {
      cachedRoots = null;
    });
    return cachedRoots;
  }
  function findChatRoots() {
    // The floating chat's shell is an otherwise anonymous div with a shadow root.
    // Inspect these shallow shell candidates instead of walking the feed's post roots.
    const direct = document.querySelector(
      'rs-app, rs-room, [data-testid="chat-room-list"], [data-testid="chat-room"]'
    );
    // Measured 2026-11-19: the shell is a direct child of shreddit-app (the page has ~3,000 divs; scanning them all on
    // every feed change cost ~1 s per 12 s of scrolling).
    const shells = [...document.querySelectorAll(shellCandidates)].filter((element) =>
      element.shadowRoot?.querySelector('#resizable, button[aria-label="Maximize chat view"]')
    );
    const scopes = [...(direct ? [direct] : []), ...shells];
    return [...new Set(scopes.flatMap(roots))];
  }
  function queryAll(selector: string, root: AdapterRoot | null = document) {
    return roots(root).flatMap((part) => [...part.querySelectorAll<HTMLElement>(selector)]);
  }
  // Short-circuit on the first match with querySelector (0 NodeList allocations, lazy shadow traversal).
  function query(selector: string, root: AdapterRoot | null = document): HTMLElement | null {
    if (!root) return null;
    const queue: AdapterRoot[] = [];
    const seen = new Set<AdapterRoot>();
    const push = (part?: AdapterRoot | null) => {
      if (part && !seen.has(part)) {
        seen.add(part);
        queue.push(part);
      }
    };
    push(root);
    if (root.shadowRoot) push(root.shadowRoot);
    for (let i = 0; i < queue.length; i++) {
      const part = queue[i];
      const hit = part.querySelector<HTMLElement>(selector);
      if (hit) return hit;
      const stack: Array<Element | null> = [part.firstElementChild];
      while (stack.length) {
        const element = stack.pop();
        if (!element) continue;
        if (element.nextElementSibling) stack.push(element.nextElementSibling);
        if (element.hasAttribute?.('data-rcs-ui')) continue;
        if (element.shadowRoot) push(element.shadowRoot);
        if (element.firstElementChild) stack.push(element.firstElementChild);
      }
    }
    return null;
  }
  function text(element?: Node | null): string {
    if (!element) return '';
    if (element.nodeType === 3) return element.textContent!;
    if ((element as Element).shadowRoot) return text((element as Element).shadowRoot);
    return [...element.childNodes]
      .map((node) => {
        if (node.nodeType === 3) return node.textContent;
        if (node.nodeType !== 1 || (node as Element).matches('style, script, button, [data-rcs-ui]'))
          return '';
        if ((node as Element).tagName === 'SLOT') {
          const assigned = (node as HTMLSlotElement).assignedNodes({ flatten: true });
          return assigned.length ? assigned.map(text).join(' ') : text(node);
        }
        return text(node);
      })
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
  }
  function visible(element?: Element | null) {
    if (!element?.isConnected) return false;
    for (
      let current = element as HTMLElement | null | undefined;
      current;
      current = current.parentElement || ((current.getRootNode() as ShadowRoot).host as HTMLElement)
    ) {
      if (current.hidden || current.style?.display === 'none' || current.style?.visibility === 'hidden')
        return false;
      const style = getComputedStyle(current);
      if (style.display === 'none' || style.visibility === 'hidden') return false;
    }
    return true;
  }
  function conversation(row: Element): AdapterConversation {
    const name =
      text(query(selectors.name, row)) ||
      row.getAttribute('display-name') ||
      row.getAttribute('room-name') ||
      '';
    const link = query('a[href]', row);
    const raw = link?.getAttribute('href');
    let href = '';
    if (raw) {
      const url = new URL(raw, location.href);
      if (/^(www\.|chat\.)?reddit\.com$/.test(url.hostname) && url.protocol === 'https:') href = url.href;
    }
    const image = query('img, image', row);
    const avatar = image?.getAttribute('src') || image?.getAttribute('href') || '';
    let roomId = '';
    if (href) {
      const match = /\/(?:chat\/)?room\/([^/]+)/.exec(new URL(href).pathname);
      if (match)
        try {
          roomId = decodeURIComponent(match[1]);
        } catch {}
    }
    return {
      id:
        row.getAttribute('room') ||
        row.getAttribute('room-id') ||
        roomId ||
        row.getAttribute('data-rcs-room-id') ||
        href ||
        name,
      name,
      href,
      avatar,
      element: row,
      link
    };
  }
  const conversationRefs = Symbol('native conversation row');
  function retainConversation(entry: AdapterConversation) {
    const { element, link, ...record } = entry;
    // Copied with in-page record merges and excluded from serialized metadata.
    record[conversationRefs] = {
      element: element ? new WeakRef(element) : null,
      link: link ? new WeakRef(link) : null
    };
    return record;
  }
  function conversationNode(
    record: AdapterConversation | null | undefined,
    kind: 'element' | 'link' = 'element'
  ) {
    return record?.[kind] || record?.[conversationRefs]?.[kind]?.deref();
  }
  const appearanceRows = new WeakMap<object, AdapterListRefs>();
  function chatListMetrics(container: AdapterRoot) {
    let refs = appearanceRows.get(container) as AdapterListRefs;
    if (
      !refs?.name?.isConnected ||
      !refs.frame?.isConnected ||
      refs.frame.classList.contains('has-notifications') ||
      ['preview', 'time', 'body', 'icon', 'avatar'].some((key) => refs[key] && !refs[key]!.isConnected)
    ) {
      const rows = queryAll(selectors.row, container),
        row = rows.find((row) => !query('.has-notifications', row)) || rows[0];
      if (!row) return null;
      const name = query(selectors.name, row);
      if (!name) return null;
      const icon = query('rs-room-icon', row);
      const avatar =
        query('[avatar],.avatar,.avatar-container', icon || row) || icon || query('img,svg,image', row);
      refs = {
        frame: query('.container,a', row) || row,
        name,
        preview: query('.last-message,.preview,[data-testid="last-message"]', row),
        time: query('.last-message-time,time,[data-testid="last-message-time"]', row),
        body: query('.body,.copy', row),
        icon,
        avatar
      };
      appearanceRows.set(container, refs);
    }
    const values: Record<string, string> = {},
      frame = getComputedStyle(refs.frame);
    const font = (element: Element | null | undefined, key: string) => {
      if (!element) return;
      const style = getComputedStyle(element),
        size = parseFloat(style.fontSize);
      if (!size) return;
      const height = parseFloat(style.lineHeight) || size * 1.5,
        family = style.fontFamily || frame.fontFamily || 'Arial,sans-serif';
      values['--rcs-row-' + key + '-font'] =
        `${style.fontStyle || 'normal'} 400 ${size}px/${height}px ${family}`;
      values['--rcs-row-' + key + '-size'] = size + 'px';
      values['--rcs-row-' + key + '-line-height'] = height + 'px';
      if (style.color) values['--rcs-row-' + key + '-color'] = style.color;
    };
    font(refs.name, 'title');
    font(refs.preview || refs.name, 'preview');
    font(refs.time, 'time');
    const length = (value: string | number, key: string) => {
      const number = parseFloat(value as string);
      if (Number.isFinite(number) && number >= 0) values['--rcs-row-' + key] = number + 'px';
    };
    const rowHeight = Math.max(
      parseFloat(frame.minHeight) || 0,
      refs.frame.offsetHeight || (/px$/.test(frame.height) ? parseFloat(frame.height) : 0) || 0
    );
    if (rowHeight > 0) length(rowHeight, 'min-height');
    length(frame.paddingTop, 'padding-block');
    length(frame.paddingLeft, 'padding-inline');
    length(frame.columnGap || frame.gap, 'gap');
    if (refs.body) {
      const body = getComputedStyle(refs.body);
      length(body.rowGap || body.gap, 'body-gap');
    }
    const frameScale =
      refs.frame.offsetWidth && refs.frame.getBoundingClientRect?.().width
        ? refs.frame.getBoundingClientRect().width / refs.frame.offsetWidth
        : 1;
    const measureSlot = (el?: HTMLElement | null) => {
      if (!el) return 0;
      const style = getComputedStyle(el);
      const px = /px$/.test(style.width) ? parseFloat(style.width) : 0;
      if (px >= 24 && px <= 56) return Math.round(px);
      if (el.offsetWidth >= 24 && el.offsetWidth <= 56) return el.offsetWidth;
      const rectW = (el.getBoundingClientRect?.().width || 0) / (frameScale || 1);
      return rectW >= 24 && rectW <= 56 ? Math.round(rectW) : 0;
    };
    const avatarSize = measureSlot(refs.icon) || measureSlot(refs.avatar);
    if (avatarSize > 0) values['--rcs-row-avatar-size'] = avatarSize + 'px';
    return values;
  }
  const toolbarHeaders = new WeakMap<object, AdapterToolbarRef>(),
    toolbarHeights = new WeakMap<object, number>();
  // Measure CSS pixels rather than the transformed on-screen size. Room search
  // temporarily hides the native header, so retain its last measured height.
  function searchToolbarHeight(container: HTMLElement) {
    let ref = toolbarHeaders.get(container);
    if (!ref?.header?.isConnected || (!ref.room && Date.now() - ref.checked > 250)) {
      let scope = container;
      for (
        let current: RootedElement | null = container as RootedElement;
        current;
        current = (current.parentElement as RootedElement | null) || current.getRootNode?.().host
      ) {
        scope = current;
        if (current.localName === 'rs-app' || current.id === 'resizable') break;
      }
      const own = container.matches(selectors.room) ? container : null,
        room = own || queryAll(selectors.room, scope).find(visible),
        header = room && query(selectors.header, room);
      ref = {
        header: header || query('rs-room-list-header,rs-rooms-nav-filter,.nav-head', container),
        room: Boolean(header),
        checked: Date.now()
      };
      toolbarHeaders.set(container, ref);
    }
    const header = ref.header;
    if (!header) return 0;
    const style = getComputedStyle(header);
    const rect = header.getBoundingClientRect();
    let height = parseFloat(style.height);
    if (Number.isFinite(height) && style.boxSizing !== 'border-box')
      height += ['paddingTop', 'paddingBottom', 'borderTopWidth', 'borderBottomWidth'].reduce(
        (sum, key) => sum + (parseFloat(style[key as 'paddingTop']) || 0),
        0
      );
    if (!(height > 0) && style.display === 'none') return toolbarHeights.get(header) || 0;
    if (!(height > 0)) {
      const scale = header.offsetWidth && rect.width ? rect.width / header.offsetWidth : 1;
      height = header.offsetHeight || rect.height / scale;
    }
    if (height > 0) toolbarHeights.set(header, height);
    return height > 0 ? height : toolbarHeights.get(header) || 0;
  }
  function roomKey(room: Element) {
    return (
      room.getAttribute('room') ||
      room.getAttribute('room-id') ||
      room.getAttribute('channel-id') ||
      room.getAttribute('data-room-id') ||
      room.getAttribute('data-rcs-room-id') ||
      query('[room-id]', room)?.getAttribute('room-id') ||
      text(query(selectors.header, room)) ||
      location.pathname
    );
  }
  function messageIdentity(element: Element) {
    const id =
      element.getAttribute('data-id') ||
      element.getAttribute('event-id') ||
      element.getAttribute('message-id') ||
      element.getAttribute('data-event-id') ||
      element.getAttribute('data-rcs-event-id') ||
      element.id;
    const binding = element.getAttribute('data-rcs-event-id');
    const bound = !binding || binding === id;
    return { id, sender: bound ? element.getAttribute('data-rcs-sender') || undefined : undefined, bound };
  }
  function message(element: Element): AdapterMessage {
    const body = query(selectors.body, element);
    const messageText = text(body);
    const author = text(query(selectors.author, element));
    const photo = query(
      '.user-avatar img, .user-avatar image, rs-user-avatar img, rs-user-avatar image',
      element
    );
    const avatar =
      photo?.getAttribute('src') ||
      photo?.getAttribute('href') ||
      photo?.getAttribute('xlink:href') ||
      undefined;
    const time = query('time', element);
    const timestamp = time?.getAttribute('datetime') || time?.textContent?.trim() || '';
    const { id: stableId, sender, bound } = messageIdentity(element);
    const id = stableId || `${author}\u0000${timestamp}\u0000${messageText}`;
    return {
      id,
      text: messageText,
      author,
      avatar,
      sender,
      authorSelf:
        bound && element.hasAttribute('data-rcs-author-self')
          ? element.getAttribute('data-rcs-author-self') === 'true'
          : undefined,
      provisional: element.localName === 'rs-timeline-event' && !stableId,
      timestamp,
      element
    };
  }
  function messages(room: AdapterRoot, { includeNontext = false }: { includeNontext?: boolean } = {}) {
    return queryAll(selectors.message, room)
      .map(message)
      .filter((message) => includeNontext || message.text);
  }
  function mountPoint(container: HTMLElement, headerSelector?: string): AdapterMountPoint {
    const root = container.shadowRoot || container;
    const native = container.localName?.startsWith('rs-');
    const defined = native && Boolean(globalThis.customElements?.get(container.localName));
    let header = (headerSelector && query(headerSelector, container)) as HTMLElement | null;
    // The current native sidebar calls its header a nav filter. Older clients
    // and synthetic fixtures still use a list header or an ordinary nav head.
    if (!header && headerSelector && /rs-room-list-header/.test(headerSelector)) {
      header = query('rs-rooms-nav-filter', container);
      if (!header && !defined) header = query('.nav-head', container);
    }
    if (header) {
      const contentHeader = header;
      const nativeHeader = header.localName?.startsWith('rs-');
      // Native nav filters may sit inside a header wrapper or its shadow root.
      // Mount beside that wrapper, never inside the native toolbar.
      if (header.localName === 'rs-rooms-nav-filter') {
        while (header.parentNode !== root) {
          const parent: HTMLElement | null | undefined =
            header.parentElement || ((header.getRootNode() as ShadowRoot).host as HTMLElement);
          if (!parent || parent === container) break;
          header = parent;
        }
      }
      let ready = true;
      // Explicit native header placeholders can arrive before registration.
      // They still need content and geometry; only generic fixture headers
      // bypass native readiness checks when their container is unregistered.
      if (defined || nativeHeader) {
        const rect = header.getBoundingClientRect();
        const rendered = rect.width > 0 && rect.height > 0;
        const populated = Boolean(
          text(contentHeader) || query('button, input, a[href], [role="button"]', contentHeader)
        );
        ready = visible(header) && rendered && populated;
      }
      return { parent: header.parentNode, before: header.nextSibling, ready, header };
    }
    const scroll = query(
      selectors.scroller + ', rs-virtual-scroll, rs-room-list-scroll, [role="list"]',
      container
    );
    // Coordinates remain usable while the native element hydrates, but callers
    // must keep search hidden until its actual header has been laid out.
    const ready = !native || !headerSelector;
    if (scroll) return { parent: scroll.parentNode, before: scroll, ready, header: null };
    return { parent: root, before: root.firstChild, ready, header: null };
  }
  const searchHeaders = new WeakMap<object, AdapterSearchLayer>();
  function releaseSearchLayer(host: Element) {
    const saved = searchHeaders.get(host);
    if (!saved) return;
    for (const [property, value, priority, applied] of saved.styles)
      if (saved.header.style.getPropertyValue(property) === applied) {
        if (value) saved.header.style.setProperty(property, value, priority);
        else saved.header.style.removeProperty(property);
      }
    searchHeaders.delete(host);
  }
  function syncSearchLayer(container: AdapterRoot, host: HTMLElement, headerSelector: string) {
    let header = query(headerSelector, container);
    while (header && header.parentNode !== host.parentNode)
      header = header.parentElement || ((header.getRootNode() as ShadowRoot).host as HTMLElement);
    if (header === host || !header?.style) header = null;
    if (searchHeaders.get(host)?.header === header) return;
    releaseSearchLayer(host);
    if (!header) return;
    const computed = getComputedStyle(header),
      styles: AdapterSearchLayer['styles'] = [];
    const set = (property: string, value: string) => {
      styles.push([
        property,
        header.style.getPropertyValue(property),
        header.style.getPropertyPriority(property),
        value
      ]);
      header.style.setProperty(property, value);
    };
    // Search is above the native list (layer 1); only the header owns layer 2.
    // Preserve higher native layers and restore our overrides on unmount.
    if ((header.style.position || computed.position) === 'static') set('position', 'relative');
    if (!(Number(header.style.zIndex || computed.zIndex) >= 2)) set('z-index', '2');
    searchHeaders.set(host, { header, styles });
  }
  let messageHighlight: Highlight | undefined, highlightTimer: ReturnType<typeof setTimeout> | undefined;
  const composedParent = (element?: Element | null): Element | undefined =>
    element?.assignedSlot ||
    element?.parentElement ||
    (element as RootedElement | null | undefined)?.getRootNode?.().host;
  function nearestScroller(element: Element) {
    let scroller: Element | null = null;
    for (let current = composedParent(element); current; current = composedParent(current)) {
      if (
        !scroller &&
        current.scrollHeight > current.clientHeight + 1 &&
        /auto|scroll|overlay/.test(getComputedStyle(current).overflowY)
      )
        scroller = current;
      // A short reply pane may have no overflow. Its parent can scroll, but
      // belongs to the surrounding chat rather than this message's timeline.
      if (current.matches('rs-timeline, rs-thread, ' + selectors.room)) return scroller;
    }
    return null;
  }
  function revealInScroller(
    element: Element | null | undefined,
    scroller: Element | null | undefined,
    center = false
  ) {
    const item = element?.getBoundingClientRect();
    const viewport = scroller?.getBoundingClientRect();
    if (!item?.height || !viewport?.height) return;
    const top = item.top - viewport.top;
    const gap = viewport.height - item.height;
    const delta = center ? top - Math.max(0, gap / 2) : top < 0 || gap < 0 ? top : Math.max(0, top - gap);
    if (delta) scroller!.scrollTop += delta;
  }
  function watchJumpScroll(room: string, cancel: () => void) {
    const stop = new AbortController();
    const onInput = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const path = event.composedPath() as Element[];
      if (
        event.type === 'keydown' &&
        (!['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key) ||
          path.some((node) =>
            node.matches?.('input,textarea,select,button,[contenteditable]:not([contenteditable="false"])')
          ))
      )
        return;
      if (path.some((node) => node.matches?.(selectors.room) && roomKey(node) === room)) cancel();
    };
    const options = { capture: true, passive: true, signal: stop.signal };
    for (const event of ['wheel', 'touchmove', 'keydown'])
      document.addEventListener(event, onInput as EventListener, options);
    return () => stop.abort();
  }
  function revealMessage(
    element: Element,
    query = '',
    options: object = {},
    isCurrent: () => boolean = () => true,
    expanded = false
  ): boolean {
    if (!element.isConnected || !isCurrent() || !element.getBoundingClientRect().height) return false;
    // Use native expansion controls and paint highlights without rewriting the
    // client's message DOM, which belongs to its renderer.
    let expanding = false;
    if (!expanded)
      for (const button of queryAll('button', element))
        if (
          visible(button) &&
          /^(?:read|show) more(?:\s*…|\s*\.\.\.)?$/i.test(
            (button.textContent || button.getAttribute('aria-label') || '').trim()
          )
        ) {
          button.click();
          expanding = true;
        }
    if (expanding) {
      requestAnimationFrame(() => revealMessage(element, query, options, isCurrent, true));
      return true;
    }
    revealInScroller(element, nearestScroller(element), true);
    if (!globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
      element.animate?.([{ backgroundColor: '#ff450033' }, { backgroundColor: 'transparent' }], {
        duration: 1700,
        easing: 'ease-out'
      });
    if (!globalThis.CSS?.highlights || !globalThis.Highlight) return true;
    clearTimeout(highlightTimer);
    const ranges = [];
    const allBodies = queryAll(selectors.body, element);
    const bodies = allBodies.filter(
      (body) => !allBodies.some((other) => other !== body && other.contains(body))
    );
    for (const body of bodies) {
      const nodes: Text[] = [];
      const visit = (node: Node) => {
        if (node.nodeType === 3) {
          nodes.push(node as Text);
          return;
        }
        if (node.nodeType !== 1 && node.nodeType !== 11) return;
        if (node.nodeType === 1 && (node as Element).matches('button,style,script,[data-rcs-ui]')) return;
        if ((node as Element).shadowRoot) {
          visit((node as Element).shadowRoot!);
          return;
        }
        if (node.nodeType === 1 && (node as Element).tagName === 'SLOT') {
          const assigned = (node as HTMLSlotElement).assignedNodes({ flatten: true });
          if (assigned.length) {
            assigned.forEach(visit);
            return;
          }
        }
        node.childNodes.forEach(visit);
      };
      visit(body);
      const trees = new Map<Node, Text[]>();
      for (const node of nodes) {
        const root = node.getRootNode();
        if (!trees.has(root)) trees.set(root, []);
        trees.get(root)!.push(node);
      }
      for (const [root, parts] of trees) {
        const value = parts.map((node) => node.textContent).join('');
        let matched = false;
        for (const [start, end] of (
          globalThis.RCSCore as unknown as AdapterCore | undefined
        )?.highlightRanges(value, query, options) || []) {
          let offset = 0;
          const range = document.createRange();
          let opened = false;
          for (const node of parts) {
            const next = offset + node.length;
            if (!opened && start < next) {
              range.setStart(node, start - offset);
              opened = true;
            }
            if (opened && end <= next) {
              range.setEnd(node, end - offset);
              ranges.push(range);
              matched = true;
              break;
            }
            offset = next;
          }
        }
        if (matched && !(root as ParentNode).querySelector('style[data-rcs-hit-style]')) {
          const style = document.createElement('style');
          style.dataset.rcsHitStyle = '';
          style.textContent = '::highlight(rcs-message-match){background-color:#ff45004d;color:inherit}';
          ((root as Document).head || (root as ParentNode)).append(style);
        }
      }
    }
    messageHighlight = new Highlight(...ranges);
    CSS.highlights.set('rcs-message-match', messageHighlight);
    const current = messageHighlight;
    highlightTimer = setTimeout(() => {
      if (CSS.highlights.get('rcs-message-match') === current) CSS.highlights.delete('rcs-message-match');
    }, 2400);
    return true;
  }
  (globalThis as unknown as { RCSAdapter?: object }).RCSAdapter = Object.freeze({
    selectors,
    roots,
    chatRoots,
    structuralChatRoots,
    chatNode,
    query,
    queryAll,
    text,
    visible,
    conversation,
    retainConversation,
    conversationNode,
    chatListMetrics,
    searchToolbarHeight,
    roomKey,
    message,
    messageIdentity,
    messages,
    mountPoint,
    syncSearchLayer,
    releaseSearchLayer,
    revealMessage,
    revealInScroller,
    watchJumpScroll
  });
})();
