/** A vessel replacement is published under a rollback lock. A subscriber that
 * fails during that publication (e.g. a retiring view that cannot bind the new
 * world) must not leave the lock set: that silently froze every later tick. */
import { describe, expect, it } from 'vitest';
import data from '../../modules/demo/public/game/module.json';
import { createAppStore } from '../../src/app/app-store';
import { createGameModule } from '../../src/content/game-module';
import { sceneAssetPaths } from '../../src/rendering/pixi/scene-asset-paths';
import { IDLE_PLAYER_CONTROLS as idle } from '../../src/simulation/commands/player-controls';
import { selectPlayerEntity } from '../../src/simulation/model/world-state';
import { selectFleetView } from '../../src/ui/fleet-view';
import { selectVesselOffers } from '../../src/ui/vessel-purchase-view';
import { createFleetFixture } from '../fixtures/fleet-module';
import { withPixi } from '../fixtures/pixi-definition';
import { rules } from '../fixtures/quiet-demo-rules';

const game = createGameModule(data, rules);
function setup() {
  const store = createAppStore(game);
  store.getState().startGame('courier');
  const offer = selectVesselOffers(store.getState(), game).find(
    candidate => candidate.intent.vesselDefinitionId === 3
  )!;
  return { store, offer };
}

describe('vessel replacement publication', () => {
  it('leaves the menu and its empty world intact when a replacement observer exits then throws', () => {
    const { store, offer } = setup();
    const failure = new Error('Observer left the session.');
    const revision = store.getState().sessionRevision;
    const unsubscribe = store.subscribe(() => {
      unsubscribe();
      store.getState().returnToMenu();
      throw failure;
    });

    expect(() => store.getState().purchaseVessel(offer.intent)).toThrow(failure);
    expect(store.getState()).toMatchObject({
      screen: 'main-menu',
      activeStartId: null,
      sessionRevision: revision,
      world: null,
    });
  });

  it('preserves the newer session when a fleet acquisition observer starts it then throws', () => {
    const fleetGame = createFleetFixture();
    const store = createAppStore(fleetGame);
    store.getState().startGame('courier');
    const offer = selectFleetView(store.getState(), fleetGame)!.acquisitionOffers.find(
      candidate => candidate.intent.vesselDefinitionId === 3
    )!;
    const revision = store.getState().sessionRevision;
    const failure = new Error('Observer started another session.');
    let replacementSession: ReturnType<typeof store.getState> | undefined;
    const unsubscribe = store.subscribe(() => {
      unsubscribe();
      store.getState().startGame('surveyor');
      replacementSession = store.getState();
      throw failure;
    });

    expect(() => store.getState().acquireFleetShip(offer.intent)).toThrow(failure);
    expect(store.getState().world).toBe(replacementSession!.world);
    expect(store.getState()).toMatchObject({
      screen: 'game',
      activeStartId: 'surveyor',
      sessionRevision: revision + 1,
    });
    expect(() => store.getState().captureSaveSnapshot()).not.toThrow();
  });

  it('propagates the publication error even if a rollback observer also throws', () => {
    const { store, offer } = setup();
    const before = store.getState().world!;
    const publicationFailure = new Error('Replacement notification failed.');
    const rollbackFailure = new Error('Rollback notification failed.');
    const unsubscribe = store.subscribe(state => {
      throw state.world === before ? rollbackFailure : publicationFailure;
    });

    expect(() => store.getState().purchaseVessel(offer.intent)).toThrow(publicationFailure);
    unsubscribe();
    expect(store.getState().world).toBe(before);
    expect(() => store.getState().captureSaveSnapshot()).not.toThrow();
  });

  it('restores the prior world and releases the lock when a subscriber fails during publication', () => {
    const { store, offer } = setup();
    const before = store.getState().world!;
    let armed = true;
    const unsubscribe = store.subscribe(state => {
      if (armed && state.world !== before) {
        armed = false;
        throw new Error('Committed scene actor has no preloaded visual.');
      }
    });
    expect(() => store.getState().purchaseVessel(offer.intent)).toThrow('no preloaded visual');
    unsubscribe();
    expect(store.getState().world).toBe(before);
    // The lock is gone: ticks and a fresh purchase proceed normally.
    store.getState().advanceWorld(idle);
    expect(store.getState().world!.tick).toBe(before.tick + 1);
    const fresh = selectVesselOffers(store.getState(), game).find(o => o.intent.vesselDefinitionId === 3)!;
    const retry = store.getState().purchaseVessel(fresh.intent);
    expect(retry).not.toBeNull();
    expect(selectPlayerEntity(retry!).definitionId).toBe(3);
  });
  it('preloads every acquirable offer with a visual, and skips offers without one', () => {
    const { store } = setup();
    const world = store.getState().world!;
    const definition = withPixi(game.definition);
    const systemId = selectPlayerEntity(world).location.systemId;
    const offered = definition.systems
      .find(system => system.id === systemId)!
      .planet.offeredEntityDefinitionIds.filter((id): id is number => id !== null);
    expect(offered.length).toBeGreaterThan(0);
    const paths = sceneAssetPaths(world, definition);
    offered.forEach(id => {
      const visual = definition.visuals.entities.find(item => item.entityDefinitionId === id)!;
      expect(paths).toContain(visual.image);
    });
    // An offer whose visual is absent cannot be acquired and must not throw here.
    const withoutVisual = {
      ...definition,
      visuals: {
        ...definition.visuals,
        entities: definition.visuals.entities.filter(item => item.entityDefinitionId !== 3),
      },
    };
    expect(() => sceneAssetPaths(world, withoutVisual)).not.toThrow();
  });
});
