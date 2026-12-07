import type { Controller } from './controller';
import { env } from './env';
import type { CommunityEntry, MuteManager } from './types';
import { parsedCustomElement, collectPageCommunities } from './dom';
import { muteIconSvg, closeIconSvg, glyphSvg, type MuteGlyph } from './presentation';

export const managerMethods = {
  // edit: a rule's id, opened ready to change. prefill: the start of a new rule, as {kind, pattern, matchMode}.
  openMuteManager(
    this: Controller,
    { edit = '', prefill = null }: RTContentMuteManagerStart = {}
  ): MuteManager | null {
    if (this.dead) return null;
    this.syncStyles(true);
    if (this.manager?.dialog?.isConnected) {
      this.manager.start({ edit, prefill });
      return this.manager;
    }

    const F = this.win.RTFeedFilters || globalThis.RTFeedFilters;
    const Sheet = this.win.RTFeedSheet || globalThis.RTFeedSheet;
    type Made<K extends string> = K extends keyof HTMLElementTagNameMap
      ? HTMLElementTagNameMap[K]
      : HTMLElement;
    const make = <K extends string>(tag: K, cls?: string, text?: string): Made<K> => {
      const el = tag.includes('-') ? parsedCustomElement(this.doc, tag, cls) : this.doc.createElement(tag);
      if (!tag.includes('-') && cls) el.className = cls;
      if (text != null && text !== '') el.textContent = text;
      return el as Made<K>;
    };

    const dialog = make('dialog', 'rt-raffle-dialog rt-redact-dialog rt-mute-dialog');
    dialog.setAttribute('data-rt-ui', 'mute-manager');
    dialog.setAttribute('aria-labelledby', 'rt-mute-manager-title');
    const card = make('rpl-modal-card', 'rt-raffle-card');
    card.setAttribute('appearance', 'modal');

    const head = make('div', 'rt-dialog-head');
    head.slot = 'title';
    const h2 = make('h2', 'rt-dialog-title m-0 text-neutral-content-strong', 'Mute words & filters');
    h2.id = 'rt-mute-manager-title';
    head.append(h2);

    const closeBtn = make(
      'button',
      'rt-dialog-close button-small button-secondary icon items-center justify-center button inline-flex'
    );
    closeBtn.type = 'button';
    closeBtn.slot = 'close-button';
    closeBtn.setAttribute('aria-label', 'Close');
    closeBtn.append(closeIconSvg(this.doc, 16));

    const body = make('div', 'rt-raffle-body');
    const form = make('form', 'rt-raffle-form');
    form.noValidate = true;

    type DraftExpiry = 'keep' | 'never' | '24h' | '7d' | '30d';
    const draft: {
      editId: string;
      kind: RTMuteKind;
      matchMode: RTMuteMatchMode;
      scope: RTMuteScope;
      expiry: DraftExpiry;
      expiresAt: number;
      targets: Set<RTMuteTarget>;
      subreddits: string[];
      allowlist: string[];
    } = {
      editId: '',
      kind: 'keyword',
      matchMode: 'word',
      scope: 'everywhere',
      expiry: 'never',
      expiresAt: 0,
      targets: new Set<RTMuteTarget>(['title', 'comment']),
      subreddits: [],
      allowlist: [...(this.store.allowlistSubreddits || [])]
    };

    const KINDS: [RTMuteKind, string, string][] = [
      ['keyword', 'Words', 'text-post'],
      ['user', 'Users', 'profile-fill'],
      ['subreddit', 'Communities', 'community-fill'],
      ['domain', 'Domains', 'link'],
      ['flair', 'Flairs', 'tag']
    ];
    const KIND_ICON = Object.fromEntries(KINDS.map(([key, , icon]) => [key, icon])) as Record<
      RTMuteKind,
      string
    >;
    const MODE_LABELS: Record<RTMuteMatchMode, string> = {
      word: 'Whole word',
      contains: 'Contains',
      regex: 'Safe regex'
    };
    const SCOPE_LABELS: Record<RTMuteScope, string> = {
      everywhere: 'Everywhere',
      onlyOn: 'Only in communities',
      everywhereBut: 'Except in communities'
    };
    const EXPIRY_LABELS: Record<DraftExpiry, string> = {
      keep: 'Keep its end date',
      never: 'Permanent',
      '24h': '24 hours',
      '7d': '7 days',
      '30d': '30 days'
    };
    const TARGET_LABELS: Record<RTMuteTarget, string> = {
      title: 'Titles',
      comment: 'Comments',
      body: 'Post text'
    };

    const icon = (name: string, size = 20) => F?.svgIcon?.(name, size) || muteIconSvg(this.doc, size);
    // A community's own icon, its placeholder until it is known. Loaded only once it is on screen: a list can hold
    // hundreds, and each unknown one is a request to Reddit.
    const seen =
      typeof this.win.IntersectionObserver === 'function'
        ? new this.win.IntersectionObserver((entries) => {
            for (const e of entries)
              if (e.isIntersecting) {
                seen!.unobserve(e.target);
                F?.loadIcon?.(e.target);
              }
          })
        : null;
    const subIcon = (sub: string, size = 20) => {
      const span = F?.communityIcon?.(sub, size) || make('span', 'rt-community-icon');
      span.setAttribute('aria-hidden', 'true');
      if (seen) seen.observe(span);
      else F?.loadIcon?.(span);
      return span;
    };
    const iconButton = (name: MuteGlyph, label: string, cls = '') => {
      const btn = make('button', 'rt-mute-icon-btn ' + cls);
      btn.type = 'button';
      btn.title = label;
      btn.setAttribute('aria-label', label);
      btn.append(glyphSvg(this.doc, name, 16));
      return btn;
    };
    const section = (cls: string, titleText: string) => {
      const el = make('section', 'rt-mute-section ' + cls);
      const row = make('div', 'rt-mute-section-head');
      const h3 = make('h3', 'rt-mute-section-title', titleText);
      row.append(h3);
      el.append(row);
      return { el, row, h3 };
    };

    const controls: MuteManager['controls'] = {};
    const makeChoiceField = (name: string, labelText: string, iconName: string, initialLabel: string) => {
      const button = make('button', 'rt-redact-control');
      button.type = 'button';
      button.dataset.rtMuteControl = name;
      button.setAttribute('aria-label', labelText);
      button.setAttribute('aria-haspopup', 'menu');
      button.setAttribute('aria-expanded', 'false');
      const caption = make('span', 'rt-redact-control-value', initialLabel);
      const caret = F?.svgIcon ? F.svgIcon('caret-down', 16)! : this.doc.createTextNode('▾');
      button.append(icon(iconName, 20), caption, caret);
      const wrap = make('div', 'rt-raffle-field');
      wrap.append(make('span', 'rt-raffle-label', labelText), button);
      controls[name] = { button, caption, wrap };
      return wrap;
    };

    // --- What to mute ---
    const kindRow = make('div', 'rt-mute-kinds');
    kindRow.setAttribute('role', 'radiogroup');
    kindRow.setAttribute('aria-label', 'What to mute');
    const kindButtons = new Map<RTMuteKind, HTMLButtonElement>();
    for (const [key, text, iconName] of KINDS) {
      const btn = make('button', 'rt-mute-kind');
      btn.type = 'button';
      btn.dataset.rtMuteKind = key;
      btn.setAttribute('role', 'radio');
      btn.append(icon(iconName, 16), make('span', '', text));
      btn.addEventListener('click', () => {
        draft.kind = key;
        if (key === 'subreddit') draft.subreddits = draft.scope === 'everywhere' ? draft.subreddits : [];
        setMsg('');
        syncDraftUI();
        btn.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
        if (!phone() && key !== 'subreddit') patternInput.focus({ preventScroll: true });
      });
      kindButtons.set(key, btn);
      kindRow.append(btn);
    }
    kindRow.addEventListener('keydown', (e) => {
      const step = ({ ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 } as Record<string, number>)[
        e.key
      ];
      if (!step) return;
      e.preventDefault();
      const keys = KINDS.map((k) => k[0]);
      const next = kindButtons.get(keys[(keys.indexOf(draft.kind) + step + keys.length) % keys.length])!;
      draft.kind = next.dataset.rtMuteKind as RTMuteKind;
      syncDraftUI();
      next.focus({ preventScroll: true });
    });

    const patternInput = make('input', 'rt-mute-entry-input');
    patternInput.type = 'text';
    patternInput.autocomplete = 'off';
    patternInput.spellcheck = false;
    patternInput.maxLength = 200;
    patternInput.setAttribute('autocapitalize', 'none');
    patternInput.setAttribute('enterkeyhint', 'done');
    const entryIcon = make('span', 'rt-mute-entry-icon');
    const entryField = make('label', 'rt-mute-entry-field');
    entryField.append(entryIcon, patternInput);
    const subsField = makeChoiceField('subreddits', 'Communities', 'community-fill', 'Select communities');
    subsField.classList.add('rt-mute-full');
    const subsChips = make('div', 'rt-mute-chip-row');
    subsField.append(subsChips);
    const saveRuleBtn = make(
      'button',
      'rt-mute-add button-medium button-primary button inline-flex items-center justify-center',
      'Mute'
    );
    saveRuleBtn.type = 'submit';
    const cancelEditBtn = make(
      'button',
      'rt-mute-cancel button-medium button-secondary button inline-flex items-center justify-center',
      'Cancel'
    );
    cancelEditBtn.type = 'button';
    cancelEditBtn.hidden = true;
    const entrySlot = make('div', 'rt-mute-entry-slot');
    const entryRow = make('div', 'rt-mute-entry');
    entryRow.append(entrySlot, cancelEditBtn, saveRuleBtn);

    // --- How it applies: one line that says it, opened to change it ---
    const optionsBtn = make('button', 'rt-mute-options-toggle');
    optionsBtn.type = 'button';
    optionsBtn.setAttribute('aria-expanded', 'false');
    const optionsText = make('span', 'rt-mute-options-text');
    optionsBtn.append(
      icon('filter', 16),
      optionsText,
      F?.svgIcon ? F.svgIcon('caret-down', 16)! : this.doc.createTextNode('▾')
    );
    const options = make('div', 'rt-mute-grid');
    options.id = 'rt-mute-options';
    options.hidden = true;
    optionsBtn.setAttribute('aria-controls', options.id);
    const setOptions = (open: boolean | string) => {
      options.hidden = !open;
      optionsBtn.setAttribute('aria-expanded', String(open));
    };
    optionsBtn.addEventListener('click', () => setOptions(options.hidden));

    const unlessInput = make('input');
    unlessInput.type = 'text';
    unlessInput.placeholder = 'Words that keep it visible, separated by commas';
    unlessInput.autocomplete = 'off';
    unlessInput.spellcheck = false;
    const unlessWrap = make('label', 'rt-raffle-field rt-mute-full');
    unlessWrap.append(make('span', 'rt-raffle-label', 'Unless it contains'), unlessInput);
    const modeField = makeChoiceField('matchMode', 'Match style', 'search', MODE_LABELS.word);
    const expiryField = makeChoiceField('expiry', 'Duration', 'calendar', EXPIRY_LABELS.never);
    const scopeField = makeChoiceField('scope', 'Where to apply', 'browser', SCOPE_LABELS.everywhere);
    const targetsWrap = make('div', 'rt-raffle-field rt-mute-full');
    targetsWrap.append(make('span', 'rt-raffle-label', 'Look in'));
    const targetsRow = make('div', 'rt-mute-targets-row');
    const targetChips = new Map<RTMuteTarget, HTMLButtonElement>();
    for (const [key, text] of [
      ['title', 'Post titles'],
      ['comment', 'Comments'],
      ['body', 'Post text']
    ] as [RTMuteTarget, string][]) {
      const chip = make('button', 'rt-fsheet-chip', text);
      chip.type = 'button';
      chip.addEventListener('click', () => {
        if (draft.targets.has(key)) draft.targets.delete(key);
        else draft.targets.add(key);
        if (!draft.targets.size) draft.targets.add('title');
        syncDraftUI();
      });
      targetChips.set(key, chip);
      targetsRow.append(chip);
    }
    targetsWrap.append(targetsRow);
    options.append(modeField, expiryField, targetsWrap, unlessWrap, scopeField);
    unlessInput.addEventListener('input', () => syncOptionsText());

    const status = make('p', 'rt-raffle-status text-12 text-neutral-content-weak m-0');
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');

    const compose = make('section', 'rt-mute-compose');
    compose.setAttribute('aria-label', 'New rule');
    // Editing: said at the top of the form, with the rule's own picture and a way out.
    const editing = make('div', 'rt-mute-editing');
    editing.hidden = true;
    const editingLead = make('span', 'rt-mute-editing-lead');
    const editingText = make('span', 'rt-mute-editing-text');
    const editingCancel = make('button', 'rt-mute-link', 'Cancel');
    editingCancel.type = 'button';
    editing.append(
      glyphSvg(this.doc, 'edit', 16),
      make('span', 'rt-mute-editing-label', 'Editing'),
      editingLead,
      editingText,
      editingCancel
    );
    compose.append(editing, kindRow, entryRow, optionsBtn, options, status);

    // --- Rules ---
    const rulesPart = section('rt-mute-rules', 'Your rules');
    const rulesCount = make('span', 'rt-mute-count');
    rulesPart.h3.append(rulesCount);
    const importBtn = make('button', 'rt-mute-link', 'Import from RES');
    importBtn.type = 'button';
    importBtn.title = 'Import RES filteReddit JSON';
    const importFile = make('input');
    importFile.type = 'file';
    importFile.accept = '.json,.resbackup,application/json';
    importFile.hidden = true;
    rulesPart.row.append(importBtn, importFile);
    const tools = make('div', 'rt-mute-tools');
    const filterRow = make('div', 'rt-mute-filters');
    filterRow.setAttribute('role', 'group');
    filterRow.setAttribute('aria-label', 'Show rules for');
    const findField = make('label', 'rt-mute-find');
    const findInput = make('input');
    findInput.type = 'search';
    findInput.placeholder = 'Find a rule';
    findInput.autocomplete = 'off';
    findInput.setAttribute('aria-label', 'Find a rule');
    findField.append(icon('search', 16), findInput);
    tools.append(filterRow, findField);
    const rulesList = make('ul', 'rt-mute-list');
    rulesList.setAttribute('aria-label', 'Saved mute rules');
    rulesPart.el.append(tools, rulesList);
    const view = { kind: '', query: '' };
    findInput.addEventListener('input', () => {
      view.query = findInput.value.trim().toLowerCase();
      renderRuleList();
    });

    // --- Communities where nothing is muted ---
    const allowPart = section('rt-mute-allow', 'Never mute in');
    const allowlistField = makeChoiceField(
      'allowlist',
      'Never mute in these communities',
      'community-fill',
      'Add communities'
    );
    allowlistField.querySelector('.rt-raffle-label')!.remove();
    const allowChips = make('div', 'rt-mute-chip-row');
    allowlistField.prepend(allowChips);
    allowPart.el.append(allowlistField);

    form.append(compose, rulesPart.el, allowPart.el);
    body.append(form);

    const doneBtn = make(
      'button',
      'button-medium button-secondary button inline-flex items-center justify-center px-md',
      'Done'
    );
    doneBtn.type = 'button';
    doneBtn.slot = 'primary-button';
    card.append(head, closeBtn, body, doneBtn);
    dialog.append(card);
    this.doc.body.append(dialog);

    const media = this.win.matchMedia?.('(max-width: 639px)');
    const onMedia = () => {
      const small = Boolean(media?.matches);
      dialog.classList.toggle('rt-raffle-sheet', small);
      card.setAttribute('appearance', small ? 'bottom-sheet' : 'modal');
    };
    onMedia();
    media?.addEventListener?.('change', onMedia);

    const controller = new AbortController();
    controller.signal.addEventListener('abort', () => seen?.disconnect());
    const mState = {
      dialog,
      card,
      media,
      onMedia,
      controller,
      patternInput,
      popup: null,
      controls,
      historyEntries: null
    } as unknown as MuteManager;
    // Rules are not read while muting is off: the list fills in when they arrive.
    mState.sync = () => {
      if (this.manager !== mState) return;
      draft.allowlist = [...(this.store.allowlistSubreddits || [])];
      syncDraftUI();
      renderRuleList();
    };
    this.manager = mState;
    const phone = () => Boolean(this.win.matchMedia?.('(max-width: 767.98px)')?.matches);

    const setMsg = (msg: string, isError = false) => {
      status.textContent = msg;
      if (isError) status.dataset.error = 'true';
      else delete status.dataset.error;
    };

    const renderChips = (container: Element, list: string[], onRemove: (sub: string) => void) => {
      container.replaceChildren(
        ...list.map((sub) => {
          const chip = make('span', 'rt-mute-sub-chip');
          chip.append(subIcon(sub, 20), make('span', 'rt-mute-sub-name', 'r/' + sub));
          const x = make('button');
          x.type = 'button';
          x.setAttribute('aria-label', `Remove r/${sub}`);
          x.append(closeIconSvg(this.doc, 12));
          x.addEventListener('click', () => onRemove(sub));
          chip.append(x);
          return chip;
        })
      );
    };

    const syncOptionsText = () => {
      const isText = draft.kind === 'keyword' || draft.kind === 'flair';
      const parts = [];
      if (isText) parts.push(MODE_LABELS[draft.matchMode]);
      if (draft.kind === 'keyword')
        parts.push(
          [...targetChips.keys()]
            .filter((k) => draft.targets.has(k))
            .map((k) => TARGET_LABELS[k])
            .join(', ')
        );
      if (isText && unlessInput.value.trim()) parts.push('With exceptions');
      if (draft.kind !== 'subreddit')
        parts.push(
          draft.scope === 'everywhere' || !draft.subreddits.length
            ? SCOPE_LABELS[draft.scope]
            : `${draft.scope === 'onlyOn' ? 'Only in' : 'Except in'} ${draft.subreddits.length === 1 ? 'r/' + draft.subreddits[0] : draft.subreddits.length + ' communities'}`
        );
      parts.push(EXPIRY_LABELS[draft.expiry]);
      optionsText.textContent = parts.join(' · ');
    };

    const syncDraftUI = () => {
      const isText = draft.kind === 'keyword' || draft.kind === 'flair';
      const isSubKind = draft.kind === 'subreddit';
      for (const [key, btn] of kindButtons) {
        btn.setAttribute('aria-checked', String(key === draft.kind));
        btn.tabIndex = key === draft.kind ? 0 : -1;
      }
      modeField.hidden = !isText;
      targetsWrap.hidden = draft.kind !== 'keyword';
      unlessWrap.hidden = !isText;
      scopeField.hidden = isSubKind;
      subsField.hidden = !isSubKind && draft.scope === 'everywhere';
      // The community picker is what is muted, or where a rule applies: in the entry row or among the options.
      const main = isSubKind ? subsField : entryField;
      if (entrySlot.firstElementChild !== main) entrySlot.replaceChildren(main);
      if (!isSubKind && subsField.parentElement !== options) options.append(subsField);
      entryIcon.replaceChildren(icon(KIND_ICON[draft.kind], 20));

      const subsLabel = subsField.querySelector('.rt-raffle-label') as HTMLElement | null;
      if (subsLabel) {
        subsLabel.textContent =
          draft.scope === 'onlyOn' ? 'Only in these communities' : 'Except in these communities';
        subsLabel.hidden = isSubKind;
      }

      patternInput.placeholder =
        draft.kind === 'user'
          ? 'Username'
          : draft.kind === 'domain'
            ? 'example.com'
            : draft.kind === 'flair'
              ? 'Flair text'
              : draft.matchMode === 'regex'
                ? 'Regular expression'
                : 'Word or phrase';
      patternInput.setAttribute('aria-label', patternInput.placeholder);

      controls.matchMode.caption.textContent = MODE_LABELS[draft.matchMode] || 'Whole word';
      controls.scope.caption.textContent = SCOPE_LABELS[draft.scope] || 'Everywhere';
      controls.expiry.caption.textContent = EXPIRY_LABELS[draft.expiry] || 'Permanent';
      controls.subreddits.caption.textContent =
        isSubKind && draft.subreddits.length ? 'Add more communities' : 'Select communities';
      controls.allowlist.caption.textContent = 'Add communities';

      renderChips(subsChips, draft.subreddits, (sub) => {
        draft.subreddits = draft.subreddits.filter((s) => s !== sub);
        syncDraftUI();
      });
      renderChips(allowChips, draft.allowlist, async (sub) => {
        draft.allowlist = draft.allowlist.filter((s) => s !== sub);
        syncDraftUI();
        const res = await this.send({ action: 'set-allowlist', subreddits: draft.allowlist });
        if (res?.ok && res.store) this.setStore(res.store, { scan: true });
      });

      compose.dataset.editing = String(Boolean(draft.editId));
      editing.hidden = !draft.editId;
      const edited = draft.editId && (this.store.rules || []).find((r) => r.id === draft.editId);
      if (edited) {
        editingLead.replaceChildren(
          edited.kind === 'subreddit'
            ? subIcon(edited.pattern, 20)
            : edited.kind === 'user' && F?.communityIcon
              ? subIcon('u_' + edited.pattern, 20)
              : icon(KIND_ICON[edited.kind], 16)
        );
        editingText.textContent =
          edited.kind === 'keyword' || edited.kind === 'flair'
            ? edited.matchMode === 'regex'
              ? `/${edited.pattern}/`
              : edited.pattern
            : env.Model.reasonLabel(edited);
      }
      saveRuleBtn.textContent = draft.editId ? 'Save' : 'Mute';
      // The banner above has Cancel.
      cancelEditBtn.hidden = true;
      for (const [k, btn] of targetChips) btn.setAttribute('aria-pressed', String(draft.targets.has(k)));
      syncOptionsText();
    };

    const resetDraft = ({ keepKind = false } = {}) => {
      draft.editId = '';
      if (!keepKind) draft.kind = 'keyword';
      draft.matchMode = 'word';
      draft.scope = 'everywhere';
      draft.expiry = 'never';
      draft.expiresAt = 0;
      draft.targets = new Set(['title', 'comment']);
      draft.subreddits = [];
      patternInput.value = '';
      unlessInput.value = '';
      syncDraftUI();
    };

    const editRule = (rule: RTMuteRule) => {
      draft.editId = rule.id;
      draft.kind = rule.kind;
      draft.matchMode = rule.matchMode || 'word';
      draft.scope = rule.scope || 'everywhere';
      draft.expiresAt = rule.expiresAt > 0 ? rule.expiresAt : 0;
      draft.expiry = draft.expiresAt ? 'keep' : 'never';
      draft.targets = new Set<RTMuteTarget>(rule.targets?.length ? rule.targets : ['title', 'comment']);
      draft.subreddits = rule.kind === 'subreddit' ? [rule.pattern] : [...(rule.subreddits || [])];
      patternInput.value = rule.kind === 'subreddit' ? '' : rule.pattern;
      unlessInput.value = rule.unless || '';
      syncDraftUI();
      setOptions(true);
      setMsg('');
      renderRuleList();
      // The form is above the list: bring it back into view, keyboard or not.
      compose.scrollIntoView?.({ block: 'start' });
      if (!phone()) patternInput.focus({ preventScroll: true });
    };

    const timeLeft = (at: number) => {
      const hours = Math.max(1, Math.round((at - Date.now()) / 36e5));
      return hours < 48 ? `${hours}h left` : `${Math.round(hours / 24)} days left`;
    };

    const buildRule = (rule: RTMuteRule) => {
      const li = make('li', 'rt-mute-list-item');
      li.dataset.enabled = String(rule.enabled);
      li.dataset.kind = rule.kind;
      if (draft.editId === rule.id) li.dataset.editing = 'true';
      const name = env.Model.reasonLabel(rule);

      const lead = make('span', 'rt-mute-list-lead');
      lead.append(
        rule.kind === 'subreddit'
          ? subIcon(rule.pattern, 32)
          : rule.kind === 'user' && F?.communityIcon
            ? subIcon('u_' + rule.pattern, 32)
            : icon(KIND_ICON[rule.kind], 16)
      );

      const copy = make('div', 'rt-mute-list-copy');
      copy.append(
        make(
          'span',
          'rt-mute-list-title',
          rule.kind === 'keyword' || rule.kind === 'flair'
            ? rule.matchMode === 'regex'
              ? `/${rule.pattern}/`
              : rule.pattern
            : name
        )
      );
      const meta = make('span', 'rt-mute-list-meta');
      const tag = (text: string, cls = '') => {
        if (text) meta.append(make('span', 'rt-mute-tag ' + cls, text));
      };
      if (rule.kind === 'keyword' || rule.kind === 'flair') tag(MODE_LABELS[rule.matchMode]);
      if (rule.kind === 'keyword') tag((rule.targets || []).map((k) => TARGET_LABELS[k]).join(', '));
      if (rule.kind === 'user') tag('Posts and comments');
      if (rule.kind === 'domain') tag('Links to this site');
      if (rule.kind === 'flair') tag('Flair');
      if (rule.unless) tag(`Unless ${rule.unless}`);
      if (rule.expiresAt > 0) tag(timeLeft(rule.expiresAt), 'rt-mute-tag-time');
      if (draft.editId === rule.id) tag('Editing', 'rt-mute-tag-editing');
      copy.append(meta);
      if (rule.scope !== 'everywhere' && rule.subreddits?.length) {
        const where = make('span', 'rt-mute-where');
        const stack = make('span', 'rt-mute-stack');
        stack.append(...rule.subreddits.slice(0, 4).map((sub) => subIcon(sub, 18)));
        const names =
          rule.subreddits
            .slice(0, 2)
            .map((s) => 'r/' + s)
            .join(', ') + (rule.subreddits.length > 2 ? ` +${rule.subreddits.length - 2}` : '');
        where.append(
          stack,
          make('span', 'rt-mute-where-text', (rule.scope === 'onlyOn' ? 'Only in ' : 'Except in ') + names)
        );
        where.title = rule.subreddits.map((s) => 'r/' + s).join(', ');
        copy.append(where);
      }

      const actions = make('div', 'rt-mute-list-actions');
      const editBtn = iconButton('edit', `Edit ${name}`);
      editBtn.addEventListener('click', () => editRule(rule));
      const delBtn = iconButton('remove', `Delete ${name}`, 'rt-mute-icon-danger');
      delBtn.addEventListener('click', async () => {
        const at = [...rulesList.children].indexOf(li);
        const res = await this.send({ action: 'remove-rule', id: rule.id });
        if (!res?.ok || !res.store) {
          setMsg(res?.error || 'Could not delete the rule.', true);
          return;
        }
        this.setStore(res.store, { scan: true });
        if (draft.editId === rule.id) resetDraft();
        renderRuleList();
        setMsg(`${name} is no longer muted.`);
        const next = rulesList.children[Math.min(at, rulesList.children.length - 1)];
        ((next?.querySelector('.rt-mute-icon-danger') || doneBtn) as HTMLElement).focus({
          preventScroll: true
        });
      });
      const toggle = make('input', 'rt-mute-switch');
      toggle.type = 'checkbox';
      toggle.checked = rule.enabled;
      toggle.setAttribute('role', 'switch');
      toggle.setAttribute('aria-label', `Mute ${name}`);
      toggle.addEventListener('change', async () => {
        li.dataset.enabled = String(toggle.checked);
        const res = await this.send({ action: 'toggle-rule', id: rule.id, enabled: toggle.checked });
        if (res?.ok && res.store) {
          this.setStore(res.store, { scan: true });
          syncCount();
          return;
        }
        toggle.checked = !toggle.checked;
        li.dataset.enabled = String(toggle.checked);
        setMsg(res?.error || 'Could not update the rule.', true);
      });
      actions.append(editBtn, delBtn, toggle);
      li.append(lead, copy, actions);
      return li;
    };

    const syncCount = () => {
      const rules = this.store.rules || [],
        on = rules.filter((r) => r.enabled).length;
      rulesCount.textContent = !rules.length
        ? ''
        : on === rules.length
          ? String(on)
          : `${on} of ${rules.length} on`;
    };

    const renderRuleList = () => {
      const rules = this.store.rules || [];
      const counts = new Map<RTMuteKind, number>();
      for (const r of rules) counts.set(r.kind, (counts.get(r.kind) || 0) + 1);
      if (view.kind && !counts.has(view.kind as RTMuteKind)) view.kind = '';
      syncCount();
      // Filters and search come with a list long enough to need them.
      filterRow.hidden = counts.size < 2 || rules.length < 4;
      findField.hidden = rules.length < 8;
      if (findField.hidden) {
        view.query = '';
        findInput.value = '';
      }
      if (filterRow.hidden) view.kind = '';
      tools.hidden = filterRow.hidden && findField.hidden;
      filterRow.replaceChildren(
        ...(
          [['', 'All', ''], ...KINDS.filter(([key]) => counts.has(key))] as [
            RTMuteKind | '',
            string,
            string
          ][]
        ).map(([key, text]) => {
          const btn = make('button', 'rt-mute-filter', text);
          btn.type = 'button';
          btn.append(make('span', 'rt-mute-filter-count', String(key ? counts.get(key) : rules.length)));
          btn.setAttribute('aria-pressed', String(view.kind === key));
          btn.addEventListener('click', () => {
            view.kind = key;
            renderRuleList();
            (
              filterRow.children[
                [...filterRow.children].findIndex((b) => b.getAttribute('aria-pressed') === 'true')
              ] as HTMLElement | undefined
            )?.focus({ preventScroll: true });
          });
          return btn;
        })
      );
      if (!rules.length) {
        const empty = make('li', 'rt-mute-empty');
        const art = make('span', 'rt-mute-empty-icon');
        art.append(muteIconSvg(this.doc, 24));
        empty.append(
          art,
          make('span', 'rt-mute-empty-title', 'Nothing muted yet'),
          make(
            'span',
            'rt-mute-empty-text',
            this.settings.muteSelection === false
              ? 'Add a word, user, community, domain or flair above.'
              : this.touchOnly()
                ? 'Add a word, user, community, domain or flair above, or select text on Reddit and press Mute.'
                : 'Add a word, user, community, domain or flair above, or select text on Reddit, right-click it and choose Mute.'
          )
        );
        rulesList.replaceChildren(empty);
        return;
      }
      const shown = rules.filter(
        (r) =>
          (!view.kind || r.kind === view.kind) &&
          (!view.query ||
            [r.pattern, r.unless, ...(r.subreddits || [])].some((v) =>
              String(v || '')
                .toLowerCase()
                .includes(view.query)
            ))
      );
      if (!shown.length) {
        rulesList.replaceChildren(make('li', 'rt-mute-none', 'No rule matches that.'));
        return;
      }
      rulesList.replaceChildren(...shown.map(buildRule));
    };

    const isPhone = () =>
      Boolean(
        Sheet &&
          (this.win.matchMedia?.('(max-width: 767.98px)')?.matches || (this.win.innerWidth || 1024) <= 767)
      );

    const openControlMenu = (name: 'matchMode' | 'scope' | 'expiry' | 'subreddits' | 'allowlist') => {
      if (mState.popup?.name === name) {
        this.closeManagerPopup(true);
        return;
      }
      this.closeManagerPopup(false);
      const button = controls[name].button;
      const isCommunityPicker = name === 'subreddits' || name === 'allowlist';

      if (!isCommunityPicker) {
        const map = name === 'matchMode' ? MODE_LABELS : name === 'scope' ? SCOPE_LABELS : EXPIRY_LABELS;
        const current = draft[name];
        const entries = Object.entries(map).filter(([val]) => val !== 'keep' || draft.expiresAt > 0);
        const pickValue = (val: string) => {
          (draft as Record<string, unknown>)[name] = val;
          syncDraftUI();
          this.closeManagerPopup(true);
        };

        if (isPhone()) {
          button.setAttribute('aria-expanded', 'true');
          const sheet = Sheet!.open({
            title: button.getAttribute('aria-label')!,
            modal: true,
            returnFocus: button,
            build: (_b, ui) => {
              for (const [val, lbl] of entries) {
                ui.row({ label: lbl, selected: val === current, onSelect: () => pickValue(val) });
              }
            },
            onClose: () => {
              button.setAttribute('aria-expanded', 'false');
              if (mState.popup?.sheet === sheet) mState.popup = null;
            }
          });
          mState.popup = { name, button, sheet };
          return;
        }

        const menu = make('div', 'rt-redact-popover');
        menu.setAttribute('role', 'menu');
        menu.setAttribute('data-rt-feed-options', '');
        const ctx = F?.plainContext ? F.plainContext((k) => F.svgIcon!(k)!, { role: 'menuitemradio' }) : null;
        for (const [val, lbl] of entries) {
          if (ctx && F?.menuOption) {
            menu.append(
              F.menuOption(ctx, {
                label: lbl,
                icon: false,
                value: val,
                checked: val === current,
                onSelect: () => pickValue(val)
              })
            );
          } else {
            const row = make('button', 'rt-menu-row', lbl);
            row.type = 'button';
            row.setAttribute('role', 'menuitemradio');
            row.setAttribute('aria-checked', String(val === current));
            row.addEventListener('click', () => pickValue(val));
            menu.append(row);
          }
        }
        attachDesktopPopover(name, button, menu);
        return;
      }

      // Real Reddit Tweaks Community Selector (RTFeedFilters.subredditPanel + RTCommunityIcons + live typeahead!)
      const isAllowlist = name === 'allowlist';
      const getPicked = () => (isAllowlist ? draft.allowlist : draft.subreddits);
      const setPicked = async (next: string[]) => {
        if (isAllowlist) {
          draft.allowlist = next;
          syncDraftUI();
          const res = await this.send({ action: 'set-allowlist', subreddits: next });
          if (res?.ok && res.store) this.setStore(res.store, { scan: true });
        } else {
          draft.subreddits = next;
          syncDraftUI();
        }
      };

      const menu = make('div', 'rt-redact-popover');
      menu.setAttribute('role', 'menu');
      menu.setAttribute('data-rt-feed-options', '');
      const ctx = F?.plainContext
        ? F.plainContext((k) => F.svgIcon!(k)!, { role: 'menuitemcheckbox' })
        : null;
      let remoteEntries: CommunityEntry[] = [];
      let searching = false;
      const note = make('p', 'rt-redact-suggestion-status text-12 text-neutral-content-weak');
      note.setAttribute('role', 'status');

      if (!F?.subredditPanel || !ctx) {
        // Minimal fallback if RTFeedFilters is unavailable in an isolated unit test
        const inp = make('input', 'rt-filter-search');
        inp.placeholder = 'Enter r/name and press Enter';
        inp.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            const sub = env.Model.normalizeSubreddit(inp.value);
            if (sub && !getPicked().includes(sub)) setPicked([...getPicked(), sub]);
            inp.value = '';
          }
        });
        menu.append(inp);
        attachDesktopPopover(name, button, menu);
        inp.focus();
        return;
      }

      const panel = F.subredditPanel({
        ctx,
        nativeHeader: true,
        clearLabel: isAllowlist ? 'None' : 'Clear selection',
        onClear: () => {
          setPicked([]);
          syncPanel();
        },
        onToggle: (key) => {
          const sub = env.Model.normalizeSubreddit(key);
          if (!sub) return;
          const list = [...getPicked()];
          const idx = list.indexOf(sub);
          if (idx >= 0) list.splice(idx, 1);
          else list.push(sub);
          setPicked(list);
          syncPanel();
          if (!isPhone()) panel.input.focus({ preventScroll: true });
        }
      });
      panel.input.placeholder = 'Search or enter r/name';
      panel.input.maxLength = 50;

      const syncPanel = () => {
        const merged = new Map<string, CommunityEntry>();
        for (const e of mState.historyEntries || collectPageCommunities(this.doc, this.win)) {
          merged.set(e.key.toLowerCase(), { key: e.key, count: e.count || 0 });
        }
        for (const e of remoteEntries) {
          const k = e.key.toLowerCase();
          if (merged.has(k)) merged.get(k)!.matched = true;
          else merged.set(k, { key: e.key, count: 0, matched: true });
        }
        const typed = env.Model.normalizeSubreddit(panel.input.value);
        if (typed && !merged.has(typed)) merged.set(typed, { key: typed, count: 0, matched: true });
        const entries = [...merged.values()].sort(
          (a, b) =>
            Number(Boolean(b.matched)) - Number(Boolean(a.matched)) ||
            b.count - a.count ||
            a.key.localeCompare(b.key)
        );
        panel.render({ entries, picked: getPicked(), source: 'loaded' });
        note.textContent = searching ? 'Searching Reddit…' : '';
        note.hidden = !note.textContent;
      };

      let gen = 0;
      panel.input.addEventListener('input', () => {
        const p = mState.popup;
        if (!p) return;
        clearTimeout(p.searchTimer);
        const q = panel.input.value.trim().replace(/^\/?r\//i, '');
        const myGen = ++gen;
        remoteEntries = [];
        searching = q.length >= 2;
        syncPanel();
        if (q.length < 2) return;
        p.searchTimer = this.win.setTimeout(async () => {
          const list = await this.fetchCommunitySuggestions(q, controller.signal);
          if (mState.popup !== p || gen !== myGen) return;
          remoteEntries = list.filter((e) => e.matched || e.key.toLowerCase().includes(q.toLowerCase()));
          searching = false;
          syncPanel();
          p.place?.();
        }, 220);
      });

      panel.input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          const typed = env.Model.normalizeSubreddit(panel.input.value);
          if (typed) {
            e.preventDefault();
            e.stopPropagation();
            const row = panel.list.querySelector(`[data-rt-sub-row="${typed}"]`) as HTMLElement | null;
            if (row) row.click();
            else if (!getPicked().includes(typed)) {
              setPicked([...getPicked(), typed]);
              syncPanel();
            }
          }
        }
      });

      menu.append(panel.el, note);
      syncPanel();

      if (!mState.historyEntries) {
        this.fetchCommunitySuggestions('', controller.signal).then((entries) => {
          if (this.manager !== mState) return;
          mState.historyEntries = entries;
          if (mState.popup?.name === name) syncPanel();
        });
      }

      if (isPhone()) {
        button.setAttribute('aria-expanded', 'true');
        const sheet = Sheet!.open({
          title: button.getAttribute('aria-label')!,
          modal: true,
          returnFocus: button,
          className: 'rt-redact-sheet-tall',
          build: (sheetBody, ui) => {
            const sheetDone = make('button', 'rt-fsheet-done', 'Done');
            sheetDone.type = 'button';
            sheetDone.addEventListener('click', () => this.closeManagerPopup(true));
            panel.el.setAttribute('data-rt-feed-options', '');
            ui.lend(panel.el, () => {});
            sheetBody.append(note, sheetDone);
          },
          onClose: () => {
            button.setAttribute('aria-expanded', 'false');
            if (mState.popup?.sheet === sheet) mState.popup = null;
          }
        });
        mState.popup = { name, button, sheet, el: menu };
        return;
      }

      attachDesktopPopover(name, button, menu);
      panel.input.focus({ preventScroll: true });
    };

    const attachDesktopPopover = (name: string, button: HTMLElement, menu: HTMLElement) => {
      const place = () => {
        if (!button.isConnected) {
          this.closeManagerPopup(false);
          return;
        }
        const a = button.getBoundingClientRect();
        const vw = this.win.innerWidth || 1024;
        const vh = this.win.innerHeight || 768;
        const width = Math.min(280, vw - 16);
        menu.style.width = width + 'px';
        const h = Math.min(menu.getBoundingClientRect().height || 240, vh - 24);
        const left = Math.max(8, Math.min(a.left, vw - width - 8));
        const below = a.bottom + 4;
        const top = below + h <= vh - 8 ? below : Math.max(8, a.top - h - 4);
        menu.style.left = Math.round(left) + 'px';
        menu.style.top = Math.round(top) + 'px';
      };
      const outside = (event: Event) => {
        const path = event.composedPath?.() || [event.target];
        if (!path.includes(menu) && !path.includes(button)) this.closeManagerPopup(false);
      };
      const onKey = (event: KeyboardEvent) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          this.closeManagerPopup(true);
        }
      };
      dialog.append(menu);
      button.setAttribute('aria-expanded', 'true');
      place();
      this.doc.addEventListener('pointerdown', outside, true);
      this.win.addEventListener('resize', place);
      this.win.addEventListener('scroll', place, true);
      menu.addEventListener('keydown', onKey, true);
      mState.popup = { name, button, el: menu, place, outside, onKey };
    };

    for (const key of Object.keys(controls)) {
      controls[key].button.addEventListener('click', () =>
        openControlMenu(key as 'matchMode' | 'scope' | 'expiry' | 'subreddits' | 'allowlist')
      );
    }

    const handleSaveRule = async () => {
      const exp = env.Model.EXPIRY_PRESETS.find((p) => p.id === draft.expiry);
      const expiresAt =
        draft.expiry === 'keep' ? draft.expiresAt : exp && exp.ms > 0 ? Date.now() + exp.ms : 0;

      if (draft.kind === 'subreddit') {
        if (!draft.subreddits.length) {
          setMsg('Select at least one community to mute.', true);
          return;
        }
        let added = 0;
        const editing = draft.editId;
        const [first, ...more] = draft.subreddits;
        if (editing) {
          const res = await this.send({
            action: 'update-rule',
            id: editing,
            patch: {
              kind: 'subreddit',
              pattern: first,
              scope: 'everywhere',
              subreddits: [],
              unless: '',
              expiresAt
            }
          });
          if (!res?.ok) {
            setMsg(res?.error || 'Could not save rule.', true);
            return;
          }
          if (res.store) this.setStore(res.store, { scan: true });
        }
        for (const sub of editing ? more : draft.subreddits) {
          const res = await this.send({
            action: 'add-rule',
            rule: { kind: 'subreddit', pattern: sub, targets: ['title'], expiresAt }
          });
          if (res?.ok && res.store) {
            this.setStore(res.store, { scan: true });
            added++;
          }
        }
        resetDraft({ keepKind: true });
        renderRuleList();
        setMsg(editing ? 'Rule updated.' : `Added ${added} community mute rule${added === 1 ? '' : 's'}.`);
        return;
      }

      const rawPattern = patternInput.value.trim();
      if (!rawPattern) {
        setMsg('Enter text to filter first.', true);
        patternInput.focus();
        return;
      }
      if ((draft.kind === 'keyword' || draft.kind === 'flair') && draft.matchMode === 'regex') {
        const check = env.Model.validateSafeRegex(rawPattern);
        if (!check.ok) {
          setMsg((check as { error: string }).error, true);
          patternInput.focus();
          return;
        }
      }
      if (draft.scope !== 'everywhere' && !draft.subreddits.length) {
        setMsg('Select at least one community for this scope.', true);
        return;
      }

      const rulePayload: Partial<RTMuteRule> = {
        ...(draft.editId ? { id: draft.editId } : {}),
        kind: draft.kind,
        pattern: rawPattern,
        matchMode: draft.matchMode,
        unless: unlessInput.value.trim(),
        targets: [...draft.targets],
        scope: draft.scope,
        subreddits: [...draft.subreddits],
        expiresAt
      };
      const res = draft.editId
        ? await this.send({ action: 'update-rule', id: draft.editId, patch: rulePayload })
        : await this.send({ action: 'add-rule', rule: rulePayload });

      if (!res?.ok) {
        setMsg(res?.error || 'Could not save rule.', true);
        return;
      }
      if (res.store) this.setStore(res.store, { scan: true });
      const wasEdit = Boolean(draft.editId);
      resetDraft({ keepKind: !wasEdit });
      if (wasEdit) setOptions(false);
      renderRuleList();
      setMsg(wasEdit ? 'Rule updated.' : res.duplicate ? 'That is already muted.' : 'Muted.');
      if (!phone()) patternInput.focus({ preventScroll: true });
    };

    const stopEditing = () => {
      resetDraft();
      setOptions(false);
      setMsg('');
      renderRuleList();
    };
    cancelEditBtn.addEventListener('click', stopEditing);
    editingCancel.addEventListener('click', stopEditing);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      handleSaveRule();
    });

    importBtn.addEventListener('click', () => {
      importFile.value = '';
      importFile.click();
    });
    importFile.addEventListener('change', async () => {
      const f = importFile.files?.[0];
      if (!f) return;
      const text = await f.text().catch(() => '');
      const res = await this.send({ action: 'import-res', text });
      if (!res?.ok) {
        setMsg(res?.error || 'Could not import these rules.', true);
        return;
      }
      if (res.store) {
        this.setStore(res.store, { scan: true });
        renderRuleList();
        const skipNote = res.skipped ? ` (${res.skipped} unsupported/unsafe skipped)` : '';
        setMsg(`Imported ${res.added} RES rule${res.added === 1 ? '' : 's'}${skipNote}.`);
      }
    });

    closeBtn.addEventListener('click', () => this.closeMuteManager());
    doneBtn.addEventListener('click', () => this.closeMuteManager());
    dialog.addEventListener('cancel', (e) => {
      e.preventDefault();
      if (mState.popup) this.closeManagerPopup(true);
      else this.closeMuteManager();
    });
    dialog.addEventListener('click', (e) => {
      if (e.target === dialog) this.closeMuteManager();
    });

    syncDraftUI();
    renderRuleList();
    // Where to begin: a rule to change, or the start of a new one.
    mState.start = ({ edit: id = '', prefill: rule = null }: RTContentMuteManagerStart = {}) => {
      const existing = id ? (this.store.rules || []).find((r) => r.id === id) : null;
      if (existing) editRule(existing);
      else if (rule) {
        resetDraft();
        draft.kind = rule.kind;
        draft.matchMode = rule.matchMode || 'word';
        if (rule.kind === 'subreddit') draft.subreddits = [rule.pattern];
        else patternInput.value = rule.pattern;
        syncDraftUI();
        setOptions(true);
        setMsg('Few posts repeat this word for word. Shorten it to the part you don’t want to see.');
        if (!phone()) {
          patternInput.focus({ preventScroll: true });
          patternInput.select?.();
        }
      } else if (!phone()) patternInput.focus({ preventScroll: true });
    };
    if (!this.storeLoaded)
      this.loadStore().then((ok) => {
        if (!ok) setMsg('Your rules could not be loaded. Close this and try again.', true);
        mState.sync();
        if (ok && edit) mState.start({ edit });
      });
    try {
      dialog.showModal();
    } catch {
      dialog.setAttribute('open', '');
    }
    // On phones a focused field opens the keyboard over the sheet before anything has been read.
    if ((isPhone as (w?: Window) => boolean)(this.win)) {
      h2.tabIndex = -1;
      h2.focus({ preventScroll: true });
    } else patternInput.focus({ preventScroll: true });
    if (edit || prefill) mState.start({ edit, prefill });
    return mState;
  }
};
