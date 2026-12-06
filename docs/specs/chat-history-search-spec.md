# Chat History Search & Storage v2 Specification

Chat startup and mounted chat share the document child-list observer. Chat keeps its pre-paint discovery and observes hydrated chat shadow roots separately.

## Overview

Reddit's Matrix homeserver (`matrix.redditspace.com`) does not expose `/_matrix/client/v3/search` for chat messages. Finding matches in unfetched chat history therefore requires fetching uncovered history ranges at most once, persisting verified coverage spans, and executing all search queries locally.

This document specifies the per-account storage layout (`rcs-chat-v3:<owner>`, the v2 tables in one database per account), the O(batch) write path, the in-memory column search projection, verified coverage spans, v1 and shared-v2 migration, and search-driven backfill.

## One database per account

- Each Reddit account's index is its own IndexedDB database, `rcs-chat-v3:<owner>`. `Accounts` (`message-accounts.js`) picks the database for the account named in each call; a `Store` bound to an owner refuses any other account.
- `rcs-chat-accounts` lists them. Its `state` is the only thing that decides where an account is read: `copying` (still the shared database), `ready` (its own), `deleting`. It is written with strict durability.
- **Delete one account** (popup → Data → the account's **Delete**): `deleting` is recorded, any move of that account stops, its rows leave the shared and v1 databases, its database is deleted, then the record. A deletion cut short is finished before the account is read again. Recent searches and, through the directory, saved usernames, leases, cooldown and session state of that account go too. Other accounts are untouched. **Clear saved messages** does this for all accounts and any database the registry does not know.
- The popup's counts are kept per account (`rcs-message-stats-v2`). A row's name is the saved account's, else what chat recorded, else the account id. Its picture is the saved account's, else the one chat recorded, else an initial (also when it can't load).
- A chat tab left open after a delete can save newly received messages again, as before.
- Which rooms may be saved for an account at all: account-switcher-spec.md, **Chats across a switch**.

## Moving from the shared database (`rcs-chat-v2`, up to 0.68)

- Starts on update, on browser start and on the first chat call of a worker (1.5 s after it), one account at a time. Chat does not have to be opened.
- Until an account is `ready`, the shared database answers its reads and takes its writes. Every row write there marks its room in the same transaction, so the copy can never miss a change.
- `msgs` and `rels` are copied in 1,000-row batches; the position is saved with the rows, so a stopped worker continues there. Marked rooms are copied again. The last marked rooms, the small tables (`accounts`, `rooms`, `spans`, `people`), the row-count check and the switch happen under the account's write lock.
- The account's shared rows are removed only after the switch, once reads that started on them have finished; the shared database is deleted when it is empty. Ordinals do not change, so the search projection carries over.
- A failed copy (no space, counts differ) keeps the shared database in use and is tried again after 30 minutes, doubling to a day. Out of space or a mismatch also deletes the partial copy.
- **Going back to an older version** starts an empty shared index there. On the next update, accounts known only to it are moved; for the others their own database wins and the shared rows are removed. An unfinished move starts over, because older versions do not mark changes.

| # | Transition | Result |
|---|---|---|
| M1 | Update from 0.60–0.68 | Every account moves in the background; search answers throughout |
| M2 | Update from 0.59 or earlier | v1 is migrated straight into each account's database; an account's v1 rows go once it is verified |
| M3 | Worker stopped at any point | Next worker continues; nothing lost or duplicated |
| M4 | Message, edit or deletion during the move | Saved, and present after the switch |
| M5 | Account deleted during its move | The delete wins; other accounts keep moving |
| M6 | Clear everything during a move | No index database is left; a message arriving meanwhile is saved after the clear |
| M7 | Copy fails | Shared database stays in use; retried later |
| M8 | Older version, then update again | As described above; nothing is left where Delete cannot reach it |

## Storage layout

Every record is scoped by integer account ordinal `a` (and per-account room ordinal `n`) so long Matrix IDs are not duplicated across every key and index entry.

| Store | keyPath | Indexes | Purpose |
|---|---|---|---|
| `accounts` | `owner` | `a` (unique) | Account ordinal, `nextRoom`, import markers, resumable migration cursor, delta-maintained stats (`messages`, `rooms`, `completeRooms`, `bytes`, `unknownEvents`) and `mediaTypeCounts`. |
| `rooms` | `[a, n]` | `id` `[a, roomId]` (unique) | Room ordinal map, `latest` preview pointer, `headSeen`, thread roots, `inaccessible` (403/404), `legacyComplete` (from v1), `unknownCount`, and derived `coverage`. |
| `msgs` | `[a, n, e]` | `time` `[a, t]`, `order` `[a, n, p, s]` | One record per visible message with display body `b` after latest valid edit, media bitmask `f`, MIME/preview/dimensions, thread root `th`, and applied edit pointer `eb`/`et`. Original fields are kept in `orig` only when edited so redacting all edits restores the original. |
| `rels` | `[a, n, e]` | `target` `[a, n, target]` | Edits (`k: 'edit'`) and permanent redaction tombstones (`k: 'redact'`). Supports out-of-order arrival and edit-redaction fallback. Redacted tombstones never retain plaintext or media metadata. |
| `spans` | `[a, n, p, hi]` | — | Verified backward-pagination coverage spans `{a, n, p, hi, lo, tHi, tLo, bottom, at, src}`. Adjacent/overlapping spans (`lo <= other.hi + 1`) merge on write. |
| `people` | `[a, id]` | — | Per-person identity records with display-name history (`aliases`) for stable Matrix ID resolution under `from:`. |
| `meta` | `key` | — | Global schema counters (`nextAccount`). |

## Write Path & Correctness Guarantees

- **O(batch) writes:** Each ingest prefetches affected `people`, `rooms`, and (for existing rooms only) `msgs`/`rels` in parallel waves inside a single IndexedDB transaction. Brand-new rooms perform zero `msgs`/`rels` reads.
- **Order-independent reduction:** Any arrival permutation of originals, edits, forged edits, and redactions yields the exact same visible state, `summaries()`, and `stats()`.
- **No silent drops:** Unhandled non-state event types increment `room.unknownCount` and `accounts.stats.unknownEvents`. Any room with `unknownCount > 0` or `inaccessible` is never labelled complete.
- **Local echoes:** Temporary `~…` IDs are never persisted and are filtered on read if present.

## Search Engine & Query Plan

- `RCSCore.compilePlan()` compiles a parsed query once into guaranteed-superset prefilters (`requiredNeedles` sorted longest-first, unconditional `timeRange`, `requiredMediaMask`, `fromMode`, `anySenders`, `roomPruneSenders`) plus zero-allocation pre-folded evaluators matching `RCSCore.prepareQuery()`.
- On first query after worker wake, the worker builds a per-owner column projection (`Float64Array t`, `Uint32Array room`, `Uint32Array senderIdx`, `Uint8Array flags`, `folded[]`, `ids[]`) in 256-row primary-key `getAll` batches, sorted descending by `t` for O(log N) date-window binary search.
- Subsequent writes patch the projection in place. Only the returned page (≤500 records) is fetched by primary key from `msgs`. Persistent accounts with an estimate above 24 MiB (stored bytes plus 100 bytes per message for column and lookup overhead) scan storage in 256-row batches. A write that crosses the estimate releases the warm projection.
- The storage scan keeps room metadata, a cache of up to 1,024 senders between batches, and compact ranking keys through `offset + limit` (up to 1,000,500 keys at the API limit). It fetches full records for the requested page only. Deep pages can still use more ranking memory, and large histories trade repeated storage scans for lower worker memory. Certified counts can stop at the requested threshold.
- Single-room reads (`room()` and cold single-room `search()`) read only that room's `[a, n]` key range. The storage scan returns the same counts, media filters, coverage, ordering and pages as the projection. Synthetic differential coverage exercises date and sender aliases, media, relevance, ties, grouped pagination, and redaction across batches.

## Migration from `rcs-messages-v1`

- Any existing `rcs-messages-v1` database is migrated per owner into that account's database in resumable 500-event transactions tracked in `accounts.migration.cursor`.
- Until an owner finishes migration, reads fall back to v1 and new ingests dual-write to both v1 and v2.
- Rooms marked `coverage.complete === true` in v1 become `rooms.legacyComplete` (never reported complete until an overlapping head span verifies them).
- After migration completes, 20 fixed differential queries compare v1 vs v2 totals and IDs. No save can land between the two sides of a comparison. An account's v1 rows are deleted once it passes; `rcs-messages-v1` goes with the last one.
- A new account whose messages are still in v1 starts as `pending`, whichever write comes first. Earlier versions could mark it migrated when a message was saved before the first search, which hid its old messages; those leftovers are saved again.

## People Previews

- Directory traversals (`getRoomList` with `include: {timeline: true}`) populate `lastPreview` alongside `rooms.latest` in v2.
- A preview older than the chat's `lastSeq` or directory `timestamp` keeps Reddit's own preview style (no dimming or trailing `…`, at the user's request 2026-11-23) and triggers the same latest read below, so it updates in place.
- `from:` picker rows for people without a direct chat display their latest message from any shared group chat prefixed with the group name.
- A chat row on screen with no saved message, no directory preview, or only a stale one reads its newest events once per session (bridge method `latest`, `/rooms/{id}/events` with `dir=b, before=20`, a second page only when the first had no message, at most 12 rooms per batch). The read runs with interactive priority: with background priority it waited behind a running older-messages search, which holds the one background permit, and only appeared after the chat was opened. The events are saved through the normal cache path and the summaries reload. A room with no messages reads "No messages yet"; a failed read is tried again on a later render. Inaccessible rooms (403/404) are left blank.

## Searching older messages with no match yet

- While older messages are searched (or Reddit's local cache is read) and nothing has matched, the list shows **No matches yet** · "Searching older messages across your chats. Results appear as messages are found." Once that message has shown for a query, later batches rerun the saved search without swapping it for skeleton rows, so neither the skeleton nor its scrollbar flashes. A new query, scope, date range or filter shows skeletons first, as before.

## Persisted Coverage & Global Backfill

- In-room `history` and global `backfill` persist verified spans from `/rooms/{id}/events` backward pagination cursors (`seq = lo - 1`, `bottom: true` on empty page or `lo === 0`), reusing `coordinatedRead` / `retryRead` / `ctx.client.http.authedRequest` without touching Reddit's own IndexedDB or scrolling timelines.
- Global backfill orders incomplete main and thread scopes (including modmail) in a unified max-heap by frontier timestamp `F(r)` so matches and recent thread replies stream newest-first and the watermark `W = max F(r)` moves monotonically backward.
- **Certified-watermark early stop (`sort: newest`):** The sidebar shows matches in the selected order as soon as they are saved. Its progress label indicates that older history is still being checked. `Store.searchCount()` separately counts matches strictly above `W + 60s`. Once 20 are certified, the history scan can pause, including with zero history requests if enough are already cached. Scroll raises the target. Rare searches keep scanning within the request/time budget, and Oldest and Relevant disable the early stop. New matches can sort before an existing row, so the sidebar anchors the current result and its offset while updating.
- **Additional lossless optimizations:** `m.room.create` marks room bottom immediately without a trailing empty `seq=0` request; full `conversations()` directory scans seed backfill freshness (updated live by incoming Matrix events) to avoid repeating `/rooms`; intra-page and inter-page non-monotonic timestamps trigger a `dateOrderUnsafe` guard disabling premature stopping or over-certification.
- Default budget is 300 requests or 3 minutes per active search/filter run (resumable automatically by scrolling near the bottom of results), coordinated per account across tabs via `rcs-backfill-lease:<owner>`. Browsing unfiltered Messages with no search term or filter makes zero automatic requests and loads older batches (12 requests per batch) on demand as the user scrolls near the bottom.

## Global result paging and refresh (2026-12-05)

- Messages and the message section of All read up to 50 saved matches on a new query and 100 per subsequent scroll page. Result rows are still rendered only near the viewport. These sizes bound each sidebar read and do not cap search depth or change what history the worker examines.
- During a running history scan, commit notices coalesce for 250 ms while no results are shown. After matches appear, further updates use the normal 750 ms coalescing, deferring while interactive scrolling or another search is underway. Cold queries can extend the delay to 1.5 s based on the last local read's duration. Progress alone updates the status and existing loading footer without rebuilding result rows. History request size, date bounds, verified spans, and coordination remain independent of UI paging.
- In the synthetic Reddit fixture, a single match appeared while a second room request was still blocked. With over 1,400 saved matches, the sidebar loaded 50 and then 150 after scrolling, and mounted fewer than 15 message rows in that viewport. Live timing was not measured.
- Lossless `from:` room pruning (`excludeRoomIds`) skips resolved 1:1 direct rooms whose counterparty cannot match any required sender in `compilePlan().roomPruneSenders`, while always keeping all group rooms, modmail rooms, unresolved DMs, and uncached rooms.
- Backfill keeps running when chat is minimized and stops cleanly after the in-flight request when the search panel closes, the query clears, the account changes, or chat search is disabled.

## Filters by tab

- Sender (`from:`), attachment (`has:`) and date (`before:`, `after:`, date picker) filters describe messages. They apply in **Messages** and **All** only.
- On **People** they are not applied (names match with the operators left out: "alex has:image" lists Alex, and a bare operator lists every chat), not counted as active filters, not shown in the applied-filter rail, not offered as suggestions or in Search tips, and `from:` does not open the sender picker.
- The People rows inside **All** keep the earlier rule: a query with a message operator shows no people rows, so a bare `has:image` doesn't list every chat.
- Chat type, status and sort apply on every tab (sort choices follow the tab).

## Performance update (2026-12-03)

The worker keeps one warm account projection. Searches already using an evicted snapshot can finish. Coverage across the whole account reads IndexedDB spans in one range. A selected set of rooms still uses targeted reads.

## Performance update (2026-12-04)

Room snapshots group unknown sender lookups by 256-record batch and keep up to 1,024 identity entries warm per stream. Traffic grants have a separate queue and are durable across worker restarts. The worker caches the derived Data tab counts and writes bursts together. An interrupted pending update causes the next worker to rebuild the counts from saved messages.

## Resource handling (2026-12-04)

Native snapshot comparison uses weak references to event objects. Dropped native history can be collected, while a retained native event still participates in unchanged-timeline detection. The clear history baseline uses the same weak representation. The message-account registry keeps a warm projection only for the last account searched across the worker. An ongoing search can finish with its own projection. If it finishes after a search of another account starts, its projection is released once its callers finish. Durable search results and identity boundaries continue to come from the same per-account stores. The synthetic account test switches searches and checks both eviction and result preservation.

Closing the last search for a room releases messages that a committed room read can reconstruct. Native-only or differing records stay searchable. Reopening reloads saved messages, and a failed saved read lets the native history path re-verify coverage.

## Large room and global search result retention (2026-12-05)

Room search buffers at most 2,048 saved records or about 1 MiB, plus the incoming transport batch. Large rooms stream the current search from one committed room snapshot. The tab keeps match descriptors, dates and compact media counts plus native-only or differing records. It applies completed saved reads only to the authenticated account and active room. Scroll and keyboard navigation reuse the current snapshot. A new query reads the saved room again. Saved rows are never counted twice when Reddit also supplies them. Matching messages with very long highlighted spans can still require a longer excerpt.

Room and global search use the same excerpt rules for existing widths, including exact highlight ranges, ellipses and original length for height estimates. Longer saved bodies retain only the text around the displayed match. Hovering a shortened saved tooltip reads the full body by its account, room and message ID. Loaded matches keep compact records for keyboard movement, scroll position, sender suggestions and Back/Forward. The number of these compact records still follows the number of loaded results.

The worker proves scoped refreshes with a volatile journal of 64 mutations per account for up to eight accounts. Each proof lists at most 64 changed rooms. Given the same query and a valid revision, the sidebar keeps unaffected results, reads changed rooms up to the previous rank boundary, and fills any gap from the global search. It checks that all reads used the same revision. A worker restart, missing or expired journal history, change to the identity directory, inconsistent read, or explicit Refresh uses a full prefix read.
