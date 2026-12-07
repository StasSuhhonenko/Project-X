/** Optional ownership transactions and saved/visit continuation use independent content. */
import { describe, expect, it, vi } from 'vitest';
import data from '../../modules/demo/public/game/module.json';
import { rules } from '../../modules/demo/rules';
import { createAppStore } from '../../src/app/app-store';
import { createVesselPurchaseLifecycle } from '../../src/app/vessel-purchase-lifecycle';
import { createGameModule } from '../../src/content/game-module';
import { createSaveSnapshot, parseSaveSnapshot } from '../../src/persistence/save-snapshot';
import { nextRandomInteger } from '../../src/random/seeded-random';
import { IDLE_PLAYER_CONTROLS } from '../../src/simulation/commands/player-controls';
import { departActor } from '../../src/simulation/features/departure';
import {
  acquireFleetShip,
  initializeFleetPresence,
  quoteFleetAcquisition,
  releaseFleetShip,
} from '../../src/simulation/features/fleet';
import {
  applyLifecycleHit,
  createLifecycleDefinitions,
  prepareActorHit,
} from '../../src/simulation/features/lifecycle-hit';
import { initializeSystemVisit } from '../../src/simulation/features/system-visit';
import { deriveNpcRandomState } from '../../src/simulation/model/npc-state';
import { parseWorldState, selectPlayerEntity, type WorldState } from '../../src/simulation/model/world-state';
import { selectFleetView } from '../../src/ui/fleet-view';
import { selectVesselOffers } from '../../src/ui/vessel-purchase-view';
import { createFleetFixture, tenderFleetRules } from '../fixtures/fleet-module';

function setup(game = createFleetFixture()) {
  const store = createAppStore(game);
  store.getState().startGame('surveyor');
  const view = () => selectFleetView(store.getState(), game)!;
  const intent = () =>
    view().acquisitionOffers.find(offer => offer.intent.vesselDefinitionId === 3 && !offer.intent.stationEntityId)!
      .intent;
  const buy = () => {
    const next = store.getState().acquireFleetShip(intent());
    expect(next).not.toBeNull();
    store.getState().finishVesselPurchase(next!);
    return next!;
  };
  return { game, store, view, intent, buy };
}
function balance(world: WorldState) {
  return selectPlayerEntity(world).inventory.resources.credits!;
}
const flush = async () => {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
};

describe('optional fleet transactions', () => {
  it('authenticates both offer sources in the same order as Self', () => {
    const { game, store, view } = setup();
    const station = store.getState().world!.entities.find(actor => actor.kind === 'station')!;
    store.getState().selectTarget(station.id);
    expect(view().acquisitionOffers.map(row => [row.intent.vesselDefinitionId, row.intent.stationEntityId])).toEqual(
      selectVesselOffers(store.getState(), game).map(row => [row.intent.vesselDefinitionId, row.intent.stationEntityId])
    );
    const intent = view().acquisitionOffers.find(row => row.intent.stationEntityId)!.intent;
    const source = store.getState().world!;
    expect(acquireFleetShip(source, game, intent)).not.toBeNull();
    store.getState().selectTarget(null);
    expect(acquireFleetShip(store.getState().world!, game, intent)).toBeNull();
    expect(balance(store.getState().world!)).toBe(balance(source));
  });
  it('debits once, preserves the captain and creates one full-strength peaceful actor with its own stream', () => {
    const create = vi.fn(tenderFleetRules.createOwnedShip);
    const place = vi.fn(tenderFleetRules.placeOwnedShip);
    const release = vi.fn(tenderFleetRules.quoteRelease);
    const { game, store, intent } = setup(
      createFleetFixture({ createOwnedShip: create, placeOwnedShip: place, quoteRelease: release })
    );
    const before = store.getState().world!;
    const next = acquireFleetShip(before, game, intent())!;
    expect(balance(next)).toBe(balance(before) - 20);
    expect(selectPlayerEntity(next)).toEqual({
      ...selectPlayerEntity(before),
      inventory: {
        ...selectPlayerEntity(before).inventory,
        resources: { ...selectPlayerEntity(before).inventory.resources, credits: balance(before) - 20 },
      },
    });
    expect(next.fleet!.ships).toEqual([{ id: 'owned-1', definitionId: 3, name: 'Tender', raceId: null, systemId: 1 }]);
    const actor = next.entities.find(actor => actor.id === next.fleet!.deployments[0]!.entityId)!;
    expect(actor).toMatchObject({
      kind: 'npc-ship',
      governmentId: 2,
      encounter: { name: 'Tender', raceId: null },
      combat: { alert: 'peaceful', blameDeath: false, primaryWeaponTimer: null },
      condition: {
        hull: game.catalog.getShipDefinition(3)!.maximumHull,
        shields: game.catalog.getShipDefinition(3)!.maximumShields,
      },
      navigation: { targetEntityId: next.playerEntityId },
      randomState: deriveNpcRandomState(before.nextEntitySequence),
      tradeSeed: null,
    });
    const nameDraw = nextRandomInteger(before.randomState, 7);
    const x = nextRandomInteger(nameDraw.state, 40);
    const y = nextRandomInteger(x.state, 30);
    expect(next.randomState).toBe(y.state);
    expect(next.specialActorSlots.at(-1)).toBe(actor.id);
    expect(create).toHaveBeenCalledTimes(1);
    expect(place).not.toHaveBeenCalled();
    expect(release).not.toHaveBeenCalled();
    expect(acquireFleetShip(next, game, intent())).toBeNull();
    expect(before.fleet!.ships).toHaveLength(0);
    expect(Object.isFrozen(next.fleet!.ships)).toBe(true);
  });
  it('permits two fresh intents with duplicate names but never repeats an old intent or session', () => {
    const { store, intent, buy } = setup();
    const old = intent();
    buy();
    expect(store.getState().acquireFleetShip(old)).toBeNull();
    const next = buy();
    expect(next.fleet!.ships.map(ship => ship.id)).toEqual(['owned-1', 'owned-2']);
    expect(next.fleet!.ships.map(ship => ship.name)).toEqual(['Tender', 'Tender']);
    const staleSession = intent();
    store.getState().restartGame();
    expect(store.getState().acquireFleetShip(staleSession)).toBeNull();
  });
  it.each(['systemId', 'planetEntityId', 'vesselDefinitionId', 'rosterRevision'] as const)(
    'rejects stale %s without payment',
    key => {
      const { store, intent } = setup();
      const before = store.getState().world!;
      const stale = { ...intent(), [key]: key === 'planetEntityId' ? 'entity-999' : 999 };
      expect(store.getState().acquireFleetShip(stale)).toBeNull();
      expect(store.getState().world).toBe(before);
    }
  );
  it('refuses release for a stale roster revision or a module without a release quote', () => {
    const { store, view, buy } = setup();
    buy();
    const stale = view().releaseOffers[0]!.intent;
    const before = buy();
    expect(store.getState().releaseFleetShip(stale)).toBe(false);
    expect(store.getState().world).toBe(before);
    const unsellable = setup(createFleetFixture({ quoteRelease: () => null }));
    const owned = unsellable.buy();
    expect(unsellable.view().releaseOffers).toHaveLength(0);
    expect(
      unsellable.store.getState().releaseFleetShip({
        sessionRevision: unsellable.store.getState().sessionRevision,
        rosterRevision: owned.fleet!.nextOwnedShipSequence,
        ownedShipId: owned.fleet!.ships[0]!.id,
        entityId: owned.fleet!.deployments[0]!.entityId,
      })
    ).toBe(false);
  });
  it.each([-1, Infinity, NaN])('rejects invalid release credit %s without publication', credit => {
    const { store, buy } = setup(
      createFleetFixture({ quoteRelease: () => ({ resourceId: 'credits', credit, releasedGovernmentId: 1 }) })
    );
    const before = buy();
    const fleet = before.fleet!;
    expect(() =>
      store.getState().releaseFleetShip({
        sessionRevision: store.getState().sessionRevision,
        rosterRevision: fleet.nextOwnedShipSequence,
        ownedShipId: fleet.ships[0]!.id,
        entityId: fleet.deployments[0]!.entityId,
      })
    ).toThrow();
    expect(store.getState().world).toBe(before);
  });
  it('retains refusal text and independently rechecks funds without creation draws', () => {
    const create = vi.fn(tenderFleetRules.createOwnedShip);
    const { game, store, intent } = setup(
      createFleetFixture({
        createOwnedShip: create,
        evaluateAcquisition: () => ({ price: { resourceId: 'credits', amount: 10_000 }, refusal: null }),
      })
    );
    const before = store.getState().world!;
    expect(quoteFleetAcquisition(before, game, 3)?.price.amount).toBe(10_000);
    expect(acquireFleetShip(before, game, intent())).toBeNull();
    expect(create).not.toHaveBeenCalled();
    const refused = setup(
      createFleetFixture({
        createOwnedShip: create,
        evaluateAcquisition: () => ({ price: { resourceId: 'credits', amount: 1 }, refusal: 'No licensed crew.' }),
      })
    );
    expect(quoteFleetAcquisition(refused.store.getState().world!, refused.game, 3)?.refusal).toBe('No licensed crew.');
    expect(refused.store.getState().acquireFleetShip(refused.intent())).toBeNull();
    const load = vi.fn().mockResolvedValue(undefined);
    const lifecycle = createVesselPurchaseLifecycle(refused.store, refused.game, vi.fn(), load);
    lifecycle.acquireFleet(refused.intent());
    expect(lifecycle.getSnapshot().fleetMessage).toBe('No licensed crew.');
    expect(load).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });
  it('requires geometry before invoking the policy or debiting', () => {
    const content = structuredClone(data);
    content.starts = content.starts.filter(
      start => start.player.entityDefinitionId !== 3 && start.npcSpawn?.shipDefinitionId !== 3
    );
    content.combatGeometry.entities = content.combatGeometry.entities.filter(row => row.entityDefinitionId !== 3);
    const evaluate = vi.fn(tenderFleetRules.evaluateAcquisition);
    const { game, store, intent } = setup(createFleetFixture({ evaluateAcquisition: evaluate }, {}, content));
    const before = store.getState().world!;
    const input = intent();
    evaluate.mockClear();
    expect(acquireFleetShip(before, game, input)).toBeNull();
    expect(evaluate).not.toHaveBeenCalled();
    expect(store.getState().world).toBe(before);
  });
  it.each([-1, Infinity, NaN])('rejects invalid module price %s atomically', amount => {
    const { store, intent } = setup(
      createFleetFixture({ evaluateAcquisition: () => ({ price: { resourceId: 'credits', amount }, refusal: null }) })
    );
    const before = store.getState().world!;
    expect(() => store.getState().acquireFleetShip(intent())).toThrow();
    expect(store.getState().world).toBe(before);
  });
  it('rejects undeclared governments at activation and release, and invalid creation before publication', () => {
    expect(() => createFleetFixture({ ownedGovernmentId: 999 })).toThrow('declared owned government');
    const badCreation = setup(
      createFleetFixture({
        createOwnedShip: context => ({ ...tenderFleetRules.createOwnedShip(context), position: { x: Infinity, y: 0 } }),
      })
    );
    const before = badCreation.store.getState().world!;
    expect(() => badCreation.store.getState().acquireFleetShip(badCreation.intent())).toThrow();
    expect(badCreation.store.getState().world).toBe(before);
    const badRelease = setup(
      createFleetFixture({ quoteRelease: () => ({ resourceId: 'credits', credit: 1, releasedGovernmentId: 999 }) })
    );
    const bought = badRelease.buy();
    expect(() => badRelease.view()).toThrow('undeclared government');
    expect(badRelease.store.getState().world).toBe(bought);
  });
  it('preflights art through the Self lifecycle and rolls renderer failures back exactly', async () => {
    const { store, game, intent } = setup();
    const before = store.getState().world!;
    const load = vi.fn().mockRejectedValueOnce(Error('missing bitmap')).mockResolvedValue(undefined);
    const lifecycle = createVesselPurchaseLifecycle(store, game, vi.fn(), load);
    lifecycle.acquireFleet(intent());
    expect(lifecycle.getSnapshot().fleetBusy).toBe(true);
    expect(store.getState().world).toBe(before);
    await flush();
    expect(store.getState().world).toBe(before);
    expect(lifecycle.getSnapshot().fleetMessage).toContain('missing bitmap');
    lifecycle.acquireFleet(intent());
    await flush();
    const committed = store.getState().world!;
    expect(committed).not.toBe(before);
    expect(lifecycle.isBusy()).toBe(true);
    lifecycle.onViewError(Error('adapter failed'), selectPlayerEntity(committed).definitionId);
    expect(store.getState().world).toBe(before);
    lifecycle.acquireFleet(intent());
    await flush();
    lifecycle.onViewReady(selectPlayerEntity(before).definitionId);
    expect(lifecycle.isBusy()).toBe(false);
    expect(store.getState().captureSaveSnapshot().world.fleet!.ships).toHaveLength(1);
  });
  it('discards stale asynchronous preflight and duplicate delivery', async () => {
    const { store, game, intent } = setup();
    let ready!: () => void;
    const load = vi.fn(
      () =>
        new Promise<void>(resolve => {
          ready = resolve;
        })
    );
    const lifecycle = createVesselPurchaseLifecycle(store, game, vi.fn(), load);
    lifecycle.acquireFleet(intent());
    lifecycle.acquireFleet(intent());
    expect(load).toHaveBeenCalledTimes(1);
    store.getState().restartGame();
    const restarted = store.getState().world;
    ready();
    await flush();
    expect(store.getState().world).toBe(restarted);
    expect(lifecycle.getSnapshot().fleetMessage).toContain('changed');
  });
  it('releases once, credits once, keeps the actor/name and changes its government and target', () => {
    const { store, view, buy, game } = setup();
    buy();
    const offer = view().releaseOffers[0]!;
    const before = store.getState().world!;
    expect(store.getState().releaseFleetShip({ ...offer.intent, sessionRevision: 0 })).toBe(false);
    expect(store.getState().releaseFleetShip(offer.intent)).toBe(true);
    const after = store.getState().world!;
    expect(balance(after)).toBe(balance(before) + 7);
    expect(after.fleet!.ships).toHaveLength(0);
    expect(after.fleet!.deployments).toHaveLength(0);
    expect(after.entities.find(actor => actor.id === offer.intent.entityId)).toMatchObject({
      governmentId: 1,
      encounter: { name: 'Tender' },
      navigation: { targetEntityId: after.entities.find(actor => actor.kind === 'planet')!.id },
    });
    expect(releaseFleetShip(after, game, offer.intent)).toBeNull();
    expect(store.getState().releaseFleetShip(offer.intent)).toBe(false);
    expect(store.getState().world).toBe(after);
    expect(parseSaveSnapshot(JSON.parse(JSON.stringify(store.getState().captureSaveSnapshot())), game).world).toEqual(
      after
    );
  });
  it('ends only the live link when a module policy departs an owned ship (roster and system kept)', () => {
    const { store, buy, game } = setup();
    const bought = buy();
    const link = bought.fleet!.deployments[0]!;
    const departed = departActor(bought, link.entityId, { code: 'test-departure', message: 'Departed.' });
    expect(departed.entities.some(actor => actor.id === link.entityId)).toBe(false);
    expect(departed.fleet!.deployments).toEqual([]);
    expect(departed.fleet!.ships).toEqual(bought.fleet!.ships);
    // The roster ship reappears on the next entry to its system.
    const revisited = initializeFleetPresence(departed, game);
    expect(revisited.fleet!.deployments.map(row => row.ownedShipId)).toEqual([link.ownedShipId]);
    expect(store.getState().world).toBe(bought);
  });
});

describe('fleet visits, death and persistence', () => {
  it('disposes deployment on travel, preserves purchase location and revisits in roster order', () => {
    const place = vi.fn(tenderFleetRules.placeOwnedShip);
    const { game, store, buy } = setup(createFleetFixture({ placeOwnedShip: place }));
    buy();
    buy();
    const source = store.getState().world!;
    store.getState().selectDestination({ destinationSystemId: 2 });
    const departing = store.getState().world!;
    const arrival = store.getState().travelToSelectedDestination()!;
    expect(arrival.fleet!.ships).toEqual(source.fleet!.ships);
    expect(arrival.fleet!.deployments).toHaveLength(0);
    expect(place).not.toHaveBeenCalled();
    expect(arrival.entities.some(actor => source.fleet!.deployments.some(link => link.entityId === actor.id))).toBe(
      false
    );
    store.getState().rollbackFailedTravel(arrival);
    expect(store.getState().world).toBe(departing);
    const accepted = store.getState().travelToSelectedDestination()!;
    store.getState().finishTravel(accepted);
    store.getState().selectDestination({ destinationSystemId: 1 });
    const returned = store.getState().travelToSelectedDestination()!;
    store.getState().finishTravel(returned);
    expect(place.mock.calls.map(call => call[0].name)).toEqual(['Tender', 'Tender']);
    expect(place.mock.calls[1]![0].randomState).toBe(place.mock.results[0]!.value.randomState);
    expect(returned.fleet!.deployments.map(link => link.ownedShipId)).toEqual(['owned-1', 'owned-2']);
    expect(returned.fleet!.deployments[0]!.entityId).not.toBe(source.fleet!.deployments[0]!.entityId);
    expect(initializeFleetPresence(returned, game)).toBe(returned);
  });
  it('places only matching-system rows, after encounters and before markets/missions', () => {
    const calls: string[] = [];
    const { game, store, buy } = setup(
      createFleetFixture(
        {
          placeOwnedShip: context => {
            calls.push('fleet');
            return tenderFleetRules.placeOwnedShip(context);
          },
        },
        {
          createVisitEncounter: context => {
            calls.push('encounters');
            return { ships: [], randomState: context.randomState };
          },
          createEquipmentMarket: context => {
            calls.push('equipment');
            return { marketAdjustment: 0, randomState: context.randomState };
          },
          createCargoMarket: context => {
            calls.push('commerce');
            return rules.createCargoMarket!(context);
          },
          missions: {
            ...rules.missions!,
            createVisitMissions: context => {
              calls.push('missions');
              return rules.missions!.createVisitMissions(context);
            },
          },
        }
      )
    );
    const bought = buy();
    const base = parseWorldState({
      ...bought,
      missions: null,
      fleet: {
        ...bought.fleet!,
        deployments: [],
        ships: [...bought.fleet!.ships, { ...bought.fleet!.ships[0]!, id: 'owned-2', systemId: 2 }],
        nextOwnedShipSequence: 3,
      },
      specialActorSlots: bought.specialActorSlots.filter(
        id => !bought.fleet!.deployments.some(link => link.entityId === id)
      ),
      entities: bought.entities
        .filter(actor => !bought.fleet!.deployments.some(link => link.entityId === actor.id))
        .map(actor => (actor.kind === 'station' ? { ...actor, commodityMarket: null } : actor)),
    });
    calls.length = 0;
    const entered = initializeSystemVisit(base, game, 'surveyor');
    expect(calls.indexOf('encounters')).toBeLessThan(calls.indexOf('fleet'));
    expect(calls.indexOf('fleet')).toBeLessThan(calls.indexOf('equipment'));
    expect(calls.indexOf('equipment')).toBeLessThan(calls.indexOf('missions'));
    expect(entered.fleet!.deployments.map(link => link.ownedShipId)).toEqual(['owned-1']);
    expect(store.getState().world).toBe(bought);
  });
  it('leaves the exact departure world on failed entry, insufficient fuel and stale route', () => {
    let fail = false;
    const { store, buy } = setup(
      createFleetFixture(
        {},
        {
          createVisitEncounter: context => {
            if (fail) throw Error('entry failed');
            return { ships: [], randomState: context.randomState };
          },
        }
      )
    );
    buy();
    const beforeSelection = store.getState().world!;
    expect(store.getState().travelToSelectedDestination()).toBeNull();
    expect(store.getState().world).toBe(beforeSelection);
    store.getState().selectDestination({ destinationSystemId: 2 });
    const before = store.getState().world!;
    fail = true;
    expect(() => store.getState().travelToSelectedDestination()).toThrow('entry failed');
    expect(store.getState().world).toBe(before);
    fail = false;
    const save = store.getState().captureSaveSnapshot();
    const player = selectPlayerEntity(before);
    store.getState().restoreSaveSnapshot({
      ...save,
      world: {
        ...before,
        entities: before.entities.map(actor =>
          actor.id === player.id
            ? { ...player, inventory: { ...player.inventory, resources: { ...player.inventory.resources, fuel: 0 } } }
            : actor
        ),
      },
    });
    const empty = store.getState().world!;
    expect(store.getState().travelToSelectedDestination()).toBeNull();
    expect(store.getState().world).toBe(empty);
  });
  it.each(['player', 'npc'] as const)('reconciles a linked ship killed by %s exactly once', kind => {
    const { store, game, buy } = setup(createFleetFixture({}, { resolvePrimaryHit: () => ({ hull: 0, shields: 0 }) }));
    buy();
    const before = buy();
    const victim = before.fleet!.deployments[0]!;
    const attacker = kind === 'player' ? { kind } : { kind, id: before.fleet!.deployments[1]!.entityId, sizeClass: 1 };
    const definitions = createLifecycleDefinitions(game.catalog);
    const prepared = prepareActorHit(
      before,
      victim.entityId,
      attacker,
      1,
      game.catalog.getWeaponDefinition(101)!,
      selectPlayerEntity(before).location.position,
      before.cameraZoom,
      game.rules,
      definitions,
      game.definition.systems,
      game.definition.lifecycle
    );
    const after = applyLifecycleHit(before, prepared, definitions, game.definition.progression);
    expect(after.fleet!.ships.map(ship => ship.id)).toEqual(['owned-2']);
    expect(after.fleet!.deployments.map(link => link.ownedShipId)).toEqual(['owned-2']);
    expect(after.entities.some(actor => actor.id === victim.entityId)).toBe(false);
    expect(after.actorDeathEvents.filter(event => event.actorEntityId === victim.entityId)).toHaveLength(1);
    expect(() => applyLifecycleHit(after, prepared, definitions, game.definition.progression)).toThrow(
      'already been consumed'
    );
    expect(after.fleet!.ships).toHaveLength(1);
    expect(createSaveSnapshot(after, 'surveyor', game).world.fleet!.ships).toHaveLength(1);
    expect(store.getState().world).toBe(before);
  });
  it('round trips realized condition and random state without calling creation or placement', () => {
    const create = vi.fn(tenderFleetRules.createOwnedShip),
      place = vi.fn(tenderFleetRules.placeOwnedShip);
    const { game, store, buy } = setup(createFleetFixture({ createOwnedShip: create, placeOwnedShip: place }));
    const bought = buy();
    const actorId = bought.fleet!.deployments[0]!.entityId;
    const damaged = parseWorldState({
      ...bought,
      entities: bought.entities.map(actor =>
        actor.id === actorId && actor.kind === 'npc-ship' ? { ...actor, condition: { hull: 9, shields: 0 } } : actor
      ),
    });
    const saved = createSaveSnapshot(damaged, 'surveyor', game);
    create.mockClear();
    place.mockClear();
    store.getState().restoreSaveSnapshot(JSON.parse(JSON.stringify(saved)));
    expect(store.getState().world).toEqual(damaged);
    expect(create).not.toHaveBeenCalled();
    expect(place).not.toHaveBeenCalled();
  });
  it('rejects malformed roster, joins, foreign governments and capability mismatch before restore', () => {
    const { game, store, buy } = setup();
    const before = buy();
    const save = store.getState().captureSaveSnapshot();
    const fleet = before.fleet!;
    const cases = [
      { ...before, fleet: undefined },
      { ...before, fleet: null },
      { ...before, fleet: { ...fleet, ships: [...fleet.ships, fleet.ships[0]] } },
      { ...before, fleet: { ...fleet, nextOwnedShipSequence: 1 } },
      { ...before, fleet: { ...fleet, ships: [{ ...fleet.ships[0], systemId: 2 }] } },
      { ...before, fleet: { ...fleet, deployments: [...fleet.deployments, fleet.deployments[0]] } },
      { ...before, fleet: { ...fleet, deployments: [{ ...fleet.deployments[0], entityId: 'entity-999' }] } },
      { ...before, fleet: { ...fleet, deployments: [], ships: [{ ...fleet.ships[0], definitionId: 999 }] } },
      {
        ...before,
        entities: before.entities.map(actor =>
          actor.id === fleet.deployments[0]!.entityId && actor.kind === 'npc-ship'
            ? { ...actor, governmentId: 1 }
            : actor
        ),
      },
    ];
    cases.forEach(world => {
      expect(() => store.getState().restoreSaveSnapshot({ ...save, world })).toThrow();
      expect(store.getState().world).toBe(before);
    });
    const absent = createGameModule(data, rules);
    expect(() => parseSaveSnapshot(save, absent)).toThrow('fleet requires');
    expect(() =>
      parseSaveSnapshot(createSaveSnapshot(setup(absent).store.getState().world!, 'surveyor', absent), game)
    ).toThrow('requires saved fleet');
  });
  it('keeps the demo capability absent in world, JSON, views, entry and ticks', () => {
    const game = createGameModule(data, rules);
    const store = createAppStore(game);
    store.getState().startGame('surveyor');
    const before = store.getState().world!;
    expect(Object.hasOwn(before, 'fleet')).toBe(false);
    expect(selectFleetView(store.getState(), game)).toBeNull();
    expect(initializeFleetPresence(before, game)).toBe(before);
    store.getState().advanceWorld(IDLE_PLAYER_CONTROLS);
    const saved = store.getState().captureSaveSnapshot();
    expect(Object.hasOwn(JSON.parse(JSON.stringify(saved)).world, 'fleet')).toBe(false);
    store.getState().restoreSaveSnapshot(saved);
    expect(Object.hasOwn(store.getState().world!, 'fleet')).toBe(false);
  });
});
