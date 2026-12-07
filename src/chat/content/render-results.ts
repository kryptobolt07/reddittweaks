import type { SearchControl } from './control';
import { env } from './env';
import { highlight, knownAvatar, listMatch, node, rememberAvatar, sameRoomMeasurement, svgIcon } from './helpers';
import type { ResultRow, RoomItem } from './types';

export const renderResultsMethods = {
  render(this: SearchControl) {
    if (this.inputPending) return;
    const query = this.queryValue().trim();
    this.clear.hidden = !this.input.value.trim();
    this.tools?.sync?.();
    const dates = this.dates || { from: '', to: '' },
      bounds = env.C.dateBounds(dates),
      searchKey = this.roomQueryKey(query);
    if (searchKey !== this.lastQuery) {
      this.renderLimit = 50;
      if (this.kind === 'messages' && this.lastQuery !== undefined) {
        this.results.scrollTop = 0;
        this.imageViewport = null;
        this.active = -1;
      }
      this.lastQuery = searchKey;
    }
    const selected = this.hits[this.active] ? this.rowKey(this.hits[this.active]) : '';
    if (this.dateToggle) {
      const parsedDate = env.C.parseQuery(query),
        dateActive = bounds.active || Boolean(parsedDate.after.length || parsedDate.before.length);
      this.dateToggle.classList.toggle('filtered', dateActive);
      this.dateToggle.setAttribute('aria-pressed', String(dateActive));
      this.dateChip.hidden = !bounds.active || (this.kind === 'list' && !this.isGlobal);
      this.dateChipLabel.textContent = this.datePicker.compactSummary();
      this.dateChip.title = this.dateLabel || '';
      this.dateChipLabel.setAttribute('aria-label', `Edit date filter: ${this.dateLabel || ''}`);
      this.dateChipLabel.setAttribute('aria-haspopup', 'dialog');
      this.dateChipLabel.setAttribute('aria-expanded', String(this.datePicker.open));
      if (this.appliedFilters && !this.tools)
        this.appliedFilters.hidden = !bounds.active || this.bar.hidden;
    }
    if (this.kind === 'list') {
      const available =
        this.container.getBoundingClientRect().bottom - this.host.getBoundingClientRect().bottom;
      this.host.style.setProperty('--rcs-list-height', `${available > 50 ? available : 320}px`);
      this.host.style.setProperty('--rcs-calendar-height', `${Math.max(180, available - 8)}px`);
    } else {
      const available =
        this.container.getBoundingClientRect().bottom - this.host.getBoundingClientRect().bottom;
      this.host.style.setProperty('--rcs-message-height', `${Math.max(110, available - 55)}px`);
      this.host.style.setProperty(
        '--rcs-room-results-height',
        `${available > 0 ? Math.max(0, available) : 320}px`
      );
      this.host.style.setProperty('--rcs-calendar-height', `${Math.max(180, available - 8)}px`);
    }
    if (this.meta) this.meta.hidden = false;
    const parsed = env.C.parseQuery(query),
      queryFeedback =
        globalThis.RCSGlobalSearchModel?.queryFeedback?.(parsed as RCSParsedQuery) ||
        parsed.errors.join(' · ');
    this.hits = parsed.invalid
      ? []
      : this.isGlobal
        ? this.savedHits
        : this.kind === 'list'
          ? [...this.cache.values()].filter((entry) =>
              listMatch(
                [
                  entry.name,
                  ...(entry.aliases || []),
                  ...(entry.participants || []),
                  entry.membership === 'invite' ? 'chat request invitation' : '',
                  entry.accountUnavailable
                    ? entry.accountState === 'banned'
                      ? 'banned suspended unavailable account'
                      : 'deleted [deleted] unavailable account'
                    : ''
                ].join(' '),
                query
              )
            )
          : this.roomSearchHits(parsed, dates, searchKey);
    if (selected) this.active = this.hits.findIndex((hit) => this.rowKey(hit) === selected);
    if (this.kind === 'list' && !this.isGlobal)
      this.hits = this.hits.filter(
        (hit) =>
          !(
            !hit.historicalName &&
            ['[deleted]', 'Someone', 'Username unavailable'].includes(hit.name!) &&
            (hit.identityPending || !hit.accountUnavailable || this.loading)
          )
      );
    const showing =
      this.kind === 'list'
        ? this.isGlobal || this.browseOpen
        : Boolean(
            query ||
              bounds.active ||
              (this.kind === 'messages' && !this.bar.hidden && !this.resultsDismissed)
          );
    this.input.setAttribute('aria-expanded', String(showing));
    // The calendar overlays the global view. Hiding its opaque panel would
    // reveal Reddit's native list underneath while choosing a date.
    this.panel.hidden =
      !showing ||
      (this.kind === 'messages' && (this.resultsDismissed || this.bar.hidden)) ||
      (this.kind !== 'messages' && !this.isGlobal && Boolean(this.datePicker?.open));
    if (this.count)
      this.count.textContent = showing ? `${Math.max(0, this.active + 1)}/${this.hits.length}` : '';
    if (this.prev) {
      this.prev.disabled = !showing || !this.hits.length;
      this.next.disabled = this.prev.disabled;
    }
    if (!showing) return;
    if (this.tools?.renderValueChoices?.()) return;
    this.status.textContent =
      this.kind === 'list' && globalThis.RCSDirectory?.getStartup?.().pending
        ? 'Restoring saved usernames…'
        : this.loading
          ? this.progress ||
            (this.kind === 'list' ? 'Searching all conversations…' : 'Searching all messages…')
          : this.notice ||
            `${this.hits.length} ${this.kind === 'list' ? 'conversation' : 'message'}${this.hits.length === 1 ? '' : 's'}${this.complete ? '' : ' · still connecting'}`;
    if (
      this.kind === 'list' &&
      this.loading &&
      !this.refreshing &&
      globalThis.RCSDirectory?.getStartup?.().entry?.directoryComplete
    )
      this.status.textContent = `${this.hits.length} saved conversations · ${this.progress.startsWith('Waiting') ? this.progress.replace(/\s*\(\d+\)$/, '') : this.progress.includes('dates') ? 'Updating dates…' : 'Checking updates…'}`;
    if (this.kind === 'messages') {
      this.status.textContent = bounds.invalid
        ? 'Choose an end date on or after the start date.'
        : queryFeedback ||
          this.notice ||
          `${this.hits.length} result${this.hits.length === 1 ? '' : 's'}${this.loading ? ` · ${this.progress || 'Searching older messages…'}` : ''}`;
      this.coverage.hidden = this.complete;
      this.coverage.textContent = 'Saved messages only · History may be incomplete';
    }
    if (this.isGlobal)
      this.status.textContent = bounds.invalid
        ? 'Choose an end date on or after the start date.'
        : queryFeedback ||
          this.notice ||
          (!this.savedStats && this.savedLoading
            ? 'Searching saved messages…'
            : `${this.savedTotal} matches · ${this.savedStats?.rooms || 0} saved chats${this.savedSavingError ? ' · Saving paused' : this.savedImporting ? ' · Saving cached messages…' : this.savedLoading ? ' · Searching…' : ''}`);
    if (this.kind === 'list' && parsed.invalid) this.status.textContent = queryFeedback;
    this.input.setAttribute('aria-invalid', String(parsed.invalid));
    if (this.isGlobal) this.updateLoad();
    this.status.title = this.savedSavingError
      ? `${this.status.textContent} · ${this.savedSavingError}`
      : this.status.textContent;
    if (
      !parsed.invalid &&
      this.kind === 'messages' &&
      !this.hits.length &&
      (this.loading || this.preparingSearch || (this.roomSavedRead && this.roomDiskMode)) &&
      globalThis.RCSUnifiedSearch?.createLoadingSkeleton
    ) {
      this.status.textContent = 'Searching messages…';
      this.showLoadingResults();
      return;
    }
    this.loadingSkeleton?.remove();
    this.results.setAttribute('aria-busy', 'false');
    this.renderResults(query, bounds, true);
  },
  renderResults(
    this: SearchControl,
    query = this.queryValue().trim(),
    bounds = env.C.dateBounds(this.dates || {}),
    rebuild = false,
    remeasure = false
  ) {
    if (
      this.panel.hidden ||
      this.inputPending ||
      this.tools?.valuePicker?.() ||
      this.loadingSkeleton?.parentNode === this.results
    )
      return;
    const wanted: HTMLElement[] = [],
      dayHeaders = new Map(
        [...this.results.querySelectorAll<HTMLElement>('.day-heading')].map(
          (el): [string | undefined, HTMLElement] => [el.dataset.day, el]
        )
      );
    let lastDay = null;
    const chronological = this.messageMode && this.queryOptions?.sort !== 'relevant';
    const partner = this.kind === 'messages' ? this.cache.get(this.room) : null;
    const partnerName =
      partner?.name || (this.kind === 'messages' ? env.A.text(env.A.query('.room-name', this.container)) : '');
    const resultWidth =
      this.results.getBoundingClientRect().width || this.container.getBoundingClientRect().width || 320;
    const excerptMax = Math.max(
      48,
      Math.min(
        240,
        Math.floor(
          ((resultWidth - (this.kind === 'messages' ? 76 : 90)) / 6) * (this.kind === 'messages' ? 3 : 2) -
            8
        )
      )
    );
    const signaturePrefix = JSON.stringify([
      query,
      this.queryOptions,
      partnerName,
      partner?.type,
      excerptMax,
      this.messageMode ? false : this.loading
    ]);
    const virtual = this.kind === 'messages';
    let top = this.results.scrollTop;
    const oldAnchor =
        virtual && rebuild && this.roomWindowContext === signaturePrefix
          ? this.roomItems?.find((item) => item.offset + item.height > top)
          : null,
      oldWithin = oldAnchor ? top - oldAnchor.offset : 0;
    if (virtual && (rebuild || !this.roomItems || this.roomWindowContext !== signaturePrefix)) {
      const style = getComputedStyle(this.host),
        base = parseFloat(style.getPropertyValue('--rcs-row-min-height')) || 64;
      let offset = 0,
        previousDay: string | null = null;
      this.roomMeasurements ||= new Map();
      this.roomItems = this.hits.map((hit, position) => {
        const key = this.rowKey(hit),
          day = chronological ? env.C.dayKey(hit.timestamp) : null,
          heading = chronological && day !== previousDay;
        previousDay = day;
        const media =
          hit.attachmentType === 'image'
            ? globalThis.RCSMediaPreview?.fitSize({
                width: hit.attachmentWidth,
                height: hit.attachmentHeight
              })
            : null;
        const measurement = this.roomMeasurements.get(key),
          rowHeight =
            measurement?.context === signaturePrefix && sameRoomMeasurement(measurement.hit, hit)
              ? measurement.height
              : Math.max(
                  base,
                  media
                    ? 48 + media.height
                    : (hit.searchPreview?.length || hit.text?.length || 0) > 80
                      ? 96
                      : base
                );
        const item = {
          key,
          hit,
          position,
          day,
          heading,
          rowHeight,
          offset,
          height: rowHeight + (heading ? 28 : 0)
        };
        offset += item.height;
        return item;
      });
      this.roomTotalHeight = offset;
      this.roomWindowContext = signaturePrefix;
      if (oldAnchor) {
        const anchor = this.roomItems.find((item) => item.key === oldAnchor.key);
        if (anchor) top = anchor.offset + oldWithin;
      }
    }
    const lower = (value: number) => {
      let lo = 0,
        hi = this.roomItems!.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1,
          item = this.roomItems![mid];
        if (item.offset + item.height <= value) lo = mid + 1;
        else hi = mid;
      }
      return lo;
    };
    const viewportAnchor = virtual ? this.roomItems![lower(top)] : null,
      anchorWithin = viewportAnchor ? top - viewportAnchor.offset : 0;
    const start = virtual ? lower(Math.max(0, top - 240)) : 0,
      end = virtual
        ? Math.min(this.roomItems!.length, lower(top + (this.results.clientHeight || 520) + 240) + 1)
        : this.renderLimit;
    const windowItems = (
      virtual
        ? this.roomItems!.slice(start, end)
        : this.hits.slice(0, end).map((hit, position) => ({ hit, position }))
    ) as RoomItem[];
    if (virtual) {
      this.roomTopSpacer ||= node('div', 'room-spacer');
      this.roomBottomSpacer ||= node('div', 'room-spacer');
      this.roomTopSpacer.setAttribute('aria-hidden', 'true');
      this.roomBottomSpacer.setAttribute('aria-hidden', 'true');
      this.roomBottomSpacer.style.height =
        Math.max(this.roomTotalHeight, parseFloat(this.roomBottomSpacer.style.height) || 0) + 'px';
      if (!this.roomBottomSpacer.isConnected) this.results.append(this.roomBottomSpacer);
      const first = windowItems[0],
        carried = first?.day && !first.heading ? 28 : 0;
      this.roomTopSpacer.style.height = Math.max(0, (first?.offset || 0) - carried) + 'px';
      wanted.push(this.roomTopSpacer);
    }
    for (const { position: i, hit } of windowItems) {
      if (chronological) {
        const day = env.C.dayKey(hit.timestamp);
        if (day !== lastDay) {
          let heading = dayHeaders.get(day);
          if (!heading) {
            heading = node('h3', 'day-heading');
            heading.dataset.day = day;
          }
          heading.textContent = env.C.dayLabel(hit.timestamp);
          wanted.push(heading);
          lastDay = day;
        }
      }
      const key = this.rowKey(hit);
      let row = this.rows.get(key) as ResultRow;
      if (!row) {
        const result = node('button', 'result');
        result.type = 'button';
        const copy = node('span', 'copy');
        const name = node('span', 'name');
        const caption = node('span', 'time');
        if (this.messageMode) {
          const heading = node('span', 'message-heading');
          heading.append(name, caption);
          copy.append(heading);
        } else copy.append(name, caption);
        row = { result, copy, name, caption } as ResultRow;
        row.avatar = node('span', 'avatar');
        row.avatar.setAttribute('aria-hidden', 'true');
        result.append(row.avatar);
        if (this.messageMode) {
          row.preview = node('span', 'preview');
          copy.append(row.preview);
        }
        result.append(copy);
        result.addEventListener('click', () => this.activate(row.position!));
        this.rows.set(key, row);
      }
      row.position = i;
      row.result.classList.toggle('active', i === this.active);
      row.result.hidden = false;
      const signature =
        signaturePrefix +
        JSON.stringify([
          hit.attachmentType,
          hit.attachmentPreview,
          hit.attachmentMime,
          hit.attachmentWidth,
          hit.attachmentHeight,
          hit.name,
          hit.type,
          hit.membership,
          hit.status,
          hit.author,
          hit.authorSelf,
          this.cache.get(hit.roomId!)?.name,
          hit.text,
          hit.searchPreview,
          hit.timestamp,
          hit.accountUnavailable,
          hit.accountState,
          hit.historicalName
        ]);
      if (row.signature !== signature) {
        row.signature = signature;
        row.name.replaceChildren(
          !this.messageMode
            ? highlight(hit.name!, query, { shortTermsWholeWord: false })
            : document.createTextNode(
                this.kind === 'messages'
                  ? env.C.messageSender(hit, partner || {}).label
                  : partnerName || env.C.messageSender(hit, partner || {}).label
              )
        );
        const unavailable =
          globalThis.RCSDirectoryModel?.accountMarker?.(hit.accountState).label || 'Unavailable account';
        row.caption.textContent = !this.messageMode
          ? hit.accountUnavailable
            ? hit.historicalName
              ? unavailable + ' · Retained username'
              : unavailable
            : 'Open conversation'
          : hit.timestamp
            ? env.C.messageTime(hit.timestamp!, { sort: this.queryOptions?.sort })
            : '';
        if (!this.messageMode && hit.timestamp && Number.isFinite(new Date(hit.timestamp).getTime())) {
          row.caption.textContent = `${this.formatTime(hit.timestamp!)}${hit.accountUnavailable ? ' · ' + unavailable : ''}`;
          row.caption.title = `Last conversation activity · ${new Date(hit.timestamp!).toLocaleString()}`;
        } else if (!this.messageMode && !this.loading) {
          row.caption.textContent = hit.accountUnavailable
            ? unavailable + ' · Date unavailable'
            : 'Date unavailable';
          row.caption.title = 'Reddit has not provided a message timestamp for this conversation.';
        } else row.caption.removeAttribute('title');
        if (this.messageMode) row.caption.title = env.C.fullTimestamp(hit.timestamp || NaN);
        if (!this.messageMode && (hit.type === 'reddit_modmail' || hit.membership === 'invite'))
          row.caption.textContent = `${hit.type === 'reddit_modmail' ? 'Community chat' : 'Chat'}${hit.membership === 'invite' ? ' · Request pending' : ''}${hit.timestamp ? ` · ${this.formatTime(hit.timestamp)}` : ''}`;
        if (this.isGlobal)
          row.caption.textContent = `${this.cache.get(hit.roomId!)?.name || 'Saved conversation'}${hit.timestamp ? ` · ${env.C.messageTime(hit.timestamp, { sort: this.queryOptions?.sort })}` : ''}`;
        if (row.preview) {
          const max = excerptMax - (this.kind === 'messages' && hit.authorSelf ? 5 : 0);
          const snippet = env.C.searchExcerpt(hit, query, { ...this.queryOptions, max });
          const sender = env.C.messageSender(hit, partner || this.cache.get(hit.roomId!) || {});
          row.preview.classList.toggle('has-image', hit.attachmentType === 'image');
          if (hit.attachmentType === 'image' && this.mediaView)
            row.preview.replaceChildren(
              this.mediaView.render(hit, {
                owner: this.savedOwner || globalThis.RCSDirectory?.getOwner?.(),
                prefix: this.kind === 'messages' ? '' : sender.prefix
              })
            );
          else
            row.preview.replaceChildren(
              ...(sender.prefix && this.kind !== 'messages'
                ? [node('span', 'you-prefix', sender.prefix)]
                : []),
              highlight(snippet.text, query, { ...this.queryOptions, ranges: snippet.ranges })
            );
          row.preview.classList.toggle(
            'link-snippet',
            hit.searchPreview?.link ?? /(?:https?:\/\/|www\.)/i.test(hit.text!)
          );
          row.preview.title = hit.text!;
          row.preview.onpointerenter = row.preview.onpointerleave = null;
          if (hit.attachmentType !== 'image')
            globalThis.RCSMediaPreview?.savedTitle?.(
              row.preview,
              hit,
              this.savedOwner || globalThis.RCSDirectory?.getOwner?.(),
              this.room
            );
          row.result.setAttribute(
            'aria-label',
            `${sender.label} sent: ${hit.attachmentType === 'image' ? globalThis.RCSMediaPreview?.label(hit) || 'Image' : snippet.text}. In ${partnerName || this.cache.get(hit.roomId!)?.name || 'Saved conversation'}. ${env.C.fullTimestamp(hit.timestamp)}. Open message.`
          );
        }
      }
      const rawAvatarUrl = hit.avatar || '',
        avatarUrl = (() => {
          try {
            const u = new URL(rawAvatarUrl);
            if (
              u.hostname === 'i.redd.it' &&
              /^\/snoovatar\/avatars\/[0-9a-z_-]+\.png$/i.test(u.pathname) &&
              !/-headshot\.png$/i.test(u.pathname)
            ) {
              u.pathname = u.pathname.replace(/\.png$/i, '-headshot.png');
              u.search = '';
              return u.href;
            }
          } catch {}
          return rawAvatarUrl;
        })(),
        speaker = !this.messageMode
          ? hit.name
          : this.kind === 'messages'
            ? env.C.messageSender(hit, partner || {}).label
            : partnerName || (hit.authorSelf ? 'You' : hit.author);
      if (
        row.avatar &&
        (row.avatarUrl !== avatarUrl || (!row.image?.isConnected && row.avatarLabel !== speaker))
      ) {
        if (row.image) {
          this.avatarObserver?.unobserve(row.image);
          this.pendingAvatarSources.delete(row.image);
        }
        row.avatarUrl = avatarUrl;
        row.avatarLabel = speaker;
        row.avatar.textContent = (speaker || '').replace(/^u\//, '').slice(0, 1).toUpperCase();
        if (!speaker || speaker.startsWith('@') || speaker === 'Sender unavailable')
          row.avatar.replaceChildren(
            svgIcon('person', { fill: 'none', stroke: 'currentColor', 'stroke-width': '1.5' })
          );
        try {
          const url = new URL(avatarUrl, location.href);
          if (
            avatarUrl &&
            (url.protocol === 'https:' || /^data:image\/(png|jpeg|webp|svg\+xml)[;,]/.test(avatarUrl))
          ) {
            const image = node('img');
            image.alt = '';
            image.referrerPolicy = 'no-referrer';
            if (/\/snoovatar\/avatars\/|redditstatic\.com\/avatars\//i.test(avatarUrl))
              image.className = 'avatar-snoovatar';
            // An avatar the browser already shows (Reddit's chat, or an earlier result) needs no
            // placeholder letter, no hidden phase and no wait for the visibility observer.
            if (knownAvatar(avatarUrl)) {
              image.src = avatarUrl;
              image.decoding = 'sync';
              row.image = image;
              row.avatar.replaceChildren(image);
              wanted.push(row.result);
              continue;
            }
            image.style.visibility = 'hidden';
            image.addEventListener(
              'load',
              () => {
                rememberAvatar(avatarUrl);
                image.style.visibility = 'visible';
                if (image.parentNode === row.avatar)
                  for (const child of [...row.avatar.childNodes]) if (child !== image) child.remove();
              },
              { once: true }
            );
            image.addEventListener('error', () => {
              if (avatarUrl !== rawAvatarUrl && image.src === avatarUrl) {
                image.src = rawAvatarUrl;
                return;
              }
              if (image.parentNode === row.avatar) {
                row.avatar.textContent = (speaker || '').replace(/^u\//, '').slice(0, 1).toUpperCase();
                if (!speaker || speaker.startsWith('@') || speaker === 'Sender unavailable')
                  row.avatar.replaceChildren(svgIcon('person'));
              }
            });
            image.loading = 'lazy';
            image.decoding = 'async';
            row.image = image;
            row.avatar.append(image);
            if (this.avatarObserver) {
              this.pendingAvatarSources.set(image, avatarUrl);
              this.avatarObserver.observe(image);
            } else image.src = avatarUrl;
          }
        } catch {
          /* Keep the initial for an invalid image URL. */
        }
      }
      wanted.push(row.result);
    }
    // Keep a bounded cache of detached rows so scrolling can reuse decoded avatars.
    const visible = new Set(wanted);
    for (const heading of dayHeaders.values()) if (!visible.has(heading)) heading.remove();
    for (const row of this.rows.values()) {
      const isVis = visible.has(row.result);
      row.result.hidden = !isVis;
      row.result.classList.toggle('result', isVis);
      if (!isVis) row.result.remove();
    }
    if (virtual) {
      while (this.rows.size > 160) {
        const entry = [...this.rows].find(([, row]) => !visible.has(row.result));
        if (!entry) break;
        const [key, row] = entry;
        if (row.image) {
          this.avatarObserver?.unobserve(row.image);
          this.pendingAvatarSources.delete(row.image);
        }
        this.rows.delete(key);
      }
      wanted.push(this.roomBottomSpacer);
    }
    for (const extra of this.results.querySelectorAll('.empty,.hint,.saved-more')) extra.remove();
    let position = this.results.firstElementChild;
    for (const result of wanted) {
      if (result !== position) this.results.insertBefore(result, position);
      position = result.nextElementSibling;
    }
    if (virtual) {
      const last = windowItems.at(-1);
      this.roomBottomSpacer.style.height =
        Math.max(0, last ? this.roomTotalHeight - last.offset - last.height : 0) + 'px';
      if (Math.abs(this.results.scrollTop - top) > 0.5) this.results.scrollTop = top;
      let changed = false;
      for (const item of windowItems) {
        const row = this.rows.get(item.key);
        if (
          !row ||
          (!remeasure &&
            row.measureContext === signaturePrefix &&
            sameRoomMeasurement(row.measuredHit, item.hit))
        )
          continue;
        const height = Math.ceil(row.result.getBoundingClientRect().height);
        if (!height) continue;
        row.measuredHeight = height;
        row.measuredHit = item.hit;
        row.measureContext = signaturePrefix;
        this.roomMeasurements.set(item.key, { hit: item.hit, context: signaturePrefix, height });
        while (this.roomMeasurements.size > 5000)
          this.roomMeasurements.delete(this.roomMeasurements.keys().next().value!);
        if (height !== item.rowHeight) {
          item.rowHeight = height;
          item.height = height + (item.heading ? 28 : 0);
          changed = true;
        }
      }
      if (changed) {
        let offset = 0;
        for (const item of this.roomItems!) {
          item.offset = offset;
          offset += item.height;
        }
        this.roomTotalHeight = offset;
        const nextTop = viewportAnchor ? viewportAnchor.offset + anchorWithin : top;
        this.roomBottomSpacer.style.height = offset + 'px';
        this.results.scrollTop = nextTop;
        this.renderResults(query, bounds);
        return;
      }
    }
    if (this.isGlobal && !this.hits.length)
      this.results.append(
        node(
          'div',
          'empty',
          this.savedLoading
            ? 'Searching saved messages…'
            : this.notice ||
                (this.savedStats?.messages
                  ? 'No matching saved messages. Try another word.'
                  : 'No saved messages yet. Messages Reddit loads will become searchable here.')
        )
      );
    else if (!this.hits.length)
      this.results.append(
        node(
          'div',
          'empty',
          this.loading
            ? this.kind === 'list'
              ? 'Loading your conversations…'
              : 'Searching your history in the background…'
            : this.kind === 'list'
              ? 'No matching usernames. Try a shorter name.'
              : !query && !bounds.active
                ? 'No recent messages are available yet.'
                : `No messages match ${query ? '“' + query + '”' : 'these dates'}. Try removing a filter.`
        )
      );
    if (this.isGlobal && this.savedHasMore) {
      const more = node(
        'button',
        'load saved-more',
        this.savedLoading ? 'Loading…' : `Load more (${this.savedHits.length} of ${this.savedTotal})`
      );
      more.disabled = this.savedLoading;
      more.addEventListener('click', () => this.querySaved(true));
      this.results.append(more);
    }
    if (!virtual && this.hits.length > this.renderLimit)
      this.results.append(
        node('div', 'hint', `Showing ${this.renderLimit} of ${this.hits.length}. Scroll for more.`)
      );
  }
};
