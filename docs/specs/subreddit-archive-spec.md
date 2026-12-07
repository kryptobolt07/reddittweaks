# Subreddit Archive

Updated: 2026-12-07

The archive can replace Reddit's unavailable-community feed or scoped search for a banned or private community. Archive coverage and ranking are partial. Live, quarantined, and unverified communities stay with Reddit.

The archive subscribes to the shared document observer on enabled community and scoped-search routes. Leaving those routes or disabling the feature releases the subscription and cancels pending avatar work.

`src/posts/discovery/subreddit-archive-post.ts` renders the archive feed cards. Crosspost cards show the normalized comment count, and embedded links use the normalized provider label when available.

## Community state for scoped search

- A native `guard-community-modal[subredditname]` for the current community decides immediately. The title supplies the banned or private status. A quarantine guard keeps the search native.
- With no matching guard, the search uses the existing page-world bridge. A signed-in page with CSRF can verify a live community through `SubredditByName` at `/svc/shreddit/graphql`. The response must identify the requested community. The bridge keeps CSRF in Reddit's page world.
- If the read provides no live proof, the bridge can read the canonical community page and return the title of its matching guard. Non-successful pages, unrelated guards, and unrecognized titles provide no archive proof. A 429 updates the bridge cooldown and stops the lookup. A server error on the metadata read also stops the lookup.
- Lookups are scoped to the account and active community search. The bridge drops a response if the account changes or the user leaves that community's search. Search re-renders share in-flight reads. The cache caps at 50 account-and-community entries. Definitive answers last ten minutes and unknown answers are retriable after ten seconds. Metadata is capped at 64 KB and community HTML at 2.5 MB.

## Verification

On December 6, signed-in Chromium received HTTP 200 and a matching live identity for a live community. For a banned community, the same operation returned no live identity and the canonical page returned HTTP 200 with the matching banned guard. Synthetic tests cover private and quarantine guards, account changes, rate limiting, and cached search transitions. The live probe exercised Reddit's native responses.

See the [archived startup validation](../archive/subreddit-archive-loading-validation.md) for the two-second feed handoff and historical fixture results.
