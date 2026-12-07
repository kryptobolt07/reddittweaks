# Active Plans Index

Plans in `docs/plans/active/` track multi-step work (3+ coordinated tasks or architectural changes). Completed or superseded plans are archived in `docs/plans/archive/`.

Create new plans from `docs/templates/plan.md`. Every commit completing plan items must flip `- [ ]` → `- [x]` and update `Progress: X / Y` (`npm run check` validates exact parity).

| Plan | Status | Progress | Summary |
|---|---|---|---|
| [performance-audit-plan-2026-12-03.md](active/performance-audit-plan-2026-12-03.md) | `in-progress` | `40 / 71` | Extension-wide performance, memory, layout & SW IPC audit (Passes 1 & 2 landed in `0.72.0`; remaining items open) |
| [chat-ux-audit-plan-2026-12-03.md](active/chat-ux-audit-plan-2026-12-03.md) | `draft` | `0 / 38` | Chat behavioral, transitional, scrolling, message-jump, popover/focus & multi-account lifecycle fixes |
| [feed-retention-plan-2026-12-06.md](active/feed-retention-plan-2026-12-06.md) | `draft` | `0 / 7` | Invisible extension-layer feed memory retention cleanup (measurement harness, `dropCard`, bounded queues & teardown) |
| [module-splits-2026-12-08.md](active/module-splits-2026-12-08.md) | `in-progress` | `6 / 10` | Second-pass module splits for the 10 largest remaining logic files; agent encouraged to adjust boundaries or skip where coupling makes splitting net-negative |
| [repo-quality-2026-12-08.md](active/repo-quality-2026-12-08.md) | `draft` | `0 / 6` | Code health: consolidate duplicated utilities (`adoptCss`, `serial`), add feature-map completeness check, fixture-based CI smoke test, `globalThis` contract docs, and CSS-blob separation |
