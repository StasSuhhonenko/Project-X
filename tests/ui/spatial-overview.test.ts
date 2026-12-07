import { describe, expect, it } from 'vitest';
import demo from '../../modules/demo/public/game/module.json';
import { rules } from '../../modules/demo/rules';
import { createAppStore } from '../../src/app/app-store';
import { createGameModule } from '../../src/content/game-module';
import { assignSystemGovernments } from '../../src/features/governments/governments';
import { pickWorldContact } from '../../src/rendering/pixi/world-hit-test';
import { worldToScreen } from '../../src/rendering/shared/world-camera';
import { selectPlayerEntity } from '../../src/simulation/model/world-state';
import { selectSpatialOverview, SpatialOverviewSchema } from '../../src/ui/spatial-overview-view';
import { withPixi } from '../fixtures/pixi-definition';

describe('independent scene overview and contact picking', () => {
  it('projects current station ownership separately from immutable ship allegiance', () => {
    const game = createGameModule(demo, {
      ...rules,
      governments: { classificationIds: [101], classifyEntry: () => 101 },
    });
    const store = createAppStore(game);
    store.getState().startGame('surveyor');
    const original = store.getState().world!;
    const npc = original.entities.find(entity => entity.kind === 'npc-ship')!;
    [2, null].forEach(governmentId => {
      const world = assignSystemGovernments(original, game, [{ systemId: 1, governmentId }]);
      const overview = selectSpatialOverview({ ...store.getState(), world }, game.definition);
      expect(overview.filter(row => row.kind === 'station').length).toBeGreaterThan(0);
      expect(overview.filter(row => row.kind === 'station').every(row => row.governmentId === governmentId)).toBe(true);
      expect(overview.find(row => row.id === npc.id)?.governmentId).toBe(npc.governmentId);
      expect(overview.find(row => row.kind === 'planet')).not.toHaveProperty('governmentId');
    });
  });

  it('exposes frozen relative current-scene facts with authoritative selection, never the player', () => {
    const game = createGameModule(demo, rules),
      store = createAppStore(game);
    expect(selectSpatialOverview(store.getState(), game.definition)).toEqual([]);
    store.getState().startGame('surveyor');
    store.getState().selectTarget('entity-3');
    const world = store.getState().world!,
      player = selectPlayerEntity(world);
    const view = selectSpatialOverview(store.getState(), game.definition);
    expect(SpatialOverviewSchema.safeParse(view).success).toBe(true);
    expect(view.some(entity => entity.id === player.id)).toBe(false);
    expect(view.find(entity => entity.id === 'entity-3')!.selected).toBe(true);
    expect(Object.isFrozen(view)).toBe(true);
    expect(Object.isFrozen(view[0])).toBe(true);
    const planet = world.entities.find(entity => entity.kind === 'planet')!;
    expect(view.find(entity => entity.kind === 'planet')!.relativeX).toBe(
      planet.location.position.x - player.location.position.x
    );
  });
  it('picks a planet without making it a combat selection; last drawn geometry owns hits', () => {
    const game = createGameModule(demo, rules),
      store = createAppStore(game);
    store.getState().startGame('surveyor');
    const world = store.getState().world!,
      player = selectPlayerEntity(world);
    const planet = world.entities.find(entity => entity.kind === 'planet')!;
    const point = worldToScreen(
      planet.location.position,
      player.location.position,
      game.definition.viewport,
      world.cameraZoom
    );
    expect(pickWorldContact(point, world, withPixi(game.definition))?.kind).toBe('planet');
    expect(pickWorldContact({ x: NaN, y: 0 }, world, withPixi(game.definition))).toBeNull();
    const frame = { player: player.location.position, zoom: world.cameraZoom, transforms: new Map() };
    expect(pickWorldContact(point, world, withPixi(game.definition), frame)).toBeNull();
  });
  it('projects current navigation intent without making it a persisted hostility latch', () => {
    // Planets are never decision actors; combat stations share the ship projection.
    const game = createGameModule(demo, rules),
      store = createAppStore(game);
    store.getState().startGame('surveyor');
    const state = store.getState(),
      world = state.world!;
    const npc = world.entities.find(entity => entity.kind === 'npc-ship')!;
    const project = (targetEntityId: string | null) =>
      selectSpatialOverview(
        {
          ...state,
          world: {
            ...world,
            entities: world.entities.map(entity =>
              entity.kind === 'npc-ship' && entity.id === npc.id
                ? { ...entity, navigation: { ...entity.navigation, targetEntityId } }
                : entity
            ),
          },
        },
        game.definition
      );
    expect(project(world.playerEntityId).find(entity => entity.id === npc.id)?.targetsPlayer).toBe(true);
    expect(project(null).find(entity => entity.id === npc.id)?.targetsPlayer).toBe(false);
    expect(
      project(null)
        .filter(entity => entity.kind === 'planet')
        .every(entity => entity.targetsPlayer === undefined)
    ).toBe(true);
  });
  it('reports created and captured fleet membership separately', () => {
    const game = createGameModule(demo, rules),
      store = createAppStore(game);
    store.getState().startGame('surveyor');
    const state = store.getState(),
      world = state.world!;
    const npc = world.entities.find(entity => entity.kind === 'npc-ship')!;
    const project = (captured: boolean) =>
      selectSpatialOverview(
        {
          ...state,
          world: {
            ...world,
            fleet: {
              nextOwnedShipSequence: 2,
              ships: [{ id: 'owned-1', definitionId: npc.definitionId, name: 'Owned', raceId: null, systemId: 1 }],
              deployments: [{ ownedShipId: 'owned-1', entityId: npc.id, ...(captured ? { captured: true } : {}) }],
            },
          } as typeof world,
        },
        game.definition
      ).find(entity => entity.id === npc.id);
    expect(project(false)?.fleet).toBe('created');
    expect(project(true)?.fleet).toBe('captured');
    expect(selectSpatialOverview(state, game.definition).some(entity => entity.fleet)).toBe(false);
  });
});
