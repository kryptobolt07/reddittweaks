# Active Plans Index

Plans in `docs/plans/active/` track multi-step work (3+ coordinated tasks or architectural changes). Completed or superseded plans are archived in `docs/plans/archive/`.

Create new plans from `docs/templates/plan.md`. Every commit completing plan items must flip `- [ ]` → `- [x]` and update `Progress: X / Y` (`npm run check` validates exact parity).

| Plan | Status | Progress | Summary |
|---|---|---|---|
| [performance-audit-plan-2026-12-03.md](active/performance-audit-plan-2026-12-03.md) | `in-progress` | `42 / 72` | Extension-wide performance, memory, layout & SW IPC audit, re-verified against `src/` on 2026-12-08; 29 open/partial items plus the live re-benchmark (`P72`) |
| [chat-ux-audit-plan-2026-12-03.md](active/chat-ux-audit-plan-2026-12-03.md) | `draft` | `4 / 39` | Chat behavioral, transitional, scrolling, message-jump, popover/focus & multi-account lifecycle fixes, re-verified 2026-12-08 (4 CRITICAL open) plus the verification gate (`C39`) |
| [feed-retention-plan-2026-12-06.md](active/feed-retention-plan-2026-12-06.md) | `in-progress` | `4 / 8` | Invisible extension-layer feed retention cleanup; `dropCard`, queue cap, teardown and parked release landed (`6c68daf`); snapshot, gated D-09, auxiliary caps and verification remain |
| [test-modernisation-plan-2026-12-08.md](active/test-modernisation-plan-2026-12-08.md) | `in-progress` | `10 / 12` | Virtual time, long-pole file splits, unit/DOM/tooling layers and focused test scripts to cut the ~105 s suite and its load flakes |
