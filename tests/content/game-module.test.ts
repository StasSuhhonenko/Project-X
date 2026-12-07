/** The independent module exercises the complete load/start/tick boundary. */
import { describe, expect, it } from 'vitest';
import demo from '../../modules/demo/public/game/module.json';
import { createAppStore } from '../../src/app/app-store';
import { createGameModule, loadGameModule } from '../../src/content/game-module';
import { GameModuleSchema } from '../../src/content/schemas/game-module';
import { selectPlayerEntity, selectPlayerMovementState } from '../../src/simulation/model/world-state';
import { rules } from '../fixtures/quiet-demo-rules';

const idle = { accelerate: false, decelerate: false, turnLeft: false, turnRight: false };

describe('replaceable game modules', () => {
  it('preserves an independently authored unowned destination through travel rollback and save restore', () => {
    const game = createGameModule(demo, rules),
      store = createAppStore(game);
    expect(game.definition.systems.find(system => system.id === 2)!.governmentId).toBeNull();
    expect(game.definition.governments.some(government => government.id === 0)).toBe(false);
    store.getState().startGame('surveyor');
    store.getState().selectDestination({ destinationSystemId: 2 });
    const departure = store.getState().world,
      arrival = store.getState().travelToSelectedDestination()!;
    expect(arrival).not.toBeNull();
    store.getState().rollbackFailedTravel(arrival);
    expect(store.getState().world).toBe(departure);
    const retry = store.getState().travelToSelectedDestination()!;
    expect(retry).toEqual(arrival);
    store.getState().finishTravel(retry);
    const saved = store.getState().captureSaveSnapshot();
    expect(saved.world.entities).toHaveLength(2);
    store.getState().restoreSaveSnapshot(JSON.parse(JSON.stringify(saved)));
    expect(store.getState().captureSaveSnapshot()).toEqual(saved);
  });

  it('distinguishes absent ownership from zero, missing or unknown government references', () => {
    [0, -1, 999, undefined, 'none'].forEach(governmentId => {
      const candidate = {
        ...demo,
        systems: demo.systems.map(system => (system.id === 2 ? { ...system, governmentId } : system)),
      };
      expect(GameModuleSchema.safeParse(candidate).success).toBe(false);
    });
    expect(GameModuleSchema.safeParse({ ...demo, schemaVersion: 14 }).success).toBe(false);
    const zeroGovernment = { ...demo, governments: [...demo.governments, { id: 0, name: 'Synthetic owner' }] };
    expect(GameModuleSchema.safeParse(zeroGovernment).success).toBe(false);
  });

  it('refuses owned lifecycle capabilities on a world with no government', () => {
    const candidate = {
      ...demo,
      systems: demo.systems.map(system => (system.id === 3 ? { ...system, governmentId: null } : system)),
    };
    const result = GameModuleSchema.safeParse(candidate);
    expect(result.success).toBe(false);
    if (!result.success)
      expect(
        result.error.issues.some(issue => issue.message === 'Station lifecycle requires an owned home system.')
      ).toBe(true);
  });
  it('preserves independent empty offer slots and still rejects unknown definitions', () => {
    const slots = [1, null, null, 1, null, 1];
    const authored = {
      ...demo,
      systems: demo.systems.map((system, index) =>
        index === 0 ? { ...system, planet: { ...system.planet, offeredEntityDefinitionIds: slots } } : system
      ),
    };
    const definition = GameModuleSchema.parse(authored);
    expect(definition.systems[0]!.planet.offeredEntityDefinitionIds).toEqual(slots);
    expect(Object.isFrozen(definition.systems[0]!.planet.offeredEntityDefinitionIds)).toBe(true);
    const store = createAppStore(createGameModule(authored, rules));
    store.getState().startGame('surveyor');
    expect(selectPlayerEntity(store.getState().world!).definitionId).toBe(1);
    const planet = authored.systems[0]!.planet;
    const withSlots = (offers: unknown) => ({
      ...authored,
      systems: [
        { ...authored.systems[0], planet: { ...planet, offeredEntityDefinitionIds: offers } },
        ...authored.systems.slice(1),
      ],
    });
    expect(GameModuleSchema.safeParse(withSlots([1, null, 999, 1, null, 1])).success).toBe(false);
    expect(GameModuleSchema.safeParse(withSlots([1, null, 0, 1, null, 1])).success).toBe(false);
    expect(GameModuleSchema.safeParse(withSlots([1, null, 1])).success).toBe(false);
    expect(GameModuleSchema.safeParse({ ...authored, schemaVersion: 6 }).success).toBe(false);
  });

  it('accepts only local selected audio paths', () => {
    expect(GameModuleSchema.safeParse({ ...demo, audio: { travel: 'assets/departure.ogg' } }).success).toBe(true);
    expect(GameModuleSchema.safeParse({ ...demo, audio: { travel: '../outside.wav' } }).success).toBe(false);
    expect(GameModuleSchema.safeParse({ ...demo, audio: { travel: 'https://example.com/a.wav' } }).success).toBe(false);
  });
  it('accepts an independently authored weapon with its own fire range and cooldown', () => {
    const authored = {
      ...demo,
      content: {
        ...demo.content,
        entityDefinitions: [
          { ...demo.content.entityDefinitions[0]!, startingWeaponIds: [9, null, null] },
          ...demo.content.entityDefinitions.slice(1),
        ],
        weaponDefinitions: [
          ...demo.content.weaponDefinitions,
          {
            id: 9,
            name: 'Survey Pulse',
            description: 'A short-range test pulse.',
            minimumSizeClass: 1,
            energyCost: 2,
            baseDamage: 1,
            cooldownFrames: 3,
            basePrice: 10,
          },
        ],
      },
      starts: demo.starts.map(start => ({
        ...start,
        npcSpawn: { shipDefinitionId: 1, governmentId: 1, encounterId: 'station-patrol', seed: 7 },
      })),
    };
    const store = createAppStore(createGameModule(authored, rules));
    store.getState().startGame('surveyor');
    const npc = store.getState().world!.entities.find(entity => entity.kind === 'npc-ship')!;
    store.getState().selectTarget(npc.id);
    Array.from({ length: 3 }).forEach(() => store.getState().advanceWorld(idle));
    store.getState().advanceWorld({ ...idle, firePrimary: true });
    const player = selectPlayerEntity(store.getState().world!);
    expect(player.armament).toMatchObject({
      weaponDefinitionId: 9,
      cooldownRemainingFrames: 2,
      shotSequence: 1,
      resolvedShotSequence: 1,
      lastAcceptedShot: { targetEntityId: npc.id },
    });
    expect(player.condition.energy).toBe(58);
    expect(store.getState().world!.entities.find(entity => entity.kind === 'npc-ship')?.condition).toEqual({
      hull: 80,
      shields: 24,
    });
  });
  it('advances an independently authored seeded NPC without importing BM1 rules', () => {
    const authored = structuredClone(demo) as typeof demo & {
      starts: Array<
        (typeof demo.starts)[number] & {
          npcSpawn?: { shipDefinitionId: number; encounterId: string; seed: number };
        }
      >;
    };
    authored.starts[0]!.npcSpawn = { shipDefinitionId: 1, governmentId: 1, encounterId: 'station-patrol', seed: 7 };
    const store = createAppStore(createGameModule(authored, rules));
    store.getState().startGame('surveyor');
    const before = store.getState().world!.entities.find(entity => entity.kind === 'npc-ship')!;
    const station = store.getState().world!.entities.find(entity => entity.kind === 'station')!;
    expect(before.location.position).toEqual({ x: 72, y: 48 });
    expect(before.navigation).toEqual({ targetEntityId: station.id, targetOffset: { x: 24, y: -12 } });
    // Station and NPC each consume a market draw, followed by visit missions.
    expect(store.getState().world!.randomState).toBe(2630631676);
    store.getState().advanceWorld(idle);
    const after = store.getState().world!.entities.find(entity => entity.kind === 'npc-ship')!;
    expect(after.location.position.y).toBeLessThan(before.location.position.y);
    expect(after.definitionId).toBe(1);
  });

  it('rejects module encounter output outside engine-owned target candidates before publication', () => {
    const authored = {
      ...demo,
      starts: demo.starts.map(start => ({
        ...start,
        npcSpawn: { shipDefinitionId: 1, governmentId: 1, encounterId: 'station-patrol', seed: 7 },
      })),
    };
    const module = createGameModule(authored, {
      ...rules,
      createStartingNpc: context => ({
        ...rules.createStartingNpc(context),
        targetEntityId: 'entity-99',
      }),
    });
    const store = createAppStore(module);

    expect(() => store.getState().startGame('surveyor')).toThrow('engine-provided candidate');
    expect(store.getState()).toMatchObject({ screen: 'main-menu', world: null });
  });
  it('starts and advances an independent game with module resources and rules', () => {
    const module = createGameModule(demo, rules);
    const store = createAppStore(module);
    store.getState().startGame('surveyor');
    store.getState().advanceWorld({ ...idle, accelerate: true });
    expect(selectPlayerMovementState(store.getState().world!)).toMatchObject({
      speedPerFrame: -0.5,
      position: { x: 0, y: -0.5 },
    });
    expect(selectPlayerEntity(store.getState().world!).inventory.resources).toEqual({ credits: 250, fuel: 20 });
    expect(module.definition.framesPerSecond).toBe(30);
    expect(module.definition.systems).toHaveLength(4);
    expect(module.definition.systems[0]).toMatchObject({
      name: 'Quiet Reach',
      mapPosition: { x: 20, y: 30 },
      planet: { hasAsteroids: true },
    });
    expect(Object.isFrozen(module.definition.systems[0]!.planet)).toBe(true);
    expect(Object.isFrozen(module.definition.systems[0]!.stations)).toBe(true);
    expect(Object.isFrozen(module.definition.starts[0]!.player.resources)).toBe(true);
    expect(Object.isFrozen(module.catalog.getEntityDefinitions()[0])).toBe(true);
    expect('setState' in store).toBe(false);
  });

  it('cancels opposing demo controls and caps speed at the configured maximum', () => {
    const store = createAppStore(createGameModule(demo, rules));
    store.getState().startGame('surveyor');
    Array.from({ length: 30 }).forEach(() => store.getState().advanceWorld({ ...idle, accelerate: true }));
    expect(selectPlayerMovementState(store.getState().world!).speedPerFrame).toBe(-8);
    store.getState().advanceWorld({ accelerate: true, decelerate: true, turnLeft: true, turnRight: true });
    expect(selectPlayerMovementState(store.getState().world!)).toMatchObject({ speedPerFrame: -8, rotationDegrees: 0 });
  });

  it('selects the demo zoom levels at fixed ticks and resets on restart', () => {
    const store = createAppStore(createGameModule(demo, rules));
    store.getState().startGame('surveyor');
    expect(store.getState().world!.cameraZoom).toBe(1);
    const zoomOut = { ...idle, zoomOut: true };
    store.getState().advanceWorld(zoomOut);
    expect(store.getState().world!.cameraZoom).toBe(1.5);
    store.getState().advanceWorld(zoomOut);
    store.getState().advanceWorld(zoomOut);
    expect(store.getState().world!.cameraZoom).toBe(3);
    store.getState().advanceWorld({ ...idle, zoomIn: true });
    expect(store.getState().world!.cameraZoom).toBe(1.5);
    store.getState().returnToMenu();
    store.getState().startGame('surveyor');
    expect(store.getState().world!.cameraZoom).toBe(1);
  });

  it('rejects an unknown start without disturbing an active session', () => {
    const store = createAppStore(createGameModule(demo, rules));
    store.getState().startGame('surveyor');
    const before = store.getState();
    expect(() => store.getState().startGame('missing')).toThrow('Unknown start');
    expect(store.getState()).toBe(before);
    store.getState().returnToMenu();
    store.getState().startGame('surveyor');
    expect(selectPlayerMovementState(store.getState().world!)).toEqual(selectPlayerMovementState(before.world!));
    expect(store.getState().world).not.toBe(before.world);
    expect(store.getState().world!.playerEntityId).toBe('entity-1');
  });

  it('rejects mismatched rule identity before creating a game', () => {
    expect(() => createGameModule(demo, { ...rules, moduleId: 'different' })).toThrow('do not match');
  });

  it('rejects outdated executable and JSON contracts', () => {
    const outdatedRules = { ...rules, apiVersion: 5 } as unknown as typeof rules;
    expect(demo.schemaVersion).toBe(25);
    expect(rules.apiVersion).toBe(38);
    expect(() => createGameModule(demo, outdatedRules)).toThrow('do not match');
    expect(GameModuleSchema.safeParse({ ...demo, schemaVersion: 5 }).success).toBe(false);
  });

  it('requires a valid travel calendar before activation', () => {
    const invalidDate = structuredClone(demo);
    invalidDate.calendar.initialDate.minor = 31;
    expect(GameModuleSchema.safeParse(invalidDate).success).toBe(false);
  });

  it.each([
    [
      'unknown system',
      (value: typeof demo) => {
        value.starts[0]!.player.systemId = 999;
      },
    ],
    [
      'unknown government',
      (value: typeof demo) => {
        value.systems[0]!.governmentId = 999;
      },
    ],
    [
      'unknown opposing government',
      (value: typeof demo) => {
        value.systems[1]!.opposingGovernmentId = 999;
      },
    ],
    [
      'unknown offered entity',
      (value: typeof demo) => {
        value.systems[0]!.planet.offeredEntityDefinitionIds[0] = 999;
      },
    ],
    [
      'ship used as station',
      (value: typeof demo) => {
        value.systems[0]!.stations[0]!.structureDefinitionId = 1;
      },
    ],
    [
      'unknown station destination',
      (value: typeof demo) => {
        const station = value.systems[0]!.stations[0] as { destinationSystemId: number | null };
        station.destinationSystemId = 999;
      },
    ],
    [
      'duplicate station',
      (value: typeof demo) => {
        const destinationStations = value.systems[1]!.stations as Array<(typeof value.systems)[0]['stations'][0]>;
        destinationStations.push(value.systems[0]!.stations[0]!);
      },
    ],
    [
      'unknown ship',
      (value: typeof demo) => {
        value.starts[0]!.player.entityDefinitionId = 999;
      },
    ],
    [
      'duplicate start',
      (value: typeof demo) => {
        value.starts.push(value.starts[0]!);
      },
    ],
    [
      'duplicate entity',
      (value: typeof demo) => {
        value.content.entityDefinitions.push(value.content.entityDefinitions[0]!);
      },
    ],
    [
      'unknown resource',
      (value: typeof demo) => {
        value.resources[0]!.id = 'other';
      },
    ],
    [
      'invalid tick rate',
      (value: typeof demo) => {
        value.framesPerSecond = 0;
      },
    ],
    [
      'unsupported schema',
      (value: typeof demo) => {
        value.schemaVersion = 99;
      },
    ],
  ])('rejects %s', (_name, mutate) => {
    const candidate = structuredClone(demo);
    mutate(candidate);
    expect(GameModuleSchema.safeParse(candidate).success).toBe(false);
  });

  it('reports failed HTTP and invalid content without exposing a partial module', async () => {
    await expect(loadGameModule(rules, async () => new Response('', { status: 404 }))).rejects.toThrow('HTTP 404');
    await expect(loadGameModule(rules, async () => Response.json({}))).rejects.toThrow();
    const loaded = await loadGameModule(rules, async url => {
      expect(url).toBe('/game/module.json');
      return Response.json(demo);
    });
    expect(loaded.definition.id).toBe('demo');
  });
});
