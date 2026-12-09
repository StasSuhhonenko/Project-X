/** Neutral fixtures exercise roster writes, live departure and save validation. */
import { describe, expect, it, vi } from 'vitest';
import { createAppStore } from '../../src/app/app-store';
import { createGameModule } from '../../src/content/game-module';
import { createSaveSnapshot, parseSaveSnapshot } from '../../src/persistence/save-snapshot';
import { IDLE_PLAYER_CONTROLS } from '../../src/simulation/commands/player-controls';
import { advanceActorDepartures, beginActorDeparture } from '../../src/simulation/features/departure';
import { captureFleetShip } from '../../src/simulation/features/fleet';
import { applyFleetManagement, selectFleetManagementStations } from '../../src/simulation/features/fleet-management';
import {
  applyLifecycleHit,
  createLifecycleDefinitions,
  prepareActorHit,
} from '../../src/simulation/features/lifecycle-hit';
import { parseWorldState, selectPlayerEntity, type WorldState } from '../../src/simulation/model/world-state';
import { createStartConstructionIntent, selectConstructionView } from '../../src/ui/construction-view';
import { selectFleetManagementView } from '../../src/ui/fleet-management-view';
import {
  createFleetManagementFixture,
  MANAGEMENT_TICKS,
  managementOrders,
  managementRules,
  MISSION_IDS,
} from '../fixtures/fleet-management-module';
import { createFleetFixture } from '../fixtures/fleet-module';

function setup() {
  const fixture = createFleetManagementFixture();
  const { world, store, game } = fixture;
  const [stationEntityId] = selectFleetManagementView(store.getState(), game)!.stationEntityIds;
  return {
    ...fixture,
    stationEntityId: stationEntityId!,
    reload: () => roundTrip(store),
    station: () => world().entities.find(actor => actor.id === stationEntityId)!,
  };
}

function roundTrip(store: ReturnType<typeof createAppStore>) {
  const captured = store.getState().captureSaveSnapshot();
  store.getState().restoreSaveSnapshot(JSON.parse(JSON.stringify(captured)));
  return store.getState().world!;
}

function expectOutcomeFree(before: WorldState, after: WorldState) {
  expect(after.randomState).toBe(before.randomState);
  expect(after.lifecycle).toEqual(before.lifecycle);
  expect(after.progression).toEqual(before.progression);
  expect(after.actorDeathEvents).toEqual(before.actorDeathEvents);
  expect(after.scheduledNotices).toEqual(before.scheduledNotices);
  expect(selectPlayerEntity(after)).toEqual(selectPlayerEntity(before));
  const streams = new Map(
    before.entities.filter(actor => actor.kind === 'npc-ship').map(actor => [actor.id, actor.randomState])
  );
  expect(
    after.entities
      .filter(actor => actor.kind === 'npc-ship')
      .every(actor => actor.randomState === streams.get(actor.id))
  ).toBe(true);
}

describe('fleet management access', () => {
  it('validates declarations once and freezes the ordered stops, including unsupported ones', () => {
    expect(() => createFleetFixture({ management: managementRules })).toThrow('requires fleet orders');
    expect(() =>
      createFleetFixture({ management: { ...managementRules, opensManagement: undefined! }, orders: managementOrders })
    ).toThrow('access policy');
    const invalid = [
      { destinationSystemIds: [2, 2], departureTicks: 3 },
      { destinationSystemIds: [0], departureTicks: 3 },
      { destinationSystemIds: [1.5], departureTicks: 3 },
      { destinationSystemIds: [2], departureTicks: -1 },
      { destinationSystemIds: [2], departureTicks: 1.5 },
    ];
    invalid.forEach(declarations =>
      expect(() =>
        createFleetFixture({ orders: managementOrders, management: { ...managementRules, declarations } })
      ).toThrow()
    );
    const { game, store } = setup();
    expect(Object.isFrozen(game.rules.fleet!.management!.declarations.destinationSystemIds)).toBe(true);
    expect(selectFleetManagementView(store.getState(), game)!.destinations).toEqual([
      { systemId: 3, sendable: true },
      { systemId: 82, sendable: false },
      { systemId: 1, sendable: true },
      { systemId: 2, sendable: true },
    ]);
  });

  it('admits slot-ordered foreign stations independently of selection and revokes a station targeting the player', () => {
    const { game, store, world, stationEntityId, station, buy, jump } = setup();
    const row = buy();
    const [link] = world().fleet!.deployments;
    const intent = { kind: 'set-mission', stationEntityId, ownedShipId: row.id, missionId: MISSION_IDS[0] } as const;
    expect(selectFleetManagementView(store.getState(), game)!.rows[0]!.standing).toBe(-3);
    store.getState().selectTarget(link!.entityId);
    expect(store.getState().manageFleet(intent)).toBe(true);
    expect(world().selectedTargetEntityId).toBe(link!.entityId);
    const facility = station();
    expect(facility.kind).toBe('station');
    if (facility.kind !== 'station' || !facility.combat) throw Error('Expected a combat-enabled fixture station.');
    const setTarget = (targetEntityId: string, cloaked = false) => {
      const worldState = world();
      store.getState().restoreSaveSnapshot(
        createSaveSnapshot(
          {
            ...worldState,
            entities: worldState.entities.map(actor =>
              actor.id === facility.id
                ? {
                    ...facility,
                    combat: {
                      ...facility.combat!,
                      state: { ...facility.combat!.state, cloaked },
                      navigation: { ...facility.combat!.navigation, targetEntityId },
                    },
                  }
                : actor
            ),
          },
          'surveyor',
          game
        )
      );
    };
    setTarget(link!.entityId, true);
    expect(selectFleetManagementStations(world(), game).map(actor => actor.id)).toEqual([stationEntityId]);
    setTarget(world().playerEntityId);
    const before = world();
    expect(selectFleetManagementView(store.getState(), game)).toBeNull();
    expect(store.getState().manageFleet({ ...intent, missionId: MISSION_IDS[1] })).toBe(false);
    expect(world()).toBe(before);

    const arrived = jump(3);
    const ids = selectFleetManagementStations(arrived, game).map(actor => actor.id);
    expect(ids).toEqual(
      arrived.specialActorSlots.filter(id =>
        arrived.entities.some(actor => actor.id === id && actor.kind === 'station')
      )
    );
    expect(ids).toHaveLength(2);
    expect(store.getState().manageFleet({ ...intent, missionId: MISSION_IDS[1] })).toBe(false);
  });

  it('rejects pending, destroyed and non-qualifying station definitions', () => {
    const { game, store, world, buy, jump, stationEntityId } = setup();
    const row = buy();
    const intent = { kind: 'set-mission', stationEntityId, ownedShipId: row.id, missionId: MISSION_IDS[0] } as const;
    const rejected = createGameModule(game.definition, {
      ...game.rules,
      fleet: {
        ...game.rules.fleet!,
        management: { ...managementRules, opensManagement: context => context.stationDefinitionId === 702 },
      },
    });
    expect(applyFleetManagement(world(), rejected, intent)).toBeNull();
    expect(selectFleetManagementView(store.getState(), rejected)).toBeNull();

    store.getState().selectTarget(stationEntityId);
    const construction = () => selectConstructionView(store.getState(), game)!;
    expect(store.getState().purchasePlan(construction().offers[0]!.purchaseIntent)).toBe(true);
    expect(
      store.getState().startConstruction(createStartConstructionIntent(construction(), 0, 'Survey Station', null)!)
    ).toBe(true);
    const pending = world().construction!.deployments[0]!;
    expect(store.getState().manageFleet({ ...intent, stationEntityId: pending.entityId })).toBe(false);
    jump(2);
    jump(1);
    const complete = world().construction!.deployments[0]!;
    expect(complete.stationId).toBe(pending.stationId);
    const builtIntent = { ...intent, stationEntityId: complete.entityId };
    expect(store.getState().manageFleet(builtIntent)).toBe(true);
    const before = world();
    const player = selectPlayerEntity(before);
    const definitions = createLifecycleDefinitions(game.catalog);
    const hit = prepareActorHit(
      before,
      complete.entityId,
      { kind: 'player' },
      1,
      { ...game.catalog.getWeaponDefinition(101)!, baseDamage: 100000 },
      player.location.position,
      before.cameraZoom,
      game.rules,
      definitions,
      game.definition.systems,
      game.definition.lifecycle
    );
    const destroyed = applyLifecycleHit(before, hit, definitions, game.definition.progression);
    expect(destroyed.construction!.stations[0]!.phase.kind).toBe('destroyed');
    expect(applyFleetManagement(destroyed, game, { ...builtIntent, missionId: MISSION_IDS[1] })).toBeNull();
    expect(selectFleetManagementStations(destroyed, game).map(actor => actor.id)).not.toContain(complete.entityId);
  });
});

describe('station-bound fleet transactions', () => {
  it('sends a live convoy with one publication, holds an inert warp-out through reload, and re-enters at its destination', () => {
    const { world, store, game, stationEntityId, buy, jump, reload } = setup();
    const ship = buy();
    const incoming = buy();
    const [link, other] = world().fleet!.deployments;
    const entityId = link!.entityId;
    store.getState().issueFleetOrder({ commandId: 'convoy', recipientEntityIds: [entityId] });
    store.getState().setFleetMission({ missionId: MISSION_IDS[0], recipientEntityIds: [entityId] });
    store.getState().selectTarget(entityId);
    const initial = world();
    store.getState().restoreSaveSnapshot(
      createSaveSnapshot(
        {
          ...initial,
          entities: initial.entities.map(actor =>
            actor.kind === 'npc-ship' && actor.id === other!.entityId
              ? { ...actor, navigation: { ...actor.navigation, targetEntityId: entityId } }
              : actor
          ),
        },
        'surveyor',
        game
      )
    );
    const before = world();
    const published = vi.fn();
    const unsubscribe = store.subscribe(published);
    const intent = { kind: 'send', stationEntityId, ownedShipId: ship.id } as const;
    [1, 4, 82, -1].forEach(destinationSystemId =>
      expect(store.getState().manageFleet({ ...intent, destinationSystemId })).toBe(false)
    );
    expect(store.getState().manageFleet({ ...intent, destinationSystemId: 3, ownedShipId: 'owned-999' })).toBe(false);
    expect(store.getState().manageFleet({ ...intent, destinationSystemId: 3, stationEntityId: 'entity-999' })).toBe(
      false
    );
    expect(world()).toBe(before);
    expect(published).not.toHaveBeenCalled();
    expect(store.getState().manageFleet({ ...intent, destinationSystemId: 3 })).toBe(true);
    unsubscribe();
    expect(published).toHaveBeenCalledOnce();
    const leaving = world();
    const slot = before.specialActorSlots.indexOf(entityId);
    expect(leaving.fleet!.deployments.map(row => row.ownedShipId)).toEqual([incoming.id]);
    expect(leaving.fleet!.ships[0]).toEqual({ ...ship, systemId: 3, missionId: MISSION_IDS[0] });
    expect(leaving.specialActorSlots[slot]).toBe(entityId);
    expect(leaving.selectedTargetEntityId).toBeNull();
    expect(leaving.entities.find(actor => actor.id === entityId)).toMatchObject({
      departure: { elapsedTicks: 0, durationTicks: MANAGEMENT_TICKS, notice: null },
    });
    expectOutcomeFree(before, leaving);
    expect(reload()).toEqual(leaving);
    store.getState().advanceWorld(IDLE_PLAYER_CONTROLS);
    expect(world().entities.find(actor => actor.id === entityId)).toMatchObject({ departure: { elapsedTicks: 1 } });
    const midWarp = world();
    expect(reload()).toEqual(midWarp);
    const completed = Array.from({ length: MANAGEMENT_TICKS - 1 }).reduce<WorldState>(
      current => advanceActorDepartures(current),
      world()
    );
    expect(completed.specialActorSlots[slot]).toBeNull();
    expect(completed.entities.find(actor => actor.id === entityId)).toBeUndefined();
    expect(completed.entities.find(actor => actor.id === other!.entityId)).toMatchObject({
      navigation: { targetEntityId: null },
    });
    expectOutcomeFree(world(), completed);
    // Jump before the active countdown finishes. It must not follow the old convoy order.
    expect(jump(2).fleet!.deployments).toHaveLength(0);
    expect(jump(1).fleet!.deployments.map(row => row.ownedShipId)).toEqual([incoming.id]);
    const destination = jump(3);
    expect(destination.fleet!.deployments).toEqual([
      { ownedShipId: ship.id, entityId: expect.any(String), orderId: null },
    ]);
    expect(destination.fleet!.deployments[0]!.entityId).not.toBe(entityId);
    expect(selectFleetManagementView(store.getState(), game)!.rows[0]).toMatchObject({
      standing: 5,
      missionId: MISSION_IDS[0],
    });
  });

  it.each(['remote', 'stored'] as const)('sends a %s row into the current system for next entry only', origin => {
    const { store, world, buy, jump, reload, stationEntityId } = setup();
    const row = buy();
    if (origin === 'stored')
      store.getState().recallFleet({ recipientEntityIds: [world().fleet!.deployments[0]!.entityId] });
    if (origin === 'remote') {
      expect(
        store.getState().manageFleet({ kind: 'send', stationEntityId, ownedShipId: row.id, destinationSystemId: 3 })
      ).toBe(true);
      jump(2);
      jump(1);
    }
    const station = world().entities.find(actor => actor.kind === 'station')!;
    const before = world();
    expect(
      store
        .getState()
        .manageFleet({ kind: 'send', stationEntityId: station.id, ownedShipId: row.id, destinationSystemId: 1 })
    ).toBe(true);
    const sent = world();
    expectOutcomeFree(before, sent);
    expect(sent.fleet!.ships).toEqual([{ ...row, systemId: 1 }]);
    expect(sent.fleet!.deployments).toEqual([]);
    expect(sent.nextEntitySequence).toBe(before.nextEntitySequence);
    expect(reload()).toEqual(sent);
    expect(jump(2).fleet!.deployments).toHaveLength(0);
    expect(jump(1).fleet!.deployments).toHaveLength(1);
  });

  it.each(['live', 'stored', 'remote', 'local without deployment'] as const)(
    'decommissions a %s row without effects or ID reuse',
    origin => {
      const { store, world, buy, reload, stationEntityId } = setup();
      const row = buy();
      const entityId = world().fleet!.deployments[0]!.entityId;
      if (origin === 'stored' || origin === 'local without deployment') {
        store.getState().recallFleet({ recipientEntityIds: [entityId] });
        if (origin === 'local without deployment')
          store.getState().manageFleet({ kind: 'send', stationEntityId, ownedShipId: row.id, destinationSystemId: 1 });
      }
      if (origin === 'remote')
        store.getState().manageFleet({ kind: 'send', stationEntityId, ownedShipId: row.id, destinationSystemId: 3 });
      const before = world();
      const intent = { kind: 'decommission', stationEntityId, ownedShipId: row.id } as const;
      const publish = vi.fn();
      const unsubscribe = store.subscribe(publish);
      expect(store.getState().manageFleet(intent)).toBe(true);
      expect(store.getState().manageFleet(intent)).toBe(false);
      unsubscribe();
      expect(publish).toHaveBeenCalledOnce();
      const after = world();
      expectOutcomeFree(before, after);
      expect(after.fleet!.ships).toHaveLength(0);
      expect(after.fleet!.deployments).toHaveLength(0);
      expect(after.fleet!.nextOwnedShipSequence).toBe(before.fleet!.nextOwnedShipSequence);
      if (origin === 'live')
        expect(after.entities.find(actor => actor.id === entityId)).toMatchObject({ departure: { notice: null } });
      expect(reload()).toEqual(after);
      expect(buy().id).toBe(`owned-${before.fleet!.nextOwnedShipSequence}`);
    }
  );

  it('writes missions for live, remote and stored rows while preserving the live actor and fleet order notices', () => {
    const { store, world, buy, reload, stationEntityId, game } = setup();
    const live = buy();
    const remote = buy();
    const stored = buy();
    const [liveLink, , storedLink] = world().fleet!.deployments;
    store.getState().issueFleetOrder({ commandId: 'convoy', recipientEntityIds: [liveLink!.entityId] });
    // Local orders still filter non-live and duplicate recipients, and can clear a mission.
    store.getState().recallFleet({ recipientEntityIds: [storedLink!.entityId] });
    store.getState().manageFleet({ kind: 'send', stationEntityId, ownedShipId: remote.id, destinationSystemId: 3 });
    expect(
      store.getState().setFleetMission({
        missionId: MISSION_IDS[0],
        recipientEntityIds: [liveLink!.entityId, storedLink!.entityId, liveLink!.entityId],
        notice: 'Sample.',
      })
    ).toBe(true);
    expect(world().fleet!.ships.map(ship => ship.missionId)).toEqual([MISSION_IDS[0], null, null]);
    expect(selectPlayerEntity(world()).feedback.notice?.message).toBe('Sample.');
    expect(store.getState().setFleetMission({ missionId: null, recipientEntityIds: [liveLink!.entityId] })).toBe(true);
    const before = world();
    [live, remote, stored].forEach(ship => {
      const observe = vi.fn();
      const unsubscribe = store.subscribe(observe);
      const intent = { kind: 'set-mission', stationEntityId, ownedShipId: ship.id, missionId: MISSION_IDS[1] } as const;
      expect(store.getState().manageFleet(intent)).toBe(true);
      expect(store.getState().manageFleet(intent)).toBe(false);
      expect(store.getState().manageFleet({ ...intent, missionId: 'foreign' })).toBe(false);
      unsubscribe();
      expect(observe).toHaveBeenCalledOnce();
    });
    const after = world();
    expectOutcomeFree(before, after);
    expect(after.entities).toEqual(before.entities);
    expect(after.fleet!.deployments).toEqual(before.fleet!.deployments);
    expect(after.fleet!.deployments[0]!.orderId).toBe('convoy');
    expect(after.fleet!.ships.map(ship => ship.missionId)).toEqual([MISSION_IDS[1], MISSION_IDS[1], MISSION_IDS[1]]);
    expect(reload()).toEqual(after);
    const view = selectFleetManagementView(store.getState(), game)!;
    expect(view.rows.map(row => row.standing)).toEqual([-3, 5, null]);
    expect(Object.isFrozen(view.rows[0])).toBe(true);
    store.getState().selectTarget(liveLink!.entityId);
    store.getState().advanceWorld(IDLE_PLAYER_CONTROLS);
    expect(selectFleetManagementView(store.getState(), game)).toBe(view);
  });

  it('guards existing ordinary warp-outs and supports immediate silent removal', () => {
    const { store, game, world, buy, stationEntityId } = setup();
    const ownedShipId = buy().id;
    const entityId = world().fleet!.deployments[0]!.entityId;
    const ordinary = beginActorDeparture(world(), entityId, {
      durationTicks: 3,
      code: 'departed',
      message: 'Leaving.',
    });
    const intent = { kind: 'decommission', stationEntityId, ownedShipId } as const;
    expect(applyFleetManagement(ordinary, game, intent)).toBeNull();
    expect(applyFleetManagement(ordinary, game, { ...intent, kind: 'send', destinationSystemId: 3 })).toBeNull();
    expect(
      applyFleetManagement(ordinary, game, { ...intent, kind: 'set-mission', missionId: MISSION_IDS[0] })
    ).not.toBeNull();
    expect(store.getState().world!.entities.some(actor => actor.id === entityId)).toBe(true);
    const immediate = createGameModule(game.definition, {
      ...game.rules,
      fleet: {
        ...game.rules.fleet!,
        management: { ...managementRules, declarations: { ...managementRules.declarations, departureTicks: 0 } },
      },
    });
    const gone = applyFleetManagement(world(), immediate, intent)!;
    expect(gone.entities.some(actor => actor.id === entityId)).toBe(false);
    expect(gone.specialActorSlots).not.toContain(entityId);
    expectOutcomeFree(world(), gone);
  });

  it('saves a captured authored actor and rejects forged silent departures', () => {
    const { store, game, world } = createFleetManagementFixture(managementRules, 'signal-weaver');
    const actor = world().entities.find(
      entity => entity.kind === 'npc-ship' && !entity.generation && !entity.encounter
    )!;
    const captured = captureFleetShip(world(), game, actor.id);
    const linked = captured.fleet!.deployments[0]!;
    const station = selectFleetManagementStations(captured, game)[0]!;
    const savedCaptured = createSaveSnapshot(captured, 'signal-weaver', game);
    store.getState().restoreSaveSnapshot(savedCaptured);
    expect(
      store
        .getState()
        .manageFleet({ kind: 'decommission', stationEntityId: station.id, ownedShipId: linked.ownedShipId })
    ).toBe(true);
    const silent = store.getState().captureSaveSnapshot();
    expect(roundTrip(store)).toEqual(silent.world);
    expect(() => parseSaveSnapshot({ ...silent, saveSchemaVersion: 20 }, game)).toThrow();
    expect(() => parseWorldState({ ...silent.world, fleet: captured.fleet })).toThrow('no fleet deployment');
    expect(() =>
      parseWorldState({
        ...silent.world,
        specialActorSlots: silent.world.specialActorSlots.map(id => (id === actor.id ? null : id)),
      })
    ).toThrow('slotted actor');
    const alterActor = (state: WorldState, update: object) => ({
      ...state,
      entities: state.entities.map(entity => (entity.id === actor.id ? { ...entity, ...update } : entity)),
    });
    expect(() =>
      parseSaveSnapshot(
        {
          ...silent,
          world: alterActor(silent.world, {
            departure: { elapsedTicks: 0, durationTicks: MANAGEMENT_TICKS + 1, notice: null },
          }),
        },
        game
      )
    ).toThrow('declared warp duration');
    expect(() =>
      parseSaveSnapshot(
        {
          ...silent,
          world: alterActor(silent.world, { governmentId: 1 }),
        },
        game
      )
    ).toThrow('owned allegiance');
    expect(() =>
      parseSaveSnapshot(
        {
          ...silent,
          world: alterActor(silent.world, { departure: null }),
        },
        game
      )
    ).toThrow('no matching authored start');
    const { management: _management, ...ordersOnly } = game.rules.fleet!;
    const otherGame = createGameModule(game.definition, { ...game.rules, fleet: ordersOnly });
    expect(() => parseSaveSnapshot(silent, otherGame)).toThrow('requires fleet management');
  });
});
