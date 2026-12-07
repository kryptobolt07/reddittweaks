/* Ambient declarations for the archive and raffle globals: RTArchiveQuery and RTArchiveView (src/posts/archive-query.ts,
   archive-view.ts), RTRaffleModel (raffle-model.ts), RTRaffle (raffle-ui.ts) and RTRafflerBroker (raffler-broker.ts). */

type RTArchiveSearchPage = import('../src/posts/archive-query').ArchiveSearchPage;
interface RTScrollWindow {
  track(
    node: HTMLElement,
    key: string,
    build: () => HTMLElement,
    options?: { release?: (node: HTMLElement) => void; keep?: () => boolean }
  ): void;
  observe?(node: Element): void;
  unobserve?(node: Element): void;
  forget(node: Element): void;
  clear(): void;
}

declare var RTArchiveQuery: Readonly<import('../src/posts/archive-query').ArchiveQueryApi> | undefined;
declare var RTArchiveView: Readonly<import('../src/posts/archive-view').ArchiveViewApi> | undefined;
declare var RTRaffleModel: Readonly<import('../src/posts/raffle-model').RaffleModelApi> | undefined;
declare var RTRafflerBroker: Readonly<import('../src/posts/raffler-broker').RafflerBrokerApi> | undefined;
declare var RTRaffle: Readonly<import('../src/posts/raffle-ui-types').RaffleExports> | undefined;
