import { afterEach, describe, expect, it, vi } from 'vitest';
import { GameModuleSchema } from '@engine/content/schemas/game-module';
import type { ArrivalFacts } from '@engine/features/production/production-rules';
import * as random from '@engine/random/seeded-random';
import type { LifecycleHitContext } from '@engine/simulation/contracts/lifecycle-rules';
import { requireLocal } from '../../../tests/fixtures/local-evidence';
import { constructionDestinationNames } from '../features/construction/construction-rules';
import { fleetManagement } from '../features/fleet/fleet-rules';
import { governments } from '../features/governments/government-rules';
import { missionData } from '../features/missions/mission-data';
import {
  lifecycleMetadata,
  specialLifecycleMetadata,
  standingFanoutSystemIds,
} from '../features/population/lifecycle-content';
import { planLifecycleHit } from '../features/population/station-lifecycle';
import type { ArrivalPass } from '../features/production/arrival-pass';
import { settlePlanetEvents } from '../features/production/planet-events';
import pack from '../public/game/module.json';
import spatial from '../public/game/spatial.json';
import { hasRecoveryEvidence } from './recovery-evidence';

const definition = GameModuleSchema.parse(pack);
const recordId = (id: number) => `bm1-station-record-${String(id).padStart(3, '0')}`;
afterEach(() => vi.restoreAllMocks());

describe('special system content', () => {
  it('adds every source row while preserving earlier placements and keeping hidden worlds off the map', () => {
    expect(definition.systems).toHaveLength(52);
    // The source table ends at 51; readers fall back to an empty string.
    expect(constructionDestinationNames[52]).toBeUndefined();
    expect(definition.systems.flatMap(system => system.stations)).toHaveLength(166);
    expect(definition.lifecycle!.mutableStationRecordIds).toHaveLength(166);
    expect(definition.systems.find(system => system.id === 1)!.stations[0]!.id).toBe('earth-stardock-alpha');
    expect(definition.systems.find(system => system.id === 12)!.stations[0]!.id).toBe('vulcan-university');
    expect(definition.systems.find(system => system.id === 33)).toMatchObject({
      governmentId: null,
      opposingGovernmentId: null,
      planet: { hasNebula: true },
    });
    [33, 47].forEach(id => expect(definition.systems.find(system => system.id === id)!.mapPosition).not.toBeNull());
    [51, 52].forEach(id => expect(definition.systems.find(system => system.id === id)!.mapPosition).toBeNull());
    expect(governments.additionalSystems ?? []).toEqual([]);
    const rows = definition.lifecycle!.stationRecords.filter(row =>
      specialLifecycleMetadata.mutableStationRecordIds.includes(row.id)
    );
    expect(rows.map(row => [row.id, row.homeSystemId, row.structureDefinitionId])).toEqual([
      [recordId(1), 51, 82],
      [recordId(2), 51, 85],
      [recordId(152), 47, 84],
      [recordId(153), 47, 75],
      [recordId(154), 47, 88],
      [recordId(165), 33, 85],
      [recordId(166), 52, 85],
    ]);
    const stations = definition.systems.flatMap(system => system.stations);
    expect(stations.find(row => row.id === 'special-51-1')!.planOffers).toEqual([82, 85, null, null, null, null]);
    expect(
      [2, 165, 166].map(id => {
        const record = rows.find(row => row.id === recordId(id))!;
        return stations.find(station => station.id === record.stationPlacementId)!.destinationSystemId;
      })
    ).toEqual([34, 52, 33]);
    expect(spatial.visuals.entities.filter(row => [82, 85].includes(row.entityDefinitionId))).toHaveLength(2);
  });

  it('resolves all fifty mission and Send destinations, without hidden-system destinations', () => {
    expect(missionData.destinations.map(row => row.systemId)).toEqual(Array.from({ length: 50 }, (_, i) => i + 1));
    const spatialIds = new Set(definition.systems.map(system => system.id));
    expect(fleetManagement.declarations.destinationSystemIds.filter(id => spatialIds.has(id))).toEqual(
      Array.from({ length: 50 }, (_, i) => i + 1)
    );
  });

  it.skipIf(!hasRecoveryEvidence)(
    'matches recovered source identities, layers, sound linkage and original SWF scan coercion',
    () => {
      const recovery = requireLocal('modules/bm1/tools/recover-bm1-special-locations.cjs')!;
      const evidence = recovery.recover();
      expect(recovery.deriveLifecycleMetadata(evidence)).toEqual(specialLifecycleMetadata);
      expect(evidence.swfVersion).toBe(6);
      expect(evidence.destination52ScanLabel).toBe('');
      expect(evidence.frames[1].bitmaps.map((bitmap: { mediaId: number }) => bitmap.mediaId)).toEqual([148, 284]);
      expect(
        evidence.wormhole.layers.map((layer: { rotationDegreesPerTick: number }) => layer.rotationDegreesPerTick)
      ).toEqual([-5, 2, 8]);
      expect(evidence.sound.linkage).toBe('wormholeopen');
      expect(evidence.nebula.symbolId).toBe(96);
      expect(evidence.nebula.unusedBitmap.mediaId).toBe(28);
    }
  );

  it('retains the source-zero standing group for Kardon without declaring a faction', () => {
    const systems = lifecycleMetadata.governments.map(row => ({ ...row, governmentId: row.governmentId || null }));
    expect(standingFanoutSystemIds(null, systems)).toEqual([10, 17, 24, 26, 32, 33]);
  });

  it('settles Kardon death with both standing draws, mercenary tally, signed strength and ten fallback defenders', () => {
    const context: LifecycleHitContext = {
      attacker: { kind: 'player' },
      system: { id: 33, governmentId: null, opposingGovernmentId: null, initialStrength: 0, strength: 0 },
      actor: {
        id: 'entity-3',
        kind: 'station',
        definitionId: 85,
        sizeClass: 3,
        governmentId: null,
        stationIdentity: { kind: 'authored', recordId: recordId(165) },
        generation: null,
        targetsPlayer: true,
        playerAttributed: true,
        blameDeath: true,
        remainingStrength: 0,
      },
      systemStanding: Array.from({ length: 51 }, (_, index) => ({ systemId: index + 1, value: 73 })),
      systemGovernments: lifecycleMetadata.governments.map(row => ({ ...row, governmentId: row.governmentId || null })),
      stationMembershipOverrides: [],
      remainingConstructedStationCount: 0,
      stationSlots: [null],
      planetEntityId: 'entity-2',
      playerPosition: { x: 0, y: 0 },
      cameraZoom: 1,
      randomState: 1,
    };
    const bounds: number[] = [];
    const result = planLifecycleHit(context, bound => {
      bounds.push(bound);
      return bounds.length <= 3 && bounds.length > 1 ? 3 : 0;
    });
    expect(bounds.slice(0, 3)).toEqual([5, 5, 5]);
    expect(result.tallyDelta).toEqual({ mercenary: 1 });
    expect(result.standingUpdates).toEqual(
      [10, 17, 24, 26, 32, 33].map(systemId => ({ systemId, value: systemId === 33 ? -1 : 72 }))
    );
    expect(result.stationMembershipUpdates).toEqual([{ stationRecordId: recordId(165), present: false }]);
    expect(result.strengthUpdates).toEqual([{ systemId: 33, value: -30 }]);
    expect(result.spawns).toHaveLength(10);
    expect(result.spawns.every(row => row.governmentId === 12 && row.raceId === 1 && row.definitionId === 1)).toBe(
      true
    );
    expect(bounds.slice(3).filter(bound => bound === 23)).toHaveLength(10);
  });

  it.each([false, true])(
    'spares only authored Sphere during collapse, while attacks still destroy it (attack=%s)',
    attack => {
      vi.spyOn(random, 'nextRandomInteger').mockImplementation((state, bound) => ({
        state: state + 1,
        value: bound === 20 ? (attack ? 1 : 0) : bound === 200 ? 1 : bound === 100 ? 1 : 0,
      }));
      const system = {
        systemId: 51,
        name: 'Dyson',
        entered: true,
        populationBillions: attack ? 1 : 0,
        strength: 100,
        governmentId: attack ? 12 : 17,
        opposingGovernmentId: 3,
        classificationId: 4,
      };
      const stations: ArrivalFacts['stations'] = [
        {
          rowRef: { kind: 'authored', id: recordId(1) },
          systemId: 51,
          name: 'The Sphere',
          destructionGroup: recordId(1),
        },
        { rowRef: { kind: 'authored', id: recordId(2) }, systemId: 51, name: 'Gate', destructionGroup: recordId(2) },
        {
          rowRef: { kind: 'constructed', id: 'constructed-1' },
          systemId: 51,
          name: 'The Sphere',
          destructionGroup: 'constructed-1',
        },
      ];
      const facts: ArrivalFacts = {
        originSystemId: 1,
        destinationSystemId: 51,
        durationDays: 0,
        advanceDays: 0,
        randomState: 1,
        oreYield: 0,
        resources: {},
        systems: [system],
        governmentCensus: [{ ...system, standing: 0 }],
        governments: definition.governments,
        playerGovernmentName: null,
        structures: [],
        stations,
        completions: [],
        fleet: [],
        standingAt: [],
      };
      const pass: ArrivalPass = {
        randomState: 1,
        latinum: 0,
        maintenance: 0,
        oreYield: 0,
        effects: [],
        stations,
        completions: [],
      };
      const result = settlePlanetEvents(facts, pass);
      expect(result.effects.filter(effect => effect.kind === 'destroyStation').map(effect => effect.rowRef)).toEqual(
        attack ? stations.map(row => row.rowRef) : stations.slice(1).map(row => row.rowRef)
      );
    }
  );
});
