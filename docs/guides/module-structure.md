# Module Structure

How source modules stay cohesive, and how to split one that has grown into several concerns. Written after O22 split five files of 3,700 to 15,100 lines; see [the archived overhaul plan](../plans/archive/repo-overhaul-and-agent-workflow-plan.md).

There is no line limit. A long module that does one thing is fine; a short one that mixes three is not. Judge by concerns, not length.

## Signs a module needs splitting

- **Several concerns.** Its parts change for unrelated reasons, such as rendering a card, paging an archive and handling Back restore.
- **Independent method clusters.** A class's methods fall into groups that call each other but rarely call methods in other groups.
- **A shared closure.** One function or IIFE holds `let` state that many unrelated helpers read and write.
- **Unrelated edits.** Fixes for one feature keep touching code that belongs to another.
- **Hard to test alone.** A feature cannot be tested without loading the whole module.

`npm run check` prints an advisory `module-growth` line. It lists the modules that gained the most top-level declarations on your branch and never fails. When your module tops that list, check that it still has one concern.

## Where new code goes

- **New features:** start a new module next to the code they extend, such as `src/feeds/live-filters/<concern>.ts`. Don't append a section to the largest nearby file.
- **New sources:** write them in TypeScript, as part of `tsconfig.strict.json`.
  - The `typescript-sources` health check fails on a new `.js` file under `src/`.
  - It also fails on a new `.ts` file that the strict project doesn't cover.
  - The JS files and loose TS files that already exist are on two allowlists in `scripts/check-repo-health.mjs`. Lists only shrink: take a file off when you convert it.
- **Strict code:** files in the strict project use no explicit `any`.
  - Describe real shapes in a `types.ts` next to the modules.
  - Use `!` or a precise type where the code already assumes a value is present.

## Split patterns

The O22 directories use these patterns: `src/posts/discovery/`, `src/posts/page-bridge/`, `src/media/video/`, `src/visual-search/controller/` and `src/feeds/live-filters/`.

| Situation | Pattern |
|---|---|
| A class with many methods | Keep the constructor and core methods in the class. Move each group of related methods into an object of method-shorthand functions in its own module. Attach the groups with `installMethods` from `src/core/install-methods.ts`, which defines them exactly as class syntax would. Type the class with interface merging, for example `interface Discovery extends ArchiveMethods {}`. |
| Closure variables read across modules | Pure constants and helpers become exports. Values read at runtime, and mutable shared `let`s, become properties of one typed shared object (`env`), which the entry assigns at the original point. |
| Startup code that runs in order | Put a group of statements in an exported `installX()` function. The entry calls these functions in the original order. |
| Module top level | Only imports, declarations and `installMethods`. Nothing reads the page, calls functions or starts timers when a module loads. The entry runs everything. |
| Entry file | It keeps the guard, the `env` assignments, the startup calls and the public globals. Keep it short: it wires modules together and holds no logic of its own. |

## Moving code without changing it

A split is a separate change from any fix. Move code verbatim first, then make fixes in their own commits.

- **`npm run check:split`** (`scripts/check-split-equivalence.mjs`) compares a file at a fixed revision with its split modules after stripping types. It requires every function, class member, variable and startup statement to survive token for token, with startup order kept across `installX()` calls. It also rejects module-load side effects and new runtime class fields. Add a config to `scripts/split-equivalence/` for each split. An intended difference goes in `allow` with a reason.
- **`npm run check:types-only -- <base>`** (`scripts/check-types-only.mjs`) checks that every changed `.ts` file compiles to the same JavaScript as at `<base>`. Use it when a change should only add types.
- **Tests:** they load the built bundles, so they stay unchanged across a split. Only a test that reads a source file's text gets its path updated.
