import type { SubredditArchive } from './controller';
import { glyph, make } from './dom';

export const chipsMethods = {
  renderChips(this: SubredditArchive) {
    const f = globalThis.RTFeedFilters;
    if (!f) return;
    // Chips only for what the dropdown labels can't show at a glance (several types, custom ranges, flair, NSFW).
    f.renderChips(
      this.chipsEl!,
      { ...f.clone(this.filterState()), sort: null },
      { make, glyph, onChange: (next) => this.applyFilters({ ...next, sort: this.filterState().sort }) }
    );
    if (this.flairFilter || this.nsfwFilter) {
      const clearBtn = this.chipsEl!.querySelector(':scope>.rt-filter-clear');
      const addChip = (id: string, label: string, onRemove: () => void) => {
        const chip = f.pill
          ? f.pill({ id, label, icon: 'filter' }, { make, glyph, onRemove })
          : make('button', 'rt-filter-chip', label);
        chip.dataset.rtExtraChip = id;
        if (clearBtn) this.chipsEl!.insertBefore(chip, clearBtn);
        else this.chipsEl!.append(chip);
      };
      if (this.flairFilter)
        addChip('flair', 'Flair: ' + this.flairFilter, () => this.setExtraFilters({ flair: '' }));
      if (this.nsfwFilter)
        addChip('nsfw', this.nsfwFilter === 'only' ? 'NSFW only' : 'Hide NSFW', () =>
          this.setExtraFilters({ nsfw: '' })
        );
      this.chipsEl!.hidden = false;
    }
    this.placeChips();
  },

  // Applied-filter rail (docs/filter-pills-spec.md): in the row's free space, never between or before a control.
  // Computers: the control row, between the dropdowns and the right-aligned view switch. Phones: the Feed / About
  // row, between the tabs and Sort & filter (too narrow for pills there, so "+N" or the count on Sort & filter).
  placeChips(this: SubredditArchive) {
    const f = globalThis.RTFeedFilters,
      chips = this.chipsEl;
    if (!chips || !f) return;
    const phone = Boolean(
      this.mobileTabsEl?.isConnected && globalThis.matchMedia?.('(max-width: 639px)')?.matches
    );
    const right = this.mobileTabsEl?.querySelector(':scope>.rt-sra-phone-options');
    if (phone && right) {
      if (chips.nextElementSibling !== right) right.before(chips);
    } else if (this.viewBtn?.parentElement && chips.nextElementSibling !== this.viewBtn)
      this.viewBtn.before(chips);
    chips.dataset.rtRail = 'true';
    if (!this.chipsMedia && globalThis.matchMedia) {
      this.chipsMedia = globalThis.matchMedia('(max-width: 639px)');
      this.chipsMedia.addEventListener?.('change', (this.onChipsMedia = () => this.placeChips()));
    }
    f.fitRail?.(chips, { badgeFor: phone ? this.phoneOptionsBtn : null });
  },

  openDatePicker(this: SubredditArchive, anchorButton: HTMLElement | null = null) {
    const Picker = globalThis.RCSDatePicker,
      f = globalThis.RTFeedFilters;
    if (!Picker || !f) return;
    this.picker?.close(false);
    const from =
      anchorButton?.isConnected && anchorButton.getClientRects?.().length
        ? anchorButton
        : this.dateMenu!.button;
    const picker = (this.picker = Picker.hosted({
      label: 'Filter archived posts by date',
      anchor: () => from,
      onChange: (bounds) => {
        const next = f.clone(this.filterState());
        next.date = Picker.toRange(bounds);
        this.applyFilters(next);
      },
      onClose: () => {
        if (this.picker === picker) this.picker = null;
      }
    }));
    picker.applied = Picker.fromRange(this.filterState().date);
    picker.show();
  }
};
