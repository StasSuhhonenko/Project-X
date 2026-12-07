/** Independent visit specs exercise the engine boundary, not recovered policy. */
import { describe, expect, it } from 'vitest';
import demo from '../../modules/demo/public/game/module.json';
import { rules } from '../../modules/demo/rules';
import { createAppStore } from '../../src/app/app-store';
import { createGameModule } from '../../src/content/game-module';
import { GameModuleSchema } from '../../src/content/schemas/game-module';
import type { VisitEncounterResult } from '../../src/simulation/contracts/encounter-rules';
import { initializeVisitEncounters } from '../../src/simulation/features/visit-encounters';
import { deriveNpcRandomState } from '../../src/simulation/model/npc-state';

const spec = {
  definitionId: 1,
  governmentId: 2,
  name: 'Independent Visitor',
  position: { x: 10, y: 20 },
  rotationDegrees: 45,
  raceId: 3,
  initialTarget: { kind: 'planet' as const },
};
const game = createGameModule(demo, { ...rules, createVisitEncounter: undefined });
function initialWorld() {
  const store = createAppStore(game);
  store.getState().startGame('surveyor');
  return store.getState().world!;
}

describe('visit encounter boundary', () => {
  it('requires a positive declared government on authored NPC starts', () => {
    [undefined, 0, -1, 999].forEach(governmentId => {
      const authored = {
        ...demo,
        starts: demo.starts.map(start => ({
          ...start,
          npcSpawn: { shipDefinitionId: 1, encounterId: 'station-patrol', seed: 7, governmentId },
        })),
      };
      expect(GameModuleSchema.safeParse(authored).success).toBe(false);
    });
  });

  it.each([
    { definitionId: 999 },
    { governmentId: 999 },
    { position: { x: NaN, y: 0 } },
    { initialTarget: { kind: 'actor-slot', slot: 99 } },
    { initialTarget: { kind: 'actor-slot', slot: -1 } },
    { name: 'Two\nlines' },
    { name: 'Trailing line\n' },
    { name: '   ' },
    { randomMetadata: { unvalidated: true } },
  ])('rejects the entire result for invalid second spec %j', change => {
    const world = initialWorld();
    const invalid = createGameModule(demo, {
      ...rules,
      createVisitEncounter: () =>
        ({
          ships: [spec, { ...spec, ...change }],
          randomState: 42,
        }) as VisitEncounterResult,
    });
    expect(() => initializeVisitEncounters(world, invalid)).toThrow();
    expect(world).toEqual(initialWorld());
    expect(Object.isFrozen(world)).toBe(true);
  });

  it('allocates distinct deterministic IDs/streams and resolves entry actor slots', () => {
    const world = initialWorld();
    const station = world.entities.find(entity => entity.kind === 'station')!;
    const encountered = createGameModule(demo, {
      ...rules,
      createVisitEncounter: context => {
        [
          context,
          context.system,
          context.system.planet.placement.position,
          context.systems,
          context.governments,
          context.governments[0],
          context.playerPosition,
        ].forEach(value => expect(Object.isFrozen(value)).toBe(true));
        expect(context.population).toBe(context.system.initialPopulationBillions);
        expect(context.actorSlotCount).toBe(world.specialActorSlots.length);
        expect(context.cameraZoom).toBe(world.cameraZoom);
        expect(world.specialActorSlots[0]).toBeNull();
        return {
          ships: [
            spec,
            {
              ...spec,
              governmentId: 1,
              initialTarget: { kind: 'actor-slot', slot: world.specialActorSlots.indexOf(station.id) },
            },
            // Slot 0 is always empty: the ship gets no target and nothing is rerolled.
            { ...spec, initialTarget: { kind: 'actor-slot', slot: 0 } },
          ],
          randomState: 42,
        };
      },
    });
    const result = initializeVisitEncounters(world, encountered);
    const actors = result.entities.filter(entity => entity.kind === 'npc-ship');
    expect(actors.map(actor => actor.id)).toEqual([
      `entity-${world.nextEntitySequence}`,
      `entity-${world.nextEntitySequence + 1}`,
      `entity-${world.nextEntitySequence + 2}`,
    ]);
    expect(new Set(actors.map(actor => actor.randomState)).size).toBe(3);
    expect(actors.map(actor => actor.randomState)).toEqual([
      deriveNpcRandomState(world.nextEntitySequence),
      deriveNpcRandomState(world.nextEntitySequence + 1),
      deriveNpcRandomState(world.nextEntitySequence + 2),
    ]);
    expect(actors[1]!.navigation.targetEntityId).toBe(station.id);
    expect(actors[2]!.navigation.targetEntityId).toBeNull();
    expect(actors[0]!.encounter).toEqual({ name: spec.name, raceId: 3 });
    expect(result.randomState).toBe(42);
    expect(result.nextEntitySequence).toBe(world.nextEntitySequence + 3);
    expect(initializeVisitEncounters(world, encountered)).toEqual(result);
  });

  it('keeps absent capability identity and rejects stream exhaustion rather than wrapping', () => {
    const world = initialWorld();
    expect(initializeVisitEncounters(world, game)).toBe(world);
    expect(() => deriveNpcRandomState(0x100000000)).toThrow();
    expect(() => deriveNpcRandomState(0)).toThrow();
  });

  it('defaults an omitted rotation to zero and normalizes absent race metadata', () => {
    const { rotationDegrees: omittedRotation, raceId: omittedRace, ...minimal } = spec;
    const encountered = createGameModule(demo, {
      ...rules,
      createVisitEncounter: context => ({ ships: [minimal], randomState: context.randomState }),
    });
    const result = initializeVisitEncounters(initialWorld(), encountered);
    const actor = result.entities.find(entity => entity.kind === 'npc-ship')!;
    expect(actor.location.rotationDegrees).toBe(0);
    expect(actor.encounter).toEqual({ name: spec.name, raceId: null });
  });
});
