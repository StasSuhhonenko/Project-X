/** Authenticated PS-102 source semantics, kept in the compatibility module. */
import { describe, expect, it } from 'vitest';
import { createGameModule } from '@engine/content/game-module';
import { nextRandomInteger } from '@engine/random/seeded-random';
import type { LifecycleHitContext } from '@engine/simulation/contracts/lifecycle-rules';
import definition from '../public/game/module.json';
import { rules } from '../rules';
import { EARTH_MUTABLE_STATION_RECORD_IDS, lifecycleMetadata, standingDefaults } from '../features/population/lifecycle-content';
import {
  resolveLifecycleHit,
  resolveStationHit,
  resolveStationMembership,
  validateStationMembership,
} from '../features/population/station-lifecycle';

const pair = ['bm1-station-record-012', 'bm1-station-record-014'];
const base = (id: string, randomState: number): LifecycleHitContext => ({
  attacker: { kind: 'player' },
  actor: {
    id: id === pair[0] ? 'entity-12' : 'entity-14',
    kind: 'station',
    definitionId: 86,
    sizeClass: 4,
    stationIdentity: { kind: 'authored', recordId: id },
    generation: null,
    governmentId: 1,
    targetsPlayer: true,
    remainingStrength: 0,
    playerAttributed: true,
    blameDeath: true,
  },
  system: { id: 1, governmentId: 1, opposingGovernmentId: 2, initialStrength: 5700, strength: 5700 },
  systemStanding: standingDefaults('earth-officer'),
  // The source start census: no government has changed hands yet.
  systemGovernments: lifecycleMetadata.governments,
  stationMembershipOverrides: [],
  remainingConstructedStationCount: 0,
  stationSlots: [null, ...Array.from({ length: 16 }, (_, index) => 'entity-' + (index + 3))],
  playerPosition: { x: 0, y: 0 },
  cameraZoom: 1,
  planetEntityId: 'entity-2',
  randomState,
});

describe('Earth PS-102 station membership rules', () => {
  it('rejects authored defaults or mutable scope that disagree with the recovered policy', () => {
    const changes = [
      (content: typeof definition) => {
        content.lifecycle.stationRecords.find(row => row.id === pair[0])!.initialPresence = false;
      },
      (content: typeof definition) => {
        content.lifecycle.stationRecords
          .filter(row => pair.includes(row.id))
          .forEach(row => {
            row.initialPresence = false;
          });
      },
      (content: typeof definition) => {
        content.lifecycle.mutableStationRecordIds = content.lifecycle.mutableStationRecordIds.filter(
          id => id !== pair[0]
        );
      },
      (content: typeof definition) => {
        content.lifecycle.mutableStationRecordIds.push('bm1-station-record-001');
      },
    ];
    changes.forEach(change => {
      const content = structuredClone(definition);
      change(content);
      const before = structuredClone(content);
      expect(() => createGameModule(content, rules)).toThrow();
      expect(content).toEqual(before);
    });
    expect(() => createGameModule(definition, rules)).not.toThrow();
  });

  it('enables every ordinary Earth row and requires334 size1/phaser3 hits for scalar1000', () => {
    expect(EARTH_MUTABLE_STATION_RECORD_IDS).toEqual(
      Array.from({ length: 16 }, (_, index) => `bm1-station-record-${String(index + 3).padStart(3, '0')}`)
    );
    const hit = (strength: number) =>
      resolveStationHit({
        attacker: { sizeClass: 1 },
        weapon: { id: 1, baseDamage: 3 },
        target: { strength, maximumStrength: 1000 },
      });
    expect(Array.from({ length: 333 }).reduce<number>(strength => hit(strength), 1000)).toBe(1);
    expect(hit(1)).toBe(0);
  });

  it.each([pair, [...pair].reverse()].map(order => ({ order })))(
    'inverts both source rows for order$order with exact death draws',
    ({ order }) => {
      let overrides: { stationRecordId: string; present: boolean }[] = [];
      let standing = standingDefaults('earth-officer');
      let state = 31;
      order.forEach((stationRecordId, index) => {
        const input = {
          ...base(stationRecordId, state),
          systemStanding: standing,
          stationMembershipOverrides: overrides,
        };
        let expectedState = state;
        const draw = (bound: number) => {
          const step = nextRandomInteger(expectedState, bound);
          expectedState = step.state;
          return step.value;
        };
        draw(5);
        const penalty = draw(5);
        const definitionId = lifecycleMetadata.earthDefenderRoster[draw(7)];
        const name = 'ISS ' + lifecycleMetadata.names[draw(219)];
        const x = draw(5000) - draw(5000) - 298.6,
          y = draw(5000) - draw(5000) - 195.5;
        const targetEntityId = draw(2) === 1 ? input.stationSlots[draw(17)] : input.planetEntityId;
        const result = resolveLifecycleHit(input);
        expect(result.stationMembershipUpdates).toEqual(
          pair.map(stationRecordId => ({ stationRecordId, present: index === 1 }))
        );
        expect(result.spawns).toHaveLength(1);
        expect(result.spawns[0]).toMatchObject({ definitionId, name, targetEntityId, governmentId: 1, raceId: 2 });
        expect(result.spawns[0]!.position.x).toBeCloseTo(x, 10);
        expect(result.spawns[0]!.position.y).toBeCloseTo(y, 10);
        expect(result.randomState).toBe(expectedState);
        const prior = standing.find(entry => entry.systemId === 1)!.value;
        const local = prior - 4 * penalty - 1;
        expect(result.standingUpdates[0]).toEqual({ systemId: 1, value: local >= 0 ? -1 : local });
        expect(result.strengthUpdates).toEqual([]);
        expect(result.communication).toBeNull();
        // Canonical sparse final state; true intents reset authored presence.
        overrides = result.stationMembershipUpdates.filter(entry => !entry.present);
        standing = standing.map(
          entry => result.standingUpdates.find(update => update.systemId === entry.systemId) ?? entry
        );
        state = result.randomState;
      });
      expect(overrides).toEqual([]);
    }
  );

  it('rejects impossible paired signs and foreign/duplicate/noncanonical membership', () => {
    expect(validateStationMembership([])).toBe(true);
    expect(validateStationMembership(pair.map(stationRecordId => ({ stationRecordId, present: false })))).toBe(true);
    [
      [{ stationRecordId: pair[0]!, present: false }],
      [{ stationRecordId: 'bm1-station-record-003', present: true }],
      [{ stationRecordId: 'bm1-station-record-018', present: false }],
      pair.map(() => ({ stationRecordId: pair[0]!, present: false })),
    ].forEach(overrides => {
      expect(validateStationMembership(overrides)).toBe(false);
      expect(() =>
        resolveStationMembership({ stationRecordId: pair[0]!, stationMembershipOverrides: overrides })
      ).toThrow();
    });
  });

  it('consumes signed Earth strength when the newly mutable full census becomes empty', () => {
    const victim = pair[0]!;
    const stationMembershipOverrides = [...EARTH_MUTABLE_STATION_RECORD_IDS, 'bm1-station-record-023']
      .filter(id => id !== victim && id !== pair[1])
      .map(stationRecordId => ({ stationRecordId, present: false }));
    const result = resolveLifecycleHit({ ...base(victim, 31), stationMembershipOverrides });
    expect(result.strengthUpdates).toEqual([{ systemId: 1, value: 5660 }]);
    expect(result.spawns).toHaveLength(11);
    expect(result.communication?.code).toBe('last-station-fleet');
  });
});
