# BM1 code navigation

Start with the module README for runtime entrypoints. This guide describes the
complete private development workspace; ordinary builds need no recovery inputs.

## Feature ownership

Asteroid scene content lives in `shell/viewport/asteroid-content.ts` and
`asteroid-art.json`; `asteroid-layer.ts` owns Pixi art, fixed-tick spin
projection, camera scaling, flash frames and art-only release picking. The
spatial assembly draws it last and offers it pointer events first. Harvest
positions use the engine's fixed stage projection directly, so camera motion
and zoom interpolation cannot move them. Picking follows the last displayed
art frame while checking live membership; the store validates release outcomes.
Harvest sound is observed by the existing `features/audio/sound-session.ts` publication
owner. `recovery/ui/prepare-asteroid-art.cjs` authenticates original bitmaps,
registrations and flash endpoints (`--check` writes nothing);
`stage-asteroid-art.cjs` publishes reviewed SVGs through the role layout.
`features/travel/ui/map/map-artwork.tsx` paints the prepared Media 400 source
placements before system markers. The [C20 plan](features/c20-asteroid-fields/C20_ASTEROID_FIELDS_PLAN.md#recovery-corrections-and-presentation-contract)
owns the measured system join, source corrections and interpolation qualification.

`features/asteroids/asteroid-rules.ts` owns source spawn draws, stage culling,
attribute limits and mining outcomes. `world/source-geometry.ts` is the single
owner of stage/world conversion, player registration and the distinct zoom pivot;
spawn, culling and harvest use those same conversions. The shared
`src/features/asteroids/` owns per-visit state, tick/release operations,
`selectAsteroids` and session-bound release intents. `rules.ts` installs the
optional policy. Saved `stagePosition` is exposed only during harvest. The live
strength fallback is owned by `selectSystemStrength` in the engine lifecycle model.
Resource credit uses the inventory resource owner, standing
uses the scoped standing owner, and live population/government facts use their
existing production and government owners. The [asteroid plan](features/c20-asteroid-fields/C20_ASTEROID_FIELDS_PLAN.md)
owns source evidence, accepted differences and acceptance checks.

`features/audio/sound-content.ts` validates the reviewed sound catalogue and
weapon mappings; `sound-triggers.ts` owns stage-coordinate gating and binding
policy. `sound-session.ts` observes the read-only synchronous
`src/ui/world-publication-source.ts` seam, consuming history before playback.
`shell/gameplay-presentation.tsx` binds one observer to the revealed scene,
preloads available effects and owns source UI intent sounds. Existing engine
travel/host report and module Transport/wormhole cue owners stay single.
`session-activation-audio.ts` hands live load/start confirmation to the revealed
scope; `startup-audio.ts` follows startup phases without restarting music on
menu subroutes. Purchase/refit sounds follow confirmed lifecycle revisions.
All audio preparation
belongs to `recovery/ui/prepare-sound-content.cjs` (`--check` verifies without
writes); `stage-sound-content.cjs` derives `audio.sounds` from that catalogue.
The [sound plan](features/c18-sound-settings/C18_SOUND_SETTINGS_PLAN.md#sound-content-and-triggers)
owns trigger sites, lifecycle order and accepted approximations.

The root `rules.ts` assembles the injected rules object. Player and NPC
movement and initial NPC placement live in `features/flight/navigation.ts`
alongside the flight-mode policy in `features/flight/flight-mode.ts`.
Trade, missions, and travel keep their rules and presentation in
`features/trade/`, `features/missions/`, and `features/travel/`. Combat, repair,
power, shipyard, equipment, and population own their rules and data in their
feature folders. `world/` holds geometry and world facts shared across features.
`features/combat/projectile-rules.ts` validates maintained flight profiles and owns source
lead/echo motion. Shared projectile state, collision, impact settlement and Pixi
effects remain in the engine. `recovery/stage-weapon-families.cjs` authenticates source
profile/art regeneration explicitly; it is never a runtime dependency.
`shell/entry/entry-presentation.tsx` composes the entry screens.
`shell/entry/instructions-screen.tsx` draws one tutorial page's controls and its
screen-reader prose over the page artwork; `instructions-content.ts` validates the
twelve pages in `instructions-data.json`, which `recovery/ui/prepare-entry-assets.cjs`
generates with the page SVGs. The entry controller holds the current page.
`shell/entry/startup-sequence.ts` owns the original startup phases and progress
selector; `startup-presentation.tsx` paints recovered intro/loading/title planes
from validated `startup-data.json`. The BM1 client warms the same deferred
gameplay client during the intro and distinguishes initial entry from returns.
`shell/gameplay-presentation.tsx` composes gameplay panels and overlay navigation.
`shell/options/options-controller.ts` owns unsaved client-lifetime display
settings; `options-view.ts` selects original X/blank captions. The client injects
this controller into entry and spatial assembly and owns the cursor binding.
Source reset reattaches the arrow; Options can detach it. Background affects only
backdrop/sun at scene preparation. Quality is a documented browser rendering no-op.
Shared Sound controls occupy browser sections outside the authored stage.

Feature panels live in their feature's `ui/` folder. Entry and terminal
presentation live in `shell/entry/` and `shell/terminal/`. Files use these
suffixes for their roles.

- `*-content.ts`: Zod validation and access to reviewed prepared inputs.
- `*-controller.ts`: isolated transient navigation state and named actions.
- `*-read-model.ts`: frozen text/display facts from injected world projections.
- `*-layout.ts`: authored geometry and presentation constants.
- `*-artwork.tsx` / `*-presentation.tsx`: passive ink, interactions and attachment.

`features/contact/ui/contact-presentation.tsx` receives its feature inputs as typed bundles
declared beside the component (commerce, equipment, shipyard and repair), each
holding one feature's views and intents. Add a new contact feature as a bundle
rather than as more flat props, and keep each bundle's optionality explicit.

`shell/source-control.tsx` serves authored Hit regions, and
`shell/use-presentation-clock.ts` serves source-cadence panels.
`shell/artwork/` owns artwork loading, decode readiness, public URL lookup, and
the selected hull registration shared by travel and terminal. The
`recovery/ui/prepare-player-hull-art.cjs` tool projects that registration from
the flight manifest. `recovery/ui/player-pose-selector.cjs` prepares hull-neutral
poses for travel departure and terminal death.
`shell/hud/` owns identity, standing, and status text, the HUD's 13 Hz clock,
and technology slots. `features/power/power-allocation.ts` owns the four
source OPS defaults shared by energy recharge, shield recharge, and the
UI-13 covers. `shell/viewport/use-fullscreen.ts` owns native fullscreen
requests and listener cleanup.

Cargo Dump follows HUD controls -> session/visit-bound host intent -> store ->
`src/features/cargo/cargo-discard.ts`. BM1's `features/trade/cargo-discard.ts`
owns the optional pre-discard stride policy. `features/trade/ui/cargo-pod-*`
owns the unsaved presentation relay, model, content and Pixi layer; gameplay-client
and spatial composition give them one explicit lifetime. See the C17 panel plan
and cargo-pod artwork provenance for source facts and accepted differences.

For cargo purchase, follow contact artwork -> injected host purchase intent ->
store action -> `src/features/trade/trade.ts` ->
`src/features/trade/purchase-view.ts` -> contact read model. The module owns
labels and source controls. Shared code owns eligibility, payment and atomic
publication. See `src/README.md` for shared flow.

`features/trade/cargo-rules.ts` owns commodity generation, allocation, and
payout policy. `src/features/trade/cargo-transactions.ts` owns assessment and
settlement. `features/trade/ui/` holds the
lazy original eight-row merchant panel and source selectors. Contact opens
station105 and ship sale; equipment's planet-sale view also hosts resource
selectors101/103. `features/trade/commodity-data.json`, commerce preparation/provenance and
`C6_CARGO_TRADE.md` own source facts and acceptance.

For delivery contracts and surface missions, `features/missions/mission-rules.ts`
supplies module policy to `src/features/missions/`. The panel and text in
`features/missions/ui/` use the shared mission view and guarded callbacks.
`src/simulation/features/transport.ts` runs surface transport before boarding.

For interstellar travel, `features/travel/travel.ts` and
`features/travel/travel-arrival.ts` supply module policy to `src/features/travel/`.
`features/travel/ui/` handles departure, arrival, and the map with shared route
and journey views. The host's `src/app/travel-lifecycle.ts`
coordinates preloading, viewport readiness and rollback.

For ship trade-ins, follow contact's named listing slots -> shipyard preview ->
injected purchase capability -> host preflight -> store action -> shared vessel
feature + module `features/shipyard/vessel-purchase.ts` policy. The store holds exact rollback
ownership until the replacement renderer is ready. `recovery/ui/prepare-shipyard-assets.cjs`
is an explicit developer projection; staging consumes reviewed files only.
The [C3 contract](features/c3-ship-acquisition/C3_SHIP_ACQUISITION.md) owns evidence, adaptations and limits.

For equipment, follow `features/equipment/ui/` station/HUD/sale -> injected guarded intent
-> shared equipment feature -> module `features/equipment/equipment-rules.ts` policy. The original
slot controls are routed by the HUD controller. `recovery/ui/prepare-equipment-assets.cjs`
authenticates selector/depth/hit evidence; `recovery/stage-equipment.cjs` joins original
six-slot offers to lifecycle station placements. The [C5 contract](features/c5-equipment/C5_EQUIPMENT.md)
owns price quirks, passive dispositions and acceptance evidence.

## Inputs, outputs and evidence

C17a: `features/cheats/cheat-rules.ts` owns the fourteen literal predicates and their absolute
assignments, installed by `rules.ts` (API32). `features/cheats/ui/` owns validated content,
the transient Zustand controller, React input and source submit control.
`shell/transport-input.ts` samples F8 after T and before fleet digits with a100-frame
delay. `shell/gameplay-presentation.tsx` reuses contact's existing communication
replacement flag; hail/report, travel and scene disposal discard the console.
The field owns typing through the engine's UI-input contract. Supported text
uses embedded Arial336 glyphs; browser textarea caret, selection, wrapping and
unsupported glyph rendering are qualified adaptations. There is no Enter submit,
Q close or Close control. See the
[C17a plan/results](features/c17a-cheat-console/C17A_CHEAT_CONSOLE_PLAN.md#results).

Prepare with `node modules/bm1/recovery/ui/cheat/prepare-cheat-content.cjs` (`--check`
authenticates without writes), then `npm run module -- bm1 stage` and
`npm run module -- bm1 check-artifacts`. Reviewed `features/cheats/ui/cheat-data.json`,
`recovery/ui/cheat-provenance.json` and `recovery/ui/cheat-assets/cheat-submit.svg` retain the
field91878/control3432/library127/media117 joins. The role layout publishes
`assets/ui/cheat/submit.svg` and regenerates the runtime index. Originals and
recovery artifacts remain unchanged; normal builds need no recovery sources.

Prepared data sits alongside its feature or shell consumer. The recovery tools
use `recovery/ui/*-assets/` and `*-provenance.json` as preparation and evidence
inputs. `public/game/` is the reviewed generated distribution snapshot.
The module-root `runtime-asset-paths.json` is a generated publication index
validated by `shell/artwork/runtime-assets.ts`.

Do not hand-edit generated JSON, public artwork or the index. For a content/art
change, consult [asset layout](presentation/ASSET_LAYOUT.md), run the affected preparation
tool, review data/assets/provenance together, stage explicitly and run
`npm run module -- bm1 check-artifacts`. A normal build consumes the snapshot
and does not establish freshness. Original evidence under `analysis/bm1/` and
the preserved Flash source stays unchanged.

`recovery/provenance.json` links consumed facts to source evidence. The module conversion
plan defines scope; `IMPLEMENTATION_SEGMENTS.md` owns detailed status; the root
conversion plan owns the current cross-project checkpoint. Historical reviews
retain their recorded paths and results. Use the current feature plan/recovery
document before changing a source-dependent contract.

## Validation

Rules, content, save and integration tests live in `tests/`, named by feature.
Component tests live beside the components they render, in `features/` and
`shell/`. Recovery and tooling checks live under `tools/`, with
native-browser probes named `browser-*.cjs`. `npm run module -- bm1 test` includes
artifact freshness, module Vitest, tooling and recovery verification. Use focused
Vitest paths while developing, then the integration gates required by the change.
Browser probes must target the actual selected build; imported fixture state
alone does not verify command-to-visible-result behavior.

## Module-selected renderer assembly

`modules/bm1/client.tsx` selects the BM1 React panels and
`shell/spatial-presentation.ts` selects the Pixi adapter. `shell/presentation-contract.ts`
types the module-local enriched panel definition. Shared application lifecycle
and scene leases live in `src/app/scene-preparation.ts`; neutral contracts in
`src/rendering/contracts`, numeric helpers in `src/rendering/shared`, bitmap
implementation in `src/rendering/pixi`. Authoritative combat/effect geometry is
under `src/simulation/geometry`; the separate spatial manifest cannot change it.
See the [acceptance review](../../../archive/docs-2026-11-26/docs/reviews/MODULE_RENDERER_REFACTOR_REVIEW_2026-11-05.md).
