# Project-X requirements

Before implementing or changing the runtime, read `docs/CONVERSION_PLAN.md` for
the current checkpoint, then `docs/ARCHITECTURE.md` and `docs/GAME_MODULES.md` for
the governing boundaries. For module work, also read that module's plan, detailed
backlog, provenance and relevant recovery evidence before acting.

The user's requirements apply throughout development:

- The finished source must be properly structured, component-based, robust, readable, maintainable, and suitable for future expansion.
- Write comments in plain language. Explain why decisions and legacy behavior matter, and state units, invariants, and contracts where the code leaves them unclear. Keep internal jargon and checkpoint codes out of comments.
- Keep maintained design docs focused on rule specifications and current decisions. Update them when behavior changes and use git for change history. Update `docs/CONVERSION_PLAN.md` when the active checkpoint or next task changes, and link to module-owned acceptance criteria and provenance.
- Exploratory recovery work may remain loosely organized. That is not the standard for production code; do not promote an exploratory script into the runtime without restructuring and review.
- Keep the simulation independent of PixiJS and browser APIs. Use explicit state ownership, typed interfaces, and composition rather than shared globals or deep inheritance.
- Keep the shared engine independent of concrete games. Follow `docs/GAME_MODULES.md`: game-specific mechanics, balance, starts, names, maps, quests, descriptions, assets, recovery tools and documentation belong in separate game modules. Keep game names and module-specific commands out of shared engine files; verify shared features with independent example content and build only the selected module into each distribution.
- Move code into the shared engine only when two games need it. Keep single-game behavior in its module and add structure as concrete features need it.
- Apply DRY: give each rule, schema and invariant one authoritative implementation. Encapsulate data behind read-only views and explicit validated operations; do not expose unrestricted state mutation.
- Give each feature one operation and one selector unless a second caller exists. Keep callers on the authoritative implementation and remove pass-through layers.
- Use Zod at trust boundaries for saves, content files, and module inputs. Infer TypeScript types from those schemas. Use plain TypeScript types for internal data, including UI view projections.
- Use narrowly scoped Zustand stores, selectors, and encapsulated actions. Prefer React for menus, forms, and panels.
- Prefer early returns and guard clauses. Prefer separate `if` statements over `else if` chains or deeply nested conditionals; preserve mutually exclusive behavior with terminating guards where needed.
- Prefer array methods such as `map`, `filter`, `find`, `some`, and `every` over `for`/`while` loops. Use loops when sequential parsing or measured performance makes them clearer or necessary, and document non-obvious reasons.
- Preserve original files and extracted evidence. Keep generated legacy source separate from maintained code; annotate provenance in sidecar documentation instead of rewriting extracted originals.
- Validate external content and saves at boundaries. Test meaningful behavior, failure paths, and architectural boundaries as they are implemented.

## Code layout

- Group each gameplay feature in `src/features/<feature>/`. Use `<feature>-state.ts` for saved-state Zod schemas and inferred types, `<feature>.ts` and other plain `.ts` files for pure headless operations, and `<feature>-rules.ts` for the policy contract injected by a game module.
- Use `<feature>-view.ts` for the selector and plain TypeScript view type, `*-intent.ts` to bind UI callbacks to store actions, and `*.tsx` for React components.
- Keep the shared world core in `src/simulation/`, including world state and schemas, entity components, tick ordering, geometry, and commands.
- In game modules, group feature rules, data, panels, and read models in `features/<feature>/`. Keep the entry, gameplay, and terminal screens, HUD, viewport, and shared hooks in `shell/`. Use `world/` for geometry and world facts shared by several features. Keep local extraction tooling in `recovery/`. At the root, keep only the rules composition, client entry files, and JSON files read by tooling. Small modules may stay flat.
- Write scratch scripts, logs and captured command output under `tmp/`, which is ignored. Never leave them at the project root or in source folders, and delete them when the task is done.
- Keep engine tests in `tests/`, module tests in `modules/*/tests/`, and component tests beside the components they test. Tests are published; a test that compares maintained content with local-only recovery evidence must skip when that evidence is absent, using `tests/fixtures/local-evidence.ts`.
