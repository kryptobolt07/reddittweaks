import type { CommunityKind, CommunityMeta } from '../subreddit-archive-types';
import type { SubredditArchive } from './controller';
import { compact, day, glyph, make } from './dom';
import { arcticLink } from './icons';

export const communityMetaMethods = {
  // ---- community metadata (shared by the feed header and both sidebars) -------------------------------------
  async loadMeta(this: SubredditArchive, name: string, onLoad: () => void) {
    if (this.metaName === name.toLowerCase()) {
      if (this.meta) onLoad();
      return;
    }
    this.metaName = name.toLowerCase();
    this.meta = null;
    const Q = globalThis.RTArchiveQuery as
      | (NonNullable<typeof RTArchiveQuery> & {
          subreddit?(name: string): Promise<{ subreddit?: CommunityMeta } | null>;
        })
      | undefined;
    if (!Q?.subreddit) return;
    try {
      const response = await Q.subreddit(name);
      if (this.metaName !== name.toLowerCase() || !response?.subreddit) return;
      this.meta = response.subreddit;
      onLoad();
    } catch {
      /* banned communities often have no metadata */
    }
  },

  avatar(this: SubredditArchive, size: number) {
    const icon = globalThis.RTPostModel?.avatarUrl?.(this.meta?.icon || '');
    if (icon) {
      const image = make('img', 'rt-sra-icon');
      image.src = icon;
      image.alt = '';
      image.width = image.height = size;
      image.referrerPolicy = 'no-referrer';
      image.decoding = 'async';
      image.addEventListener('error', () => image.replaceWith(this.placeholderAvatar(size)), {
        once: true
      });
      return image;
    }
    return this.placeholderAvatar(size);
  },

  placeholderAvatar(this: SubredditArchive, size: number) {
    const svg = globalThis.RTFeedFilters?.svgIcon?.('community-fill', size);
    if (svg) {
      svg.classList.add('rt-sra-glyph');
      return svg;
    }
    return make('span', 'rt-sra-glyph');
  },

  // Reddit's community card: title, description, created date, state, members, then one archive note.
  communityPanel(this: SubredditArchive, name: string, kind: CommunityKind, { note = true } = {}) {
    const meta = this.meta,
      panel = make('div', 'rt-sra-about');
    panel.dataset.rtUi = 'archive-community-info';
    panel.append(
      make(
        'h2',
        'rt-sra-about-title',
        meta?.title && meta.title.toLowerCase() !== name.toLowerCase() ? meta.title : 'r/' + name
      )
    );
    if (meta?.description) panel.append(make('p', 'rt-sra-about-text', meta.description));
    const facts = make('ul', 'rt-sra-facts');
    const fact = (icon: string, text: string) => {
      const li = make('li', 'rt-sra-fact'),
        art = glyph(icon);
      li.append(art, make('span', '', text));
      facts.append(li);
    };
    if (meta?.created) fact('calendar', 'Created ' + day(meta.created));
    fact(kind === 'private' ? 'hidden' : 'removed', kind === 'private' ? 'Private' : 'Banned');
    panel.append(facts);
    if (meta?.subscribers) {
      const stats = make('dl', 'rt-sra-stats'),
        item = make('div');
      item.append(make('dd', '', compact(meta.subscribers)), make('dt', '', 'Members'));
      stats.append(item);
      panel.append(stats);
    }
    if (!note) return panel;
    const text = make('p', 'rt-sra-about-note');
    text.append(
      document.createTextNode('Archived posts from '),
      arcticLink('Arctic Shift'),
      document.createTextNode('. Coverage may be partial.')
    );
    panel.append(text);
    return panel;
  }
};
