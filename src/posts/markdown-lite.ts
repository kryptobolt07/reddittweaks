/* Minimal, safe Reddit-markdown renderer for archived text. Builds DOM nodes
   only (never innerHTML). Links must be http(s) or Reddit-relative. */
(() => {
  'use strict';
  if (globalThis.RTMarkdown) return;
  const entities: Record<string, string> = {
    '&amp;': '&',
    '&lt;': '<',
    '&gt;': '>',
    '&quot;': '"',
    '&#39;': "'",
    '&#x27;': "'",
    '&nbsp;': ' ',
    '&#x200B;': '',
    '&#x200b;': ''
  };
  const decode = (text: string) =>
    text.replace(/&(?:amp|lt|gt|quot|nbsp|#39|#x27|#x200[Bb]);/g, (match) => entities[match] ?? match);
  function safeHref(value: string) {
    const raw = value.trim();
    if (/^\/?(?:r|u|user)\//i.test(raw))
      return new URL(raw.startsWith('/') ? raw : '/' + raw, 'https://www.reddit.com').href;
    try {
      const url = new URL(raw);
      return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url.href : '';
    } catch {
      return '';
    }
  }
  // Inline: [text](url), bare URLs, r/ and u/ mentions, **bold**, *italic* / _italic_, ~~strike~~, `code`.
  const inlinePattern =
    /\[([^\]\n]{1,500})\]\(([^)\s]{1,2000})\)|(https?:\/\/[^\s<>()]{1,2000})|(^|[\s(])(\/?(?:r|u)\/[A-Za-z0-9_-]{2,21})|\*\*([^*\n]+)\*\*|__([^_\n]+)__|~~([^~\n]+)~~|`([^`\n]+)`|\*([^*\n]+)\*|(^|[\s(])_([^_\n]+)_(?=$|[\s).,!?])/g;
  function inline(text: string, doc: Document): DocumentFragment {
    const fragment = doc.createDocumentFragment();
    let last = 0;
    for (const m of text.matchAll(inlinePattern)) {
      let start = m.index,
        prefix = '';
      if (m[4] !== undefined || m[11] !== undefined) {
        prefix = (m[4] ?? m[11])!;
        start += prefix.length;
      }
      if (start > last || prefix) fragment.append(text.slice(last, start));
      const link = (label: string, href: string) => {
        const url = safeHref(href);
        if (!url) return doc.createTextNode(label);
        const a = doc.createElement('a');
        a.href = url;
        a.rel = 'noopener noreferrer nofollow';
        a.textContent = label;
        return a;
      };
      if (m[1] !== undefined) fragment.append(link(m[1], m[2]));
      else if (m[3] !== undefined) fragment.append(link(m[3], m[3]));
      else if (m[5] !== undefined) fragment.append(link(m[5], m[5]));
      else {
        const [tag, value] =
          m[6] !== undefined
            ? ['strong', m[6]]
            : m[7] !== undefined
              ? ['strong', m[7]]
              : m[8] !== undefined
                ? ['del', m[8]]
                : m[9] !== undefined
                  ? ['code', m[9]]
                  : m[10] !== undefined
                    ? ['em', m[10]]
                    : ['em', m[12]];
        const el = doc.createElement(tag);
        if (tag === 'code') el.textContent = value;
        else el.append(inline(value, doc));
        fragment.append(el);
      }
      last = m.index + m[0].length;
    }
    if (last < text.length) fragment.append(text.slice(last));
    return fragment;
  }
  // Quotes nest at most 8 levels; deeper markers stay as text so hostile input cannot exhaust the stack.
  const maxQuoteDepth = 8;
  function render(
    source: unknown,
    doc = globalThis.document,
    paragraphReplacement: ((text: string) => Node | null) | null = null,
    depth = 0
  ): DocumentFragment {
    const fragment = doc.createDocumentFragment(),
      lines = decode(String(source || ''))
        .replace(/\r\n?/g, '\n')
        .split('\n');
    let i = 0;
    const paragraph: string[] = [];
    const flush = () => {
      if (!paragraph.length) return;
      const replacement = paragraphReplacement?.(paragraph.join('\n').trim());
      if (replacement) fragment.append(replacement);
      else {
        const p = doc.createElement('p');
        paragraph.forEach((line, index) => {
          if (index) p.append(doc.createElement('br'));
          p.append(inline(line.trim(), doc));
        });
        fragment.append(p);
      }
      paragraph.length = 0;
    };
    while (i < lines.length) {
      const line = lines[i];
      if (/^\s*```/.test(line)) {
        flush();
        const code = [];
        i++;
        while (i < lines.length && !/^\s*```/.test(lines[i])) code.push(lines[i++]);
        i++;
        const pre = doc.createElement('pre'),
          c = doc.createElement('code');
        c.textContent = code.join('\n');
        pre.append(c);
        fragment.append(pre);
        continue;
      }
      if (!line.trim()) {
        flush();
        i++;
        continue;
      }
      const heading = line.match(/^\s{0,3}#{1,6}\s+(.*)$/);
      if (heading) {
        flush();
        const p = doc.createElement('p'),
          strong = doc.createElement('strong');
        strong.append(inline(heading[1], doc));
        p.append(strong);
        fragment.append(p);
        i++;
        continue;
      }
      if (depth < maxQuoteDepth && /^\s*>/.test(line)) {
        flush();
        const quote = [];
        while (i < lines.length && /^\s*>/.test(lines[i])) quote.push(lines[i++].replace(/^\s*>\s?/, ''));
        const block = doc.createElement('blockquote');
        block.append(render(quote.join('\n'), doc, null, depth + 1));
        fragment.append(block);
        continue;
      }
      const bullet = /^\s*[-*+]\s+(.*)$/,
        number = /^\s*\d{1,3}[.)]\s+(.*)$/;
      if (bullet.test(line) || number.test(line)) {
        flush();
        const ordered = number.test(line),
          pattern = ordered ? number : bullet,
          list = doc.createElement(ordered ? 'ol' : 'ul');
        while (i < lines.length && pattern.test(lines[i])) {
          const li = doc.createElement('li');
          li.append(inline(lines[i].match(pattern)![1], doc));
          list.append(li);
          i++;
        }
        fragment.append(list);
        continue;
      }
      if (/^\s*(?:[-*_]\s*){3,}$/.test(line)) {
        flush();
        fragment.append(doc.createElement('hr'));
        i++;
        continue;
      }
      paragraph.push(line);
      i++;
    }
    flush();
    return fragment;
  }
  // Rebuild archive-rendered HTML from an allowlist. The source document is
  // inert (DOMParser runs no scripts and loads nothing); only text and
  // formatting elements are recreated in the page document.
  const keep = new Set([
      'p',
      'br',
      'hr',
      'strong',
      'em',
      'del',
      'code',
      'pre',
      'blockquote',
      'ul',
      'ol',
      'li',
      'h1',
      'h2',
      'h3',
      'h4',
      'h5',
      'h6',
      'sup',
      'sub',
      'table',
      'thead',
      'tbody',
      'tr',
      'th',
      'td'
    ]),
    rename: Record<string, string> = { b: 'strong', i: 'em', s: 'del', strike: 'del' },
    drop = new Set([
      'script',
      'style',
      'iframe',
      'object',
      'embed',
      'img',
      'video',
      'audio',
      'svg',
      'math',
      'form',
      'input',
      'button',
      'textarea',
      'select',
      'link',
      'meta',
      'template',
      'noscript',
      'title',
      'xmp',
      'noembed',
      'noframes'
    ]);
  const xhtml = 'http://www.w3.org/1999/xhtml';
  // Spoiler: hidden by CSS until hover/focus, or revealed (and hidden again) by
  // click, Enter or Space. aria-expanded mirrors the revealed state.
  function spoiler(doc: Document) {
    const el = doc.createElement('span');
    el.className = 'rt-spoiler';
    el.tabIndex = 0;
    el.setAttribute('role', 'button');
    el.setAttribute('aria-expanded', 'false');
    let pinned = false,
      hover = false,
      focus = false;
    const sync = () => {
      el.setAttribute('aria-expanded', String(pinned || hover || focus));
      el.toggleAttribute('data-revealed', pinned);
    };
    el.addEventListener('click', () => {
      pinned = !pinned;
      sync();
    });
    el.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        pinned = !pinned;
        sync();
      }
    });
    el.addEventListener('mouseenter', () => {
      hover = true;
      sync();
    });
    el.addEventListener('mouseleave', () => {
      hover = false;
      sync();
    });
    el.addEventListener('focus', () => {
      focus = true;
      sync();
    });
    el.addEventListener('blur', () => {
      focus = false;
      sync();
    });
    return el;
  }
  function fromHtml(html: unknown, doc = globalThis.document) {
    if (typeof html !== 'string' || !html || html.length > 120000 || typeof DOMParser !== 'function')
      return null;
    const source = new DOMParser().parseFromString(html, 'text/html').body,
      fragment = doc.createDocumentFragment();
    let budget = 5000;
    const copy = (from: ParentNode, to: ParentNode, depth: number) => {
      for (const node of from.childNodes) {
        if (--budget < 0) return;
        // Markdown backslash escapes that the archive renderer leaves in text (e.g. \+).
        if (node.nodeType === 3) {
          to.append(
            doc.createTextNode(
              node.parentElement?.closest('code,pre')
                ? node.textContent!
                : node.textContent!.replace(/\\([\\`*_{}\[\]()#+\-.!|~>^])/g, '$1')
            )
          );
          continue;
        }
        if (node.nodeType !== 1) continue;
        // Elements outside the XHTML namespace (svg/math foreign content) and
        // raw-text or active elements vanish together with their text.
        const name = (node as Element).localName.toLowerCase(),
          tag = rename[name] || name;
        if ((node as Element).namespaceURI !== xhtml || drop.has(name)) continue;
        if (depth > 40) {
          to.append(doc.createTextNode(node.textContent!));
          continue;
        }
        let el = null;
        if (keep.has(tag)) {
          el = doc.createElement(tag);
          if (
            (tag === 'th' || tag === 'td') &&
            ['left', 'center', 'right'].includes((node as Element).getAttribute('align')!)
          )
            el.style.textAlign = (node as Element).getAttribute('align')!;
        } else if (tag === 'a') {
          const href = safeHref((node as Element).getAttribute('href') || '');
          if (href) {
            el = doc.createElement('a');
            (el as HTMLAnchorElement).href = href;
            (el as HTMLAnchorElement).rel = 'noopener noreferrer nofollow';
          }
        } else if (tag === 'span' && (node as Element).classList.contains('md-spoiler-text'))
          el = spoiler(doc);
        if (el) {
          copy(node as Element, el, depth + 1);
          to.append(el);
        } else copy(node as Element, to, depth + 1); // unknown wrappers (div.md, span) unwrap to their text
      }
    };
    copy(source, fragment, 0);
    return fragment.childNodes.length ? fragment : null;
  }
  // Comment attachments are shown only when validated metadata names a body
  // reference. Replace a media-only paragraph, while keeping ordinary links.
  function renderComment(
    text: unknown,
    html?: unknown,
    media?: RTMediaItem[],
    { restricted = false, doc = globalThis.document }: { restricted?: boolean; doc?: Document } = {}
  ) {
    const images = restricted
      ? []
      : ((Array.isArray(media) ? (media as RTMediaItem[]) : [])
          .filter((item) => item?.kind === 'image' && globalThis.RTPostModel?.mediaUrl(item.url))
          .slice(0, 20) as RTMediaImageItem[]);
    if (!images.length) return fromHtml(html, doc) || render(text, doc);
    return render(text, doc, (raw) => {
      const marker = raw.match(/^!\[[^\]\n]*\]\(([^)\s]+)\)$/),
        reference = marker ? marker[1] : raw,
        direct = globalThis.RTPostModel.mediaUrl(reference);
      const id = direct
        ? new URL(direct).pathname
            .split('/')
            .pop()!
            .replace(/\.[^.]+$/, '')
        : marker
          ? reference
          : '';
      const item = images.find(
        (candidate) =>
          new URL(globalThis.RTPostModel.mediaUrl(candidate.url)).pathname
            .split('/')
            .pop()!
            .replace(/\.[^.]+$/, '') === id
      );
      if (!item) return null;
      const url = globalThis.RTPostModel.mediaUrl(item.url);
      const figure = doc.createElement('div');
      figure.className = 'rt-comment-media';
      const img = doc.createElement('img');
      img.src = url;
      img.alt = 'Comment image';
      img.loading = 'lazy';
      img.decoding = 'async';
      img.referrerPolicy = 'no-referrer';
      img.style.cssText =
        'max-width: 100%; max-height: 512px; width: auto; height: auto; border-radius: 8px; object-fit: contain;';
      // Reserve the final size before the image loads so the page doesn't shift under the reader.
      if (item.width && item.height) {
        img.width = item.width;
        img.height = item.height;
        img.style.width =
          'min(100%, ' + item.width + 'px, ' + Math.round((512 * item.width) / item.height) + 'px)';
        img.style.aspectRatio = item.width + ' / ' + item.height;
      }
      figure.append(img);
      return figure;
    });
  }
  globalThis.RTMarkdown = Object.freeze({ render, decode, fromHtml, renderComment });
})();
