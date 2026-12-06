# Route and loader follow-ups

- **Status:** `in-progress`
- **Progress:** 3 / 4 items complete
- **Branch:** `main`
- **Last Updated:** 2026-12-06
- **Related Specs:** `docs/smooth-feeds-sitewide-spec.md`, `docs/visual-search-spec.md`, `docs/subreddit-archive-loading-validation.md`

## Goal

Apply the right Smooth Scrolling settings on same-document navigation and dismiss Reverse Image Search overlays with their source page. Keep feedback visible while a community archive starts and avoid whole-page Visual Search post passes during unrelated refreshes.

## Verification

- [x] **A01** Exercise route changes on desktop and touch, including the Reverse Image Search popup and sheet.
- [x] **A02** Exercise delayed, disabled, abandoned, and successfully mounted community archives.
- [x] **A03** Count Visual Search post scans on startup, refresh, and late native post arrival.
- [ ] **A04** Run the full suite and verify Chromium and Firefox packages.
