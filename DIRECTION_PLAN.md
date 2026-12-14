# Project-X direction plan

**Goal:** turn Project-X from a single-game port with a speculative engine into a
readable, fast prototype base for two games: the BM1 port and a 2.5D top-down
(Starcom-style) Freelancer-like game. Mechanics validated here are later ported
to Godot/Unity.

**Platform decisions (user, 2026-12-10):**
- The new game's TypeScript version is a prototype. Its mechanics are proven
  here and the game is rebuilt in Godot/Unity later, so the shared core only
  has to serve the prototype phase.
- BM1 stays on this web engine permanently. Its world model never has to become
  general.
- Any refactor that moves BM1 simulation code must reproduce the world state and
  save JSON exactly at every checkpoint of replays recorded before the move.
  Intended fidelity fixes land separately. The replays that guarded the engine
  simplification can be restored from commit `d8eae20`.

**Principle:** change gradually. BM1 works. Every step must leave both modules
building and passing tests. Steps 1–3 are fixed. Steps 4–6 depend on what step 3
shows.

## Keep as is

- Simulation independent of rendering and the browser
- Planar simulation with module-selected renderers (Pixi for BM1, Three.js angled view)
- Strict validation of saves and content
- Deterministic random streams
- Boundary enforcement (`tools/verify-runtime-boundaries.cjs`), adapted in step 1

## 1. Reorganize code by feature (first)

**Problem:** files are already small (`src/` averages ~103 lines; 40% are under
50). Readability suffers because each feature is spread by layer. Cargo trade
touches ~20 files across `app/`, `simulation/contracts`, `simulation/features`,
`simulation/model` and `ui/`. Reorganize so one folder explains one feature.

**1a. Set the rules before moving code.**

- Add the conventions to `AGENTS.md` (otherwise agents regrow the old structure):
  - Feature folders.
  - Zod only at trust boundaries (saves, content, module inputs); plain TS types internally.
  - No pass-through layers without a second caller.
  - Nothing moves into the engine until two games need it.
  - Plain-language comments that explain *why*.
  - Docs limited to rule specs and current decisions.
- Change the boundary checker from folder-based to role-based rules. Rule and
  state files must not import `*.tsx`, `*-view.ts`, React, Pixi, Three.js or the
  store.

**1b. Pilot on trade.** Target layout:

```
src/features/trade/
  trade-state.ts    # schemas/types: cargo, offers
  trade.ts          # quote and commit rules
  trade-view.ts     # selector + plain view type
  trade-panel.tsx   # React panel
  trade.test.ts
```

While moving, also:
- merge pass-through layers (`features/trade.ts` → `model/purchase-quote.ts`);
- replace the view Zod schema with a plain type;
- use a single shared stale-session guard in place of `app/*-intent.ts`.

**Status (2026-12-01):** 1a, 1b and step 2 are done. Missions and travel were also
migrated. BM1 has moved its rules, panels, and shared world data into feature,
shell, and world folders. Remaining engine features move as work touches them.
The big-file splits wait until the prototype shows which parts it reuses.

**1c. Migrate the remaining features one at a time**, prioritizing the next
feature being worked on. Split only the files that mix several jobs:
`modules/bm1/shell/gameplay-presentation.tsx` (973 lines), `src/app/app.tsx` (918),
`src/rendering/pixi/pixi-game-view.ts` (663),
`modules/bm1/features/contact/ui/contact-presentation.tsx` (594).

**Rules for every migration:**
- Commit `git mv` moves separately from code changes.
- Use one short-lived branch per feature, merged quickly to avoid conflicts with ongoing BM1 work.
- Behavior stays unchanged, and existing tests pass unmodified apart from import paths.

**Done when:** the trade pilot is merged and reviewed as more readable than
before, and every later feature folder follows the same layout.

## 2. Repo cleanup (~½ day, can run alongside step 1)

- Delete the 44 root `*.log` files and gitignore `*.log`.
- Archive checkpoint-named one-off scripts in `modules/bm1/tools` (`browser-c2d-*`, `create-c2f-*`, etc.). Keep recovery tools and smoke tests that still run.
- Cut `docs/CONVERSION_PLAN.md` to current state and next task. Move dated reviews and fix logs to the archive.

**Done when:** the root has no logs, every remaining tool runs, and the plan fits on one screen.

## 3. Second-game vertical slice (done; moved out)

**Why the current engine does not fit:** the engine's core is BM1's visit world.
A system has one planet at the local origin with stations placed around it and
six-slot offers, the world is rebuilt on each arrival, and travel is a jump
picked on a map. About 90 engine files depend on `WorldState`, and `main.tsx`
always builds the shared app and store around `GameRules` and the BM1-shaped
content schema. A Freelancer-like game needs large systems with many bodies,
in-system warp rails and travel between systems. Stretching the visit world to cover both would send
every BM1 code path through general code that has to recreate Flash quirks, so
the new game gets its own world model instead.

**Decisions (user, 2026-12-10):**
- The new game is a new module beside `modules/demo`. The demo stays the
  independent check of the shared visit-world contracts.
- It renders in a Three.js angled 2.5D view over a planar simulation.
- The engine changes through a small seam first (3a). A full shared session
  contract and save wrapper wait until both games actually need the same thing.

**Outcome.** A small engine seam came first (done 2026-12-10): `src/main.tsx`
is a thin host that imports the selected module's `app.tsx` through the
`selected-game-app` alias and calls its `mountGame` (`src/app/module-app.ts`).
BM1 and the demo call `mountVisitWorldApp` (`src/app/visit-world-app.tsx`). The
build and module runner require `app.tsx`, `public/game/module.json` and
`renderer-policy.json`.

The slice, Cosmos Outbound, then built two systems with warp rails, docking,
one commodity and save/reload. It was merged in PR #8. On 2026-12-12 the user
moved it to its own standalone repository, with the few engine utilities it used
copied in, because the two games shared little engine code. Project-X no longer
contains it.

What the slice showed:
- Reused unchanged: the fixed-step loop and browser simulation lifecycle, the
  frame scheduler, UI input ownership, the Three.js camera helper, GPU resource
  ownership and self-contained GLB validation.
- Moved into the engine: nothing new. The IndexedDB save slot now takes a module
  id instead of the visit world's module object; its storage location is
  unchanged, so BM1 and demo saves still load. A shared `module.json` header is
  not needed, because the slot only needs the id.
- Stayed BM1 and visit-world only: `WorldState`, the app store and `App`,
  `GameRules`, the visit-world content schema, the Pixi renderer and the save
  panel. The new module defines its own world, store, Zod content and save
  schemas, and React shell.
- Not used yet: seeded random and session seed (the slice has no randomness),
  and the engine's world invariant checks (the module freezes its published
  game in development builds instead).
- The engine camera helper places the eye close to the target, which suits small
  scenes. The slice moves the eye back for views hundreds of kilometres wide; if
  a second caller needs that, the distance becomes a camera option.

Steps 4 and 6 below were written while the new game lived in this repository.
Review them with the user before acting on them.

## 4. Reshape engine contracts (driven by step 3)

- Rename per-frame identifiers to per-tick in the shared core (25 engine files use `PerFrame` names today). The tick rate is already set per module (`framesPerSecond` in `src/content/schemas/game-module.ts`).
- The new game authors content in per-second values and converts at content load. BM1 keeps its Flash values.
- Move hooks that only BM1 uses from the engine into the BM1 module.
- Done: removed `GAME_RULES_API_VERSION`. With every user in the same repo, the compiler is the compatibility check.
- Done: objects are frozen in development and test builds only (`devFreeze`).

**Done when:** both modules build and pass tests, and the shared core carries no BM1-only semantics. The visit world that BM1 and the demo use may stay BM1-shaped, because BM1 stays on this engine.

## 5. Prepare the Godot/Unity port

- **Golden scenarios:** language-neutral JSON files holding seed, input sequence and expected end state. Cover trade, a combat exchange and a mission payout first. The port replays them to prove it behaves the same.
- **Rule specs:** a short "how this mechanic works" doc per feature folder, without history.
- **Content as data:** keep ships, goods and factions in importable JSON.

**Done when:** golden scenarios exist for the core loop and run in CI.

## 6. Empire building

Prototype it only inside the new game's module, starting from station
construction (C13) and fleet orders (C12). It gets no engine contracts until the
design settles.

## Out of scope

- Rewriting BM1 feature behavior that already works (step 1 moves code; it does not change behavior)
- Engine abstractions for undefined empire-building features
- Further renderer work beyond what the step 3 slice needs
