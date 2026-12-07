import type { ArchiveItem, ArchiveThreadState } from '../subreddit-archive-types';
import { MAX_DEPTH, REPLY_BATCH, TOP_BATCH } from './constants';
import type { SubredditArchive } from './controller';
import { make } from './dom';
import { addCircle } from './icons';
import { release } from './notice';

export const commentTreeMethods = {
  placeComments(
    this: SubredditArchive,
    state: ArchiveThreadState,
    items: Map<string, RTNormalizedComment>,
    nodes: Map<string, HTMLElement>,
    root: HTMLElement
  ) {
    state.shownTop ??= TOP_BATCH;
    state.shownReplies ||= new Map();
    state.moreEls ||= new Map();
    state.childOrder ||= new Map();
    let changed = false;
    const depthOf = new Map(),
      parentOf = new Map();
    for (const item of state.items) {
      let ancestor = item.parentId,
        cycle = false;
      const visited = new Set([item.fullname]);
      while (items.has(ancestor)) {
        if (visited.has(ancestor)) {
          cycle = true;
          break;
        }
        visited.add(ancestor);
        ancestor = items.get(ancestor)!.parentId;
      }
      depthOf.set(item.fullname, cycle ? 0 : visited.size - 1);
      parentOf.set(item.fullname, !cycle && items.has(item.parentId) ? item.parentId : 'root');
    }
    // Pages arrive newest first, so a reply often comes before the comment it answers. Until the archive has no more
    // pages (or stops), such a reply waits for its parent instead of showing as a top-level comment.
    const waiting = state.hasMore && !state.error && !state.stalled;
    const kids = new Map<string, RTNormalizedComment[]>();
    for (const item of state.items) {
      const key = parentOf.get(item.fullname);
      if (
        waiting &&
        key === 'root' &&
        /^t1_/.test(item.parentId || '') &&
        item.fullname !== 't1_' + state.route.focusId
      )
        continue;
      if (!kids.has(key)) kids.set(key, []);
      kids.get(key)!.push(item);
    }
    const sort = state.commentSort || 'best',
      best =
        sort === 'new'
          ? (a: RTNormalizedComment, b: RTNormalizedComment) => b.created - a.created
          : sort === 'old'
            ? (a: RTNormalizedComment, b: RTNormalizedComment) => a.created - b.created
            : (a: ArchiveItem, b: ArchiveItem) => (b.score || 0) - (a.score || 0) || a.created - b.created;
    // Rank each incoming batch, then append it. Late archive pages must not reshuffle comments already being read.
    for (const [key, list] of kids) {
      const order = state.childOrder.get(key) || [],
        known = new Set(order);
      for (const item of [...list].sort(best))
        if (!known.has(item.fullname)) {
          known.add(item.fullname);
          order.push(item.fullname);
        }
      state.childOrder.set(key, order);
      const ranks = new Map(order.map((id, index) => [id, index]));
      list.sort((a, b) => ranks.get(a.fullname)! - ranks.get(b.fullname)!);
    }
    const forced = new Set();
    let focus: string | null | undefined = state.route.focusId ? 't1_' + state.route.focusId : null;
    while (focus && items.has(focus) && !forced.has(focus)) {
      forced.add(focus);
      focus = parentOf.get(focus);
    }
    const replyLimit = (depth: number) => (depth === 1 ? 3 : depth <= 3 ? 2 : 1);
    const more = (parentKey: string, count: number, link: boolean) => {
      let el = state.moreEls!.get(parentKey);
      const label = count + ' more ' + (count === 1 ? 'reply' : 'replies');
      if (!el || el.tagName !== (link ? 'A' : 'BUTTON')) {
        el = make(
          link ? 'a' : 'button',
          'rt-sra-more-replies text-tone-2 text-12 no-underline hover:underline px-xs py-xs flex items-center'
        );
        el.dataset.rtUi = 'archive-more-replies';
        const icon = make('span', 'me-xs flex items-center rt-sra-more-icon');
        icon.append(addCircle());
        el.append(icon, make('span', ''));
        if (link) {
          const id = parentKey.replace(/^t1_/, '');
          (el as HTMLAnchorElement).href =
            '/r/' + encodeURIComponent(this.name) + '/comments/' + state.route.postId + '/_/' + id + '/';
        } else {
          (el as HTMLButtonElement).type = 'button';
          el.addEventListener('click', (event) => {
            event.preventDefault();
            event.stopPropagation();
            if ((el as HTMLButtonElement).disabled || this.threadState !== state) return;
            (el as HTMLButtonElement).disabled = true;
            el!.setAttribute('aria-busy', 'true');
            const icon = el!.querySelector('.rt-sra-more-icon');
            icon!.replaceChildren(this.spinner());
            requestAnimationFrame(() => {
              if (this.threadState !== state) return;
              state.shownReplies!.set(
                parentKey,
                (state.shownReplies!.get(parentKey) ?? replyLimit((depthOf.get(parentKey) ?? -1) + 1)) +
                  REPLY_BATCH
              );
              (el as HTMLButtonElement).disabled = false;
              el!.removeAttribute('aria-busy');
              this.renderThread();
            });
          });
        }
        state.moreEls!.set(parentKey, el);
      }
      el.dataset.rtArchiveParent = parentKey;
      el.lastChild!.textContent = label;
      el.setAttribute('aria-label', label);
      if (!link) {
        const icon = el.querySelector('.rt-sra-more-icon');
        if (!(el as HTMLButtonElement).disabled && !icon!.querySelector('[icon-name="add-circle"]'))
          icon!.replaceChildren(addCircle());
      }
      return el;
    };
    let hiddenTop = 0;
    const placed = new Set(),
      morePlaced = new Set();
    const place = (parentKey: string, container: HTMLElement, depth: number): void => {
      const list = kids.get(parentKey) || [],
        isRoot = parentKey === 'root';
      let limit = isRoot
        ? state.shownTop
        : depth > MAX_DEPTH
          ? 0
          : (state.shownReplies!.get(parentKey) ?? replyLimit(depth));
      const shown = list.filter((item, index) => index < limit! || forced.has(item.fullname)),
        hidden = list.length - shown.length;
      // Reddit's permalink view puts the focused comment's thread first at every level.
      const lead = shown.findIndex((item) => forced.has(item.fullname));
      if (lead > 0) shown.unshift(...shown.splice(lead, 1));
      const desired = shown.map((item) => {
        const id = item.fullname;
        placed.add(id);
        let node = nodes.get(id);
        if (!node) {
          node = this.threadComment(item);
          nodes.set(id, node);
          state.commentWindow?.track(
            node,
            id,
            (gap) => {
              const restored = this.threadComment(item);
              restored.setAttribute('depth', gap.getAttribute('depth') || '0');
              if (state.parkedCollapsed!.delete(id)) restored.setAttribute('collapsed', '');
              state.placeArchiveReplies!(id, restored, Number(restored.getAttribute('depth')) + 1);
              return restored;
            },
            {
              keep: (branch) =>
                Boolean(
                  state.route.focusId &&
                    (branch.id === 't1_' + state.route.focusId ||
                      branch.querySelector('#t1_' + state.route.focusId))
                ),
              release: (branch) => {
                for (const comment of [
                  branch,
                  ...branch.querySelectorAll('shreddit-comment[data-rt-ui="archive-thread-comment"]')
                ]) {
                  if (comment.hasAttribute('collapsed')) state.parkedCollapsed!.add(comment.id);
                  if (comment !== branch && nodes.get(comment.id) === comment) {
                    state.commentWindow!.forget(comment);
                    nodes.delete(comment.id);
                  }
                }
                for (const gap of branch.querySelectorAll<HTMLElement>(
                  '[data-rt-archive-gap][data-fullname]'
                )) {
                  if (nodes.get(gap.dataset.fullname!) === gap) {
                    state.commentWindow!.forget(gap);
                    nodes.delete(gap.dataset.fullname!);
                  }
                }
                for (const control of branch.querySelectorAll<HTMLElement>('[data-rt-archive-parent]'))
                  state.moreEls!.delete(control.dataset.rtArchiveParent!);
              }
            }
          );
          if (state.parkedCollapsed!.delete(id)) node.setAttribute('collapsed', '');
        }
        return node;
      });
      if (hidden > 0) {
        if (isRoot) hiddenTop = hidden;
        else {
          morePlaced.add(parentKey);
          desired.push(more(parentKey, hidden, depth > MAX_DEPTH));
        }
      }
      for (const node of desired)
        if (!isRoot) {
          if (node.parentElement !== container || !node.getAttribute('slot')?.startsWith('children'))
            node.slot = 'children';
        } else if (node.dataset.rtUi === 'archive-thread-comment') node.removeAttribute('slot');
      const managed = ([...container.children] as HTMLElement[]).filter(
        (child) =>
          child.dataset?.rtUi === 'archive-thread-comment' || child.dataset?.rtUi === 'archive-more-replies'
      );
      const wanted = new Set(desired);
      for (const node of managed)
        if (!wanted.has(node)) {
          node.remove();
          changed = true;
        }
      let at: Element | null | undefined = ([...container.children] as HTMLElement[]).find(
        (child) =>
          child.dataset?.rtUi === 'archive-thread-comment' || child.dataset?.rtUi === 'archive-more-replies'
      );
      for (const node of desired) {
        if (node === at) {
          at = at.nextElementSibling;
          continue;
        }
        container.insertBefore(node, at || null);
        changed = true;
      }
      for (const item of shown) {
        const node = nodes.get(item.fullname);
        node!.setAttribute('depth', String(depth));
        if (!node!.hasAttribute('data-rt-archive-gap')) place(item.fullname, node!, depth + 1);
      }
    };
    state.placeArchiveReplies = place;
    place('root', root, 0);
    for (const [id, node] of nodes)
      if (!placed.has(id)) {
        state.commentWindow?.forget(node);
        nodes.delete(id);
      }
    for (const id of state.moreEls.keys()) if (!morePlaced.has(id)) state.moreEls.delete(id);
    state.hiddenTop = hiddenTop;
    return changed;
  }
};
