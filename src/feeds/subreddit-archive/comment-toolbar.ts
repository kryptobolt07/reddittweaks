import type { ArchiveThreadState, SearchField } from '../subreddit-archive-types';
import { TOP_BATCH } from './constants';
import type { SubredditArchive } from './controller';
import { glyph, make, setParams, srOnly } from './dom';
import { pdpIcon } from './icons';

export const commentToolbarMethods = {
  // Reddit's comment toolbar (comment-body-header): "Sort by" (Best/Top/New/Old, computed from loaded archive
  // comments; the archive can't do Controversial or Q&A) and Reddit's comment search, rebuilt from its markup.
  commentToolbar(this: SubredditArchive, state: ArchiveThreadState) {
    const bar = make('div', 'block px-md xs:px-0 rt-sra-comment-toolbar');
    bar.dataset.rtUi = 'archive-comment-toolbar';
    const row = make('div', 'flex gap-xs items-center w-full flex-wrap mt-sm'),
      host = make('div', 'flex gap-xs items-center flex-wrap nd:min-h-xl rt-sra-cs-host');
    row.append(host);
    bar.append(row);
    const labels = { best: 'Best', top: 'Top', new: 'New', old: 'Old' },
      f = globalThis.RTFeedFilters;
    let menu: HTMLElement | null = null;
    const sort = this.dropdown(
      labels[(state.commentSort || 'best') as keyof typeof labels],
      (el) => {
        menu = el;
      },
      { title: 'Sort comments' }
    );
    const build = () => {
      menu!.replaceChildren();
      for (const [key, label] of Object.entries(labels)) {
        const choose = () => {
          this.closeMenus();
          if ((state.commentSort || 'best') === key) return;
          state.commentSort = key;
          state.childOrder = new Map();
          state.shownTop = TOP_BATCH;
          state.shownReplies = new Map();
          sort.text.textContent = label;
          this.renderThread();
          state.toolbarEl?.scrollIntoView?.({ block: 'start' });
        };
        let el;
        if (f?.menuOption) {
          el = f.menuOption(f.plainContext(glyph, { role: 'menuitemradio' }), {
            label,
            icon: false,
            value: key,
            checked: (state.commentSort || 'best') === key,
            onSelect: choose
          });
        } else {
          el = make('button', 'rt-sra-menu-row', label);
          (el as HTMLButtonElement).type = 'button';
          el.addEventListener('click', choose);
        }
        el.dataset.rtUi = 'filter-option';
        el.setAttribute('aria-checked', String((state.commentSort || 'best') === key));
        menu!.append(el);
      }
    };
    build();
    sort.button.addEventListener('click', build, true);
    sort.button.setAttribute(
      'aria-label',
      'Sort by ' + labels[(state.commentSort || 'best') as keyof typeof labels]
    );
    const sortGroup = make('div', 'flex items-center pdp-comments-tree-sort-container rt-sra-comment-sort');
    const sortLabel = make(
      'span',
      'lg:me-2xs text-neutral-content-weak text-12 whitespace-nowrap rt-sra-sort-label',
      'Sort by:'
    );
    sortLabel.setAttribute('aria-hidden', 'true');
    sortGroup.append(sortLabel, sort.wrap);
    // Reddit's pdp-comment-search-input: an outlined "Search Comments" button; clicking it hides Sort by and shows
    // the search box (Reddit's own faceplate-search-input) with Cancel. Nothing filters until Enter, which adds
    // ?q=…&type=comments; Escape in an empty box and Cancel go back to the button.
    const pdp = make('div', 'flex-1 nd:block nd:h-[40px] rt-sra-cs'),
      inner = make('div', 'block');
    pdp.append(inner);
    const expand = make(
      'button',
      'border-neutral-border-weak hover:border-neutral-content-weak text-secondary-weak font-normal button-medium px-[calc(var(--rem12)-var(--button-border-width,0px))] button-bordered items-center justify-center button inline-flex rt-sra-cs-button'
    );
    expand.type = 'button';
    expand.setAttribute('rpl', '');
    expand.setAttribute('aria-controls', 'rt-sra-cs-form');
    expand.setAttribute('aria-expanded', 'false');
    {
      const outer = make('span', 'flex items-center justify-center'),
        icon = make('span', 'flex ms-[-2px] me-xs'),
        pad = make('span', 'flex ps-xs'),
        label = make('span', 'flex items-center gap-xs');
      pad.append(pdpIcon('search'));
      icon.append(pad);
      label.append(make('span', 'flex flex-1 pe-xs text-start', 'Search Comments'));
      outer.append(icon, label);
      expand.append(outer, srOnly('Expand comment search'));
    }
    const form = make('form', 'flex w-full rt-sra-cs-form');
    form.id = 'rt-sra-cs-form';
    form.hidden = true;
    form.setAttribute('role', 'search');
    const field = make('faceplate-search-input');
    field.className =
      'text-secondary-plain m-0 rounded-full outline outline-1 outline-neutral-border-weak grow focus:outline-neutral-content-weak rt-sra-cs-field';
    for (const [k, v] of Object.entries({
      enterkeyhint: 'search',
      placeholder: 'Search Comments',
      value: '',
      'aria-label': 'Search Comments'
    }))
      field.setAttribute(k, v);
    const clear = make(
      'button',
      ' button-small px-[calc(var(--rem10)-var(--button-border-width,0px))] button-plain icon items-center justify-center button inline-flex rt-sra-cs-clear'
    );
    clear.type = 'button';
    clear.slot = 'clearIcon';
    clear.setAttribute('rpl', '');
    {
      const outer = make('span', 'flex items-center justify-center'),
        icon = make('span', 'flex');
      icon.append(pdpIcon('clear'));
      outer.append(icon);
      clear.append(outer, srOnly('Clear search'));
    }
    field.append(clear);
    const cancel = make(
      'button',
      'ms-xs button-medium px-[calc(var(--rem12)-var(--button-border-width,0px))] button-plain items-center justify-center button inline-flex rt-sra-cs-cancel'
    );
    cancel.type = 'button';
    cancel.setAttribute('rpl', '');
    {
      const outer = make('span', 'flex items-center justify-center');
      outer.append(make('span', 'flex items-center gap-xs', 'Cancel'));
      cancel.append(outer);
    }
    form.append(field, cancel);
    inner.append(expand, form);
    host.append(sortGroup, pdp);
    // The extension can't see Reddit's element properties (separate JS world): read and write its textarea.
    const box = () =>
      field.shadowRoot?.querySelector<HTMLInputElement | HTMLTextAreaElement>('textarea,input');
    const value = () => String((box() || (field as SearchField)).value ?? '').trim();
    const setValue = (text: string) => {
      field.setAttribute('value', text);
      const inner = box();
      if (inner) {
        inner.value = text;
        inner.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
      } else (field as SearchField).value = text;
    };
    // Reddit's search input renders its textarea asynchronously; focus it once it exists.
    const focusField = () => {
      const go = () => {
        const inner = box();
        if (inner) inner.focus({ preventScroll: true });
        else field.focus?.({ preventScroll: true });
      };
      go();
      if (!field.shadowRoot?.activeElement) requestAnimationFrame(go);
    };
    const open = (focus = true) => {
      sortGroup.hidden = true;
      expand.hidden = true;
      form.hidden = false;
      host.classList.add('w-full');
      expand.setAttribute('aria-expanded', 'true');
      if (focus) focusField();
    };
    const close = () => {
      form.hidden = true;
      sortGroup.hidden = false;
      expand.hidden = false;
      host.classList.remove('w-full');
      expand.setAttribute('aria-expanded', 'false');
    };
    state.closeCommentSearch = ({ focus = true } = {}) => {
      setValue('');
      const was = Boolean(state.commentQuery);
      state.commentQuery = '';
      setParams({ q: null, type: null });
      close();
      if (was) this.renderCommentSearch(state);
      if (focus) expand.focus({ preventScroll: true });
    };
    state.runCommentSearch = (text) => {
      state.commentQuery = text;
      setParams({ q: text, type: 'comments' });
      this.renderCommentSearch(state);
    };
    expand.addEventListener('click', (event) => {
      event.preventDefault();
      open();
    });
    cancel.addEventListener('click', (event) => {
      event.preventDefault();
      state.closeCommentSearch!();
    });
    clear.addEventListener('click', (event) => {
      event.preventDefault();
      setValue('');
      focusField();
    });
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      if (value()) state.runCommentSearch!(value());
    });
    // Capture phase: Reddit's input handles keys inside its shadow root and may not let them bubble.
    field.addEventListener(
      'keydown',
      (event) => {
        if (event.key === 'Enter' && !event.isComposing) {
          event.preventDefault();
          if (value()) state.runCommentSearch!(value());
        } else if (event.key === 'Escape' && !value()) {
          event.preventDefault();
          state.closeCommentSearch!();
        }
      },
      true
    );
    // A link to a comment search (…?q=…&type=comments) opens with its results.
    const params = new URLSearchParams(location.search);
    if (params.get('type') === 'comments' && params.get('q')) {
      setValue(params.get('q')!);
      state.commentQuery = params.get('q')!.trim();
      open(false);
      queueMicrotask(() => this.renderCommentSearch(state));
    }
    state.commentField = field;
    return bar;
  }
};
