import type { SubredditArchive } from './controller';
import { make } from './dom';
import { unavailable } from './notice';

export const navigationMethods = {
  navigationClass(this: SubredditArchive) {
    const native = document.querySelector('flex-left-nav-container[expanded]'),
      grid = native?.closest('.grid-container');
    if (grid?.classList.contains('flex-nav-collapsed')) return 'flex-nav-collapsed';
    if (grid?.classList.contains('flex-nav-expanded')) return 'flex-nav-expanded';
    // Reddit's own flex-nav controller reads this non-sensitive preference cookie (0 collapsed, 1 expanded).
    const value = document.cookie
      .split(';')
      .map((part) => part.trim())
      .find((part) => part.startsWith('hui_flex_nav_expanded_state='))
      ?.split('=')[1];
    if (value === '0' || value === '1') return value === '0' ? 'flex-nav-collapsed' : 'flex-nav-expanded';
    return native?.getAttribute('expanded') === '0' ? 'flex-nav-collapsed' : 'flex-nav-expanded';
  },

  mountNavigation(this: SubredditArchive, layout: HTMLElement, name: string) {
    const kept = this.keptNavigation,
      keptController = this.keptNavigationController;
    this.keptNavigation = this.keptNavigationController = null;
    const reusable =
      ['ready', 'failed'].includes(kept?.dataset.state!) ||
      (kept?.dataset.state === 'loading' && Date.now() - Number(kept.dataset.loadingSince || 0) < 8000);
    if (reusable && kept!.dataset.subreddit?.toLowerCase() === String(name).toLowerCase()) {
      // A failed nav keeps showing its fallback while loadNavigation retries in place; success replaces the fallback.
      if (kept!.dataset.state === 'failed') kept!.dataset.state = 'idle';
      this.navigation = kept;
      this.navigationController = keptController || null;
      layout.append(kept!);
      return;
    }
    keptController?.abort();
    const target = (this.navigation = make('div', 'contents'));
    target.id = 'rt-nav-' + crypto.randomUUID();
    target.dataset.rtUi = 'community-navigation';
    target.dataset.state = 'idle';
    target.dataset.subreddit = name;
    const reserve = make('div', 'left-sidebar theme-rpl order-first hidden m:block');
    reserve.setAttribute('aria-hidden', 'true');
    const skeleton = globalThis.RTPostDiscovery?.navSkeleton?.();
    if (skeleton) reserve.append(skeleton);
    target.append(reserve);
    layout.append(target);
  },

  async loadNavigation(this: SubredditArchive) {
    const target = this.navigation;
    if (!target?.isConnected || ['loading', 'ready'].includes(target.dataset.state!)) return;
    this.navigationController?.abort();
    const controller = (this.navigationController = new AbortController());
    target.dataset.state = 'loading';
    target.dataset.loadingSince = String(Date.now());
    try {
      for (let attempt = 0; attempt < 20; attempt++) {
        const result = await this.reddit(
          {
            action: 'render-navigation',
            subreddit: target.dataset.subreddit,
            target: target.id,
            navigationLease: target.id
          },
          controller.signal
        );
        // Finished while detached (never remounted): mark it idle so a later mount renders a fresh nav.
        if (controller.signal.aborted || !target.isConnected) {
          if (!controller.signal.aborted) target.dataset.state = 'idle';
          return;
        }
        if (result?.deferred) {
          await new Promise((resolve) => setTimeout(resolve, Math.min(500, result.retryAfterMs || 250)));
          continue;
        }
        if (!result?.rendered) throw Error('Reddit navigation is unavailable.');
        target.dataset.state = 'ready';
        return;
      }
      throw Error('Reddit navigation is busy.');
    } catch {
      if (controller.signal.aborted || !target.isConnected) {
        if (!controller.signal.aborted) target.dataset.state = 'idle';
        return;
      }
    }
    if (controller.signal.aborted || !target.isConnected) return;
    target.dataset.state = 'failed';
    globalThis.RTPostDiscovery?.Discovery?.prototype.navigationFallback.call(
      this as unknown as InstanceType<NonNullable<typeof RTPostDiscovery>['Discovery']>,
      target
    );
    const retry = make('button', 'button button-small button-plain px-md', 'Retry navigation');
    retry.type = 'button';
    retry.addEventListener('click', () => {
      target.dataset.state = 'idle';
      this.loadNavigation();
    });
    target.querySelector('nav')?.append(retry);
  }
};
