/** Real BM1 policies through the engine's atomic owners. Authored test roster
 * avoids purchase balance setup; travel/recall/order/save rules are unmodified. */
import { describe, expect, it } from 'vitest';
import { createAppStore, type AppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import { createSaveSnapshot, parseSaveSnapshot } from '@engine/persistence/save-snapshot';
import { initializeFleetPresence } from '@engine/simulation/features/fleet';
import { parseWorldState, selectPlayerEntity } from '@engine/simulation/model/world-state';
import { selectFleetView } from '@engine/ui/fleet-view';
import { fleet } from '../features/fleet/fleet-rules';
import { fleetReadModel } from '../features/fleet/ui/fleet-read-model';
import { createFleetSelection } from '../features/fleet/ui/fleet-selection';
import pack from '../public/game/module.json';
import { rules } from '../rules';
import { sourceStageToWorld } from '../world/source-geometry';

const content = structuredClone(pack);
content.starts[0]!.player.entityDefinitionId = 4; // Source size5 carrier.
content.starts[0]!.player.resources.antimatter = 10000;
const game = createGameModule(content, rules);
function setup() {
  const store = createAppStore(game);
  store.getState().startGame('earth-officer');
  const initial = store.getState().world!;
  const rows = [7, 7, 33, 7].map((definitionId, index) => ({
    id: `owned-${index + 1}`,
    definitionId,
    name: `Craft ${index + 1}`,
    raceId: null,
    systemId: index === 3 ? null : 1,
    missionId: null,
  }));
  const world = initializeFleetPresence(
    parseWorldState({ ...initial, fleet: { nextOwnedShipSequence: 5, ships: rows, deployments: [] } }),
    game
  );
  store.getState().restoreSaveSnapshot(createSaveSnapshot(world, 'earth-officer', game));
  return store;
}
const world = (store: AppStore) => store.getState().world!;
const ids = (store: AppStore) => world(store).fleet!.deployments.map(link => link.entityId);
function reload(store: AppStore) {
  const saved = JSON.parse(JSON.stringify(store.getState().captureSaveSnapshot()));
  const restored = parseSaveSnapshot(saved, game);
  store.getState().restoreSaveSnapshot(saved);
  expect(world(store)).toEqual(restored.world);
}
function travel(store: AppStore, destinationSystemId: number) {
  store.getState().selectDestination({ destinationSystemId });
  const arrival = store.getState().travelToSelectedDestination();
  expect(arrival).not.toBeNull();
  store.getState().finishTravel(arrival!);
}

describe('C12 BM1 fleet transactions and persistence', () => {
  it('selling a selected ship drops its readout and preserves remaining UI slot positions', () => {
    const store = setup(),
      selection = createFleetSelection();
    const original = ids(store);
    selection.replace(original);
    selection.hover(0);
    const view = selectFleetView(store.getState(), game)!;
    expect(fleetReadModel(view, original[0]!, null, game.definition).selectedname).toBe('Craft 1');
    expect(
      store.getState().releaseFleetShip(view.releaseOffers.find(row => row.intent.entityId === original[0])!.intent)
    ).toBe(true);
    const after = selectFleetView(store.getState(), game)!;
    selection.prune(after.deployments.map(link => link.entityId));
    expect(selection.getSnapshot().slots.slice(0, 3)).toEqual([null, original[1], original[2]]);
    expect(fleetReadModel(after, selection.getSnapshot().slots[0]!, null, game.definition).selectedname).toBe('');
    expect(world(store).entities.find(actor => actor.id === original[0])).toMatchObject({ governmentId: 12 });
  });
  it('issues explicit selected orders, rejects stale/non-owned recipients and saves live order/target/alert without draws', () => {
    const store = setup(),
      before = world(store),
      actorIds = ids(store);
    const foreign = before.entities.find(actor => actor.kind === 'npc-ship' && !actorIds.includes(actor.id))!;
    store.getState().selectTarget(foreign.id);
    expect(
      store.getState().issueFleetOrder({
        commandId: 'pointer:attack',
        recipientEntityIds: [actorIds[0]!, foreign.id, 'entity-999999'],
      })
    ).toBe(true);
    expect(world(store).fleet!.deployments.map(link => link.orderId)).toEqual(['4', null, null]);
    expect(world(store).entities.find(actor => actor.id === actorIds[0])).toMatchObject({
      navigation: { targetEntityId: foreign.id },
      combat: { alert: 'combat' },
    });
    expect(world(store).randomState).toBe(before.randomState);
    expect(world(store).entities.find(actor => actor.id === foreign.id)).toEqual(foreign);
    const saved = world(store);
    reload(store);
    expect(world(store)).toEqual(saved);
  });
  it('escorts follow once, arrival loses order, nonfollowers stay and rebuild on revisit; missions survive both journeys', () => {
    const store = setup(),
      original = ids(store);
    store.getState().issueFleetOrder({ commandId: 'pointer:escort', recipientEntityIds: [original[0]!] });
    store.getState().issueFleetOrder({ commandId: 'pointer:gather', recipientEntityIds: [original[1]!] });
    store.getState().setFleetMission({ missionId: '2', recipientEntityIds: [original[0]!] });
    store.getState().setFleetMission({ missionId: '1', recipientEntityIds: [original[1]!] });
    // Keep arrival mission rolls from relocating either ship while testing escort travel and saved assignments.
    const snapshot = store.getState().captureSaveSnapshot();
    store.getState().restoreSaveSnapshot({ ...snapshot, world: { ...snapshot.world, randomState: 0 } });
    reload(store);
    travel(store, 2);
    expect(world(store).fleet!.ships.map(ship => [ship.systemId, ship.missionId])).toEqual([
      [2, '2'],
      [1, '1'],
      [1, null],
      [null, null],
    ]);
    expect(world(store).fleet!.deployments).toHaveLength(1);
    expect(world(store).fleet!.deployments[0]).toMatchObject({ ownedShipId: 'owned-1', orderId: null });
    expect(ids(store).every(id => !original.includes(id))).toBe(true);
    reload(store);
    // No second escort command: literal new actor has no order, stays at 2.
    travel(store, 1);
    expect(world(store).fleet!.deployments.map(link => link.ownedShipId)).toEqual(['owned-2', 'owned-3']);
    expect(world(store).fleet!.deployments.every(link => link.orderId === null)).toBe(true);
    expect(world(store).fleet!.ships.map(ship => ship.missionId)).toEqual(['2', '1', null, null]);
  });
  it('recalls small interior craft without outcomes/draws, clears target references and excludes stowed rows from sale/revisit', () => {
    const store = setup(),
      before = world(store),
      actorIds = ids(store),
      player = selectPlayerEntity(before);
    const positioned = parseWorldState({
      ...before,
      selectedTargetEntityId: actorIds[0],
      entities: before.entities.map(actor => {
        const index = actorIds.indexOf(actor.id);
        if (index < 0) return actor;
        const p = sourceStageToWorld(
          { x: index === 1 ? 650 : 200, y: 200 },
          player.location.position,
          before.cameraZoom
        );
        return { ...actor, location: { ...actor.location, position: p } };
      }),
    });
    store.getState().restoreSaveSnapshot(createSaveSnapshot(positioned, 'earth-officer', game));
    expect(store.getState().recallFleet({ recipientEntityIds: actorIds })).toBe(true);
    const next = world(store);
    expect(next.fleet!.ships.map(ship => ship.systemId)).toEqual([null, 1, 1, null]);
    expect(next.fleet!.deployments.map(link => link.entityId)).toEqual(actorIds.slice(1));
    expect(next.selectedTargetEntityId).toBeNull();
    expect(next.entities.some(actor => actor.id === actorIds[0])).toBe(false);
    expect(next.actorDeathEvents).toEqual(before.actorDeathEvents);
    expect(next.progression).toEqual(before.progression);
    expect(next.randomState).toBe(before.randomState);
    const view = selectFleetView(store.getState(), game)!;
    expect(view.ships).toHaveLength(4); // Stored craft still count.
    expect(view.releaseOffers.map(row => row.intent.ownedShipId)).toEqual(['owned-2', 'owned-3']);
    reload(store);
    expect(world(store).fleet!.ships[0]!.systemId).toBeNull();
    travel(store, 2);
    travel(store, 1);
    expect(world(store).fleet!.deployments.map(link => link.ownedShipId)).toEqual(['owned-2', 'owned-3']);
  });
  it('launches every stowed hull in roster order through the four-draw placement owner, with no initial order', () => {
    const store = setup(),
      before = world(store),
      player = selectPlayerEntity(before);
    const stowed = parseWorldState({
      ...before,
      fleet: {
        ...before.fleet!,
        ships: before.fleet!.ships.map(ship => (ship.id === 'owned-2' ? { ...ship, systemId: null } : ship)),
        deployments: before.fleet!.deployments.filter(link => link.ownedShipId !== 'owned-2'),
      },
      entities: before.entities.filter(actor => actor.id !== before.fleet!.deployments[1]!.entityId),
      specialActorSlots: before.specialActorSlots.map(id =>
        id === before.fleet!.deployments[1]!.entityId ? null : id
      ),
    });
    store.getState().restoreSaveSnapshot(createSaveSnapshot(stowed, 'earth-officer', game));
    const first = fleet.placeOwnedShip({
      vessel: game.catalog.getShipDefinition(7)!,
      system: game.definition.systems.find(system => system.id === 1)!,
      name: 'Craft 2',
      randomState: stowed.randomState,
      playerPosition: player.location.position,
      cameraZoom: stowed.cameraZoom,
    });
    const second = fleet.placeOwnedShip({
      vessel: game.catalog.getShipDefinition(7)!,
      system: game.definition.systems.find(system => system.id === 1)!,
      name: 'Craft 4',
      randomState: first.randomState,
      playerPosition: player.location.position,
      cameraZoom: stowed.cameraZoom,
    });
    expect(store.getState().launchStowedFleet()).toBe(true);
    const next = world(store),
      launched = next.fleet!.deployments.slice(-2);
    expect(launched.map(link => [link.ownedShipId, link.orderId])).toEqual([
      ['owned-2', null],
      ['owned-4', null],
    ]);
    expect(launched.map(link => next.entities.find(actor => actor.id === link.entityId)!.location.position)).toEqual([
      first.position,
      second.position,
    ]);
    expect(next.randomState).toBe(second.randomState);
    expect(next.fleet!.ships.every(ship => ship.systemId === 1)).toBe(true);
    expect(store.getState().launchStowedFleet()).toBe(false);
  });
  it('empty launch/missions still publish exact module notices, and pending travel refuses new orders', () => {
    const store = setup();
    expect(
      store.getState().setFleetMission({
        missionId: '1',
        recipientEntityIds: [],
        notice: 'All ships in this system ordered to conduct trade missions...',
      })
    ).toBe(true);
    expect(selectPlayerEntity(world(store)).feedback.notice?.message).toBe(
      'All ships in this system ordered to conduct trade missions...'
    );
    const before = world(store);
    store.getState().selectDestination({ destinationSystemId: 2 });
    const arrival = store.getState().travelToSelectedDestination()!;
    expect(store.getState().issueFleetOrder({ commandId: 'keyboard:escort', recipientEntityIds: ids(store) })).toBe(
      false
    );
    store.getState().rollbackFailedTravel(arrival);
    expect(world(store).fleet).toEqual(before.fleet);
  });
});
