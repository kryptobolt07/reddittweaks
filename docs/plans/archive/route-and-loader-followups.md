# Route and loader follow-ups

- **Status:** `completed`
- **Progress:** 4 / 4 items complete
- **Branch:** `main`
- **Last Updated:** 2026-12-06
- **Related Specs:** `docs/specs/smooth-feeds-sitewide-spec.md`, `docs/specs/visual-search-spec.md`, `docs/archive/subreddit-archive-loading-validation.md`

## Goal

Apply the right Smooth Scrolling settings on same-document navigation and dismiss Reverse Image Search overlays with their source page. Keep feedback visible while a community archive starts and avoid whole-page Visual Search post passes during unrelated refreshes.

## Verification

- [x] **A01** Exercise route changes on desktop and touch, including the Reverse Image Search popup and sheet.
- [x] **A02** Exercise delayed, disabled, abandoned, and successfully mounted community archives.
- [x] **A03** Count Visual Search post scans on startup, refresh, and late native post arrival.
- [x] **A04** Run the full suite and verify Chromium and Firefox packages.

## Results

Local Brave 158 and Firefox 161 fixtures passed at desktop and phone widths. The phone-width Firefox fixture also passed with the Navigation API disabled. Each fixture measured one Visual Search startup post scan and no additional full post scans on the route refresh, verified Reverse Image Search dismissal and Smooth Scrolling area changes, and found the native notice visible at the first sample after the two-second archive deadline (2.145–2.156 seconds). Live Reddit and physical phones were outside these browser fixtures.

All 2,960 tests passed. Both unpacked packages matched their archives, and Firefox lint passed with zero errors, warnings or notices.
