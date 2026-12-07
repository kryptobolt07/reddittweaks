import type { VisualSearchController } from './controller';
import type { ErrorLike, VisualFilters } from './types';

type NavUAD = Navigator & { userAgentData?: { platform?: string } };
import { base64ToBlob } from '../image-preparation';
import { youtubeStill } from '../post-stills';
import { env } from './env';
import { icon, isPhone, make, urlKey } from './helpers';

export const uploadMethods = {
  async uploadAndSearch(
    this: VisualSearchController,
    fileOrUrl: Blob | string,
    { filters = null }: { filters?: VisualFilters | null } = {}
  ) {
    if (this.dead || !this.enabled) return;
    const onVisual = Boolean(env.Model.parseVisualUrl(location.href)?.active);
    const nextFilters = filters ||
      env.Model.parseVisualUrl(location.href)?.filters || { nsfw: this.nsfwDefault };
    const myGen = ++this.gen;
    this.stopPolling();
    // Started from another page: closing the panel or leaving that page cancels it.
    this.pendingUpload = onVisual ? '' : urlKey();
    const stale = () => this.dead || myGen !== this.gen || (!onVisual && this.pendingUpload !== urlKey());

    let thumbDataUrl = '';
    let previewUrl = '';
    if (onVisual) {
      this.closeUploadPopover();
      env.Sheet?.close?.();
      if (!this.host || !this.state) {
        const main = document.querySelector('main');
        if (main) this.mountFreshVisual(main, env.Model.parseVisualUrl(location.href), urlKey(location.href));
      }
    }

    try {
      let blob = fileOrUrl;
      if (onVisual && this.state) {
        this.state.status = 'hashing';
        this.state.uploadStatusText = 'Preparing your image…';
        this.renderHost();
      }
      if (typeof fileOrUrl === 'string') {
        try {
          const url = new URL(fileOrUrl.replace(/&amp;/gi, '&'));
          if (url.protocol === 'https:' && !url.username && !url.password && !url.port) {
            const response = await fetch(url.href, {
              credentials: 'omit',
              referrerPolicy: 'no-referrer',
              redirect: 'error',
              signal: AbortSignal.timeout(10_000)
            });
            if (response.ok) blob = await response.blob();
          }
        } catch {}
        if (stale()) return;
        if (typeof blob === 'string') blob = youtubeStill(blob) || blob;
        if (typeof blob === 'string' && blob.startsWith('data:image/jpeg;base64,'))
          blob = base64ToBlob(blob.slice(23), 'image/jpeg');
        if (typeof blob === 'string') {
          const still = await this.send({ action: 'fetch-still', url: fileOrUrl });
          if (stale()) return;
          if (!still?.ok)
            throw Object.assign(Error(still?.error || 'Could not read this post’s picture.'), {
              code: still?.code
            });
          blob = base64ToBlob(still.base64!, still.mimeType!);
        }
      }
      const prep = await this.prepareImage(blob as Blob);
      if (stale()) {
        URL.revokeObjectURL(prep.previewUrl);
        return;
      }
      this.trackPreviewUrl(prep.previewUrl);
      previewUrl = prep.previewUrl;
      thumbDataUrl = prep.thumbDataUrl || '';
      if (onVisual && this.state) {
        this.state.uploadPreviewUrl = previewUrl;
        this.state.status = 'uploading';
        this.state.uploadStatusText = 'Uploading your image…';
        this.renderHost();
      }

      const up = await this.send({
        action: 'upload-image',
        dataBase64: prep.dataBase64,
        mimeType: prep.mimeType
      });
      if (stale()) return;
      if (!up?.ok) {
        if (onVisual && this.state) {
          this.state.status = up?.code === 'permission-required' ? 'permission-required' : 'error';
          this.state.error = up?.error || 'Could not upload that image.';
          this.state.code = up?.code || 'visual-error';
          this.renderHost();
        } else {
          this.showPopoverError(up?.error || 'Could not upload that image.');
        }
        return;
      }

      const storedThumb = thumbDataUrl || previewUrl;
      if (up.uuid) this.saveUploadPreview(up.uuid, storedThumb);
      if (up.hash) this.saveUploadPreview(up.hash, storedThumb);

      if (!onVisual) {
        this.pendingUpload = '';
        this.closeUploadPopover();
        env.Sheet?.close?.();
        const dest =
          up.hasEmbedding && up.uuid
            ? env.Model.buildVisualUrl(location.href, {
                basePath: '/search/',
                q: this.currentQuery(),
                uploadUuid: up.uuid,
                filters: nextFilters,
                cleanNav: true
              })
            : env.Model.buildVisualUrl(location.href, {
                basePath: '/search/',
                q: this.currentQuery(),
                uploadHash: up.hash,
                filters: nextFilters,
                cleanNav: true
              });
        this.navigateUrl(dest.href);
        return;
      }

      if (up.hasEmbedding && up.uuid) {
        this.commitUploadUuid(up.uuid, nextFilters);
        return;
      }

      this.state!.status = 'embedding';
      this.state!.uploadStatusText = 'Finding images that look like yours…';
      this.state!.pollHash = up.hash;
      this.state!.pollFilters = nextFilters;
      this.state!.pollAttempt = 0;
      this.renderHost();
      this.schedulePoll(myGen);
    } catch (err) {
      if (stale()) return;
      if (onVisual && this.state) {
        this.state.status =
          (err as ErrorLike | undefined)?.code === 'permission-required' ? 'permission-required' : 'error';
        this.state.error = (err as ErrorLike | undefined)?.message || 'Unable to process image.';
        this.state.code = (err as ErrorLike | undefined)?.code || 'visual-error';
        this.renderHost();
      } else {
        this.showPopoverError((err as ErrorLike | undefined)?.message || 'Unable to process image.');
      }
    }
  },

  ensureFileInput(this: VisualSearchController) {
    if (this.fileInput?.isConnected) return this.fileInput;
    const input = make('input', '');
    input.type = 'file';
    input.accept = 'image/png,image/jpeg,image/webp,image/gif,image/*';
    input.hidden = true;
    input.dataset.rtUi = 'visual-file-input';
    input.addEventListener('change', () => {
      const file = input.files?.[0];
      input.value = '';
      if (file) this.uploadAndSearch(file);
    });
    document.body.append(input);
    this.fileInput = input;
    return input;
  },

  async pasteFromClipboard(this: VisualSearchController, onError?: (message: string) => void) {
    try {
      const clip = navigator.clipboard;
      if (!clip?.read) throw Error('Use Ctrl+V / Cmd+V to paste an image.');
      const items = await clip.read();
      for (const item of items) {
        const imgType = item.types.find((t) => t.startsWith('image/'));
        if (imgType) {
          const blob = await item.getType(imgType);
          await this.uploadAndSearch(blob);
          return;
        }
      }
      onError?.('No image found on your clipboard.');
    } catch (err) {
      onError?.((err as ErrorLike | undefined)?.message || 'Press Ctrl+V to paste an image.');
    }
  },

  closeUploadPopover(this: VisualSearchController, restoreFocus = false) {
    const pop = this.uploadPopover;
    if (!pop) return;
    this.uploadPopover = null;
    if (this.pendingUpload) this.cancelSearch();
    pop.panel?.remove();
    if (restoreFocus && pop.anchor?.isConnected) pop.anchor.focus({ preventScroll: true });
  },

  openUploadUi(this: VisualSearchController, anchor?: HTMLElement) {
    const popular = () =>
      env.Model.buildVisualUrl(location.href, {
        basePath: '/search/',
        q: this.currentQuery(),
        popular: true,
        cleanNav: true
      });
    if (isPhone() && env.Sheet) {
      env.Sheet.open({
        title: 'Search with an image',
        returnFocus: anchor,
        build: (body, ui) => {
          ui.row({
            label: 'Choose a photo',
            subtitle: 'From your gallery or camera',
            icon: icon('image', 20),
            onSelect: () => {
              this.ensureFileInput().click();
            }
          });
          ui.row({
            label: 'Paste copied image',
            subtitle: 'The image you copied last',
            icon: icon('upload', 20),
            keepOpen: true,
            onSelect: async () => {
              let err = '';
              await this.pasteFromClipboard((msg) => {
                err = msg;
              });
              return err ? { ok: false, error: err } : { ok: true };
            }
          });
          ui.row({
            label: 'Browse popular',
            subtitle: 'Trending images and videos',
            icon: icon('similar', 20),
            onSelect: () => this.navigateUrl(popular().href)
          });
        }
      });
      return;
    }

    if (this.uploadPopover?.anchor === anchor) {
      this.closeUploadPopover(true);
      return;
    }
    this.closeUploadPopover();
    this.closeDropdown();

    const panel = make('div', 'rt-vs-upload-popover');
    panel.dataset.rtUi = 'visual-upload-popover';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', 'Search with an image');

    const head = make('div', 'rt-vs-upload-head');
    const title = make('h3', 'rt-vs-upload-title', 'Search with an image');
    const closeBtn = make('button', 'rt-vs-upload-close');
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', 'Close');
    closeBtn.append(icon('close', 14));
    closeBtn.addEventListener('click', () => this.closeUploadPopover(true));
    head.append(title, closeBtn);

    const errLine = make('p', 'rt-vs-upload-err');
    errLine.hidden = true;
    const showErr = (text: string) => {
      errLine.textContent = text;
      errLine.hidden = !text;
    };

    const mac = /mac/i.test((navigator as NavUAD).userAgentData?.platform || navigator.platform || '');
    const drop = make('div', 'rt-vs-drop');
    const art = make('span', 'rt-vs-drop-art');
    art.append(icon('image', 28));
    drop.append(
      art,
      make('span', 'rt-vs-drop-title', 'Drag an image here'),
      make('span', 'rt-vs-drop-or', 'or')
    );
    const btnRow = make('div', 'rt-vs-upload-actions');

    const pickBtn = make('button', 'rt-community-action rt-community-action-primary', 'Upload a file');
    pickBtn.type = 'button';
    pickBtn.addEventListener('click', () => this.ensureFileInput().click());

    const pasteBtn = make('button', 'rt-community-action', 'Paste image');
    pasteBtn.type = 'button';
    pasteBtn.title = 'Or press ' + (mac ? '⌘V' : 'Ctrl+V') + ' anywhere on the page';
    pasteBtn.addEventListener('click', () => this.pasteFromClipboard(showErr));

    btnRow.append(pickBtn, pasteBtn);
    drop.append(btnRow);
    drop.addEventListener('dragover', (e) => {
      if ([...(e.dataTransfer?.types || [])].includes('Files')) {
        e.preventDefault();
        drop.dataset.dragging = 'true';
      }
    });
    drop.addEventListener('dragleave', () => {
      delete drop.dataset.dragging;
    });
    drop.addEventListener('drop', (e) => {
      delete drop.dataset.dragging;
      const file = [...(e.dataTransfer?.files || [])].find((f) => f.type?.startsWith('image/'));
      if (file) {
        e.preventDefault();
        this.uploadAndSearch(file);
      }
    });

    const foot = make('div', 'rt-vs-upload-foot');
    const popBtn = make('button', 'rt-vs-link-btn', 'Browse popular images and videos');
    popBtn.type = 'button';
    popBtn.addEventListener('click', () => {
      this.closeUploadPopover();
      this.navigateUrl(popular().href);
    });
    foot.append(
      popBtn,
      make(
        'span',
        'rt-vs-upload-note',
        'Images are resized and stripped of their metadata before they’re sent to infini.wtf.'
      )
    );

    panel.append(head, drop, errLine, foot);
    document.body.append(panel);

    const rect = anchor?.getBoundingClientRect?.() || { left: 16, right: 356, bottom: 56, top: 16 };
    const vw = window.innerWidth || 1024;
    const pw = panel.offsetWidth || 340;
    const left = Math.max(8, Math.min(rect.left, vw - pw - 8));
    const top = Math.min((window.innerHeight || 768) - (panel.offsetHeight || 260) - 8, rect.bottom + 8);
    panel.style.left = Math.round(left) + 'px';
    panel.style.top = Math.round(Math.max(8, top)) + 'px';

    this.uploadPopover = { anchor, panel, showErr };
    pickBtn.focus({ preventScroll: true });
  },

  showPopoverError(this: VisualSearchController, msg: string) {
    this.uploadPopover?.showErr?.(msg);
  },

  handlePaste(this: VisualSearchController, event: ClipboardEvent) {
    if (!this.enabled) return;
    const activeVisual = Boolean(env.Model.parseVisualUrl(location.href)?.active);
    if (!activeVisual && !this.uploadPopover) return;
    const active = document.activeElement;
    if (active && active.matches?.('input, textarea, [contenteditable]')) return;
    const items = [...(event.clipboardData?.items || [])];
    const imgItem = items.find((item) => item.type?.startsWith('image/'));
    if (!imgItem) return;
    const blob = imgItem.getAsFile?.();
    if (!blob) return;
    event.preventDefault();
    this.uploadAndSearch(blob);
  },

  // ---- Menus & Bottom Sheets (1:1 Desktop Dropdown & Phone RTFeedSheet) ------------------------------------
  closeDropdown(this: VisualSearchController, restoreFocus = false) {
    const cur = this.openDropdown;
    if (!cur) return;
    this.openDropdown = null;
    cur.trigger?.setAttribute('aria-expanded', 'false');
    cur.menu?.remove();
    if (restoreFocus && cur.trigger?.isConnected) cur.trigger.focus({ preventScroll: true });
  },

  openChoiceMenu(
    this: VisualSearchController,
    trigger: HTMLElement,
    key: string,
    title: string,
    items: string[][],
    currentValue: string | undefined,
    onChoose: (value: string) => void
  ) {
    if (isPhone() && env.Sheet) {
      env.Sheet.open({
        title,
        returnFocus: trigger,
        build: (body, ui) => {
          for (const [val, label] of items) {
            ui.row({
              label,
              selected: val === currentValue,
              onSelect: () => onChoose(val)
            });
          }
        }
      });
      return;
    }

    if (this.openDropdown?.trigger === trigger) {
      this.closeDropdown(true);
      return;
    }
    this.closeDropdown();
    this.closeUploadPopover();

    const menu = make('div', 'rt-inline-menu');
    menu.dataset.rtUi = 'visual-menu';
    menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-label', title);

    const list = make('ul', 'rt-inline-menu-list');
    list.setAttribute('role', 'presentation');
    for (const [val, label] of items) {
      const li = make('li', 'rt-inline-menu-item');
      li.setAttribute('role', 'menuitemradio');
      li.setAttribute('aria-checked', String(val === currentValue));
      li.tabIndex = 0;
      const left = make('span', 'rt-inline-menu-label', label);
      const mark = make('span', 'rt-inline-mark');
      if (val === currentValue && env.Filters?.svgIcon) mark.append(env.Filters.svgIcon('checkmark', 16)!);
      li.append(left, mark);
      const select = () => {
        this.closeDropdown(true);
        onChoose(val);
      };
      li.addEventListener('click', select);
      li.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          select();
        }
      });
      list.append(li);
    }
    menu.append(list);
    document.body.append(menu);

    const rect = trigger.getBoundingClientRect();
    const vw = window.innerWidth || 1024;
    const vh = window.innerHeight || 768;
    const mw = Math.max(160, menu.offsetWidth || 180);
    const mh = Math.min(menu.offsetHeight || 200, vh - 16);
    menu.style.left = Math.max(8, Math.min(rect.left, vw - mw - 8)) + 'px';
    menu.style.top =
      (rect.bottom + 4 + mh <= vh - 8 ? rect.bottom + 4 : Math.max(8, rect.top - mh - 4)) + 'px';

    trigger.setAttribute('aria-expanded', 'true');
    this.openDropdown = { trigger, menu, key };
    ((list.querySelector('[aria-checked="true"]') || list.firstElementChild) as HTMLElement | null)?.focus?.({
      preventScroll: true
    });
  }
};
