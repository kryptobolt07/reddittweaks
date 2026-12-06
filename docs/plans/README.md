# Active Plans Index

Plans in `docs/plans/active/` track multi-step work (3+ coordinated tasks or architectural changes). Completed or superseded plans are archived in `docs/plans/archive/`.

Create new plans from `docs/templates/plan.md`. Every commit completing plan items must flip `- [ ]` → `- [x]` and update `Progress: X / Y` (`npm run check` validates exact parity).

| Plan | Status | Progress | Summary |
|---|---|---|---|
| [repo-overhaul-and-agent-workflow-plan.md](active/repo-overhaul-and-agent-workflow-plan.md) | `in-progress` | `15 / 23` | Repo organization, agent-agnostic workflow, automated drift checks, Biome formatting, test harness & modularization |
| [performance-audit-plan-2026-12-03.md](active/performance-audit-plan-2026-12-03.md) | `in-progress` | `40 / 71` | Extension-wide performance, memory, layout & SW IPC audit (Passes 1 & 2 landed in `0.72.0`; remaining items open) |
| [chat-ux-audit-plan-2026-12-03.md](active/chat-ux-audit-plan-2026-12-03.md) | `draft` | `0 / 38` | Chat behavioral, transitional, scrolling, message-jump, popover/focus & multi-account lifecycle fixes |
| [shreddit-endpoint-fallback-plan-2026-12-03.md](active/shreddit-endpoint-fallback-plan-2026-12-03.md) | `in-progress` | `1 / 11` | First-party `/svc/shreddit/*` & GraphQL fallbacks replacing remaining legacy `.json` / `/api/*` callers |
| [feed-retention-plan-2026-12-06.md](active/feed-retention-plan-2026-12-06.md) | `draft` | `0 / 7` | Invisible extension-layer feed memory retention cleanup (measurement harness, `dropCard`, bounded queues & teardown) |
