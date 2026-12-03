/* Filters on your own lists (docs/feed-controls-ux-plan.md §18): the Removed and viewed-posts History sections we draw
   take the same Date, Post type and Community filters as the profile's Overview, Posts and Comments, in a Filter pill
   beside Reddit's View pill (the only control Reddit puts on these pages), with the applied-filter chip and count
   badge, and the rt_date / rt_type / rt_sub address parameters so Back and reload keep them. Lists have no sort of
   ours: rt_sort is ignored here.

   Controls is the pill, its menu (a popover on computers, Reddit's bottom sheet on phones) and the chips. */
(() => {
  'use strict';
  if (globalThis.RTListFilters) return;
  const F = () => globalThis.RTFeedFilters;
  const LABEL = 'Filter';
  // Reddit's View (Card / Compact) pill row on its list pages (measured on Saved 2026-12-03).
  const VIEW_ROW = 'shreddit-async-loader[bundlename="shreddit_sort_dropdown"]>div.flex.h-xl';
  const VIEW_LINKS = 'shreddit-sort-dropdown[sort-event="layout-view-change"] a[href]';
  const params = ['rt_date','rt_type','rt_sub','rt_sort'];
  const make = (tag, cls, text) => { const el = document.createElement(tag); if (cls) el.className = cls; if (text != null) el.textContent = text; return el; };
  const icon = (name, size = 16) => F()?.svgIcon(name,size) || document.createDocumentFragment();
  const isPhone = () => Boolean(globalThis.matchMedia?.('(max-width: 767.98px)')?.matches);

  // The filters a list can use, from an address: everything the profile reads, without a sort.
  function readState(loc = location) { const state = F().read(loc); state.sort = null; return state; }
  function cleanState(state) { const f = F(), next = f.clone(state || f.empty()); next.sort = null; next.subreddits = next.subreddits.slice(0,f.maxSubreddits); return next; }

  // Reddit's View pill row on this page, if it shows one.
  function viewRow(main) {
    for (const row of main?.querySelectorAll(VIEW_ROW) || []) if (!row.closest('[hidden],[data-rt-search-hidden]')) return row;
    return null;
  }

  // Reddit's View links reload the list; they carry the filters so a layout change keeps them.
  function carryParams(root, state) {
    const f = F(); if (!f || !root) return;
    const values = Object.entries(f.serialize(cleanState(state)));
    for (const link of root.querySelectorAll(VIEW_LINKS)) {
      let url;
      try { url = new URL(link.getAttribute('href'),location.href); } catch { continue; }
      if (url.origin !== location.origin) continue;
      const before = url.search;
      for (const name of params) url.searchParams.delete(name);
      for (const [name,value] of values) url.searchParams.set(name,value);
      if (url.search !== before) link.setAttribute('href',url.pathname + url.search.replace(/%2C/gi,',') + url.hash);
    }
  }

  /* The Filter pill, its menu and the applied-filter chips. read() gives the current filters, apply(next) changes them,
     communities() gives {entries:[{key,count}],source} for the Community list. */
  class Controls {
    constructor({read, apply, communities = () => ({entries:[],source:'loaded'}), dateLabel = 'Filter by date'}) {
      this.read = read; this.apply = apply; this.communities = communities; this.dateLabel = dateLabel;
      const bar = this.bar = make('span','rt-list-filter-bar'); bar.dataset.rtUi = 'list-filters';
      const button = this.button = make('button','rt-search-inline-filter rt-community-button rt-list-filter-button');
      button.type = 'button'; button.dataset.rtListFilter = ''; button.setAttribute('aria-haspopup','menu'); button.setAttribute('aria-expanded','false');
      button.setAttribute('aria-label',LABEL);
      button.append(icon('filter'),make('span','',LABEL),icon('caret-down'));
      button.addEventListener('click',event => { event.preventDefault(); event.stopPropagation(); this.toggle(); });
      const chips = this.chips = make('div','rt-filter-chips rt-list-filter-chips'); chips.dataset.rtUi = 'list-filter-chips'; chips.hidden = true;
      bar.append(button,chips);
      this.menu = null; this.sheet = null; this.picker = null; this.row = null;
    }
    owns(node) { return node === this.bar || node === this.row; }
    // Beside Reddit's View pill when the page has its row; otherwise in a row of our own, right before `before`, or
    // first in `parent`.
    place(row, {parent = null, before = null} = {}) {
      let moved = !this.placed;
      if (row) {
        if (this.bar.parentElement !== row) { row.append(this.bar); moved = true; }
        if (this.row) { this.row.remove(); this.row = null; }
      } else if (parent) {
        let own = this.row;
        if (!own) { own = this.row = make('div','rt-list-filter-row flex items-center h-xl my-xs'); own.dataset.rtUi = 'list-filter-row'; }
        if (this.bar.parentElement !== own) { own.append(this.bar); moved = true; }
        if (before?.parentNode === parent) { if (own.nextSibling !== before) { parent.insertBefore(own,before); moved = true; } }
        else if (parent.firstChild !== own) { parent.prepend(own); moved = true; }
      }
      this.placed = true;
      if (!this.chips.hasAttribute('data-rt-rail')) this.chips.setAttribute('data-rt-rail','true');
      // Moved or new: the chip summary measures its new row.
      if (moved) this.renderChips();
    }
    renderChips() {
      const f = F(); if (!f) return;
      const state = cleanState(this.read());
      f.renderChips(this.chips,state,{make,glyph:name => icon(name),onChange:next => this.apply(cleanState(next))});
      f.fitRail?.(this.chips,{badgeFor:this.button});
    }
    // After any change of filters: chips, badge and whatever menu is open.
    sync() {
      this.renderChips();
      const menu = this.menu; if (menu) menu.sync();
      // Sheet rows rebuild themselves after a choice; the Community page is a panel and renders here.
      if (this.sheetPanel?.el.isConnected) this.sheetPanel.render(this.communityData());
    }
    refreshCommunities() {
      if (this.menu?.panel) this.menu.panel.render(this.communityData());
      if (this.sheetPanel?.el.isConnected) this.sheetPanel.render(this.communityData());
    }
    communityData() {
      const {entries = [],source = 'loaded'} = this.communities() || {};
      return {entries,source,picked:cleanState(this.read()).subreddits};
    }
    choose(change, {close = false} = {}) {
      const next = cleanState(this.read()); change(next);
      if (close) this.close(false);
      this.apply(next);
    }
    toggleType(type) { this.choose(next => { next.types = next.types.includes(type) ? next.types.filter(x => x !== type) : [...next.types,type]; }); }
    toggleCommunity(name) {
      const f = F();
      this.choose(next => {
        const at = next.subreddits.findIndex(x => x.toLowerCase() === String(name).toLowerCase());
        if (at >= 0) next.subreddits.splice(at,1); else if (next.subreddits.length < f.maxSubreddits) next.subreddits.push(name);
      });
    }
    communityPanel(onBack) {
      const f = F();
      const panel = f.subredditPanel({ctx:f.plainContext(name => icon(name)),nativeHeader:Boolean(onBack),onBack,
        onClear:() => this.choose(next => { next.subreddits = []; }),onToggle:name => this.toggleCommunity(name)});
      panel.render(this.communityData());
      return panel;
    }
    openDatePicker() {
      const Picker = globalThis.RCSDatePicker; if (!Picker?.hosted) return;
      this.picker?.close(false);
      const picker = this.picker = Picker.hosted({label:this.dateLabel,anchor:() => this.button,
        onChange:bounds => this.choose(next => { next.date = Picker.toRange(bounds); }),
        onClose:() => { if (this.picker === picker) this.picker = null; }});
      picker.applied = Picker.fromRange(cleanState(this.read()).date); picker.show();
    }
    toggle() { if (this.menu || this.sheet) { this.close(); return; } this.open(); }
    open() {
      if (!this.button.isConnected) return;
      this.close(false);
      if (isPhone() && globalThis.RTFeedSheet) { this.openSheet(); return; }
      this.openMenu();
    }
    close(focus = true) {
      const menu = this.menu, sheet = this.sheet;
      this.menu = null; this.sheet = null; this.sheetPanel = null;
      menu?.close(focus); sheet?.close?.();
      this.button.setAttribute('aria-expanded','false');
    }
    // Computers: the community feeds' Sort & filter popover, with Date, Post type and Community drill-ins.
    openMenu() {
      const f = F(), root = make('div','rt-inline-menu rt-community-feed-menu rt-list-filter-menu');
      root.dataset.rtUi = 'list-filter-menu'; root.setAttribute('role','menu'); root.setAttribute('aria-label',LABEL);
      const ctx = f.plainContext(name => icon(name),{role:'menuitem'});
      const radios = f.plainContext(name => icon(name),{role:'menuitemradio'});
      const checks = f.plainContext(name => icon(name));
      const button = this.button;
      const menu = {root,view:'',rows:null,types:null,panel:null,values:null};
      const back = () => { if (!menu.view) return false; const from = menu.view; render(''); root.querySelector('[aria-label="' + from + '"]')?.focus({preventScroll:true}); return true; };
      const header = view => { const head = f.submenuHeader(view,back); const list = make('div','rt-community-menu-body'); root.append(head.head,list); return {head,list}; };
      const render = view => {
        menu.view = view; menu.rows = null; menu.types = null; menu.panel = null; menu.values = null;
        root.replaceChildren(); root.toggleAttribute('data-rt-drill',Boolean(view));
        const state = cleanState(this.read());
        if (view === 'Date') {
          const {head,list} = header(view); menu.rows = new Map();
          const add = (key,label,glyph,run) => { const row = f.menuOption(radios,{label,icon:glyph,value:key,slot:true,onSelect:run}); row.dataset.rtUi = 'filter-option'; list.append(row); menu.rows.set(key,row); };
          add('any','Any time','show',() => this.choose(next => { next.date = null; },{close:true}));
          for (const preset of f.presets) add(preset.id,preset.label,'calendar',() => this.choose(next => { next.date = next.date?.preset === preset.id ? null : {preset:preset.id}; },{close:true}));
          if (globalThis.RCSDatePicker?.hosted) add('custom','Custom…','calendar',() => { this.close(false); this.openDatePicker(); });
          menu.sync(); place(); head.back.focus({preventScroll:true}); return;
        }
        if (view === 'Post type') {
          const {head,list} = header(view);
          menu.types = f.typeOptions(checks,{append:el => list.append(el),iconSize:16,outline:true,allIcon:'show',
            onClear:() => this.choose(next => { next.types = []; }),onToggle:type => this.toggleType(type)});
          menu.sync(); place(); head.back.focus({preventScroll:true}); return;
        }
        if (view === 'Community') {
          const panel = menu.panel = this.communityPanel(back);
          root.append(panel.el); place(); panel.input.focus({preventScroll:true}); return;
        }
        const list = make('div','rt-community-menu-body');
        root.append(f.sectionLabel(LABEL),list);
        const labels = f.valueLabels(state); menu.values = new Map();
        const entry = (label,glyph,value) => {
          const row = ctx.row(label,glyph); row.setAttribute('aria-haspopup','menu'); row.dataset.rtFilterGroup = label;
          const trailing = make('span','rt-menu-value text-12 text-neutral-content-weak',value); trailing.dataset.rtMenuValue = '';
          row.firstElementChild.append(trailing,icon('chevron-right'));
          ctx.activate(row,() => render(label)); list.append(row); menu.values.set(label,trailing);
        };
        entry('Date','calendar',labels.date);
        entry('Post type','text-post',labels.type);
        entry('Community','community',labels.sub);
        place();
      };
      menu.sync = () => {
        const state = cleanState(this.read());
        if (menu.rows) for (const [key,row] of menu.rows) f.markChecked(radios,row,key === 'any' ? !state.date : key === 'custom' ? Boolean(state.date && !state.date.preset) : state.date?.preset === key);
        menu.types?.sync(state.types);
        if (menu.panel) menu.panel.render(this.communityData());
        if (menu.values) { const labels = f.valueLabels(state); for (const [label,key] of [['Date','date'],['Post type','type'],['Community','sub']]) { const el = menu.values.get(label); if (el && el.textContent !== labels[key]) el.textContent = labels[key]; } }
      };
      const place = () => {
        if (!button.isConnected) return;
        const box = button.getBoundingClientRect(), width = root.getBoundingClientRect().width;
        const vw = document.documentElement.clientWidth || innerWidth, vh = document.documentElement.clientHeight || innerHeight;
        const below = vh - box.bottom - 16, above = box.top - 16, flip = below < 200 && above > below;
        root.style.left = Math.max(8,Math.min(box.left,vw - width - 8)) + 'px';
        root.style.maxHeight = Math.max(90,flip ? above : below) + 'px';
        root.style.top = flip ? 'auto' : box.bottom + 8 + 'px';
        root.style.bottom = flip ? vh - box.top + 8 + 'px' : 'auto';
      };
      const outside = event => { const path = event.composedPath(); if (!path.includes(root) && !path.includes(button)) this.close(false); };
      const keys = event => {
        if (event.key === 'Escape' && (root.contains(document.activeElement) || document.activeElement === button)) { event.preventDefault(); event.stopPropagation(); if (!back()) this.close(); return; }
        if (!['ArrowDown','ArrowUp'].includes(event.key) || !root.contains(document.activeElement) || document.activeElement.matches('input,textarea')) return;
        const rows = [...root.querySelectorAll('[role^="menuitem"]:not([hidden]),[data-rt-sub-back]')]; if (!rows.length) return;
        const index = rows.indexOf(document.activeElement); event.preventDefault();
        rows[(index + (event.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length]?.focus({preventScroll:true});
      };
      const resize = () => { if (isPhone()) this.close(false); else place(); };
      menu.close = focus => {
        document.removeEventListener('pointerdown',outside,true); document.removeEventListener('keydown',keys,true);
        removeEventListener('resize',resize); removeEventListener('scroll',place);
        root.remove(); if (focus && button.isConnected) button.focus({preventScroll:true});
      };
      this.menu = menu; button.setAttribute('aria-expanded','true');
      document.body.append(root); render('');
      document.addEventListener('pointerdown',outside,true); document.addEventListener('keydown',keys,true);
      addEventListener('resize',resize); addEventListener('scroll',place,{passive:true});
      root.querySelector('[role="menuitem"]')?.focus({preventScroll:true});
    }
    // Phones: Reddit's bottom sheet, the profile's rows (Applied filters, Date, Post type, Community).
    openSheet() {
      const f = F(), S = globalThis.RTFeedSheet, button = this.button;
      button.setAttribute('aria-expanded','true');
      const sheet = this.sheet = S.open({title:LABEL,returnFocus:button,className:'rt-community-sheet',
        onClose:() => { if (this.sheet === sheet) { this.sheet = null; this.sheetPanel = null; } button.setAttribute('aria-expanded','false'); },
        build:(_body,ui) => {
          const state = cleanState(this.read()), labels = f.valueLabels(state);
          f.appliedRow?.(ui,this.chips);
          ui.row({label:'Date',icon:icon('calendar',20),subtitle:labels.date,chevron:true,keepOpen:true,onSelect:() => {
            ui.push({title:'Date',build:(_page,page) => {
              const now = cleanState(this.read());
              page.row({label:'Any time',icon:icon('show',20),selected:!now.date,onSelect:() => this.choose(next => { next.date = null; })});
              for (const preset of f.presets) page.row({label:preset.label,icon:icon('calendar',20),selected:now.date?.preset === preset.id,onSelect:() => this.choose(next => { next.date = {preset:preset.id}; })});
              if (globalThis.RCSDatePicker?.hosted) page.row({label:'Custom…',icon:icon('calendar',20),selected:Boolean(now.date && !now.date.preset),onSelect:() => { queueMicrotask(() => this.openDatePicker()); }});
            }});
            return {stay:true};
          }});
          ui.row({label:'Post type',icon:icon('text-post',20),subtitle:state.types.length ? labels.type : 'All types',chevron:true,keepOpen:true,onSelect:() => {
            ui.push({title:'Post type',build:(_page,page) => S.postTypeRows(page,{selected:cleanState(this.read()).types,
              onClear:() => this.choose(next => { next.types = []; }),onToggle:type => this.toggleType(type)})});
            return {stay:true};
          }});
          ui.row({label:'Community',icon:icon('community',20),subtitle:state.subreddits.length ? labels.sub : 'All communities',chevron:true,keepOpen:true,onSelect:() => {
            ui.push({title:'Community',build:body => { const panel = this.sheetPanel = this.communityPanel(null); body.append(panel.el); }});
            return {stay:true};
          }});
        }});
    }
    destroy() {
      this.close(false); this.picker?.close(false); this.picker = null;
      this.bar.remove(); this.row?.remove(); this.row = null;
    }
  }

  globalThis.RTListFilters = Object.freeze({Controls,viewRow,carryParams,readState,LABEL});
})();
