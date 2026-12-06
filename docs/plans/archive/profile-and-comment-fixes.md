# Profile and removed-comment fixes

- **Status:** `completed`
- **Progress:** 4 / 4 items complete
- **Branch:** `main`
- **Last Updated:** 2026-12-06
- **Related Specs:** `docs/specs/profile-tab-transition-spec.md`, `docs/specs/deleted-post-authors-spec.md`, `docs/specs/account-switcher-spec.md`

## Goal

Keep profile filters and navigation usable on desktop and phones. Show Reddit’s explicit removal notices immediately and keep Share available for comments with no archived text.

## Progress Sync

Complete the corresponding checkbox and progress count as work lands. Archive this plan after verification.

## Work

- [x] **A01** Fix and verify the profile Top time-range submenu on desktop and phone.
- [x] **A02** Show verified removal notices immediately and preserve Share without archive text or an empty recovery area.
- [x] **A03** Reduce work on native account menu opening, attach Removed after signed-in profile navigation, and cover stalled profile arrivals.
- [x] **A04** Run focused and full tests, rebuild and verify both browser packages, and record live verification limits.

## Verification

Signed-in Chrome on desktop and at 412 px confirmed Removed after View Profile and all six Top time ranges. Chrome also opened the native Share menu for the reported moderator removal. An offline Brave 158 fixture exercised the archive miss, delayed Share markup and a simulated blank profile. The account menu fixture confirmed that rebuilding the drawer constructs only the native avatar. This run did not establish a live drawer latency improvement, reproduce the intermittent blank page on Reddit, or exercise the signed-in Brave session.

All 2,956 tests passed. Both packages matched their unpacked folders and Firefox lint reported zero warnings, errors or notices.
