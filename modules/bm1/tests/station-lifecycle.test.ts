/** The two deterministic seed sweeps have a bounded 30s timeout because
 * full-suite worker contention can exceed the default 5s. These assertions
 * verify source outcomes; runtime performance has separate acceptance gates. */
import { describe, expect, it } from 'vitest';
import { nextRandomInteger } from '@engine/random/seeded-random';
import type { LifecycleHitContext } from '@engine/simulation/contracts/lifecycle-rules';
import { NpcGenerationSchema } from '@engine/simulation/model/lifecycle-state';
import { lifecycleMetadata, LifecycleMetadataSchema, standingDefaults } from '../features/population/lifecycle-content';
import {
  BM1_LIFECYCLE_POLICY,
  resolveLifecycleHit,
  resolveStationHit,
  validateGeneratedActor,
} from '../features/population/station-lifecycle';

const context = (changes: Partial<LifecycleHitContext> = {}): LifecycleHitContext => ({
  attacker: { kind: 'player' },
  system: { id: 12, governmentId: 5, opposingGovernmentId: null, initialStrength: 6000, strength: 6000 },
  actor: {
    id: 'entity-3',
    kind: 'station',
    definitionId: 72,
    sizeClass: 2,
    stationIdentity: { kind: 'authored', recordId: 'bm1-station-record-055' },
    governmentId: 5,
    targetsPlayer: true,
    generation: null,
    remainingStrength: 0,
    playerAttributed: false,
    blameDeath: false,
  },
  systemGovernments: lifecycleMetadata.governments,
  systemStanding: standingDefaults('vulcan-explorer'),
  stationMembershipOverrides: [],
  remainingConstructedStationCount: 0,
  stationSlots: [null, 'entity-3', 'entity-4', 'entity-5', 'entity-6', 'entity-7'],
  playerPosition: { x: 0, y: 0 },
  cameraZoom: 1,
  planetEntityId: 'entity-2',
  randomState: 1,
  ...changes,
});

describe('claimed and player-owned systems', () => {
  it('authenticates a generated station in an originally unowned system claimed by a flag', () => {
    const declared = lifecycleMetadata.governments.find(row => row.systemId === 10)!;
    expect(declared.governmentId).toBe(0);
    const input = context({
      system: {
        id: 10,
        governmentId: 1,
        opposingGovernmentId: declared.opposingGovernmentId,
        initialStrength: declared.initialStrength,
        strength: 500,
      },
      declaredSystem: { governmentId: null, opposingGovernmentId: declared.opposingGovernmentId },
      actor: {
        ...context().actor,
        definitionId: 76,
        stationIdentity: { kind: 'constructed', stationId: 'constructed-1' },
        governmentId: 1,
      },
      remainingConstructedStationCount: 1,
    });
    expect(() => resolveLifecycleHit(input)).not.toThrow();
  });

  it('accepts Independent defenders drawn from the player-owned fallback roster', () => {
    const generation = { policyId: BM1_LIFECYCLE_POLICY, governmentId: 12, raceId: 1, name: 'Miranda' } as const;
    expect(validateGeneratedActor({ definitionId: 21, systemId: 1, generation })).toBe(true);
    expect(validateGeneratedActor({ definitionId: 24, systemId: 1, generation })).toBe(false);
    expect(validateGeneratedActor({ definitionId: 21, systemId: 1, generation: { ...generation, raceId: 3 } })).toBe(
      false
    );
  });
});

describe('C2c reviewed immutable facts', () => {
  it('owns the complete census independently of the bounded visible scenes', () => {
    expect(lifecycleMetadata.stations.filter(row => row.homeSystemId === 1 && row.initiallyPresent)).toHaveLength(16);
    expect(lifecycleMetadata.stations.filter(row => row.homeSystemId === 12 && row.initiallyPresent)).toHaveLength(5);
    expect(lifecycleMetadata.governments).toHaveLength(52);
    expect(lifecycleMetadata.governments.filter(row => row.governmentId === 5).map(row => row.systemId)).toEqual([12]);
    expect(Object.isFrozen(lifecycleMetadata.stations[54])).toBe(true);
    expect(lifecycleMetadata.names[0]).toBe('Miranda'); // Source random(219)+1 skips Galtuch.
    expect(lifecycleMetadata.names.at(-1)).toBe('Exeter');
  });
  it('binds actual starts and rejects duplicate/malformed immutable identity', () => {
    expect(
      lifecycleMetadata.starts.map(start => standingDefaults(start.startId).find(entry => entry.systemId === 12)!.value)
    ).toEqual([50, 50, 10, 25, 50, 50, 100, 50, 50, -50, -50, 100]);
    expect(() => standingDefaults('unknown')).toThrow();
    const facts = LifecycleMetadataSchema.parse(structuredClone(lifecycleMetadata));
    facts.stations[55]!.id = facts.stations[54]!.id;
    expect(LifecycleMetadataSchema.safeParse(facts).success).toBe(false);
  });
});

describe('ordinary independent-government friendly penalty', () => {
  it('changes only local prestige and applies no extra same-government decrement', () => {
    const system = lifecycleMetadata.governments.find(row => row.systemId === 19)!;
    const input = context({
      system: {
        id: 19,
        governmentId: system.governmentId,
        opposingGovernmentId: system.opposingGovernmentId,
        initialStrength: system.initialStrength,
        strength: system.initialStrength,
      },
      actor: {
        id: 'entity-3',
        kind: 'station',
        definitionId: 76,
        sizeClass: 1,
        stationIdentity: { kind: 'authored', recordId: 'bm1-station-record-081' },
        governmentId: system.governmentId,
        targetsPlayer: true,
        generation: null,
        remainingStrength: 0,
        playerAttributed: true,
        blameDeath: false,
      },
      systemStanding: standingDefaults('earth-officer').map(entry =>
        entry.systemId === 19 ? { ...entry, value: -50 } : entry
      ),
      stationSlots: [null, 'entity-3'],
    });
    const attribution = nextRandomInteger(input.randomState, 5);
    const penalty = nextRandomInteger(attribution.state, 5);
    const result = resolveLifecycleHit(input);
    expect(result.standingUpdates).toEqual([{ systemId: 19, value: -50 - penalty.value }]);
    expect(result.strengthUpdates).toEqual([{ systemId: 19, value: 3190 }]);
    expect(result.spawns).toHaveLength(11);
  });
});

describe('C13 constructed stations share the source death and census (Symbol-12-23015.as:32-67)', () => {
  // System 19 has exactly one authored station (record 081), so its death is
  // the authored "last station" case: strength 3190 and 11 allied requests.
  const row = lifecycleMetadata.governments.find(entry => entry.systemId === 19)!;
  const system = {
    id: 19,
    governmentId: row.governmentId,
    opposingGovernmentId: row.opposingGovernmentId,
    initialStrength: row.initialStrength,
    strength: row.initialStrength,
  };
  const actor = (stationIdentity: LifecycleHitContext['actor']['stationIdentity']) => ({
    id: 'entity-3',
    kind: 'station' as const,
    definitionId: 76,
    sizeClass: 1,
    stationIdentity,
    governmentId: row.governmentId,
    targetsPlayer: true,
    generation: null,
    remainingStrength: 0,
    playerAttributed: true,
    blameDeath: false,
  });
  const authored = actor({ kind: 'authored', recordId: 'bm1-station-record-081' });
  const constructed = actor({ kind: 'constructed', stationId: 'constructed-1' });
  const base = { system, systemStanding: standingDefaults('earth-officer'), stationSlots: [null, 'entity-3'] };

  it('a pending or complete constructed station keeps the last authored station from being the last', () => {
    const alone = resolveLifecycleHit(context({ ...base, actor: authored }));
    expect(alone.communication?.code).toBe('last-station-fleet');
    const withSite = resolveLifecycleHit(context({ ...base, actor: authored, remainingConstructedStationCount: 1 }));
    expect(withSite.communication).toBeNull();
    expect(withSite.strengthUpdates.every(update => update.value === system.strength)).toBe(true);
    // Only the ordinary same-government replacement remains (strength > 0).
    expect(withSite.spawns).toHaveLength(1);
    // Authored membership still settles for the authored record.
    expect(withSite.stationMembershipUpdates).toEqual([{ stationRecordId: 'bm1-station-record-081', present: false }]);
  });

  it('a constructed station dying as the last one brings the fleet, without authored membership', () => {
    const result = resolveLifecycleHit(
      context({
        ...base,
        actor: constructed,
        // The authored station is already gone; nothing constructed remains.
        stationMembershipOverrides: [{ stationRecordId: 'bm1-station-record-081', present: false }],
      })
    );
    expect(result.communication?.code).toBe('last-station-fleet');
    expect(result.strengthUpdates).toEqual([{ systemId: 19, value: 3190 }]);
    expect(result.spawns).toHaveLength(11);
    expect(result.stationMembershipUpdates).toEqual([]);
  });

  it('applies the same standing and tally as an authored station, draw for draw', () => {
    const settle = (identity: typeof authored) =>
      resolveLifecycleHit(context({ ...base, actor: identity, remainingConstructedStationCount: 1 }));
    const fromAuthored = settle(authored);
    const fromConstructed = settle(constructed);
    expect(fromConstructed.standingUpdates).toEqual(fromAuthored.standingUpdates);
    expect(fromConstructed.tallyDelta).toEqual(fromAuthored.tallyDelta);
    expect(fromConstructed.blameDeath).toBe(fromAuthored.blameDeath);
    expect(fromConstructed.standingUpdates.length).toBeGreaterThan(0);
  });

  it('rejects a census that is not a nonnegative integer', () => {
    expect(() =>
      resolveLifecycleHit(context({ ...base, actor: constructed, remainingConstructedStationCount: -1 }))
    ).toThrow('census');
  });
});

describe('source scalar damage, blame, death and actual allied generation', () => {
  it('preserves scalar400 and construction strength10; overkill removes to zero', () => {
    const hit = (strength: number) =>
      resolveStationHit({
        attacker: { sizeClass: 1 },
        weapon: { id: 1, baseDamage: 3 },
        target: { strength, maximumStrength: 400 },
      });
    expect(hit(400)).toBe(397);
    expect(hit(10)).toBe(7);
    expect(hit(1)).toBe(0);
  });
  it('draws attribution on nonlethal hits and retains sticky blame', () => {
    const input = context();
    const result = resolveLifecycleHit({ ...input, actor: { ...input.actor, remainingStrength: 397 } });
    expect(result.blameDeath).toBe(nextRandomInteger(input.randomState, 5).value === 1);
    expect(result.randomState).toBe(nextRandomInteger(input.randomState, 5).state);
    expect(result.spawns).toEqual([]);
    expect(result.standingUpdates).toEqual([]);
    expect(
      resolveLifecycleHit({ ...input, actor: { ...input.actor, remainingStrength: 397, blameDeath: true } }).blameDeath
    ).toBe(true);
  });
  it('orders penalty then same-gov decrement then blame clamp without raising negative prestige', () => {
    const input = context();
    let stream = nextRandomInteger(input.randomState, 5);
    stream = nextRandomInteger(stream.state, 5);
    const result = resolveLifecycleHit(input);
    expect(result.standingUpdates).toEqual([
      { systemId: 12, value: result.blameDeath ? -1 : 100 - 2 * stream.value - 1 },
    ]);
    expect(result.stationMembershipUpdates).toEqual([{ stationRecordId: 'bm1-station-record-055', present: false }]);
    const negative = resolveLifecycleHit({
      ...input,
      systemStanding: input.systemStanding.map(entry => (entry.systemId === 12 ? { ...entry, value: -50 } : entry)),
      actor: { ...input.actor, blameDeath: true },
    });
    expect(negative.standingUpdates[0]!.value).toBe(-50 - 2 * stream.value - 1);
    expect(result.spawns).toHaveLength(1);
    expect(result.notice?.message).toBe('Sensors have detected a large explosion in this system...');
  });
  it('covers every reachable roster/name and target slot with exact source draw order', () => {
    const rosters = new Set<number>(),
      names = new Set<string>(),
      targets = new Set<string | null>();
    // Deterministically sample seeds; no probabilistic assertion or native RNG claim.
    Array.from({ length: 10000 }, (_, seed) => seed).forEach(seed => {
      const input = context({ randomState: seed });
      let state = seed;
      const draw = (bound: number) => {
        const step = nextRandomInteger(state, bound);
        state = step.state;
        return step.value;
      };
      draw(5);
      draw(5);
      const type = lifecycleMetadata.defenderRoster[draw(3)];
      const name = lifecycleMetadata.names[draw(219)];
      const position = { x: draw(5000) - draw(5000) - 298.6, y: draw(5000) - draw(5000) - 195.5 };
      const target = draw(2) === 1 ? input.stationSlots[draw(6)] : input.planetEntityId;
      const result = resolveLifecycleHit(input),
        spawn = result.spawns[0]!;
      expect(spawn).toMatchObject({ definitionId: type, name, targetEntityId: target });
      expect(spawn.position.x).toBeCloseTo(position.x, 10);
      expect(spawn.position.y).toBeCloseTo(position.y, 10);
      expect(result.randomState).toBe(state);
      rosters.add(spawn.definitionId);
      names.add(spawn.name);
      targets.add(spawn.targetEntityId);
    });
    expect([...rosters].sort()).toEqual([25, 26, 59]);
    expect(names.size).toBe(new Set(lifecycleMetadata.names).size);
    expect(targets.size).toBe(7);
  }, 30_000);
  it('subsequent generated defender death replaces once without station clamp or membership mutation', () => {
    const input = context({
      systemStanding: standingDefaults('vulcan-explorer').map(entry =>
        entry.systemId === 12 ? { ...entry, value: -3 } : entry
      ),
      stationMembershipOverrides: [{ stationRecordId: 'bm1-station-record-055', present: false }],
      stationSlots: [null, null, 'entity-4', 'entity-5', 'entity-6', 'entity-7'],
    });
    const result = resolveLifecycleHit({
      ...input,
      actor: {
        ...input.actor,
        kind: 'npc-ship',
        targetsPlayer: true,
        definitionId: 26,
        sizeClass: 3,
        stationIdentity: null,
        generation: {
          policyId: BM1_LIFECYCLE_POLICY,
          governmentId: 5,
          raceId: 6,
          name: 'Miranda',
        },
      },
    });
    expect(result.stationMembershipUpdates).toEqual([]);
    expect(result.spawns).toHaveLength(1);
    expect(result.standingUpdates[0]!.value).toBeLessThanOrEqual(-4);
  });
  it.each([1, 2, 4])('inverts raw source stage spawn at zoom%s and a moving-player origin', cameraZoom => {
    const input = context({ cameraZoom, playerPosition: { x: 10000, y: -20000 } });
    let state = input.randomState;
    const draw = (bound: number) => {
      const result = nextRandomInteger(state, bound);
      state = result.state;
      return result.value;
    };
    draw(5);
    draw(5);
    draw(3);
    draw(219);
    const stageX = draw(5000) - draw(5000),
      stageY = draw(5000) - draw(5000);
    const spawn = resolveLifecycleHit(input).spawns[0]!;
    expect(298 + (spawn.position.x - input.playerPosition.x + 298.6 - 298) / cameraZoom).toBeCloseTo(stageX, 10);
    expect(195 + (spawn.position.y - input.playerPosition.y + 195.5 - 195) / cameraZoom).toBeCloseTo(stageY, 10);
  });
  it('rejects unsupported actors and invalid stream without mutating input facts', () => {
    const input = context();
    const before = structuredClone(input);
    expect(() => resolveLifecycleHit({ ...input, randomState: -1 })).toThrow();
    expect(() =>
      resolveLifecycleHit({
        ...input,
        actor: { ...input.actor, stationIdentity: { kind: 'authored', recordId: 'bm1-station-record-054' } },
      })
    ).toThrow();
    expect(() => resolveLifecycleHit({ ...input, actor: { ...input.actor, kind: 'npc-ship' } })).toThrow();
    expect(input).toEqual(before);
  });
  it('validates source generated identities at creation and restore boundaries', () => {
    const input = {
      definitionId: 25,
      systemId: 12,
      generation: {
        policyId: BM1_LIFECYCLE_POLICY,
        governmentId: 5,
        raceId: 6,
        name: 'Miranda',
      },
    };
    expect(validateGeneratedActor(input)).toBe(true);
    expect(validateGeneratedActor({ ...input, generation: { ...input.generation, raceId: 999 } })).toBe(false);
    expect(validateGeneratedActor({ ...input, generation: { ...input.generation, governmentId: 1 } })).toBe(false);
    expect(validateGeneratedActor({ ...input, generation: { ...input.generation, name: 'Unknown' } })).toBe(false);
    expect(NpcGenerationSchema.safeParse({ ...input.generation, blameDeath: true }).success).toBe(false);
  });
});

describe('C2d consumed signed strength and ordered fleet generation', () => {
  const absentOthers = (last: string) =>
    lifecycleMetadata.stations
      .filter(row => row.homeSystemId === 12 && row.id !== last)
      .map(row => ({ stationRecordId: row.id, present: false }));
  it.each([
    [6000, 5980, 11],
    [20, 0, 10],
    [10, -10, 10],
    [0, -20, 10],
    [-10, -30, 10],
  ])('last size2 station at%s settles strength%s with%s generated actors', (initial, value, count) => {
    const input = context();
    const result = resolveLifecycleHit({
      ...input,
      system: { ...input.system, strength: initial },
      stationMembershipOverrides: absentOthers('bm1-station-record-055'),
    });
    expect(result.strengthUpdates).toEqual([{ systemId: 12, value }]);
    expect(result.spawns).toHaveLength(count);
    expect(result.communication).toEqual({
      code: 'last-station-fleet',
      message: 'Sensors detect a large fleet entering this system...',
    });
  });
  it('uses the actual last victim size and preserves every generated ship draw in order', () => {
    const input = context();
    const result = resolveLifecycleHit({
      ...input,
      actor: {
        ...input.actor,
        sizeClass: 3,
        definitionId: 84,
        stationIdentity: { kind: 'authored', recordId: 'bm1-station-record-058' },
      },
      stationMembershipOverrides: absentOthers('bm1-station-record-058'),
    });
    expect(result.strengthUpdates).toEqual([{ systemId: 12, value: 5970 }]);
    let state = input.randomState;
    const draw = (bound: number) => {
      const step = nextRandomInteger(state, bound);
      state = step.state;
      return step.value;
    };
    draw(5);
    draw(5);
    const expected = Array.from({ length: 11 }, () => {
      const definitionId = lifecycleMetadata.defenderRoster[draw(3)],
        name = lifecycleMetadata.names[draw(219)];
      const position = { x: draw(5000) - draw(5000) - 298.6, y: draw(5000) - draw(5000) - 195.5 };
      const targetEntityId = draw(2) === 1 ? input.stationSlots[draw(input.stationSlots.length)] : input.planetEntityId;
      return { definitionId, name, position, targetEntityId };
    });
    result.spawns.forEach((spawn, index) => {
      expect(spawn).toMatchObject({
        definitionId: expected[index]!.definitionId,
        name: expected[index]!.name,
        targetEntityId: expected[index]!.targetEntityId,
      });
      expect(spawn.position.x).toBeCloseTo(expected[index]!.position.x, 10);
      expect(spawn.position.y).toBeCloseTo(expected[index]!.position.y, 10);
    });
    expect(result.randomState).toBe(state);
  });
  it.each([
    [21, 1, 1],
    [20, 0, 0],
    [10, -10, 0],
    [-20, -40, 0],
  ])(
    'stationless size2 defender at%s consumes strength%s and generates%s without a fleet report',
    (initial, value, count) => {
      const input = context();
      const result = resolveLifecycleHit({
        ...input,
        system: { ...input.system, strength: initial },
        stationMembershipOverrides: lifecycleMetadata.stations
          .filter(row => row.homeSystemId === 12)
          .map(row => ({ stationRecordId: row.id, present: false })),
        stationSlots: [null],
        actor: {
          ...input.actor,
          kind: 'npc-ship',
          targetsPlayer: true,
          definitionId: 25,
          sizeClass: 2,
          stationIdentity: null,
          generation: {
            policyId: BM1_LIFECYCLE_POLICY,
            governmentId: 5,
            raceId: 6,
            name: 'Miranda',
          },
        },
      });
      expect(result.strengthUpdates).toEqual([{ systemId: 12, value }]);
      expect(result.spawns).toHaveLength(count);
      expect(result.communication).toBeNull();
      expect(result.stationMembershipUpdates).toEqual([]);
    }
  );
});

/** Earth expectations are the accepted compiled-action contract: the offscreen
 * standings are consumed state, without extending the spatial system roster. */
describe('C2f Earth unique-record and generated continuation', () => {
  const earthContext = (changes: Partial<LifecycleHitContext> = {}): LifecycleHitContext =>
    context({
      system: { id: 1, governmentId: 1, opposingGovernmentId: 2, initialStrength: 5700, strength: 5700 },
      actor: {
        id: 'entity-3',
        kind: 'station',
        definitionId: 70,
        sizeClass: 5,
        stationIdentity: { kind: 'authored', recordId: 'bm1-station-record-003' },
        governmentId: 1,
        targetsPlayer: true,
        generation: null,
        remainingStrength: 0,
        playerAttributed: false,
        blameDeath: false,
      },
      systemStanding: standingDefaults('earth-officer'),
      stationSlots: [null, ...Array.from({ length: 16 }, (_, index) => 'entity-' + (index + 3))],
      ...changes,
    });
  it('retains the earlier nine finite source defaults and adds authenticated fan-out scopes', () => {
    lifecycleMetadata.starts.forEach(start => {
      expect(start.systemStandingDefaults.map(entry => entry.systemId)).toEqual([1, 2, 3, 4, 5, 7, 8, 9, 12]);
      expect(Object.isFrozen(start.systemStandingDefaults)).toBe(true);
      expect(start.systemStandingDefaults.every(entry => Number.isFinite(entry.value) && Object.isFrozen(entry))).toBe(
        true
      );
    });
    expect(
      standingDefaults('earth-officer')
        .filter(entry =>
          [1, 2, 3, 4, 5, 7, 8, 9, 12, 20, 21, 36, 37, 38, 39, 40, 42, 43, 44, 45, 46].includes(entry.systemId)
        )
        .map(entry => entry.value)
    ).toEqual([100, 75, 75, 75, 75, 75, 75, 75, 10, -50, -50, -50, -50, -100, -50, -45, 100, -50, -50, -50, -100]);
    expect(standingDefaults('c2c-vulcan-acceptance')).toEqual(standingDefaults('vulcan-explorer'));
    const bad = {
      ...lifecycleMetadata,
      starts: lifecycleMetadata.starts.map((start, index) =>
        index === 0
          ? {
              ...start,
              systemStandingDefaults: start.systemStandingDefaults.map((entry, scopeIndex) =>
                scopeIndex === 8 ? { ...entry, systemId: 1 } : entry
              ),
            }
          : start
      ),
    };
    expect(LifecycleMetadataSchema.safeParse(bad).success).toBe(false);
  });
  it('uses1000 ordinary Saber/Phaser scalar hits and rejects mismatched source identities', () => {
    const hit = (strength: number) =>
      resolveStationHit({
        attacker: { sizeClass: 1 },
        weapon: { id: 1, baseDamage: 3 },
        target: { strength, maximumStrength: 3000 },
      });
    expect(Array.from({ length: 999 }).reduce<number>(strength => hit(strength), 3000)).toBe(3);
    expect(hit(3)).toBe(0);
    Array.from({ length: 15 }, (_, index) => index + 4)
      .filter(id => ![12, 14, 18].includes(id))
      .forEach(id => {
        const input = earthContext();
        expect(() =>
          resolveLifecycleHit({
            ...input,
            actor: {
              ...input.actor,
              stationIdentity: { kind: 'authored', recordId: 'bm1-station-record-' + String(id).padStart(3, '0') },
            },
          })
        ).toThrow();
      });
  });
  it('merges local friendly penalty, eight same-government decrements and station-only sticky clamp', () => {
    const input = earthContext();
    const first = nextRandomInteger(input.randomState, 5),
      penalty = nextRandomInteger(first.state, 5);
    const result = resolveLifecycleHit(input);
    const local = result.blameDeath ? -1 : 100 - 5 * penalty.value - 1;
    expect(result.standingUpdates).toEqual(
      [1, 2, 3, 4, 5, 7, 8, 9].map(systemId => ({ systemId, value: systemId === 1 ? local : 74 }))
    );
    expect(result.stationMembershipUpdates).toEqual([{ stationRecordId: 'bm1-station-record-003', present: false }]);
    expect(result.strengthUpdates).toEqual([]);
    expect(result.communication).toBeNull();
    expect(result.spawns).toHaveLength(1);
    const negative = resolveLifecycleHit({
      ...input,
      systemStanding: input.systemStanding.map(entry => ({ ...entry, value: -50 })),
      actor: { ...input.actor, blameDeath: true },
    });
    expect(negative.standingUpdates[0]!.value).toBe(-51 - 5 * penalty.value);
    expect(negative.standingUpdates.slice(1).every(entry => entry.value === -51)).toBe(true);
  });
  it('preserves all seven ISS roster outcomes, cached17-slot bound and conditional draw order', () => {
    const rosters = new Set<number>(),
      slots = new Set<string | null>();
    const sourceNames = new Set<string>();
    Array.from({ length: 4000 }, (_, seed) => seed).forEach(randomState => {
      const input = earthContext({ randomState });
      let state = randomState;
      const draw = (bound: number) => {
        const result = nextRandomInteger(state, bound);
        state = result.state;
        return result.value;
      };
      draw(5);
      draw(5);
      const definitionId = lifecycleMetadata.earthDefenderRoster[draw(7)];
      const name = 'ISS ' + lifecycleMetadata.names[draw(219)];
      const x = draw(5000) - draw(5000) - 298.6,
        y = draw(5000) - draw(5000) - 195.5;
      const targetEntityId = draw(2) === 1 ? input.stationSlots[draw(17)] : input.planetEntityId;
      const result = resolveLifecycleHit(input),
        spawn = result.spawns[0]!;
      expect(spawn).toMatchObject({ definitionId, name, targetEntityId, governmentId: 1, raceId: 2 });
      expect(spawn.position.x).toBeCloseTo(x, 10);
      expect(spawn.position.y).toBeCloseTo(y, 10);
      expect(result.randomState).toBe(state);
      rosters.add(spawn.definitionId);
      slots.add(spawn.targetEntityId);
      sourceNames.add(spawn.name);
    });
    expect([...rosters].sort((a, b) => a - b)).toEqual([6, 33, 34, 35, 36, 37, 38]);
    expect(slots.size).toBe(18); // All17 cached entries (includingnull) plus planet.
    expect(sourceNames.has('ISS Miranda')).toBe(true);
    expect(sourceNames.has('ISS Exeter')).toBe(true);
  }, 30_000);
  it.each([6, 33, 34, 35, 36, 37, 38])(
    'generated type%s replaces once without membership, strength or fleet effects',
    definitionId => {
      const input = earthContext();
      const generation = {
        policyId: BM1_LIFECYCLE_POLICY,
        governmentId: 1,
        raceId: 2,
        name: 'ISS Miranda',
      };
      expect(validateGeneratedActor({ definitionId, systemId: 1, generation })).toBe(true);
      const result = resolveLifecycleHit({
        ...input,
        actor: {
          ...input.actor,
          kind: 'npc-ship',
          targetsPlayer: true,
          definitionId,
          sizeClass: 1,
          stationIdentity: null,
          generation,
          blameDeath: true,
        },
        stationMembershipOverrides: [{ stationRecordId: 'bm1-station-record-003', present: false }],
      });
      expect(result.stationMembershipUpdates).toEqual([]);
      expect(result.strengthUpdates).toEqual([]);
      expect(result.communication).toBeNull();
      expect(result.spawns).toHaveLength(1);
      expect(result.standingUpdates[0]!.value).toBeGreaterThan(0); // No station-only sticky clamp.
      expect(
        validateGeneratedActor({ definitionId, systemId: 1, generation: { ...generation, name: 'Miranda' } })
      ).toBe(false);
      // A transferred system can retain or create a defender from this birth profile.
      expect(validateGeneratedActor({ definitionId, systemId: 12, generation })).toBe(true);
      expect(validateGeneratedActor({ definitionId: 25, systemId: 1, generation })).toBe(false);
      expect(
        validateGeneratedActor({ definitionId, systemId: 12, generation: { ...generation, governmentId: 44 } })
      ).toBe(false);
      expect(validateGeneratedActor({ definitionId, systemId: 12, generation: { ...generation, raceId: 3 } })).toBe(
        false
      );
    }
  );
  it('rejects malformed exact scope sets and source system profiles without mutating inputs', () => {
    const input = earthContext(),
      before = structuredClone(input);
    const invalid = [
      input.systemStanding.slice(0, 8),
      [...input.systemStanding, { systemId: 99, value: 0 }],
      input.systemStanding.map(entry => (entry.systemId === 12 ? { ...entry, systemId: 9 } : entry)),
      input.systemStanding.map(entry => (entry.systemId === 9 ? { ...entry, value: Infinity } : entry)),
    ];
    invalid.forEach(systemStanding => expect(() => resolveLifecycleHit({ ...input, systemStanding })).toThrow());
    expect(() => resolveLifecycleHit({ ...input, system: { ...input.system, opposingGovernmentId: null } })).toThrow();
    expect(() => resolveLifecycleHit({ ...input, system: { ...input.system, initialStrength: 5701 } })).toThrow();
    expect(input).toEqual(before);
  });
});
