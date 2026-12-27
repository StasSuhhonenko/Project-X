import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import { assignSystemGovernments } from '@engine/features/governments/governments';
import { selectRouteView } from '@engine/features/travel/route-view';
import { createSaveSnapshot, parseSaveSnapshot } from '@engine/persistence/save-snapshot';
import type { VisitEncounterContext } from '@engine/simulation/contracts/encounter-rules';
import type { LifecycleHitContext } from '@engine/simulation/contracts/lifecycle-rules';
import type { NpcDecisionContext } from '@engine/simulation/contracts/npc-decision-rules';
import { startConstruction } from '@engine/simulation/features/construction';
import { effectivePresentationDefinition } from '@engine/simulation/features/effective-stations';
import { assessEquipment } from '@engine/simulation/features/equipment';
import { captureFleetShip, quoteFleetAcquisition } from '@engine/simulation/features/fleet';
import { advanceNpcCombat } from '@engine/simulation/features/npc-combat';
import { initializeSystemVisit } from '@engine/simulation/features/system-visit';
import { inspectVesselOffer } from '@engine/simulation/features/vessel-purchase';
import { createEncounterActor } from '@engine/simulation/model/encounter-actor';
import { parseWorldState } from '@engine/simulation/model/world-state';
import { selectPlanetContactView, selectSelectedContactView } from '@engine/ui/contact-view';
import { selectEquipmentView } from '@engine/ui/equipment-view';
import { selectFleetView } from '@engine/ui/fleet-view';
import { selectSpatialOverview } from '@engine/ui/spatial-overview-view';
import { planNpcCombat } from '../features/combat/npc-combat-rules';
import { createContactReadModel } from '../features/contact/ui/contact-read-model';
import { fleetHailDeployment, planetHailRefusal, requestContactHail } from '../features/contact/ui/hail-access';
import { isAlliedShipIdentity, selectRosterShip } from '../features/population/createship';
import { planVisitEncounter } from '../features/population/encounter-rules';
import {
  lifecycleMetadata,
  ordinaryLifecycleMetadata,
  standingDefaults,
  standingFanoutSystemIds,
} from '../features/population/lifecycle-content';
import {
  BM1_LIFECYCLE_POLICY,
  planLifecycleHit,
  validateGeneratedActor,
} from '../features/population/station-lifecycle';
import { createMapReadModel } from '../features/travel/ui/map/map-read-model';
import pack from '../public/game/module.json';
import { rules } from '../rules';
import { withPlayerGovernmentName } from '../world/government-names';
import { sourceStageToWorld } from '../world/source-geometry';
import { hasRecoveryEvidence } from './recovery-evidence';

const game = createGameModule(pack, rules);
const emerged = Array.from({ length: 28 }, (_, index) => index + 17);
function scripted(values: readonly number[]) {
  const queue = [...values];
  const bounds: number[] = [];
  return {
    bounds,
    draw: (bound: number) => {
      bounds.push(bound);
      const value = queue.shift() ?? 0;
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(bound);
      return value;
    },
  };
}
function encounterContext(governmentId: number, opposingGovernmentId = 1): VisitEncounterContext {
  return {
    system: { ...game.definition.systems[0]!, governmentId, opposingGovernmentId },
    systems: game.definition.systems,
    governments: game.definition.governments,
    randomState: 1,
    population: 0.1,
    actorSlotCount: 3,
    playerPosition: { x: 7, y: 9 },
    cameraZoom: 2,
  };
}

describe('government identities and absent rosters', () => {
  it.skipIf(!hasRecoveryEvidence)('stages every exact source government once without inventing roster profiles', () => {
    const source = readFileSync('analysis/bm1/scripts/Page-3-88826.as', 'utf8');
    const names = /govttype = "([^"]+)"/.exec(source)![1]!.split(',');
    expect([...pack.governments].sort((a, b) => a.id - b.id)).toEqual(
      names.slice(1).map((name, index) => ({ id: index + 1, name }))
    );
    expect(ordinaryLifecycleMetadata.governmentProfiles).toHaveLength(11);
    expect(
      withPlayerGovernmentName(game.definition, { governmentName: '' }).governments.find(row => row.id === 16)?.name
    ).toBe('');
  });

  it.each([15, 16, ...emerged])(
    'uses the same fallback for government %s creation and authentication',
    governmentId => {
      const script = scripted([0, 20]);
      expect(selectRosterShip(governmentId, script.draw)).toEqual({ definitionId: 21, raceId: 1 });
      expect(script.bounds).toEqual([1, 23]);
      expect(isAlliedShipIdentity(governmentId, 21, 1, 'Miranda')).toBe(true);
      expect(isAlliedShipIdentity(governmentId, 21, 8, 'Miranda')).toBe(false);
      expect(isAlliedShipIdentity(governmentId, 24, 1, 'Miranda')).toBe(false);
      expect(isAlliedShipIdentity(governmentId, 21, 1, 'Unknown')).toBe(false);
    }
  );

  it.each([15, 16, ...emerged])('preserves opponent %s and scheduled draws', governmentId => {
    // Two skipped ordinary opportunities, then one opposing ship.
    const near = governmentId === 16 ? [190, 10, 4, 9] : [];
    const script = scripted([0, 0, 1, 0, 0, 20, 0, 100, 40, 50, 20, ...near, 0]);
    const [ship] = planVisitEncounter(encounterContext(1, governmentId), script.draw);
    expect(ship).toMatchObject({ governmentId, definitionId: 21, raceId: 1, name: 'Miranda' });
    expect(script.bounds).toEqual([
      2,
      2,
      5,
      10,
      1,
      23,
      219,
      5000,
      5000,
      5000,
      5000,
      ...(near.length ? [200, 200, 200, 200] : []),
      2,
    ]);
    expect(ship?.position).toEqual(
      sourceStageToWorld(governmentId === 16 ? { x: 180, y: -5 } : { x: 60, y: 30 }, { x: 7, y: 9 }, 2)
    );
  });

  it('keeps local government 16 ordinary traders Independent', () => {
    const script = scripted([1, 12, 0, 20, 2, 0, 0, 0, 0, 0, 0]);
    const [ship] = planVisitEncounter(encounterContext(16), script.draw);
    expect(ship).toMatchObject({ governmentId: 12, definitionId: 3, raceId: 1 });
    expect(script.bounds).not.toContain(200);
  });

  it('creates fallback ship 23 after all ordinary and near-position draws', () => {
    const script = scripted([0, 0, 1, 0, 0, 22]);
    const ships = planVisitEncounter(encounterContext(1, 16), script.draw);
    expect(ships).toHaveLength(1);
    expect(ships[0]).toMatchObject({ definitionId: 23, governmentId: 16, raceId: 1 });
    expect(script.bounds).toEqual([2, 2, 5, 10, 1, 23, 219, 5000, 5000, 5000, 5000, 200, 200, 200, 200, 2]);
  });
});

describe('emerged government consumers', () => {
  it('restores an unrostered opponent-16 ship, hails normally and retains allegiance target filtering', () => {
    const decide = vi.fn<(context: NpcDecisionContext) => null>(() => null);
    const localGame = createGameModule(pack, {
      ...rules,
      decideNpcCombat: decide,
      createVisitEncounter: context => ({
        ships:
          context.system.opposingGovernmentId === 16
            ? planVisitEncounter(
                context,
                scripted([...Array(Math.ceil(Math.min(context.population * 2 + 1, 20))).fill(0), 1, 0, 0, 20]).draw
              )
            : [
                {
                  definitionId: 21,
                  governmentId: 12,
                  name: 'Ordinary',
                  raceId: 1,
                  position: context.playerPosition,
                  initialTarget: { kind: 'planet' as const },
                },
              ],
        randomState: context.randomState,
      }),
    });
    const store = createAppStore(localGame);
    store.getState().startGame('earth-officer');
    let world = initializeSystemVisit(
      assignSystemGovernments(store.getState().world!, localGame, [{ systemId: 1, opposingGovernmentId: 16 }]),
      localGame,
      null
    );
    const actor = world.entities.find(row => row.kind === 'npc-ship' && row.governmentId === 16)!;
    world = parseWorldState({ ...world, selectedTargetEntityId: actor.id });
    const saved = createSaveSnapshot(world, 'earth-officer', localGame);
    store.getState().restoreSaveSnapshot(JSON.parse(JSON.stringify(saved)));
    expect(store.getState().world).toEqual(world);
    const view = selectFleetView(store.getState(), localGame)!;
    expect(fleetHailDeployment(actor.id, view)).toBeNull();
    expect(view.releaseOffers).toEqual([]);
    expect(
      selectSpatialOverview(store.getState(), localGame.definition).find(row => row.id === actor.id)
    ).toMatchObject({ governmentId: 16 });
    expect(
      selectSpatialOverview(store.getState(), localGame.definition).find(row => row.id === actor.id)
    ).not.toHaveProperty('fleet');
    const selected = selectSelectedContactView(store.getState())!;
    const open = vi.fn(),
      refuse = vi.fn();
    requestContactHail(
      selected,
      null,
      { x: 0, y: 0, headingDegrees: 0, width: 10, height: 10, boundsWidth: 10, boundsHeight: 10, zoom: 1 },
      localGame.definition,
      open,
      refuse
    );
    expect(open).toHaveBeenCalledWith('selected', actor.id);
    expect(refuse).not.toHaveBeenCalled();
    const other = world.entities.find(row => row.kind === 'npc-ship' && row.governmentId !== 16)!;
    expect(fleetHailDeployment(other.id, view)).toBeNull();
    const captured = captureFleetShip(world, localGame, actor.id);
    const ownedView = selectFleetView({ ...store.getState(), world: captured }, localGame)!;
    expect(fleetHailDeployment(actor.id, ownedView)?.entityId).toBe(actor.id);
    expect(fleetHailDeployment(actor.id, { ...ownedView, ordersAvailable: false })).toBeNull();
    advanceNpcCombat(
      world,
      {
        rules: localGame.rules,
        definitions: localGame.catalog,
        systems: localGame.definition.systems,
        lifecycle: localGame.definition.lifecycle,
        combatGeometry: localGame.definition.combatGeometry,
      },
      new Set(world.entities.map(row => row.id))
    );
    const context = decide.mock.calls.map(call => call[0]).find(context => context.self.id === actor.id)!;
    expect(context.self.orderId).toBeNull();
    [16, 12].forEach(governmentId => {
      const candidate = {
        id: other.id,
        kind: 'npc-ship' as const,
        governmentId,
        position: context.self.position,
        targetEntityId: context.player.id,
        alert: 'combat' as const,
      };
      const result = planNpcCombat(
        {
          ...context,
          localGovernmentId: 1,
          opposingGovernmentId: 2,
          self: { ...context.self, combat: { ...context.self.combat, scanCursor: 1 } },
          slots: [null, candidate],
          slotCount: 2,
        },
        () => 0
      );
      expect(result.targetEntityId).toBe(governmentId === 16 ? context.planetEntityId : other.id);
    });
  });

  it.each(emerged)('enters, labels, prices and restores government %s with defender birth provenance', governmentId => {
    const acquire = vi.fn(rules.fleet!.evaluateAcquisition);
    const localGame = createGameModule(pack, {
      ...rules,
      fleet: { ...rules.fleet!, evaluateAcquisition: acquire },
      createVisitEncounter: context => ({
        ships:
          context.system.governmentId === governmentId
            ? planVisitEncounter(context, scripted([1, 12, 0, 20]).draw)
            : [],
        randomState: context.randomState,
      }),
    });
    const store = createAppStore(localGame);
    store.getState().startGame('earth-officer');
    let world = assignSystemGovernments(store.getState().world!, localGame, [{ systemId: 1, governmentId }]);
    world = initializeSystemVisit(world, localGame, null);
    const ship = world.entities.find(row => row.kind === 'npc-ship' && row.encounter?.name === 'Miranda')!;
    expect(ship).toMatchObject({ governmentId, definitionId: 21, encounter: { raceId: 1 } });
    const generation = { policyId: BM1_LIFECYCLE_POLICY, governmentId, raceId: 1, name: 'Miranda' };
    expect(validateGeneratedActor({ definitionId: 21, systemId: 1, generation })).toBe(true);
    const defender = createEncounterActor(
      world.nextEntitySequence,
      1,
      localGame.catalog.getShipDefinition(21)!,
      governmentId,
      { name: generation.name, raceId: 1 },
      { position: { x: 0, y: 0 }, rotationDegrees: 0 },
      null
    );
    world = parseWorldState({
      ...world,
      nextEntitySequence: world.nextEntitySequence + 1,
      entities: [...world.entities, { ...defender, encounter: null, generation }],
      specialActorSlots: [...world.specialActorSlots, defender.id],
    });
    const definition = effectivePresentationDefinition(world.construction, localGame, world.governments);
    const contact = selectPlanetContactView({ ...store.getState(), world }, definition)!;
    const name = localGame.definition.governments.find(row => row.id === governmentId)!.name;
    expect(createContactReadModel(contact, definition).texts.govttype).toBe(name);
    expect(planetHailRefusal(contact, definition)).toContain(`Government: ${name}`);
    expect(
      createMapReadModel(
        selectRouteView({ ...store.getState(), world }, localGame)!,
        1,
        'current',
        0,
        definition.governments
      ).text
    ).toContain(`Government: ${name}`);
    expect(inspectVesselOffer(world, localGame, 7)?.resourceId).toBe('latinum');
    expect(quoteFleetAcquisition(world, localGame, 7)?.price?.resourceId).toBe('latinum');
    expect(acquire.mock.calls.at(-1)?.[0].empire.find(row => row.systemId === 1)?.governmentId).toBe(governmentId);
    const equipmentStation = world.entities.find(row => row.kind === 'station' && row.stationId === 'earth-7')!;
    world = parseWorldState({
      ...world,
      selectedTargetEntityId: equipmentStation.id,
      construction: { ...world.construction!, plans: [70, ...world.construction!.plans.slice(1)] },
      entities: world.entities.map(row =>
        row.kind !== 'player-ship'
          ? row
          : {
              ...row,
              inventory: {
                ...row.inventory,
                resources: { ...row.inventory.resources, latinum: 100000, deuranium: 100000 },
              },
              equipment: { ...row.equipment!, marketAdjustment: 0 },
            }
      ),
    });
    expect(assessEquipment(world, localGame, 1, 'purchase').price?.resourceId).toBe('latinum');
    expect(selectEquipmentView({ ...store.getState(), world }, localGame)?.governmentId).toBe(governmentId);
    const standing = world.lifecycle.systemStanding.find(row => row.systemId === 1)!.value;
    world = startConstruction(world, localGame, store.getState().sessionRevision, {
      sessionRevision: store.getState().sessionRevision,
      revision: world.construction!.revision,
      structureDefinitionId: 70,
      planIndex: 0,
      name: 'Foreign station',
      destinationSystemId: null,
    });
    expect(world.construction!.stations.at(-1)?.name).toBe('Foreign station');
    expect(world.lifecycle.systemStanding.find(row => row.systemId === 1)!.value).toBeGreaterThan(standing);
    // Later ownership changes cannot rewrite a generated defender's birth witness.
    world = assignSystemGovernments(world, localGame, [{ systemId: 1, governmentId: 2 }]);
    const saved = createSaveSnapshot(world, 'earth-officer', localGame);
    const restored = parseSaveSnapshot(JSON.parse(JSON.stringify(saved)), localGame).world;
    expect(restored).toEqual(world);
    expect(restored.entities.find(row => row.id === defender.id)).toMatchObject({ generation });
  });

  it.each(emerged)('authenticates station ownership and applies overlapping standing for %s', governmentId => {
    const declared = lifecycleMetadata.governments.find(row => row.systemId === 10)!;
    const context: LifecycleHitContext = {
      attacker: { kind: 'player' },
      system: {
        id: 10,
        governmentId,
        opposingGovernmentId: governmentId,
        initialStrength: declared.initialStrength,
        strength: 500,
      },
      declaredSystem: { governmentId: null, opposingGovernmentId: declared.opposingGovernmentId },
      systemGovernments: [
        { systemId: 10, governmentId },
        { systemId: 12, governmentId },
      ],
      actor: {
        id: 'entity-3',
        kind: 'station',
        definitionId: 76,
        sizeClass: 2,
        stationIdentity: { kind: 'constructed', stationId: 'constructed-1' },
        generation: null,
        governmentId,
        targetsPlayer: true,
        remainingStrength: 0,
        playerAttributed: false,
        blameDeath: false,
      },
      systemStanding: standingDefaults('vulcan-explorer').map(row => ({ ...row, value: 100 })),
      stationMembershipOverrides: [],
      remainingConstructedStationCount: 1,
      stationSlots: [null],
      planetEntityId: 'entity-2',
      playerPosition: { x: 0, y: 0 },
      cameraZoom: 1,
      randomState: 1,
    };
    const script = scripted([0, 2, 3]);
    const result = planLifecycleHit(context, script.draw);
    expect(script.bounds.slice(0, 3)).toEqual([5, 5, 5]);
    expect(result.standingUpdates).toEqual([
      { systemId: 10, value: 101 },
      { systemId: 12, value: 99 },
    ]);
    expect(result.spawns[0]).toMatchObject({ governmentId, definitionId: 1, raceId: 1 });
    expect(result.strengthUpdates).toEqual([]);
    const defender = {
      ...context.actor,
      kind: 'npc-ship' as const,
      definitionId: 21,
      stationIdentity: null,
      generation: { policyId: BM1_LIFECYCLE_POLICY, governmentId, raceId: 1, name: 'Miranda' },
    };
    expect(planLifecycleHit({ ...context, actor: defender }, () => 0).spawns[0]).toMatchObject({
      governmentId,
      raceId: 1,
    });
    expect(() =>
      planLifecycleHit(
        { ...context, actor: { ...defender, generation: { ...defender.generation, raceId: 8 } } },
        () => 0
      )
    ).toThrow('Unknown source-generated defender');
    expect(standingFanoutSystemIds(15, [{ systemId: 10, governmentId: 15 }])).toEqual([10]);
    expect(standingFanoutSystemIds(16, [{ systemId: 10, governmentId: 16 }])).toEqual([]);
  });
});
