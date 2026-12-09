import { describe, expect, it, vi } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import { selectSystemClassification, selectSystemGovernments } from '@engine/features/governments/governments';
import type { ColonisationFacts } from '@engine/features/governments/governments-rules';
import { createSaveSnapshot, parseSaveSnapshot } from '@engine/persistence/save-snapshot';
import { nextRandomInteger } from '@engine/random/seeded-random';
import {
  applyLifecycleHit,
  createLifecycleDefinitions,
  prepareActorHit,
} from '@engine/simulation/features/lifecycle-hit';
import { transport } from '@engine/simulation/features/transport';
import { parseWorldState, selectPlayerEntity } from '@engine/simulation/model/world-state';
import { colonise } from '../features/governments/colonisation-rules';
import pack from '../public/game/module.json';
import { rules } from '../rules';

const game = createGameModule(pack, rules);
function facts(randomState = 1, technologyWeaponIds = [46]): ColonisationFacts {
  return {
    systemId: 1,
    governmentId: 1,
    opposingGovernmentId: 3,
    standing: 0,
    populationBillions: 0,
    strength: 0,
    overlapsPlanet: true,
    deliveryDisposition: 'none',
    experience: { 'away-team': 100 },
    classificationId: 6,
    technologyWeaponIds,
    randomState,
    governments: game.definition.governments,
    structures: game.definition.content.entityDefinitions.flatMap(row => (row.category === 'structure' ? [row] : [])),
  };
}
function draws(seed: number, bounds: readonly number[]) {
  let state = seed;
  const values = bounds.map(bound => {
    const draw = nextRandomInteger(state, bound);
    state = draw.state;
    return draw.value;
  });
  return { values, state };
}
function scripted(want: readonly (readonly [number, number | null])[]) {
  for (let seed = 1; seed < 5_000_000; seed++) {
    const result = draws(
      seed,
      want.map(([bound]) => bound)
    );
    if (want.every(([, value], index) => value === null || result.values[index] === value))
      return { seed, end: result.state, values: result.values };
  }
  throw Error('No matching seed.');
}
const bounds = [5, 40, 1000, 1000, 1000, 1000, 360, 1000];
function setup(seed: number, technologyWeaponIds: readonly (number | null)[] = [46]) {
  let durationDays = 1;
  const settleArrival = vi.fn(rules.production!.settleArrival);
  const local = createGameModule(pack, {
    ...rules,
    production: { ...rules.production!, settleArrival },
    estimateTravel: () => ({
      durationDays,
      advanceDays: Math.floor(durationDays),
      fuelResourceId: 'antimatter',
      fuelUnits: 1,
    }),
  });
  const store = createAppStore(local);
  store.getState().startGame('earth-officer');
  const initial = store.getState().world!;
  const player = selectPlayerEntity(initial);
  const planet = initial.entities.find(row => row.kind === 'planet')!;
  const world = parseWorldState({
    ...initial,
    randomState: seed,
    selectedTargetEntityId: null,
    production: { ...initial.production!, population: [{ systemId: 1, populationBillions: 0 }] },
    lifecycle: {
      ...initial.lifecycle,
      systemStrength: initial.lifecycle.systemStrength.map(row => (row.systemId === 1 ? { ...row, value: 0 } : row)),
    },
    progression: { ...initial.progression!, experience: { ...initial.progression!.experience, 'away-team': 100 } },
    entities: initial.entities.map(row =>
      row.id !== player.id
        ? row
        : {
            ...player,
            location: { ...player.location, position: planet.location.position },
            inventory: { ...player.inventory, resources: { ...player.inventory.resources, antimatter: 1000 } },
            equipment: { ...player.equipment!, technologyWeaponIds },
          }
    ),
  });
  const claimed = transport(world, local);
  const save = () => createSaveSnapshot(store.getState().world!, 'earth-officer', local);
  store.getState().restoreSaveSnapshot(createSaveSnapshot(claimed, 'earth-officer', local));
  const jump = (destinationSystemId: number, days = 1) => {
    durationDays = days;
    store.getState().selectDestination({ destinationSystemId });
    const arrival = store.getState().travelToSelectedDestination()!;
    expect(arrival).not.toBeNull();
    store.getState().finishTravel(arrival);
    return store.getState().world!;
  };
  return { world, claimed, local, store, jump, settleArrival, save };
}

describe('flag colony generation', () => {
  it('claims with the held flag, retains it, and follows the exact eight-draw schedule', () => {
    const script = scripted([[5, 0], [40, 0], ...bounds.slice(2).map(bound => [bound, null] as const)]);
    const { world, claimed } = setup(script.seed);
    const station = claimed.construction!.stations[0]!;
    expect(selectSystemGovernments(claimed, game.definition.systems[0]!)).toEqual(
      selectSystemGovernments(world, game.definition.systems[0]!)
    );
    expect(selectSystemClassification(claimed, 1)).toBe(4);
    expect(selectPlayerEntity(claimed).feedback.notice?.message).toBe(
      'You have claimed this planet in the name of the ' +
        game.definition.governments.find(row => row.id === 1)!.name +
        '.'
    );
    expect(claimed.progression!.tallies.pioneer).toBe(world.progression!.tallies.pioneer! + 40);
    expect(selectPlayerEntity(claimed).equipment!.technologyWeaponIds).toEqual([46]);
    expect(claimed.randomState).toBe(script.end);
    expect(claimed.construction!.stations).toHaveLength(1);
    expect(station).toMatchObject({
      structureDefinitionId: 70,
      positionOffset: { x: script.values[2]! - script.values[3]!, y: script.values[4]! - script.values[5]! },
      rotationDegrees: script.values[6],
      name: 'S-' + script.values[7],
      hiddenUntilEntry: true,
      phase: { kind: 'pending', progress: -game.catalog.getStructureDefinition(70)!.constructionScale * 100 },
    });
    expect(claimed.construction!.plans).toEqual(world.construction!.plans);
    expect(selectPlayerEntity(claimed).inventory).toEqual(selectPlayerEntity(world).inventory);
    expect(claimed.nextEntitySequence).toBe(world.nextEntitySequence);
    expect(claimed.entities.filter(row => row.kind === 'station')).toEqual(
      world.entities.filter(row => row.kind === 'station')
    );
    expect(claimed.lifecycle.systemStrength.find(row => row.systemId === 1)?.value).toBe(500);
    expect(claimed.lifecycle.systemStanding.find(row => row.systemId === 1)?.value).toBe(100);
    expect(claimed.production!.population[0]!.populationBillions).toBe(3);
  });

  it.each([
    [772262, 'x', 999],
    [1433456, 'x', -999],
    [174901, 'y', 999],
    [1297597, 'y', -999],
    [440, 'rotation', 0],
    [34, 'rotation', 359],
    [759, 'name', 'S-0'],
    [3681, 'name', 'S-999'],
  ] as const)('preserves extreme draw at seed %s (%s)', (seed, field, expected) => {
    const effect = colonise(facts(seed))!.effects.find(row => row.kind === 'generateStation')!;
    if (effect.kind !== 'generateStation') throw Error('Expected generated station.');
    const value =
      field === 'x' || field === 'y'
        ? effect.positionOffset[field]
        : field === 'rotation'
          ? effect.rotationDegrees
          : effect.name;
    expect(value).toBe(expected);
  });

  it.each(Array.from({ length: 19 }, (_, index) => index + 21))(
    'consumes every draw for undefined type offset %s without creating a record',
    type => {
      const script = scripted([[5, 0], [40, type], ...bounds.slice(2).map(bound => [bound, null] as const)]);
      const { claimed } = setup(script.seed);
      expect(claimed.construction!.stations).toEqual([]);
      expect(claimed.randomState).toBe(script.end);
    }
  );

  it('draws all five attempts in sequence and keeps duplicate names as separate identities', () => {
    const seed = scripted([[5, 4]]).seed;
    const script = draws(seed, [5, ...Array.from({ length: 5 }).flatMap(() => bounds.slice(1))]);
    const decision = colonise(facts(seed))!;
    expect(decision.randomState).toBe(script.state);
    const expected = Array.from({ length: 5 }).flatMap((_, index) => {
      const start = index * 7 + 1;
      const [type, xp, xn, yp, yn, rotation, name] = script.values.slice(start, start + 7) as [
        number,
        number,
        number,
        number,
        number,
        number,
        number,
      ];
      if (type > 20) return [];
      return [
        {
          kind: 'generateStation',
          structureDefinitionId: type + 70,
          positionOffset: { x: xp - xn, y: yp - yn },
          rotationDegrees: rotation,
          name: 'S-' + name,
          initialProgress: -game.catalog.getStructureDefinition(type + 70)!.constructionScale * 100,
        },
      ];
    });
    expect(decision.effects.filter(row => row.kind === 'generateStation')).toEqual(expected);
    const duplicate = setup(3231).claimed.construction!.stations;
    expect(duplicate.map(row => row.name)).toEqual(['S-730', 'S-730', 'S-41']);
    expect(new Set(duplicate.map(row => row.id)).size).toBe(3);
  });

  it('uses unset destination for a wormhole generator', () => {
    const script = scripted([
      [5, 0],
      [40, 15],
    ]);
    expect(setup(script.seed).claimed.construction!.stations[0]).toMatchObject({
      structureDefinitionId: 85,
      destinationSystemId: null,
    });
  });

  it('handles multiple flags in slot order and continues the stream between flags', () => {
    const seed = 34;
    const first = colonise(facts(seed, [47]))!;
    const second = colonise(facts(first.randomState, [46]))!;
    const { world, claimed } = setup(seed, [null, 47, null, 46]);
    expect(claimed.progression!.tallies.pioneer).toBe(world.progression!.tallies.pioneer! + 60);
    expect(claimed.randomState).toBe(second.randomState);
    expect(selectSystemGovernments(claimed, game.definition.systems[0]!).governmentId).toBe(1);
    expect(selectPlayerEntity(claimed).equipment!.technologyWeaponIds).toEqual([null, 47, null, 46]);
    expect(claimed.construction!.stations.map(row => row.structureDefinitionId)).toEqual(
      [...first.effects, ...second.effects].flatMap(row =>
        row.kind === 'generateStation' ? [row.structureDefinitionId] : []
      )
    );
  });

  it.each([46, 47, 48, 50, 51, 52, 56, 58, 59])('maps real flag %s to its declared government', technologyId => {
    const decision = colonise(facts(34, [technologyId]))!;
    const governmentId = technologyId - 45;
    expect(decision.effects.filter(row => row.kind === 'assignGovernment').at(-1)).toMatchObject({
      assignment: { governmentId, classificationId: 4 },
    });
    expect(decision.notice).toBe(
      'You have claimed this planet in the name of the ' +
        game.definition.governments.find(row => row.id === governmentId)!.name +
        '.'
    );
  });

  it('uses the last flag government and notice without touching the opponent', () => {
    const { claimed, world } = setup(34, [46, null, 47]);
    expect(selectSystemGovernments(claimed, game.definition.systems[0]!)).toEqual({
      governmentId: 2,
      opposingGovernmentId: selectSystemGovernments(world, game.definition.systems[0]!).opposingGovernmentId,
    });
    expect(selectPlayerEntity(claimed).feedback.notice?.message).toContain(
      game.definition.governments.find(row => row.id === 2)!.name
    );
  });

  it('rejects undeclared flag governments and does not draw for an unflagged claim or failed team', () => {
    expect(() => colonise({ ...facts(), governments: [] })).toThrow('government must be declared');
    expect(colonise(facts(77, []))).toMatchObject({ outcome: 'claimed', randomState: 77 });
    expect(colonise(facts(77, [47, 46]))!.outcome).toBe('claimed');
    expect(colonise({ ...facts(77), experience: { 'away-team': 99 } })).toMatchObject({
      outcome: 'notice',
      randomState: 77,
      effects: [],
    });
    expect(colonise({ ...facts(77), classificationId: 5 })).toMatchObject({
      outcome: 'notice',
      randomState: 77,
      effects: [],
    });
  });

  it('saves hidden during the claim visit, counts and advances it while hidden, then enters visibly', () => {
    const { claimed, local, store, jump, settleArrival, save } = setup(
      scripted([
        [5, 0],
        [40, 0],
      ]).seed
    );
    const saved = save();
    expect(parseSaveSnapshot(JSON.parse(JSON.stringify(saved)), local).world).toEqual({
      ...claimed,
      actorDeathEvents: [],
    });
    const away = jump(12);
    expect(settleArrival.mock.calls[0]![0].stations).toContainEqual(
      expect.objectContaining({ rowRef: { kind: 'constructed', id: 'constructed-1' } })
    );
    expect(away.construction!.stations[0]).toMatchObject({
      hiddenUntilEntry: true,
      phase: { kind: 'pending', progress: -game.catalog.getStructureDefinition(70)!.constructionScale * 100 + 1 },
    });
    const entered = jump(1);
    expect(entered.construction!.stations[0]).not.toHaveProperty('hiddenUntilEntry');
    expect(entered.entities).toContainEqual(
      expect.objectContaining({ stationId: 'constructed-1', construction: 'pending' })
    );
    store.getState().restoreSaveSnapshot(JSON.parse(JSON.stringify(save())));
    expect(store.getState().world!.construction!.stations[0]).not.toHaveProperty('hiddenUntilEntry');
    const malformed = structuredClone(save());
    Object.assign(malformed.world.construction!.stations[0]!, { hiddenUntilEntry: true });
    expect(() => parseSaveSnapshot(malformed, local)).toThrow();
  });

  it('completes once with production notices and income, then dies without resurrection', () => {
    const { local, store, jump, save, claimed } = setup(
      scripted([
        [5, 0],
        [40, 5],
      ]).seed
    );
    const away = jump(12, 1000);
    const station = claimed.construction!.stations[0]!;
    const messages = away.arrivalNotices!.map(row => row.message);
    expect(messages).toContain(
      'Station ' + station.name + ', a Trade Station in the Earth system has completed construction.'
    );
    expect(messages).toContain('Population has increased on the planet Earth by 1 billion.');
    expect(messages).toContain('Strength has increased on the planet Earth by 100.');
    expect(messages.some(row => typeof row === 'string' && row.includes('empire has generated'))).toBe(true);
    store.getState().restoreSaveSnapshot(JSON.parse(JSON.stringify(save())));
    const entered = jump(1);
    expect(entered.arrivalNotices!.some(row => String(row.message).includes('completed construction'))).toBe(false);
    expect(entered.construction!.stations[0]).not.toHaveProperty('hiddenUntilEntry');
    const actor = entered.entities.find(row => row.kind === 'station' && row.stationId === station.id)!;
    const player = selectPlayerEntity(entered);
    const definitions = createLifecycleDefinitions(local.catalog);
    const hit = prepareActorHit(
      entered,
      actor.id,
      { kind: 'player' },
      1,
      { ...local.catalog.getWeaponDefinition(1)!, baseDamage: 10000000 },
      player.location.position,
      entered.cameraZoom,
      local.rules,
      definitions,
      local.definition.systems,
      local.definition.lifecycle
    );
    const dead = applyLifecycleHit(entered, hit, definitions, local.definition.progression);
    expect(dead.construction!.stations[0]!.phase.kind).toBe('destroyed');
    store.getState().restoreSaveSnapshot(createSaveSnapshot(dead, 'earth-officer', local));
    jump(12);
    const revisit = jump(1);
    expect(revisit.entities.some(row => row.kind === 'station' && row.stationId === station.id)).toBe(false);
    expect(revisit.construction!.stations[0]!.phase.kind).toBe('destroyed');
  });

  it('rolls back a generated append followed by an invalid effect', () => {
    const { world, local } = setup(
      scripted([
        [5, 0],
        [40, 0],
      ]).seed
    );
    const before = JSON.stringify(world);
    const broken = {
      ...local,
      rules: {
        ...local.rules,
        governments: {
          ...local.rules.governments!,
          colonise: (input: ColonisationFacts) => {
            const decision = colonise(input)!;
            return {
              ...decision,
              effects: [
                ...decision.effects,
                { kind: 'assignGovernment' as const, assignment: { systemId: 2, governmentId: 1 } },
              ],
            };
          },
        },
      },
    };
    expect(() => transport(world, broken)).toThrow('active system');
    expect(JSON.stringify(world)).toBe(before);
  });

  it('rejects a malformed generated effect before publishing any claim or draws', () => {
    const { world, local } = setup(
      scripted([
        [5, 0],
        [40, 0],
      ]).seed
    );
    const before = JSON.stringify(world);
    const broken = {
      ...local,
      rules: {
        ...local.rules,
        governments: {
          ...local.rules.governments!,
          colonise: (input: ColonisationFacts) => {
            const decision = colonise(input)!;
            return {
              ...decision,
              effects: decision.effects.map(effect =>
                effect.kind === 'generateStation' ? { ...effect, rotationDegrees: Infinity } : effect
              ),
            };
          },
        },
      },
    };
    expect(() => transport(world, broken)).toThrow();
    expect(JSON.stringify(world)).toBe(before);
  });
});
