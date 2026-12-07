import { describe, expect, it, vi } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import { assignSystemGovernments, selectSystemGovernments } from '@engine/features/governments/governments';
import { settleProductionArrival } from '@engine/features/production/production';
import { createSaveSnapshot, parseSaveSnapshot } from '@engine/persistence/save-snapshot';
import type { GameRules } from '@engine/simulation/contracts/game-rules';
import { boardSelectedShip } from '@engine/simulation/features/boarding';
import { startConstruction } from '@engine/simulation/features/construction';
import { effectivePresentationDefinition } from '@engine/simulation/features/effective-stations';
import { assessEquipment } from '@engine/simulation/features/equipment';
import { quoteFleetAcquisition } from '@engine/simulation/features/fleet';
import { createLifecycleDefinitions, prepareActorHit } from '@engine/simulation/features/lifecycle-hit';
import { advanceNpcCombat, applyPlayerShotResponse } from '@engine/simulation/features/npc-combat';
import { inspectVesselOffer } from '@engine/simulation/features/vessel-purchase';
import { initializeVisitEncounters } from '@engine/simulation/features/visit-encounters';
import { createEncounterActor } from '@engine/simulation/model/encounter-actor';
import { parseWorldState, selectPlayerEntity } from '@engine/simulation/model/world-state';
import { selectConstructionView } from '@engine/ui/construction-view';
import { selectPlanetContactView } from '@engine/ui/contact-selector';
import { selectEquipmentView } from '@engine/ui/equipment-view';
import { createContactReadModel } from '../features/contact/ui/contact-read-model';
import { planetHailRefusal } from '../features/contact/ui/hail-access';
import { lifecycleMetadata, standingFanoutSystemIds } from '../features/population/lifecycle-content';
import { validateGeneratedActor } from '../features/population/station-lifecycle';
import pack from '../public/game/module.json';
import { rules } from '../rules';

function setup(extra: Partial<GameRules> = {}) {
  const game = createGameModule(pack, {
    ...rules,
    governments: { classificationIds: [101, 202], classifyEntry: () => 101 },
    ...extra,
  });
  const store = createAppStore(game);
  store.getState().startGame('earth-officer');
  const world = store.getState().world!;
  const transfer = (governmentId = 16) =>
    assignSystemGovernments(world, game, [{ systemId: 1, governmentId, opposingGovernmentId: 3 }]);
  return { game, store, world, transfer };
}

describe('current system government consumers', () => {
  it('updates planet contact and refused-hail scans through the presentation boundary', () => {
    const { game, store, transfer } = setup();
    const world = transfer(2);
    const contact = selectPlanetContactView({ ...store.getState(), world }, game.definition)!;
    const definition = effectivePresentationDefinition(world.construction, game, world.governments);
    expect(createContactReadModel(contact, definition).texts.govttype).toBe('Klingon Empire');
    expect(planetHailRefusal(contact, definition)).toContain('Government: Klingon Empire');
    expect(game.definition.systems[0]!.governmentId).toBe(1);
  });

  it('changes equipment refusal and view currency fact at an already-live station', () => {
    const { game, store, world, transfer } = setup();
    const station = world.entities.find(row => row.kind === 'station' && row.stationId === 'earth-7')!;
    const select = (state: typeof world) =>
      parseWorldState({
        ...state,
        selectedTargetEntityId: station.id,
        entities: state.entities.map(row =>
          row.kind !== 'player-ship'
            ? row
            : {
                ...row,
                inventory: { ...row.inventory, resources: { ...row.inventory.resources, latinum: 100000 } },
                equipment: { ...row.equipment!, marketAdjustment: 0 },
              }
        ),
      });
    const ordinary = select(world);
    expect(assessEquipment(ordinary, game, 1, 'purchase').price?.resourceId).toBe('latinum');
    const owned = select(transfer());
    expect(assessEquipment(owned, game, 1, 'purchase').refusal).toBe('unavailable');
    expect(selectEquipmentView({ ...store.getState(), world: owned }, game)?.governmentId).toBe(16);
    expect(owned.entities.find(row => row.id === station.id)).toEqual(station);
  });

  it('changes vessel currency, fleet local gate, and offscreen empire population facts', () => {
    const acquire = vi.fn(rules.fleet!.evaluateAcquisition);
    const { game, world, transfer } = setup({ fleet: { ...rules.fleet!, evaluateAcquisition: acquire } });
    expect(inspectVesselOffer(world, game, 7)?.resourceId).toBe('latinum');
    const owned = assignSystemGovernments(transfer(), game, [{ systemId: 12, governmentId: 16 }]);
    expect(inspectVesselOffer(owned, game, 7)?.resourceId).toBe('deuranium');
    quoteFleetAcquisition(owned, game, 7);
    expect(acquire.mock.calls.at(-1)?.[0]).toMatchObject({ localGovernmentId: 16, system: { governmentId: 16 } });
    expect(acquire.mock.calls.at(-1)?.[0].empire.find(row => row.systemId === 12)?.governmentId).toBe(16);
    expect(
      quoteFleetAcquisition(assignSystemGovernments(world, game, [{ systemId: 1, governmentId: null }]), game, 7)
    ).toBeNull();
  });

  it('changes construction view, purchase policy and begin policy facts', () => {
    const evaluateStart = vi.fn(rules.construction!.evaluateStart);
    const purchase = vi.fn(rules.construction!.evaluatePlanPurchase);
    const { game, store, world, transfer } = setup({
      construction: { ...rules.construction!, evaluateStart, evaluatePlanPurchase: purchase },
    });
    const station = world.entities.find(row => row.kind === 'station' && row.stationId === 'earth-stardock-alpha')!;
    const owned = parseWorldState({
      ...transfer(),
      selectedTargetEntityId: station.id,
      construction: { ...world.construction!, plans: [70, ...world.construction!.plans.slice(1)] },
    });
    const view = selectConstructionView({ ...store.getState(), world: owned }, game)!;
    expect(view.governmentId).toBe(16);
    expect(purchase.mock.calls.at(-1)?.[0].system.governmentId).toBe(16);
    startConstruction(owned, game, store.getState().sessionRevision, {
      sessionRevision: store.getState().sessionRevision,
      revision: owned.construction!.revision,
      structureDefinitionId: 70,
      planIndex: 0,
      name: 'Transferred site',
      destinationSystemId: null,
    });
    expect(evaluateStart.mock.calls.at(-1)?.[0]).toMatchObject({ localGovernmentId: 16, system: { governmentId: 16 } });
  });

  it('supplies current local/opponent and live station allegiance to every combat projection', () => {
    const decideNpcCombat = vi.fn<NonNullable<GameRules['decideNpcCombat']>>(() => null);
    const respond = vi.fn<NonNullable<GameRules['respondToPlayerShot']>>(() => null);
    const { game, world, transfer } = setup({ decideNpcCombat, respondToPlayerShot: respond });
    const owned = transfer(2);
    advanceNpcCombat(
      owned,
      {
        rules: game.rules,
        definitions: game.catalog,
        systems: game.definition.systems,
        lifecycle: game.definition.lifecycle,
        combatGeometry: game.definition.combatGeometry,
      },
      new Set(world.entities.map(row => row.id))
    );
    const station = owned.entities.find(row => row.kind === 'station' && row.combat)!;
    const previous = selectPlayerEntity(owned).armament;
    applyPlayerShotResponse(
      owned,
      previous,
      {
        ...previous,
        shotSequence: 1,
        lastAcceptedShot: { sequence: 1, tick: 1, weaponDefinitionId: 1, targetEntityId: station.id },
      },
      game.rules,
      null,
      game.definition.systems
    );
    expect(respond.mock.calls.at(-1)?.[0].actor.governmentId).toBe(2);
    const contexts = decideNpcCombat.mock.calls.map(call => call[0]);
    expect(contexts.length).toBeGreaterThan(1);
    contexts.forEach(context => {
      expect(context).toMatchObject({ localGovernmentId: 2, opposingGovernmentId: 3 });
      expect(context.slots.filter(row => row?.kind === 'station').every(row => row?.governmentId === 2)).toBe(true);
    });
    expect(
      contexts.filter(context => context.self.kind === 'station').every(context => context.self.governmentId === 2)
    ).toBe(true);
  });

  it('supplies current ownership to boarding and lifecycle hits while retaining declared authentication', () => {
    const resolveBoarding = vi.fn(rules.boarding!.resolveBoarding);
    const hit = vi.fn(rules.resolveLifecycleHit!);
    const { game, world, transfer } = setup({
      boarding: { ...rules.boarding!, assessBoarding: () => ({ eligible: true, inBeamRange: true }), resolveBoarding },
      resolveLifecycleHit: hit,
    });
    const target = world.entities.find(row => row.kind === 'npc-ship')!;
    const owned = parseWorldState({ ...transfer(2), selectedTargetEntityId: target.id });
    boardSelectedShip(owned, game);
    expect(resolveBoarding.mock.calls.at(-1)?.[0]).toMatchObject({ localGovernmentId: 2, opposingGovernmentId: 3 });
    const station = owned.entities.find(row => row.kind === 'station')!;
    prepareActorHit(
      owned,
      station.id,
      { kind: 'player' },
      1,
      game.catalog.getWeaponDefinition(1)!,
      selectPlayerEntity(owned).location.position,
      1,
      game.rules,
      createLifecycleDefinitions(game.catalog),
      game.definition.systems,
      game.definition.lifecycle
    );
    expect(hit.mock.calls.at(-1)?.[0]).toMatchObject({
      system: { governmentId: 2, opposingGovernmentId: 3 },
      declaredSystem: { governmentId: 1, opposingGovernmentId: 2 },
      actor: { governmentId: 2 },
    });
  });

  it('supplies current entry encounter and production facts, including attacker names', () => {
    const encounter = vi.fn(rules.createVisitEncounter!);
    const settle = vi.fn(rules.production!.settleArrival);
    const { game, transfer } = setup({
      createVisitEncounter: encounter,
      production: { ...rules.production!, settleArrival: settle },
    });
    const owned = transfer();
    initializeVisitEncounters(owned, game);
    expect(encounter.mock.calls.at(-1)?.[0].system).toMatchObject({ governmentId: 16, opposingGovernmentId: 3 });
    settleProductionArrival(
      owned,
      { ...game, lifecycle: game.definition.lifecycle },
      { originSystemId: 1, destinationSystemId: 12, durationDays: 0, advanceDays: 0 }
    );
    expect(settle.mock.calls.at(-1)?.[0].systems.find(row => row.systemId === 1)).toMatchObject({
      governmentId: 16,
      opposingGovernmentId: 3,
    });
  });

  it('moves transferred systems between standing fan-out groups and keeps absent special defaults', () => {
    const { game, transfer } = setup();
    const systems = game.definition.systems.map(system => ({
      systemId: system.id,
      governmentId: selectSystemGovernments(transfer(2), system).governmentId,
    }));
    expect(standingFanoutSystemIds(1, systems)).not.toContain(1);
    expect(standingFanoutSystemIds(2, systems)).toContain(1);
    const absent = lifecycleMetadata.governments.find(row => row.systemId === 51)!;
    if (absent.governmentId !== 0 && absent.governmentId !== 12 && absent.governmentId !== 16)
      expect(standingFanoutSystemIds(absent.governmentId, systems)).toContain(51);
  });

  it('round-trips both pre-transfer and post-transfer defender birth identities', () => {
    const { game, transfer } = setup();
    let world = transfer(2);
    const player = selectPlayerEntity(world);
    const actors = [
      { governmentId: 1, definitionId: 33, raceId: 2, name: 'ISS Miranda' },
      { governmentId: 2, definitionId: 39, raceId: 3, name: 'IKC Miranda' },
    ].map((birth, index) => {
      const { governmentId, definitionId, name, raceId } = birth;
      const vessel = game.catalog.getShipDefinition(definitionId)!;
      const actor = createEncounterActor(
        world.nextEntitySequence + index,
        1,
        vessel,
        governmentId,
        { name, raceId },
        { position: player.location.position, rotationDegrees: 0 },
        player.id
      );
      return {
        ...actor,
        encounter: null,
        generation: { policyId: 'bm1-station-lifecycle', governmentId, name, raceId },
      };
    });
    actors.forEach(actor =>
      expect(
        validateGeneratedActor({ definitionId: actor.definitionId, systemId: 1, generation: actor.generation })
      ).toBe(true)
    );
    world = parseWorldState({
      ...world,
      nextEntitySequence: world.nextEntitySequence + actors.length,
      entities: [...world.entities, ...actors],
      specialActorSlots: [...world.specialActorSlots, ...actors.map(row => row.id)],
    });
    const saved = createSaveSnapshot(world, 'earth-officer', game);
    expect(
      parseSaveSnapshot(JSON.parse(JSON.stringify(saved)), game).world.entities.flatMap(row =>
        row.kind === 'npc-ship' && row.generation ? [row.generation] : []
      )
    ).toEqual(actors.map(row => row.generation));
    const birth = actors[0]!.generation;
    expect(validateGeneratedActor({ definitionId: 33, systemId: 1, generation: { ...birth, governmentId: 44 } })).toBe(
      false
    );
    expect(validateGeneratedActor({ definitionId: 33, systemId: 1, generation: { ...birth, governmentId: 16 } })).toBe(
      false
    );
    expect(validateGeneratedActor({ definitionId: 33, systemId: 1, generation: { ...birth, raceId: 3 } })).toBe(false);
    // A rosterless fallback identity is genuine for Independent defenders, but a
    // defender is never born with the player's own allegiance.
    const fallback = { ...birth, raceId: 1, name: 'Miranda' };
    expect(
      validateGeneratedActor({ definitionId: 21, systemId: 1, generation: { ...fallback, governmentId: 12 } })
    ).toBe(true);
    expect(
      validateGeneratedActor({ definitionId: 21, systemId: 1, generation: { ...fallback, governmentId: 16 } })
    ).toBe(false);
  });
});
