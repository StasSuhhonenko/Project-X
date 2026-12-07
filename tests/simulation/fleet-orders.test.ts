/** Independent service-tender policies prove shared ownership without game data. */
import { describe, expect, it, vi } from 'vitest';
import { createAppStore } from '../../src/app/app-store';
import type { FleetOrderRules } from '../../src/simulation/contracts/fleet-rules';
import type { NpcDecisionContext } from '../../src/simulation/contracts/npc-decision-rules';
import { initializeFleetPresence } from '../../src/simulation/features/fleet';
import {
  issueFleetOrder,
  launchStowedFleet,
  recallFleet,
  setFleetMission,
} from '../../src/simulation/features/fleet-orders';
import { advanceNpcCombat } from '../../src/simulation/features/npc-combat';
import { selectPlayerEntity } from '../../src/simulation/model/world-state';
import { selectFleetView } from '../../src/ui/fleet-view';
import { createFleetFixture, tenderFleetRules } from '../fixtures/fleet-module';

const orders: FleetOrderRules = {
  declaredOrders: [
    { id: 'convoy', followsTravel: true },
    { id: 'anchor', followsTravel: false },
  ],
  declaredMissions: ['survey'],
  resolveOrder: context => ({
    writes: context.recipientEntityIds.map(entityId => ({
      entityId,
      orderId: context.commandId,
      alert: 'peaceful',
      targetEntityId: context.playerEntityId,
    })),
    notice: null,
  }),
  canRecall: context => Math.abs(context.craftPosition.x - context.playerPosition.x) < 40,
};
function setup(policy = orders) {
  const game = createFleetFixture({ orders: policy });
  const store = createAppStore(game);
  store.getState().startGame('surveyor');
  const view = () => selectFleetView(store.getState(), game)!;
  const buy = () => {
    const intent = view().acquisitionOffers.find(
      row => row.intent.vesselDefinitionId === 3 && !row.intent.stationEntityId
    )!.intent;
    const next = store.getState().acquireFleetShip(intent)!;
    store.getState().finishVesselPurchase(next);
    return next;
  };
  buy();
  buy();
  const ids = () => store.getState().world!.fleet!.deployments.map(link => link.entityId);
  return { game, store, view, buy, ids };
}

describe('optional fleet orders', () => {
  it('initializes null intent and publishes one filtered command without draws', () => {
    const resolve = vi.fn(orders.resolveOrder);
    const { store, view, ids } = setup({ ...orders, resolveOrder: resolve });
    const before = store.getState().world!;
    expect(before.fleet!.ships.every(ship => ship.missionId === null)).toBe(true);
    expect(before.fleet!.deployments.every(link => link.orderId === null)).toBe(true);
    const changed = vi.fn();
    store.subscribe(changed);
    const recipient = ids()[0]!;
    expect(
      store.getState().issueFleetOrder({
        commandId: 'convoy',
        recipientEntityIds: [recipient, recipient, before.playerEntityId, 'entity-999'],
        notice: 'Ready.',
      })
    ).toBe(true);
    expect(resolve.mock.calls[0]![0].recipientEntityIds).toEqual([recipient]);
    expect(Object.isFrozen(resolve.mock.calls[0]![0].recipientEntityIds)).toBe(true);
    expect(changed).toHaveBeenCalledTimes(1);
    expect(store.getState().world!.randomState).toBe(before.randomState);
    expect(view().ships.map(ship => ship.orderId)).toEqual(['convoy', null]);
    expect(selectPlayerEntity(store.getState().world!).feedback.notice).toMatchObject({
      code: 'fleet-command',
      message: 'Ready.',
    });
  });
  it.each(['order', 'target', 'recipient', 'duplicate'] as const)('rejects invalid policy %s atomically', invalid => {
    const { store, ids } = setup({
      ...orders,
      resolveOrder: context => {
        const write = {
          entityId: context.recipientEntityIds[0]!,
          orderId: invalid === 'order' ? 'foreign' : 'convoy',
          alert: 'peaceful' as const,
          targetEntityId: invalid === 'target' ? 'entity-999' : context.playerEntityId,
        };
        if (invalid === 'recipient') write.entityId = context.playerEntityId;
        return { writes: invalid === 'duplicate' ? [write, write] : [write], notice: 'Must not publish.' };
      },
    });
    const before = store.getState().world;
    expect(() => store.getState().issueFleetOrder({ commandId: 'convoy', recipientEntityIds: ids() })).toThrow();
    expect(store.getState().world).toBe(before);
  });
  it('persists mission and live order, follows only convoy links, and arrives without orders', () => {
    const { store, ids } = setup();
    const [first, second] = ids();
    store.getState().issueFleetOrder({ commandId: 'convoy', recipientEntityIds: [first!] });
    store.getState().issueFleetOrder({ commandId: 'anchor', recipientEntityIds: [second!] });
    store.getState().setFleetMission({ missionId: 'survey', recipientEntityIds: ids() });
    const saved = JSON.parse(JSON.stringify(store.getState().captureSaveSnapshot()));
    store.getState().restoreSaveSnapshot(saved);
    expect(store.getState().world!.fleet!.deployments.map(link => link.orderId)).toEqual(['convoy', 'anchor']);
    store.getState().selectDestination({ destinationSystemId: 2 });
    const arrival = store.getState().travelToSelectedDestination()!;
    expect(arrival.fleet!.ships.map(ship => [ship.systemId, ship.missionId])).toEqual([
      [2, 'survey'],
      [1, 'survey'],
    ]);
    expect(arrival.fleet!.deployments).toHaveLength(1);
    expect(arrival.fleet!.deployments[0]).toMatchObject({ ownedShipId: 'owned-1', orderId: null });
    store.getState().finishTravel(arrival);
    store.getState().selectDestination({ destinationSystemId: 1 });
    const revisit = store.getState().travelToSelectedDestination()!;
    expect(revisit.fleet!.deployments).toHaveLength(1);
    expect(revisit.fleet!.deployments[0]).toMatchObject({ ownedShipId: 'owned-2', orderId: null });
  });
  it('recalls without death, clears inbound selection/targets, excludes stowed sale and revisit, launches in roster order', () => {
    const place = vi.fn(tenderFleetRules.placeOwnedShip);
    const { store, game, ids, view } = setup();
    const initialIds = ids();
    store.getState().selectTarget(initialIds[0]!);
    // The other actor points at the recalled actor, exercising reference cleanup.
    const snapshot = store.getState().captureSaveSnapshot();
    store.getState().restoreSaveSnapshot({
      ...snapshot,
      world: {
        ...snapshot.world,
        entities: snapshot.world.entities.map(actor =>
          actor.kind === 'npc-ship' && actor.id === initialIds[1]
            ? { ...actor, navigation: { ...actor.navigation, targetEntityId: initialIds[0] } }
            : actor
        ),
      },
    });
    const before = store.getState().world!;
    const observed = vi.fn();
    store.subscribe(observed);
    expect(store.getState().recallFleet({ recipientEntityIds: [initialIds[0]!, before.playerEntityId] })).toBe(true);
    expect(observed).toHaveBeenCalledTimes(1);
    const one = store.getState().world!;
    expect(one.selectedTargetEntityId).toBeNull();
    expect(one.specialActorSlots).toContain(null);
    const other = one.entities.find(actor => actor.id === initialIds[1]);
    expect(other?.kind === 'npc-ship' && other.navigation.targetEntityId).toBeNull();
    expect(one.actorDeathEvents).toEqual(before.actorDeathEvents);
    expect(one.randomState).toBe(before.randomState);
    expect(view().ships).toHaveLength(2);
    expect(view().releaseOffers).toHaveLength(1);
    store.getState().recallFleet({ recipientEntityIds: ids() });
    const stowed = store.getState().world!;
    expect(stowed.fleet!.ships.every(ship => ship.systemId === null)).toBe(true);
    expect(initializeFleetPresence(stowed, game)).toBe(stowed);
    expect(view().releaseOffers).toHaveLength(0);
    store.getState().restoreSaveSnapshot(JSON.parse(JSON.stringify(store.getState().captureSaveSnapshot())));
    const launchGame = createFleetFixture({ orders, placeOwnedShip: place });
    const launched = launchStowedFleet(store.getState().world!, launchGame)!;
    expect(place.mock.calls.map(call => call[0].name)).toEqual(['Tender', 'Tender']);
    expect(place.mock.calls[1]![0].randomState).toBe(place.mock.results[0]!.value.randomState);
    expect(launched.fleet!.deployments.map(link => [link.ownedShipId, link.orderId])).toEqual([
      ['owned-1', null],
      ['owned-2', null],
    ]);
    expect(launched.fleet!.deployments.every(link => !initialIds.includes(link.entityId))).toBe(true);
  });
  it('respects recall policy and rejects invalid missions without writes or draws', () => {
    const { store, ids } = setup({ ...orders, canRecall: () => false });
    const before = store.getState().world;
    expect(store.getState().recallFleet({ recipientEntityIds: ids() })).toBe(false);
    expect(store.getState().setFleetMission({ missionId: 'foreign', recipientEntityIds: ids() })).toBe(false);
    expect(store.getState().world).toBe(before);
  });
  it('rolls back the whole launch when a later placement fails', () => {
    const { store, ids } = setup();
    store.getState().recallFleet({ recipientEntityIds: ids() });
    const saved = store.getState().captureSaveSnapshot();
    let placements = 0;
    const game = createFleetFixture({
      orders,
      placeOwnedShip: context => {
        placements += 1;
        if (placements === 2) throw Error('Placement rejected.');
        return tenderFleetRules.placeOwnedShip(context);
      },
    });
    const launching = createAppStore(game);
    launching.getState().restoreSaveSnapshot(saved);
    const before = launching.getState().world;
    const published = vi.fn();
    launching.subscribe(published);
    expect(() => launching.getState().launchStowedFleet({ notice: 'Must not publish.' })).toThrow(
      'Placement rejected.'
    );
    expect(placements).toBe(2);
    expect(launching.getState().world).toBe(before);
    expect(published).not.toHaveBeenCalled();
  });
  it('rejects undeclared/missing saved intent and deployed stowed ships before replacement', () => {
    const { store } = setup();
    const before = store.getState().world!;
    const save = store.getState().captureSaveSnapshot();
    const fleet = before.fleet!;
    const { missionId: _mission, ...withoutMission } = fleet.ships[0]!;
    const { orderId: _order, ...withoutOrder } = fleet.deployments[0]!;
    const cases = [
      { ...fleet, ships: [withoutMission, fleet.ships[1]] },
      { ...fleet, deployments: [withoutOrder, fleet.deployments[1]] },
      { ...fleet, ships: [{ ...fleet.ships[0], missionId: 'foreign' }, fleet.ships[1]] },
      { ...fleet, deployments: [{ ...fleet.deployments[0], orderId: 'foreign' }, fleet.deployments[1]] },
      { ...fleet, ships: [{ ...fleet.ships[0], systemId: null }, fleet.ships[1]] },
    ];
    cases.forEach(fleet => {
      expect(() => store.getState().restoreSaveSnapshot({ ...save, world: { ...before, fleet } })).toThrow();
      expect(store.getState().world).toBe(before);
    });
  });
  it('validates declaration uniqueness and complete policies at activation', () => {
    expect(() =>
      createFleetFixture({
        orders: { ...orders, declaredOrders: [...orders.declaredOrders, orders.declaredOrders[0]!] },
      })
    ).toThrow();
    expect(() => createFleetFixture({ orders: { ...orders, declaredMissions: ['survey', 'survey'] } })).toThrow();
    expect(() => createFleetFixture({ orders: { ...orders, canRecall: undefined! } })).toThrow();
  });
  it('keeps order-less fleet state free of new keys and refuses every new operation', () => {
    const game = createFleetFixture();
    const store = createAppStore(game);
    store.getState().startGame('surveyor');
    const offer = selectFleetView(store.getState(), game)!.acquisitionOffers.find(
      row => row.intent.vesselDefinitionId === 3
    )!;
    const before = store.getState().acquireFleetShip(offer.intent)!;
    store.getState().finishVesselPurchase(before);
    expect(Object.hasOwn(before.fleet!.ships[0]!, 'missionId')).toBe(false);
    expect(Object.hasOwn(before.fleet!.deployments[0]!, 'orderId')).toBe(false);
    expect(selectFleetView(store.getState(), game)!.ordersAvailable).toBe(false);
    const recipientEntityIds = before.fleet!.deployments.map(link => link.entityId);
    expect(issueFleetOrder(before, game, { commandId: 'convoy', recipientEntityIds })).toBeNull();
    expect(setFleetMission(before, game, { missionId: 'survey', recipientEntityIds })).toBeNull();
    expect(recallFleet(before, game, { recipientEntityIds })).toBeNull();
    expect(launchStowedFleet(before, game)).toBeNull();
    expect(store.getState().publishFleetNotice('Inert.')).toBe(false);
    const save = store.getState().captureSaveSnapshot();
    expect(() =>
      store.getState().restoreSaveSnapshot({
        ...save,
        world: {
          ...before,
          fleet: { ...before.fleet!, ships: before.fleet!.ships.map(ship => ({ ...ship, missionId: null })) },
        },
      })
    ).toThrow();
    expect(store.getState().world).toBe(before);
  });
  it('projects immutable live-slot order and decision order/selection without permitting decision writes', () => {
    const seen: NpcDecisionContext[] = [];
    const { store, game, ids } = setup();
    store.getState().issueFleetOrder({ commandId: 'convoy', recipientEntityIds: [ids()[0]!] });
    store.getState().selectTarget(ids()[1]!);
    const snapshot = store.getState().captureSaveSnapshot();
    // Deployment storage order is not source live order. Reversing only that
    // join array must not reverse selection/keyboard iteration.
    store.getState().restoreSaveSnapshot({
      ...snapshot,
      world: {
        ...snapshot.world,
        fleet: { ...snapshot.world.fleet!, deployments: [...snapshot.world.fleet!.deployments].reverse() },
      },
    });
    const world = store.getState().world!;
    const view = selectFleetView(store.getState(), game)!;
    expect(view.deployments.map(link => link.entityId)).toEqual(ids().reverse());
    expect(Object.isFrozen(view.deployments[0])).toBe(true);
    const observingGame = createFleetFixture(
      { orders },
      {
        decideNpcCombat: context => {
          seen.push(context);
          return null;
        },
      }
    );
    advanceNpcCombat(
      world,
      { rules: observingGame.rules, definitions: observingGame.catalog, systems: observingGame.definition.systems },
      new Set(world.entities.map(actor => actor.id))
    );
    expect(seen.filter(context => ids().includes(context.self.id)).map(context => context.self.orderId)).toEqual([
      'convoy',
      null,
    ]);
    expect(seen.every(context => context.player.selectedTargetEntityId === world.selectedTargetEntityId)).toBe(true);
    expect(
      seen.filter(context => !ids().includes(context.self.id)).every(context => context.self.orderId === null)
    ).toBe(true);
  });
  it('projects actor-slot cursors and deployment slots, keeping cursors across removal holes', () => {
    const { store, game, view, ids } = setup();
    const world = store.getState().world!;
    expect(view().entrySlotCount).toBe(world.entryActorSlotCount);
    expect(view().slotCursor).toBe(world.specialActorSlots.length);
    view().deployments.forEach(link => expect(world.specialActorSlots[link.slot]).toBe(link.entityId));
    // Recall leaves a hole: the cursor does not move back and the remaining
    // deployment keeps its original slot index.
    const cursor = view().slotCursor;
    const kept = view().deployments[1]!;
    expect(store.getState().recallFleet({ recipientEntityIds: [ids()[0]!] })).toBe(true);
    expect(view().slotCursor).toBe(cursor);
    expect(view().deployments).toEqual([kept]);
    expect(store.getState().world!.specialActorSlots[kept.slot]).toBe(kept.entityId);
    expect(game.rules.fleet!.orders).toBeDefined();
  });
  it('guards terminal sessions and travel locks, and publishes empty-command notices once', () => {
    const { store, ids } = setup();
    const observed = vi.fn();
    store.subscribe(observed);
    expect(
      store.getState().issueFleetOrder({ commandId: 'convoy', recipientEntityIds: [], notice: 'No recipients.' })
    ).toBe(true);
    expect(observed).toHaveBeenCalledTimes(1);
    store.getState().selectDestination({ destinationSystemId: 2 });
    const arrival = store.getState().travelToSelectedDestination()!;
    expect(store.getState().recallFleet({ recipientEntityIds: ids() })).toBe(false);
    expect(store.getState().publishFleetNotice('Locked.')).toBe(false);
    expect(store.getState().world).toBe(arrival);
    store.getState().finishTravel(arrival);
    const save = store.getState().captureSaveSnapshot();
    store.getState().restoreSaveSnapshot({
      ...save,
      world: {
        ...save.world,
        status: 'player-destroyed',
        entities: save.world.entities.map(actor =>
          actor.kind === 'player-ship' ? { ...actor, condition: { ...actor.condition, hull: 0 } } : actor
        ),
      },
    });
    const terminal = store.getState().world;
    expect(store.getState().launchStowedFleet({ notice: 'Locked.' })).toBe(false);
    expect(store.getState().world).toBe(terminal);
  });
});
