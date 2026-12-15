# Project-X development plan

## Product direction

Finish original BM1 mechanics, content, Flash UI and interaction flow before an enhanced edition. Keep the engine independent of game modules and use the independent demo to verify shared contracts. A second game prototype, Cosmos Outbound (a Freelancer-like trading game in an angled Three.js view), was built here to show which engine parts two games share. On 2026-12-12 it moved to its own standalone repository. BM1 stays on this web engine. See the [direction plan](../DIRECTION_PLAN.md). Technical separation does not establish copyright clearance.

## Current checkpoint

The playable slice and C1–C13c were implemented by 2026-11-26, and C14 on 2026-12-03. The November browser pass is complete. The [BM1 backlog](../modules/bm1/docs/IMPLEMENTATION_SEGMENTS.md) owns detailed status and acceptance.

| Feature | Status | Owning documents |
| --- | --- | --- |
| Foundation, C1–C2 | Playable slice, supported starts, and 48 ordinary systems with persistent revisits | [Slice](../modules/bm1/docs/foundation/SLICE_WALKTHROUGH.md), [C2 coverage](../modules/bm1/docs/IMPLEMENTATION_SEGMENTS.md#remaining-c2-coverage-and-sequence) |
| C3–C6 | Ship acquisition, weapons, equipment, and commerce implemented | [Core gameplay backlog](../modules/bm1/docs/IMPLEMENTATION_SEGMENTS.md#phase-3-complete-the-original-working-systems) |
| C7–C10e | Progression, missions, boarding, NPC combat, and fidelity fixes implemented | [Progression and combat backlog](../modules/bm1/docs/IMPLEMENTATION_SEGMENTS.md#phase-3-complete-the-original-working-systems) |
| C11–C13c | Fleet roster and orders implemented. Construction and Subspace Comm browser-accepted by 2026-11-26, with type 85 pending | [Fleet and construction backlog](../modules/bm1/docs/IMPLEMENTATION_SEGMENTS.md#phase-3-complete-the-original-working-systems) |
| C14 | Arrival production implemented 2026-12-03: station completion effects, planet attacks, evacuation, empire and station income, fleet upkeep, danger and missions. Browser-accepted and committed 2026-12-03 | [C14 plan and results](../modules/bm1/docs/features/c14-production/C14_PRODUCTION_PLAN.md) |
| C15a | Government capability, current readers, BM1 entry colours, map markers and Transport colonisation, held-flag claims and generated stations implemented 2026-12-03 and browser-accepted 2026-12-06 | [C15 plan and results](../modules/bm1/docs/features/c15-conquest/C15_CONQUEST_PLAN.md#lead-integration-and-browser-check-2026-12-03) |
| C15b | Arrival government events implemented 2026-12-06: uninhabited worlds, emergence of governments 17–44 with a generated station, collapse, war declarations on player colonies, and empire income from the saved owned colour. Browser-accepted 2026-12-07 | [C15b design and results](../modules/bm1/docs/features/c15-conquest/C15_CONQUEST_PLAN.md#c15b-design-proposed-2026-12-06) |
| C15c | Surface crowning, victory with a once-only reward refit, and the four government cheats implemented and browser-accepted 2026-12-07 | [C15c design and results](../modules/bm1/docs/features/c15-conquest/C15_CONQUEST_PLAN.md#c15c-design-proposed-2026-12-07) |
| C16 | Special locations implemented 2026-12-14: Kardon 33, Bajora 47, Dyson 51 and the hidden Pirates Haven 52, the 47↔51 wormhole and type-85 station hails as local routes, Patrol initialisation, and Thaleron hit-only blame. Browser acceptance pending | [C16 plan and results](../modules/bm1/docs/features/c16-special-locations/C16_SPECIAL_LOCATIONS_PLAN.md) |
| C17a and presentation | F8 cheat console, shields, hull-damage mask, local-warp guard, and loading improvements implemented | [BM1 documentation](../modules/bm1/docs/README.md), [client loading](architecture/CLIENT_LOADING_2026-11-06.md) |

Save format 28, BM1 package 0.52.0, demo package 0.35.0, and Pixi spatial format 4.

## Active next task

Feature folders (direction plan step 1) are in place for cargo, trade, missions and travel under `src/features/`. Other engine features move only when work touches them. BM1 now groups feature code under `features/`, shared presentation under `shell/`, and shared world facts under `world/`. See the [module layout](GAME_MODULES.md#module-layout) and [BM1 code navigation](../modules/bm1/docs/CODE_NAVIGATION.md). The [engine simplification](REFACTOR_PLAN.md) was merged to master on 2026-12-10 (PR #5). It keeps Zod at trust boundaries only, checks world invariants and freezes state in development builds only, and drops the module schema and Rules API save versions.

The second-game vertical slice ([direction plan step 3](../DIRECTION_PLAN.md#3-second-game-vertical-slice-done-moved-out)) left one engine seam behind: every module provides `app.tsx`, and BM1 and the demo mount through `src/app/visit-world-app.tsx`. The slice itself, Cosmos Outbound, was merged in PR #8 and moved to a standalone repository on 2026-12-12, because it shared little engine code. Project-X no longer contains it.

Mobile touch controls were implemented on 2026-12-11 on branch `feature/mobile-controls`, as decided with the user that day. On touch-first devices the engine draws a d-pad, an optional gauge and module-declared buttons; mouse-driven desktops see nothing. The demo uses the engine's standard `PlayerControls` layout; a module that owns its app can declare its own. The [module contract](GAME_MODULES.md#touch-controls) and [architecture](ARCHITECTURE.md#touch-input) describe it. The lead checked the touch controls in a desktop browser at phone size by forcing the coarse-pointer check and sending touch pointer events. That check cannot apply the CSS `(pointer: coarse)` rules or real multi-touch. Next: the user's manual check on a real phone. BM1 touch controls are a separate follow-up task that will use the same engine overlay.

Still open from 2026-11-27: user browser check of [2026-11-27 display-rate presentation](architecture/RENDER_INTERPOLATION.md#display-rate-inventory-2026-11-27). Explosions should stay fixed in the world during flight. F8, the interstellar map, and the main HUD panel should open smoothly. The lead's headless checks passed for construction bots, minimap markers, the tactical slide, the contact panel, and HUD opening, closing, and mid-opening reversal. The [selection fix](../modules/bm1/docs/foundation/TARGET_SELECTION.md#original-marker-and-select-then-hail-2026-11-27) passed BM1 browser checks. The demo placeholder ring remains unconfirmed. The user selected C15 next (2026-12-03), split into C15a (system government, colonisation, flags, map colours), C15b (arrival government events) and C15c (crowning, victory, cheats). C15a was browser-accepted on 2026-12-06 ([results](../modules/bm1/docs/features/c15-conquest/C15_CONQUEST_PLAN.md#lead-integration-and-browser-check-2026-12-03)). C15b (arrival government events) was implemented on 2026-12-06 and browser-accepted on 2026-12-07 ([design and results](../modules/bm1/docs/features/c15-conquest/C15_CONQUEST_PLAN.md#c15b-design-proposed-2026-12-06)). C15c (crowning, victory, the four government cheats) was implemented and browser-accepted on 2026-12-07 ([design and results](../modules/bm1/docs/features/c15-conquest/C15_CONQUEST_PLAN.md#c15c-design-proposed-2026-12-07)); that completes C15. C16 (special locations) was implemented on branch `feature/c16-special-locations` on 2026-12-14 and awaits the user's browser check; see the [C16 plan](../modules/bm1/docs/features/c16-special-locations/C16_SPECIAL_LOCATIONS_PLAN.md). C17b-C17e are implemented, reviewed and browser-checked by the lead (2026-12-15), with Astra findings fixed; the four parts await the user's acceptance. The [C17 plan](../modules/bm1/docs/features/c17-original-panels/C17_ORIGINAL_PANELS_PLAN.md) owns acceptance criteria, source provenance and accepted differences for cargo Dump/pods, power distribution, SCAN/diplomacy/shortcuts/targeting, and holodisc/pass/training purchases. Passes derive from saved technology slots; power distribution arrived with save format 27. On 2026-12-15 the user added two parts after comparing the bundled SWF: C17f, the original arrow cursor and race insignia in the HUD, minimap and hail panel, which saves the player's race ([plan](../modules/bm1/docs/features/c17-original-panels/C17F_CURSOR_AND_INSIGNIA_PLAN.md)); and C17g, the original startup sequence with loading driven by real preparation only ([plan](../modules/bm1/docs/features/c17-original-panels/C17G_STARTUP_SEQUENCE_PLAN.md)). Both are implemented and under review. Save format 28 and BM1 0.52.0 require exact-version restore without migration. The demo has no power capability or UI and its content is unchanged. See the [backlog](../modules/bm1/docs/IMPLEMENTATION_SEGMENTS.md#phase-3-complete-the-original-working-systems).

C17h implements the accepted [death and Reincarnate sequence](../modules/bm1/docs/features/c17-original-panels/C17H_DEATH_SEQUENCE_PLAN.md): six held gameplay explosion frames, source alpha tweens and return through startup reset. Headless checks and source evidence are recorded in that plan; Astra review findings are fixed and the lead browser check passed; user acceptance remains.

## Carry-over constraints

- C17 owns cargo pods, remaining original HUD commands, holodisc, pass and training purchases, the original cursor, race insignia and startup sequence. Ship 48 still lacks source combat geometry.
- Route prestige and tallies through [C2 standing and C7 progression](../modules/bm1/docs/features/c7-progression/C7_PROGRESSION_PLAN.md#owned-by-later-features-recorded-not-implemented). Preserve C3's planet self-purchase boundary and C11 fleet ownership.
- Follow the [architecture](ARCHITECTURE.md) and [module contract](GAME_MODULES.md). Keep simulation renderer-independent and operations atomic, with explicit state ownership, validated boundaries, and recovery provenance. Add abstractions for implemented behavior. Keep scope, statuses, acceptance, and evidence in the owning feature plan and backlog. Use one contrasting demo example per new shared capability.

### Second-module compatibility guardrails (user decision, 2026-11-09)

- C11–C15 fleets, orders, construction, production, and conquest are optional capabilities. The demo proves absence means null state, zero draws or tick work, and no UI or save fields. Keep these out of the required `GameRules` contract.
- C9, C14, and C15 read standing and governments through existing owners. Keep system-specific shapes out of new contracts so the existing owner can later generalize to per-faction reputation.
- Saves require the current save format and an exact match for the selected module ID and version. Incompatible saves reject before state replacement. Plan per-capability versions and chained raw-JSON migrations before Zod validation, with each owner migrating its own data and frozen old fixtures verifying each step. Start when external users hold saves, a second module needs durable saves, or fixture rebuilds become costly. Otherwise schedule with V4.

### Verification policy

Use focused behavior, failure-path, and boundary checks. Typecheck and build runtime changes. Browser-check changed interactions through visible results and exercise save/reload and disposal where affected. Run broader checks at milestones or for a named risk. For C3+ recovery, content, or art changes, run affected preparation, stage explicitly, review data/assets/provenance, and pass `npm run module -- bm1 check-artifacts` plus feature checks. Builds use reviewed snapshots.

### Performance acceptance

Qualify timing runs in advance with representative loads, refresh rate, viewport/DPR, browser and hardware, power/focus conditions, sampling protocol, and thresholds. Compare matching conditions. Report frame delivery separately from simulation, CPU rendering, and GPU work. Preserve prior outcomes when criteria change.

## Open gates and deferred work

- C2 visible timing is user-deferred. The C2f 16.7 ms result failed. [Timing evidence](../archive/docs-2026-11-26/modules/bm1/docs/features/c2-systems/C2F_REVIEW_2026-10-29.md).
- C10 owns further NPC encounters and C20 owns asteroid fields. [BM1 backlog](../modules/bm1/docs/IMPLEMENTATION_SEGMENTS.md#phase-3-complete-the-original-working-systems).
- Native/reference parity, complete original UI, ordinary play and victory, and the full-game release remain open. [BM1 scope](../modules/bm1/CONVERSION_PLAN.md), [UI criteria](../modules/bm1/docs/ui/UI_RECREATION_PLAN.md).

### Known issues

Accepted or not yet scheduled. Remove an entry when it is fixed.

- **Views share world data (accepted 2026-12-09).** Some views pass the world's own collections through without copying, such as HUD resources and the progression view's captain and standing data. Production builds do not freeze state, so a write through a type cast would change the world without a store action. Read-only types block ordinary writes, and development builds freeze the data, so tests catch a stray write. Copying would allocate on every store update and need memoization to keep the HUD from re-rendering. Revisit if code outside this repository consumes views.
- **NPC Thaleron stays suppressed (accepted 2026-12-14).** The source's NPC weapon 26 branch plays the torpedo clip with an undefined frame selector, so its real effect is unknown. No NPC can carry it today: Reman hull 53 is in no government roster, and buying it as a fleet ship at the Reman Starbase (system 30) is refused because hull 53 has no combat geometry. A BM1 test fails if hull 53 gains geometry. Resolve the torpedo behaviour first. [C16 decision 10](../modules/bm1/docs/features/c16-special-locations/C16_SPECIAL_LOCATIONS_PLAN.md#decisions-lead-2026-12-13).

[Plan history and milestones](../archive/docs-2026-12-01/CONVERSION_PLAN-history.md#milestones) preserves the previous plan verbatim, with paths relative to its original location under docs/.
