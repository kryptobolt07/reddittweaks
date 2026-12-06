# <Plan Title>

- **Status:** `draft` | `in-progress` | `blocked` | `completed`
- **Progress:** `0 / 3` items complete
- **Branch:** `<branch-name>`
- **Last Updated:** `YYYY-MM-DD`
- **Related Specs:** `docs/specs/<feature>-spec.md`

---

## Goal

Concise statement (2–4 lines) of what this plan delivers and why it is needed.

## Non-Goals

- Explicitly list what is out of scope so work stays bounded.
- If follow-ups arise outside scope, log them in `docs/TODO.md` instead of expanding this plan.

---

## Progress Sync Rule

- Every commit that finishes a plan item **must** flip `- [ ]` → `- [x]` and update `Progress: X / Y` in the same commit (`npm run check` enforces exact parity between `Progress: X / Y` and the checkboxes below).
- Keep stable IDs (`A01`, `A02`, …) so commits, PRs, and specs can cite them unambiguously.
- When `X == Y`, update `Status` to `completed`, move this file from `docs/plans/active/` to `docs/plans/archive/`, and remove its row from `docs/plans/README.md`.

---

## Phase 1 — <Phase Name>

- [ ] **A01** Short imperative task description.
  - *Files:* `extension/<file>.js`, `tests/<file>.test.cjs`, `docs/specs/<feature>-spec.md`
  - *Verify:* Exact command or observable proof (e.g., `node --test tests/<file>.test.cjs`).
- [ ] **A02** Next task description.
  - *Files:* `...`
  - *Verify:* `...`

## Phase 2 — <Phase Name>

- [ ] **A03** Final integration / verification task.
  - *Files:* `...`
  - *Verify:* `npm run check && npm run test:quiet && npm run verify:package && npm run verify:firefox`

---

## Open Decisions / Risks

- List unresolved product/architecture questions or known constraints here.
