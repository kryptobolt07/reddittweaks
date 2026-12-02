/* Reverse image search: a post's picture on Google Lens, Bing, Yandex, TinEye and others, from the post's ⋯ menu and the
   lens on its media. Off unless turned on. Nothing is sent anywhere until a site is picked; that opens it in a new tab
   with the address of the picture, which the site then reads from Reddit itself. */
(() => {
  'use strict';
  if (globalThis.RTReverseSearch || window.top !== window) return;

  const Visual = globalThis.RTVisualSearch;
  const Filters = globalThis.RTFeedFilters;
  const Sheet = globalThis.RTFeedSheet;
  const MenuDOM = globalThis.RTPostMenuDOM;
  if (!Visual) return;

  const enc = encodeURIComponent;
  const PROVIDERS = Object.freeze([
    { key: 'google', setting: 'reverseGoogle', name: 'Google Lens', on: true, url: u => 'https://lens.google.com/uploadbyurl?url=' + enc(u) },
    { key: 'bing', setting: 'reverseBing', name: 'Bing Visual Search', on: true, url: u => 'https://www.bing.com/images/search?view=detailv2&iss=sbi&form=SBIVSP&sbisrc=UrlPaste&q=imgurl:' + enc(u) },
    { key: 'yandex', setting: 'reverseYandex', name: 'Yandex Images', on: true, url: u => 'https://yandex.com/images/search?rpt=imageview&url=' + enc(u) },
    { key: 'tineye', setting: 'reverseTineye', name: 'TinEye', on: true, url: u => 'https://tineye.com/search?url=' + enc(u) },
    { key: 'copyseeker', setting: 'reverseCopyseeker', name: 'Copyseeker', note: 'Copies elsewhere', on: false, url: u => 'https://copyseeker.net/discovery?imageUrl=' + enc(u) },
    { key: 'saucenao', setting: 'reverseSaucenao', name: 'SauceNAO', note: 'Art and manga', on: false, url: u => 'https://saucenao.com/search.php?url=' + enc(u) },
    { key: 'ascii2d', setting: 'reverseAscii2d', name: 'ascii2d', note: 'Japanese art', on: false, url: u => 'https://ascii2d.net/search/url/' + enc(u) },
    { key: 'iqdb', setting: 'reverseIqdb', name: 'IQDB', note: 'Anime boards', on: false, url: u => 'https://iqdb.org/?url=' + enc(u) },
    { key: 'tracemoe', setting: 'reverseTracemoe', name: 'trace.moe', note: 'Anime scenes', on: false, url: u => 'https://trace.moe/?url=' + enc(u) },
    { key: 'animetrace', setting: 'reverseAnimetrace', name: 'AnimeTrace', note: 'Who is it?', on: false, url: u => 'https://www.animetrace.com/?url=' + enc(u) },
    { key: 'imgops', setting: 'reverseImgops', name: 'ImgOps', note: 'All tools', on: false, url: u => 'https://imgops.com/' + u },
    { key: 'fotoforensics', setting: 'reverseFotoforensics', name: 'FotoForensics', note: 'Was it edited?', on: false, url: u => 'https://fotoforensics.com/upload-url.php?url=' + enc(u) }
  ].map(Object.freeze));
  const MENU_ROW_CLS = 'flex justify-between relative px-md gap-xs text-secondary-plain hover:text-secondary-plain-hover active:bg-interactive-pressed hover:bg-neutral-background-hover hover:no-underline cursor-pointer py-2xs -outline-offset-1';

  const COPY_WAIT_MS = 2500;
  const isPhone = () => Boolean(globalThis.matchMedia?.('(max-width: 767.98px)')?.matches);
  const make = (tag, cls, text) => {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text != null) el.textContent = text;
    return el;
  };
  const icon = (name, size) => Filters?.svgIcon?.(name, size) || null;

  // The address a site can read: the original on i.redd.it when the preview's name gives it away, since a preview is
  // resized and signed. Other hosts' stills are used as they are.
  function publicImage(value) {
    let url;
    try { url = new URL(String(value || '').replace(/&amp;/gi, '&')); } catch { return ''; }
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return '';
    const host = url.hostname.toLowerCase();
    if (host === 'i.redd.it') return url.origin + url.pathname;
    if (host === 'preview.redd.it') {
      const name = /^\/(?:[^/]*-v0-)?([a-z0-9]{8,20}\.(?:jpe?g|png|gif|webp))$/i.exec(url.pathname)?.[1];
      if (name) return 'https://i.redd.it/' + name;
    }
    return url.href;
  }
  const providersFor = settings => PROVIDERS.filter(p => typeof settings?.[p.setting] === 'boolean' ? settings[p.setting] : p.on);

  // The site's own icon, from the extension's copy: showing the list must not tell any site about it.
  function siteIcon(key) {
    const src = globalThis.RTSearchIcons?.[key];
    if (!src) return icon('search', 20);
    const img = make('img', 'rt-reverse-icon');
    img.src = src;
    img.alt = '';
    img.width = img.height = 20;
    return img;
  }

  class ReverseSearchController {
    constructor({ observe = true, openTab = url => { window.open(url, '_blank', 'noopener,noreferrer'); } } = {}) {
      this.enabled = false;
      this.lens = false;
      this.settings = {};
      this.openTab = openTab;
      this.popup = null;
      this.frame = 0;
      this.onMenu = event => this.handleMenu(event);
      this.onScroll = () => { if (this.lens) { clearTimeout(this.timer); this.timer = setTimeout(() => this.syncLenses(), 300); } };
      if (observe) {
        document.addEventListener('pointerdown', this.onMenu, true);
        document.addEventListener('keydown', this.onMenu, true);
        window.addEventListener('scroll', this.onScroll, { passive: true });
        globalThis.RTCore?.observer?.subscribe(({ added }) => {
          if (this.lens && added?.some(node => node.matches?.('shreddit-post') || node.querySelector?.('shreddit-post') || node.closest?.('shreddit-post'))) this.schedule();
        });
      }
    }

    configure(settings) {
      this.settings = settings || {};
      this.enabled = this.settings.reverseImageSearch === true && providersFor(this.settings).length > 0;
      // Visual search draws the same lens; only one of the two does.
      this.lens = this.enabled && this.settings.reverseLens !== false && !(this.settings.visualSearch === true && this.settings.visualSearchMediaButton === true);
      if (!this.enabled) this.close(false);
      if (!this.enabled) for (const item of document.querySelectorAll('[data-rt-ui="reverse-menu-action"]')) { const slot = item.closest('[slot="devvit-context-actions"]'); item.remove(); if (slot) MenuDOM?.reconcile?.(slot); }
      if (this.lens) this.schedule();
      else for (const btn of document.querySelectorAll('[data-rt-ui="reverse-lens"]')) btn.remove();
    }

    schedule() {
      if (this.frame) return;
      this.frame = requestAnimationFrame(() => { this.frame = 0; if (this.lens) this.syncLenses(); });
    }

    usable(post) {
      const type = String(post.getAttribute('post-type') || '').toLowerCase();
      const slot = post.querySelector('[slot="post-media-container"]');
      return (Visual.SUPPORTED_POST_TYPES.has(type) || Boolean(slot?.querySelector('shreddit-embed'))) && !post.querySelector('shreddit-blurred-container[blurred]');
    }

    syncLenses() {
      for (const post of document.querySelectorAll('shreddit-post')) {
        const box = post.querySelector('[slot="post-media-container"]')?.firstElementChild;
        const existing = post.querySelector('[data-rt-ui="reverse-lens"]');
        if (!box || !this.usable(post)) { existing?.remove(); continue; }
        if (existing) continue;
        const media = Visual.extractPostMedia(post);
        if (!media.postId || !(media.fallbackImageUrl || media.embed) || getComputedStyle(box).position === 'static') continue;
        const btn = make('button', 'rt-vs-media-lens');
        btn.type = 'button';
        btn.dataset.rtUi = 'reverse-lens';
        btn.title = 'Search with this image';
        btn.setAttribute('aria-label', 'Search with this image');
        btn.append(Visual.lensIcon(18));
        for (const kind of ['pointerdown', 'mousedown', 'touchstart']) btn.addEventListener(kind, e => e.stopPropagation(), { passive: true });
        btn.addEventListener('click', e => { e.preventDefault(); e.stopImmediatePropagation(); this.open(post, btn); });
        box.append(btn);
      }
    }

    handleMenu(event) {
      if (!this.enabled || event.type === 'keydown' && event.key !== 'Enter' && event.key !== ' ') return;
      const menu = (event.composedPath?.() || []).find(node => node?.tagName === 'SHREDDIT-POST-OVERFLOW-MENU');
      const post = menu && (menu.closest('shreddit-post') || document.querySelector(`shreddit-post[id="${menu.getAttribute('post-id') || ''}"]`));
      if (!post || !this.usable(post)) return;
      const inject = () => {
        const portal = document.querySelector('#post-overflow-menu-bottom-sheet') || menu;
        if (MenuDOM?.holds?.(menu, '[data-rt-ui="reverse-menu-action"]') && portal === menu) return;
        let slot = portal.querySelector('[slot="devvit-context-actions"]');
        if (!slot) {
          slot = make('div');
          slot.setAttribute('slot', 'devvit-context-actions');
          portal.append(slot);
        }
        // On phones every post shares one sheet: a row left from another post would search that post's picture.
        for (const item of slot.querySelectorAll('[data-rt-ui="reverse-menu-action"]')) if (item.dataset.rtReversePost !== post.id) item.remove();
        if (slot.querySelector('[data-rt-ui="reverse-menu-action"]')) return;
        slot.append(this.menuItem(post, menu));
        MenuDOM?.reconcile?.(slot);
      };
      inject();
      setTimeout(inject, 120);
    }

    menuItem(post, menu) {
      const li = make('li', 'relative list-none mt-0');
      li.setAttribute('role', 'presentation');
      li.dataset.rtMenuAction = 'reverse-search';
      li.dataset.rtUi = 'reverse-menu-action';
      li.dataset.rtReversePost = post.id;
      const row = make('div', MENU_ROW_CLS);
      row.setAttribute('role', 'menuitem');
      row.tabIndex = -1;
      row.style.paddingInlineEnd = '16px';
      const lead = make('span', 'flex items-center gap-xs min-w-0 shrink');
      const box = make('span', 'flex shrink-0 items-center justify-center h-xl w-xl text-20 leading-4');
      box.append(MenuDOM?.glyph?.('search-image') || Visual.lensIcon(20));
      const text = make('span', 'flex items-center min-w-0 shrink py-[0.375rem]');
      text.append(make('span', 'text-body-2', 'Search image with…'));
      lead.append(box, text);
      row.append(lead);
      li.append(row);
      const run = event => {
        event.preventDefault();
        event.stopImmediatePropagation();
        // The menu closes with this press; the choice opens where the ⋯ button is.
        MenuDOM?.closeSubmenu?.(false);
        // After this press is over: during it, Reddit's menu would take the closing press for part of it and stay.
        setTimeout(() => { this.closePostMenu(menu); this.open(post, menu); }, 0);
      };
      row.addEventListener('click', run, true);
      row.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') run(e); }, true);
      return li;
    }

    // Reddit's own menu, closed as its button closes it; on phones, its sheet.
    closePostMenu(menu) {
      const button = [menu, menu.shadowRoot].map(root => root?.querySelector('button[aria-expanded="true"]')).find(Boolean);
      const sheet = document.querySelector('#post-overflow-menu-bottom-sheet');
      if (button) button.click();
      else if (sheet) {
        sheet.querySelector('button[aria-label^="Close" i]')?.click();
      }
    }

    // What this post's picture can be searched with. The frame is the one on screen now, not when the row is pressed.
    choices(post, { visual = false } = {}) {
      const media = Visual.extractPostMedia(post), instance = globalThis.RTVisualSearchInstance;
      // A video Reddit plays itself, or an embedded player whose frame the extension can ask for.
      const played = Boolean(Visual.playedVideo(post) || Visual.embedFrame?.(post)), frame = played ? Visual.captureFrame(post) : null;
      const still = media.fallbackImageUrl ? Promise.resolve(media.fallbackImageUrl) : Visual.postStill(media.postId);
      const mode = played && globalThis.ClipboardItem && navigator.clipboard?.write ? this.settings.reverseCopyFrame || 'manual' : 'off';
      // The finished picture is handed over, not a promise of one: Firefox's clipboard takes only that. Its frame is read
      // when the list opens, so the copy still comes from the press.
      const copy = async () => {
        try {
          const found = await frame;
          if (!found) return false;
          await navigator.clipboard.write([new ClipboardItem({ 'image/png': await toPng(found.url) })]);
          return true;
        } catch { return false; }
      };
      const list = [];
      if (instance?.enabled && (visual || this.settings.visualSearch === true)) {
        if (played) list.push({ label: 'Visual search: this frame', lens: true, run: async () => {
          const at = location.href, found = await frame;
          if (!found) this.say('This frame could not be read, so its thumbnail is searched.');
          if (location.href === at) instance.searchFromPost(Visual.withFrame(media, found));
        } });
        list.push({ label: played ? 'Visual search: thumbnail' : 'Visual search', lens: true, run: () => instance.searchFromPost(media) });
      }
      for (const provider of providersFor(this.settings)) {
        list.push({ label: provider.name, note: provider.note || '', site: provider.key, run: async () => {
          // Copied before the tab opens, while this page still has the focus a copy needs. Never long: a press must
          // open its site, and a browser only lets a press open a tab for a few seconds.
          if (mode === 'auto') {
            const done = await Promise.race([copy(), new Promise(resolve => setTimeout(() => resolve(null), COPY_WAIT_MS))]);
            this.say(done ? 'Frame copied: paste it on ' + provider.name + '.' : 'The frame could not be copied. ' + provider.name + ' gets the thumbnail.');
          }
          const go = value => { const url = publicImage(value); if (url) this.openTab(provider.url(url)); else this.fail(); };
          // In the press itself when the picture is known, so no browser takes the tab for a pop-up.
          if (media.fallbackImageUrl) go(media.fallbackImageUrl);
          else still.then(go, () => this.fail());
        } });
      }
      if (mode !== 'off') {
        list.push({ label: 'Copy this frame', note: mode === 'auto' ? 'Without opening a site' : 'To paste on any site', copy: true, run: async () => {
          this.say(await copy() ? 'Frame copied.' : 'This frame could not be copied.');
        } });
      }
      const note = !played ? '' : mode === 'auto' ? 'Picking a site copies this frame to paste there; its address is the thumbnail’s.' : 'Sites outside Visual search get the video’s thumbnail.';
      return { list, title: played ? 'Search this video' : 'Search this image', note };
    }

    // Returns false when reverse search is off, so the lens goes on to Visual search by itself.
    open(post, anchor, options = {}) {
      if (!this.enabled || !post?.isConnected) return false;
      if (this.popup?.anchor === anchor) { this.close(true); return true; }
      this.close(false);
      const { list, title, note } = this.choices(post, options);
      const lead = item => item.site ? siteIcon(item.site) : item.lens ? Visual.lensIcon(20) : icon(item.copy ? 'collection' : 'search', 20);
      if (isPhone() && Sheet) {
        Sheet.open({ title, returnFocus: anchor, build: (body, ui) => {
          for (const item of list) ui.row({ label: item.label, subtitle: item.note || undefined, icon: lead(item), onSelect: item.run });
          if (note) body.append(make('p', 'rt-reverse-note', note));
        } });
        return true;
      }
      const menu = make('div', 'rt-inline-menu rt-reverse-menu');
      menu.dataset.rtUi = 'reverse-menu';
      menu.setAttribute('role', 'menu');
      menu.setAttribute('aria-label', title);
      const ul = make('ul', 'rt-inline-menu-list');
      ul.setAttribute('role', 'presentation');
      for (const item of list) {
        const li = make('li', 'rt-inline-menu-item');
        li.setAttribute('role', 'menuitem');
        li.tabIndex = -1;
        const left = make('span', 'rt-reverse-lead');
        const glyph = lead(item);
        if (glyph) left.append(glyph);
        left.append(make('span', 'rt-inline-menu-label', item.label));
        li.append(left);
        if (item.note) li.append(make('span', 'rt-inline-menu-tail', item.note));
        const run = event => { event.preventDefault(); event.stopPropagation(); this.close(false); item.run(); };
        li.addEventListener('click', run);
        li.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') run(e); });
        ul.append(li);
      }
      menu.append(ul);
      if (note) menu.append(make('p', 'rt-reverse-note', note));
      document.body.append(menu);
      const place = () => {
        if (!anchor.isConnected || !post.isConnected) { this.close(false); return; }
        let box = anchor.getBoundingClientRect();
        if (!box.width) box = post.getBoundingClientRect();
        const w = menu.offsetWidth || 240, h = Math.min(menu.offsetHeight || 240, innerHeight - 16);
        menu.style.left = Math.max(8, Math.min(box.left, innerWidth - w - 8)) + 'px';
        menu.style.top = (box.bottom + 4 + h <= innerHeight - 8 ? box.bottom + 4 : Math.max(8, box.top - h - 4)) + 'px';
      };
      const rows = [...ul.children];
      const outside = event => { const path = event.composedPath?.() || []; if (!path.includes(menu) && !path.includes(anchor)) this.close(false); };
      const keys = event => {
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); this.close(true); return; }
        const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
        if (!step) return;
        event.preventDefault();
        event.stopPropagation();
        rows[(rows.indexOf(document.activeElement) + step + rows.length) % rows.length]?.focus({ preventScroll: true });
      };
      const gone = () => this.close(false);
      document.addEventListener('pointerdown', outside, true);
      menu.addEventListener('keydown', keys);
      window.addEventListener('scroll', place, { passive: true, capture: true });
      window.addEventListener('resize', place);
      window.addEventListener('popstate', gone);
      document.addEventListener('reddit:route', gone);
      this.popup = { anchor, menu, undo: () => {
        document.removeEventListener('pointerdown', outside, true);
        window.removeEventListener('scroll', place, { capture: true });
        window.removeEventListener('resize', place);
        window.removeEventListener('popstate', gone);
        document.removeEventListener('reddit:route', gone);
      } };
      place();
      rows[0]?.focus({ preventScroll: true });
      return true;
    }

    close(restore) {
      const popup = this.popup;
      if (!popup) return;
      this.popup = null;
      popup.undo();
      popup.menu.remove();
      if (restore && popup.anchor.isConnected) popup.anchor.focus?.({ preventScroll: true });
    }

    fail() { this.say('This post’s picture could not be read.'); }

    say(text) {
      document.querySelector('[data-rt-ui="reverse-toast"]')?.remove();
      const toast = make('div', 'rt-mute-toast');
      toast.dataset.rtUi = 'reverse-toast';
      toast.setAttribute('role', 'status');
      toast.append(make('span', '', text));
      (document.body || document.documentElement).append(toast);
      setTimeout(() => toast.remove(), 4000);
    }
  }

  // Browsers copy pictures as PNG only.
  function toPng(url) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        canvas.getContext('2d').drawImage(img, 0, 0);
        canvas.toBlob(blob => blob ? resolve(blob) : reject(Error('No image')), 'image/png');
      };
      img.onerror = () => reject(Error('No image'));
      img.src = url;
    });
  }

  let controller = null;
  const api = { active: () => Boolean(controller?.enabled), PROVIDERS, publicImage, providersFor, ReverseSearchController, open: (...args) => controller?.open(...args) ?? false };
  globalThis.RTReverseSearch = Object.freeze(api);
  if (globalThis.__rtReverseSearchTest) return;
  controller = new ReverseSearchController();
  globalThis.RTCore?.settings?.subscribe(settings => controller.configure(settings));
})();
