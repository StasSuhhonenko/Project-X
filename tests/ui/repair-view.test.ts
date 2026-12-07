/** Independent capability coverage for repair presentation and player geometry. */
import { describe, expect, it } from 'vitest';
import { shallow } from 'zustand/vanilla/shallow';
import demo from '../../modules/demo/public/game/module.json';
import demoSpatial from '../../modules/demo/renderer-fixtures/pixi-spatial.json';
import { rules } from '../../modules/demo/rules';
import { createAppStore } from '../../src/app/app-store';
import { selectTerminalView } from '../../src/app/terminal-presentation';
import { createGameModule } from '../../src/content/game-module';
import { createPixiSceneDefinition } from '../../src/rendering/pixi/configuration';
import { createPixiSpatialPresentation } from '../../src/rendering/pixi/spatial-presentation';
import { playerGeometry } from '../../src/rendering/shared/player-geometry';
import { IDLE_PLAYER_CONTROLS } from '../../src/simulation/commands/player-controls';
import { commitPlayerDurability } from '../../src/simulation/features/destruction';
import { selectPlayerEntity } from '../../src/simulation/model/world-state';
import { PlayerSpatialViewSchema } from '../../src/ui/player-spatial-view';
import { selectPlayerSpatialView, selectRepairView } from '../../src/ui/repair-selector';
import { RepairViewSchema } from '../../src/ui/repair-view';
import { createTestSpatial } from '../fixtures/spatial-presentation';

function damagedDemo(credits = 250) {
  const authored = structuredClone(demo);
  authored.starts[0]!.player.hull = 70;
  authored.starts[0]!.player.shields = 20;
  authored.starts[0]!.player.resources.credits = credits;
  const gameModule = createGameModule(authored, rules);
  const store = createAppStore(gameModule);
  store.getState().startGame('surveyor');
  return { gameModule, store };
}

describe('repair presentation capability', () => {
  it('projects a frozen payable quote without exposing resources, rules or world aliases', () => {
    const { store, gameModule } = damagedDemo();
    const before = store.getState().world;
    const view = selectRepairView(store.getState(), gameModule)!;
    expect(view).toEqual({ repairing: false, hull: 70, shields: 20, resourceId: 'credits', cost: 4 });
    expect(Object.isFrozen(view)).toBe(true);
    expect(RepairViewSchema.safeParse(view).success).toBe(true);
    expect(() => Object.assign(view, { cost: 0 })).toThrow();
    expect(store.getState().world).toBe(before);
    expect(RepairViewSchema.safeParse({ ...view, resources: {} }).success).toBe(false);
    expect(RepairViewSchema.safeParse({ ...view, resourceId: null }).success).toBe(false);
    expect(RepairViewSchema.safeParse({ ...view, repairing: true }).success).toBe(false);
    expect(RepairViewSchema.safeParse({ ...view, cost: -1 }).success).toBe(false);
  });

  it('publishes only changed repair facts and preserves repeated command/payment behavior', () => {
    const { store, gameModule } = damagedDemo();
    let projected = selectRepairView(store.getState(), gameModule);
    let changed = 0;
    let published = 0;
    const unsubscribe = store.subscribe(state => {
      published += 1;
      const next = selectRepairView(state, gameModule);
      if (!shallow(projected, next)) changed += 1;
      projected = next;
    });
    store.getState().advanceWorld(IDLE_PLAYER_CONTROLS);
    store.getState().selectTarget('entity-3');
    expect(changed).toBe(0);
    store.getState().beginRepair();
    expect(changed).toBe(1);
    expect(projected).toMatchObject({ repairing: true, resourceId: null, cost: null });
    expect(selectPlayerEntity(store.getState().world!).inventory.resources.credits).toBe(246);
    const paidWorld = store.getState().world;
    const publications = published;
    store.getState().beginRepair();
    expect(store.getState().world).toBe(paidWorld);
    expect(published).toBe(publications);
    store.getState().advanceWorld(IDLE_PLAYER_CONTROLS);
    expect(projected).toMatchObject({ hull: 72, shields: 21, repairing: true });
    expect(changed).toBe(2);
    store.getState().cancelRepair();
    expect(projected).toMatchObject({ repairing: false, cost: 3 });
    const cancelled = store.getState().world;
    const afterCancel = published;
    store.getState().cancelRepair();
    expect(store.getState().world).toBe(cancelled);
    expect(published).toBe(afterCancel);
    expect(selectPlayerEntity(cancelled!).inventory.resources.credits).toBe(246);
    unsubscribe();
    store.getState().beginRepair();
    expect(published).toBe(afterCancel);
  });

  it('rejects stale/unaffordable/full quotes and follows completion, restore, travel and terminal lifecycle', () => {
    const { store: poor, gameModule: poorModule } = damagedDemo(0);
    expect(selectRepairView(poor.getState(), poorModule)).toMatchObject({ cost: null, resourceId: null });
    const before = poor.getState().world;
    poor.getState().beginRepair();
    expect(poor.getState().world).toBe(before);

    const { store, gameModule } = damagedDemo();
    store.getState().beginRepair();
    const snapshot = store.getState().captureSaveSnapshot();
    store.getState().cancelRepair();
    store.getState().restoreSaveSnapshot(snapshot);
    expect(selectRepairView(store.getState(), gameModule)).toMatchObject({ repairing: true, cost: null });
    Array.from({ length: 5 }).forEach(() => store.getState().advanceWorld(IDLE_PLAYER_CONTROLS));
    expect(selectRepairView(store.getState(), gameModule)).toEqual({
      repairing: false,
      hull: 80,
      shields: 25,
      resourceId: null,
      cost: null,
    });
    const completed = store.getState().world;
    store.getState().beginRepair();
    expect(store.getState().world).toBe(completed);
    store.getState().selectDestination({ destinationSystemId: 2 });
    store.getState().travelToSelectedDestination();
    expect(selectRepairView(store.getState(), gameModule)).toMatchObject({ repairing: false, cost: null });
    expect(
      selectPlayerSpatialView(store.getState(), createTestSpatial(gameModule.definition).projectPlayer)
    ).toMatchObject({ headingDegrees: 90 });
    const state = store.getState();
    const dead = { ...state, world: commitPlayerDurability(state.world!, { hull: 0, shields: 0 }) };
    expect(selectRepairView(dead, gameModule)).toBeNull();
    expect(selectPlayerSpatialView(dead, createTestSpatial(gameModule.definition).projectPlayer)).toBeNull();
    store.getState().returnToMenu();
    expect(selectRepairView(store.getState(), gameModule)).toBeNull();
    expect(
      selectPlayerSpatialView(store.getState(), createTestSpatial(gameModule.definition).projectPlayer)
    ).toBeNull();
    store.getState().startGame('surveyor');
    expect(selectRepairView(store.getState(), gameModule)).toMatchObject({ repairing: false, cost: 4 });
  });

  it('invalidates a previously displayed offer when current eligibility changes before dispatch', () => {
    const { store, gameModule } = damagedDemo();
    expect(selectRepairView(store.getState(), gameModule)?.cost).toBe(4);
    // A valid new session replaces the quoted service location; dispatch must
    // re-evaluate the current world rather than redeem the old displayed price.
    store.getState().selectDestination({ destinationSystemId: 2 });
    const arrival = store.getState().travelToSelectedDestination();
    expect(arrival).not.toBeNull();
    store.getState().finishTravel(arrival!);
    const staleSnapshot = structuredClone(store.getState().captureSaveSnapshot());
    const player = staleSnapshot.world.entities.find(entity => entity.kind === 'player-ship')!;
    Object.assign(player.location.position, { x: 1000 });
    store.getState().restoreSaveSnapshot(staleSnapshot);
    expect(selectRepairView(store.getState(), gameModule)?.cost).toBeNull();
    const before = store.getState().world;
    store.getState().beginRepair();
    expect(store.getState().world).toBe(before);
  });
});

describe('player logical geometry', () => {
  it('composes base and player-only scales in repair and terminal geometry', () => {
    const gameModule = createGameModule(demo, rules);
    const skin = structuredClone(demoSpatial);
    Object.assign(
      skin.visuals.entities.find(item => item.entityDefinitionId === 1)!,
      { scale: 0.5, playerScale: 0.25 }
    );
    const projection = createPixiSpatialPresentation(
      createPixiSceneDefinition(gameModule.definition, skin)
    ).projectPlayer;
    const store = createAppStore(gameModule);
    store.getState().startGame('surveyor');
    expect(selectPlayerSpatialView(store.getState(), projection)).toMatchObject({ width: 5, height: 6 });
    const snapshot = store.getState().captureSaveSnapshot();
    store
      .getState()
      .restoreSaveSnapshot({ ...snapshot, world: commitPlayerDurability(snapshot.world, { hull: 0, shields: 0 }) });
    expect(selectTerminalView(store.getState(), gameModule, 100, projection)?.playerSpatial).toMatchObject({
      width: 5,
      height: 6,
    });
  });

  it('uses the renderer anchor, non-square zoomed dimensions and rotated AABB', () => {
    const viewport = {
      width: 720,
      height: 480,
      cameraAnchor: { x: 330, y: 210 },
      zoom: { levels: [1, 2], pivot: { x: 300, y: 200 } },
    };
    const geometry = playerGeometry(viewport, { width: 40, height: 80 }, 90, 2);
    expect(geometry).toMatchObject({ x: 330, y: 210, width: 20, height: 40, zoom: 2, headingDegrees: 90 });
    expect(geometry.boundsWidth).toBeCloseTo(40);
    expect(geometry.boundsHeight).toBeCloseTo(20);
    const diagonal = playerGeometry(viewport, { width: 40, height: 80 }, 45, 2);
    expect(diagonal.boundsWidth).toBeCloseTo(60 / Math.sqrt(2));
    expect(diagonal.boundsHeight).toBeCloseTo(60 / Math.sqrt(2));
    expect(Object.isFrozen(geometry)).toBe(true);
    expect(PlayerSpatialViewSchema.safeParse(geometry).success).toBe(true);
    expect(PlayerSpatialViewSchema.safeParse({ ...geometry, width: 0 }).success).toBe(false);
    expect(PlayerSpatialViewSchema.safeParse({ ...geometry, boundsHeight: Infinity }).success).toBe(false);
  });

  it('keeps unrelated world updates irrelevant while observing heading and zoom changes', () => {
    const { store, gameModule } = damagedDemo();
    const before = selectPlayerSpatialView(store.getState(), createTestSpatial(gameModule.definition).projectPlayer);
    store.getState().selectTarget('entity-3');
    store.getState().advanceWorld(IDLE_PLAYER_CONTROLS);
    expect(
      shallow(selectPlayerSpatialView(store.getState(), createTestSpatial(gameModule.definition).projectPlayer), before)
    ).toBe(true);
    store.getState().advanceWorld({ ...IDLE_PLAYER_CONTROLS, turnRight: true, zoomOut: true });
    const next = selectPlayerSpatialView(store.getState(), createTestSpatial(gameModule.definition).projectPlayer)!;
    expect(shallow(next, before)).toBe(false);
    expect(next.width).toBeCloseTo(40 / 1.5);
    expect(next.height).toBeCloseTo(48 / 1.5);
    expect(next.headingDegrees).toBeGreaterThan(0);
    expect(Object.isFrozen(next)).toBe(true);
  });
});
