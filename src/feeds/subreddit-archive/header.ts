import type { SubredditArchive } from './controller';
import { glyph, make } from './dom';

export const headerMethods = {
  // Reddit's subreddit header: banner, overlapping avatar and r/name with the existing state glyph.
  renderHeader(this: SubredditArchive) {
    const header = this.headerEl,
      name = this.name;
    header!.replaceChildren();
    const banner = make('div', 'rt-sra-banner');
    banner.setAttribute('aria-hidden', 'true');
    const rawBanner = this.meta?.banner || this.meta?.mobileBanner || '';
    const bannerUrl =
      globalThis.RTPostModel?.avatarUrl?.(rawBanner) || globalThis.RTPostModel?.mediaUrl?.(rawBanner) || '';
    if (bannerUrl) {
      banner.classList.add('rt-sra-banner-has-image');
      const img = make('img', 'rt-sra-banner-img');
      img.src = bannerUrl;
      img.alt = '';
      img.decoding = 'async';
      img.referrerPolicy = 'no-referrer';
      img.addEventListener(
        'error',
        () => {
          img.remove();
          banner.classList.remove('rt-sra-banner-has-image');
        },
        { once: true }
      );
      banner.append(img);
    } else if (this.meta?.bannerColor || this.meta?.primaryColor) {
      banner.style.backgroundColor = (this.meta.bannerColor || this.meta.primaryColor)!;
    }
    const row = make(
      'section',
      'flex relative items-center xs:items-end justify-between px-md xs:-top-[2.25rem] xs:-mb-[2.25rem] mt-xs mb-2xs xs:mt-0 rt-sra-header-row'
    );
    const content = make(
        'div',
        'flex flex-1 items-end justify-between flex-col xs:flex-row rt-sra-header-content'
      ),
      identity = make(
        'div',
        'flex items-end justify-start xs:justify-center gap-xs w-100 xs:w-auto rt-sra-identity'
      );
    const avatar = make('div', 'xs:w-[88px] xs:h-[88px] w-2xl h-2xl text-48 shrink-0 rt-sra-avatar');
    avatar.append(this.avatar(88));
    const titleWrap = make('div', 'flex items-center gap-xs min-w-0'),
      title = make(
        'h1',
        'flex items-center font-bold text-18 xs:text-32 mb-0 text-neutral-content-strong rt-sra-name',
        'r/' + name
      );
    title.dataset.testid = 'subreddit-name';
    const state = make('span', 'rt-sra-state');
    state.dataset.testid = 'subreddit-archive-state';
    state.dataset.state = this.kind;
    state.append(glyph(this.kind === 'banned' ? 'removed' : 'hidden'));
    state.setAttribute('role', 'img');
    state.title =
      (this.kind === 'private' ? 'r/' + name + ' is private' : 'r/' + name + ' is banned') +
      '. Showing archived posts.';
    state.setAttribute('aria-label', state.title);
    const nameRow = make('div', 'flex items-center gap-xs min-w-0');
    nameRow.append(title, state);
    const line = make(
      'div',
      'rt-sra-header-line text-neutral-content-weak text-[12px]',
      (this.kind === 'private' ? 'Private' : 'Banned') + ' community · archived posts'
    );
    titleWrap.className = 'flex flex-col min-w-0 rt-sra-title';
    titleWrap.append(nameRow, line);
    identity.append(avatar, titleWrap);
    content.append(identity);
    row.append(content);
    header!.append(banner, row);
  }
};
