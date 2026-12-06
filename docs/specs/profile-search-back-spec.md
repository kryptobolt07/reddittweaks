# Profile search Back restoration (2026-11-17)

User flow: profile → Enter in scoped header search → result → browser Back. Existing address-scoped search parks already retain loaded rows, filters, cursors and scroll for 15 minutes (at most three); preserve this policy and the account/settings/opt-out guards. The gap is early rebuilt search DOM: Reddit's actual `search-error-message` can arrive before tabs, while restoration currently requires tabs/result units and the page observer waits 60 ms. Native empty/skeleton flashes before the park is restored.

Profile ownership and cache keys are derived in `src/posts/discovery-route.ts`. The MAIN-world bridge checks the query, profile, sort, range, and stream before following or accepting a cursor in `src/posts/search-cursor.ts`.

Tests before implementation: empty and typed queries, native search-error shell arriving before tabs, DOM-before-popstate and route-before-DOM ordering, synchronous/microtask restoration before the next paint, same feed/row identity with no repeated provider reads or initial loading skeleton, later native hydration reattaches that same view, native empty updates never flash over retained rows. Different query/filter/profile, expired parks and opt-out remain native/cold loads; a genuine cached empty result remains empty rather than inventing rows. Existing scroll and continuation state stay intact. Tests use Reddit's previously captured native empty/search contract with synthetic strings. No new API, persistent result cache, provider loop or UI replica.

T1 direct loads remain unchanged; T2/T3 result click/Back retain rows and scroll; T4 hydration moves existing view; T5 same-query route restoration is eager only for a valid retained park; T6 resumes interrupted cursors rather than restarting; T8 filter keys unchanged; T9 late native nodes are suppressed; T10 disabled/account-switched state discards parks and restores hidden native DOM; remaining lifecycle rows unchanged. Read-only Chrome relay attempt closed immediately, so no live timing claim; installed behavior awaits user reload/review. No constructed preview or account writes.

## Performance update (2026-12-03)

Account resets and feature opt-out clear parked search views and their saved click anchors. Search suppression still runs before native results can flash, and its feedback check skips extension-owned subtrees.

## Performance update (2026-12-04)

Clipped profile comment previews share one resize observer. Changed previews are measured together, then their fade indicators are updated.
