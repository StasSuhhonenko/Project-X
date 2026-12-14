import { describe, expect, it, vi } from 'vitest';
import demo from '../modules/demo/public/game/module.json';
import { rules as demoRules } from '../modules/demo/rules';
import { createAppStore } from '../src/app/app-store';
import { createScenePreparation } from '../src/app/scene-preparation';
import { createTravelLifecycle } from '../src/app/travel-lifecycle';
import { createGameModule } from '../src/content/game-module';
import { createLocalRouteState, resolveLocalRoute, selectLocalRouteObjects } from '../src/features/travel/local-routes';
import { prepareLocalRoute, travelToSelectedDestination, type AcceptedLocalRoute } from '../src/features/travel/travel';
import { quoteSelectedTravel } from '../src/features/travel/travel-quote';
import type { LocalRouteIntent } from '../src/features/travel/travel-request';
import { IDLE_PLAYER_CONTROLS } from '../src/simulation/commands/player-controls';
import type { GameRules } from '../src/simulation/contracts/game-rules';
import { transport } from '../src/simulation/features/transport';
import { selectPlayerEntity, type WorldState } from '../src/simulation/model/world-state';
import { createConstructionFixture, platformRules } from './fixtures/construction-module';
import { createTestScenes, createTestSpatial } from './fixtures/spatial-presentation';

function setup(destinationSystemId = 2, withEncounter = false, destructible = false) {
  const base = destructible ? createConstructionFixture({ travelProgress: () => 3 }) : null;
  const data = structuredClone(base?.definition ?? demo) as typeof demo;
  data.systems[0]!.stations[0]!.destinationSystemId = destinationSystemId as never;
  data.systems[1]!.mapPosition = null as never;
  const updateAperture = vi.fn(({ object }) => ({
    aperturePercent: Math.max(15, object.aperturePercent - 10),
    opened: false,
  }));
  const estimateTravel = vi.fn<GameRules['estimateTravel']>(context =>
    context.routeKind === 'local'
      ? { durationDays: 0, advanceDays: 0, fuelUnits: 0, fuelResourceId: 'fuel' }
      : demoRules.estimateTravel(context)
  );
  const rules: GameRules = {
    ...(base?.rules ?? demoRules),
    createVisitEncounter: withEncounter ? demoRules.createVisitEncounter : undefined,
    estimateTravel,
    localRoutes: {
      objects: [
        {
          id: 'relay',
          systemId: 1,
          positionOffset: { x: 30, y: 40 },
          initialAperturePercent: 60,
          aperture: { minimumPercent: 15, stepPercent: 5 },
        },
      ],
      stationStructureDefinitionIds: [2],
      updateAperture,
      resolveRelease: ({ object }) =>
        object.aperturePercent > 50 ? { kind: 'route', destinationSystemId: 2 } : { kind: 'unavailable' },
    },
  };
  const game = createGameModule(data, rules);
  const store = createAppStore(game);
  store.getState().startGame('surveyor');
  const world = store.getState().world!;
  const environment = {
    rules,
    systems: game.definition.systems,
    content: game.definition.content,
    governments: game.definition.governments,
    progression: game.definition.progression,
    lifecycle: game.definition.lifecycle,
    vessel: game.catalog.getShipDefinition(selectPlayerEntity(world).definitionId)!,
    resourceIds: game.definition.resources.map(row => row.id),
    daysPerMajor: game.definition.calendar.daysPerMajor,
  };
  const origin = {
    sessionRevision: store.getState().sessionRevision,
    originSystemId: 1,
    originPlanetEntityId: world.entities.find(entity => entity.kind === 'planet')!.id,
  };
  const release: LocalRouteIntent = { ...origin, kind: 'object-release', objectId: 'relay' };
  const hail: LocalRouteIntent = {
    ...origin,
    kind: 'station-hail',
    stationEntityId: world.entities.find(entity => entity.kind === 'station')!.id,
  };
  return { game, store, world, environment, release, hail, updateAperture, estimateTravel };
}

describe('optional headless local routes', () => {
  it('promotes a same-system destination lease only after the arrived view is ready', async () => {
    const { store, game, world, hail } = setup(1);
    const scenes = createTestScenes(game, store);
    const origin = await scenes.acquire(world);
    const lifecycle = createTravelLifecycle(store, game, { departureDurationMs: 0 }, () => {}, scenes);
    lifecycle.depart(hail);
    await vi.waitFor(() => expect(lifecycle.getSnapshot().phase).toBe('arriving'));
    const arrival = await scenes.acquire(store.getState().world!);
    expect(origin.isCurrent()).toBe(true);
    expect(arrival.generation).toBeGreaterThan(origin.generation);
    lifecycle.onViewReady(1);
    expect(origin.isCurrent()).toBe(false);
    expect(arrival.isCurrent()).toBe(true);
    origin.release();
    arrival.release();
    lifecycle.dispose();
    scenes.cancel();
  });
  it.each(['rejected preload', 'destroyed generator'])(
    'keeps the original same-system visit and pointer selection after %s',
    async failure => {
      const { store, game, hail } = setup(1, true, true);
      const initial = store.getState().captureSaveSnapshot();
      store.getState().restoreSaveSnapshot({
        ...initial,
        world: {
          ...initial.world,
          construction: { ...initial.world.construction!, plans: [2, ...initial.world.construction!.plans.slice(1)] },
        },
      });
      expect(
        store.getState().startConstruction({
          sessionRevision: store.getState().sessionRevision,
          revision: store.getState().world!.construction!.revision,
          planIndex: 0,
          structureDefinitionId: 2,
          name: 'Local relay',
          destinationSystemId: 1,
        })
      ).toBe(true);
      const built = store.getState().world!;
      const entered = store
        .getState()
        .travelToSelectedDestination({ ...hail, sessionRevision: store.getState().sessionRevision })!;
      expect(entered).not.toBe(built);
      store.getState().finishTravel(entered);
      const generator = store
        .getState()
        .world!.entities.find(entity => entity.kind === 'station' && entity.stationId === 'constructed-1')!;
      expect(generator).toBeDefined();
      if (failure === 'destroyed generator') {
        Array.from({ length: 18 }).forEach(() => store.getState().advanceWorld(IDLE_PLAYER_CONTROLS));
        const save = store.getState().captureSaveSnapshot();
        const station = save.world.entities.find(entity => entity.id === generator.id)!;
        store.getState().restoreSaveSnapshot({
          ...save,
          world: {
            ...save.world,
            entities: save.world.entities.map(entity => {
              if (entity.id === generator.id && entity.kind === 'station')
                return { ...entity, combat: { ...entity.combat!, strength: 1 } };
              if (entity.kind === 'player-ship')
                return { ...entity, location: { ...entity.location, position: station.location.position } };
              return entity;
            }),
          },
        });
      }
      const world = store.getState().world!;
      const intent: LocalRouteIntent = {
        ...hail,
        stationEntityId: generator.id,
        originPlanetEntityId: world.entities.find(entity => entity.kind === 'planet')!.id,
        sessionRevision: store.getState().sessionRevision,
      };
      let reject!: (error: Error) => void;
      let resolve!: () => void;
      let preparations = 0;
      const adapter = createTestSpatial(game.definition);
      let click!: (id: string) => void;
      const scenes = createScenePreparation(
        {
          ...adapter,
          prepareScene: async request => {
            preparations += 1;
            if (preparations > 1)
              await new Promise<void>((done, fail) => {
                resolve = done;
                reject = fail;
              });
            const owner = await adapter.prepareScene(request);
            return {
              ...owner,
              attach: async context => {
                click = context.intents.selectTarget;
                return owner.attach(context);
              },
            };
          },
        },
        store.getState,
        () => 7
      );
      const lease = await scenes.acquire(world);
      await lease.owner.attach({
        host: {} as HTMLElement,
        source: store,
        intents: {
          activate: () => {},
          selectTarget: id => {
            if (lease.isCurrent()) store.getState().selectTarget(id);
          },
        },
      });
      const lifecycle = createTravelLifecycle(store, game, { departureDurationMs: 0 }, () => {}, scenes);
      lifecycle.depart(intent);
      await vi.waitFor(() => expect(preparations).toBe(2));
      if (failure === 'rejected preload') reject(Error('Unavailable assets'));
      if (failure === 'destroyed generator') {
        store.getState().selectTarget(generator.id);
        store.getState().advanceWorld({ ...IDLE_PLAYER_CONTROLS, firePrimary: true });
        expect(store.getState().world!.entities.some(entity => entity.id === generator.id)).toBe(false);
        resolve();
      }
      await vi.waitFor(() => expect(lifecycle.getSnapshot().phase).toBe('ready'));
      expect(lease.isCurrent()).toBe(true);
      const target = store.getState().world!.entities.find(entity => entity.kind === 'npc-ship')!;
      expect(target).toBeDefined();
      click(target.id);
      expect(store.getState().world!.selectedTargetEntityId).toBe(target.id);
      lifecycle.dispose();
      lease.release();
      scenes.cancel();
    }
  );

  it('validates independent aperture minimum and steps on restore and composition', () => {
    const { store, game } = setup();
    const save = store.getState().captureSaveSnapshot();
    [16, 10].forEach(aperturePercent => {
      const current = store.getState();
      expect(() =>
        store.getState().restoreSaveSnapshot({
          ...save,
          world: {
            ...save.world,
            localRoutes: {
              ...save.world.localRoutes!,
              objects: [{ ...save.world.localRoutes!.objects[0]!, aperturePercent }],
            },
          },
        })
      ).toThrow();
      expect(store.getState()).toBe(current);
    });
    [15, 100].forEach(aperturePercent => {
      store.getState().restoreSaveSnapshot({
        ...save,
        world: {
          ...save.world,
          localRoutes: {
            ...save.world.localRoutes!,
            objects: [{ ...save.world.localRoutes!.objects[0]!, aperturePercent }],
          },
        },
      });
      expect(store.getState().world!.localRoutes!.objects[0]!.aperturePercent).toBe(aperturePercent);
    });
    expect(() =>
      createGameModule(game.definition, {
        ...game.rules,
        localRoutes: {
          ...game.rules.localRoutes!,
          objects: game.rules.localRoutes!.objects.map(object => ({ ...object, initialAperturePercent: 16 })),
        },
      })
    ).toThrow(/Initial local route aperture/);
  });
  it('never asks the capability-free demo for a local estimate or adds state/save keys', () => {
    const estimateTravel = vi.fn(demoRules.estimateTravel);
    const game = createGameModule(demo, { ...demoRules, estimateTravel });
    const store = createAppStore(game);
    store.getState().startGame('surveyor');
    const world = store.getState().world!;
    const intent: LocalRouteIntent = {
      kind: 'object-release',
      objectId: 'relay',
      originSystemId: 1,
      originPlanetEntityId: world.entities.find(entity => entity.kind === 'planet')!.id,
      sessionRevision: store.getState().sessionRevision,
    };
    expect(store.getState().travelToSelectedDestination(intent)).toBeNull();
    store.getState().advanceWorld(IDLE_PLAYER_CONTROLS);
    expect(selectLocalRouteObjects(store.getState().world!, game.rules)).toBeNull();
    expect(Object.hasOwn(store.getState().captureSaveSnapshot().world, 'localRoutes')).toBe(false);
    expect(estimateTravel).not.toHaveBeenCalled();
    expect(() =>
      demoRules.estimateTravel({ routeKind: 'local', origin: null, destination: null, vessel: { fuelEfficiency: 1 } })
    ).toThrow('The demo declares no local routes.');
    const injected = {
      ...store.getState().captureSaveSnapshot(),
      world: { ...store.getState().world, localRoutes: { enteredTick: 0, objects: [] } },
    };
    expect(() => store.getState().restoreSaveSnapshot(injected)).toThrow(/capability/);
  });

  it('uses a zero estimate without geometry and settles progression once', () => {
    const { store, world, release, environment, estimateTravel } = setup();
    const quote = quoteSelectedTravel(world, environment, release);
    expect(quote).toMatchObject({
      routeEvidence: 'local',
      destinationSystemId: 2,
      durationDays: 0,
      advanceDays: 0,
      fuelUnits: 0,
    });
    expect(estimateTravel.mock.calls[0]![0]).toMatchObject({ routeKind: 'local', origin: null, destination: null });
    const arrival = store.getState().travelToSelectedDestination(release)!;
    expect(selectPlayerEntity(arrival).location.systemId).toBe(2);
    expect(arrival.date).toEqual(world.date);
    expect(selectPlayerEntity(arrival).inventory.resources).toEqual(selectPlayerEntity(world).inventory.resources);
    expect(arrival.progression!.tallies.journeys).toBe(world.progression!.tallies.journeys! + 1);
    expect(arrival.localRoutes).toEqual({ enteredTick: 0, objects: [] });
    store.getState().finishTravel(arrival);
    expect(store.getState().travelToSelectedDestination(release)).toBeNull();
    expect(store.getState().world).toBe(arrival);
  });

  it('authenticates station hails and permits same-system re-entry with a fresh witness', () => {
    const { store, world, hail } = setup(1);
    const invalid = [
      { ...hail, sessionRevision: hail.sessionRevision + 1 },
      { ...hail, originSystemId: 2 },
      { ...hail, originPlanetEntityId: 'entity-9999' },
      { ...hail, stationEntityId: 'entity-9999' },
      { ...hail, stationEntityId: world.playerEntityId },
      { ...hail, destinationSystemId: 3 },
    ];
    invalid.forEach(intent => {
      expect(store.getState().travelToSelectedDestination(intent)).toBeNull();
      expect(store.getState().world).toBe(world);
    });
    const arrival = store.getState().travelToSelectedDestination(hail)!;
    expect(arrival).not.toBe(world);
    expect(selectPlayerEntity(arrival).location.systemId).toBe(1);
    expect(arrival.entities.find(entity => entity.kind === 'planet')!.id).not.toBe(hail.originPlanetEntityId);
    store.getState().finishTravel(arrival);
    expect(store.getState().travelToSelectedDestination(hail)).toBeNull();
  });

  it('refuses absent, foreign and pending station actors without partial changes', () => {
    const { world, environment, hail } = setup();
    const variants: WorldState[] = [
      { ...world, entities: world.entities.filter(entity => entity.id !== hail.stationEntityId) },
      {
        ...world,
        entities: world.entities.map(entity =>
          entity.kind === 'station' ? { ...entity, location: { ...entity.location, systemId: 2 } } : entity
        ),
      },
      {
        ...world,
        entities: world.entities.map(entity =>
          entity.kind === 'station' ? { ...entity, construction: 'pending' } : entity
        ),
      },
    ];
    variants.forEach(candidate => expect(travelToSelectedDestination(candidate, environment, hail)).toBe(candidate));
  });

  it('preserves accepted aperture across the hold, consumes the handle once, and rejects forgery', () => {
    const { store, world, release, environment } = setup();
    const prepared = prepareLocalRoute(world, environment, release);
    expect(prepared.kind).toBe('accepted');
    if (prepared.kind !== 'accepted') throw Error('Expected preparation.');
    const preview = travelToSelectedDestination(world, environment, release, prepared.route, true);
    expect(preview).not.toBe(world);
    store.getState().advanceWorld(IDLE_PLAYER_CONTROLS);
    const closed = store.getState().world!;
    expect(closed.localRoutes!.objects[0]!.aperturePercent).toBe(50);
    expect(store.getState().travelToSelectedDestination(release)).toBeNull();
    const arrival = store.getState().travelToSelectedDestination(release, prepared.route)!;
    expect(arrival).not.toBeNull();
    expect(travelToSelectedDestination(closed, environment, release, prepared.route)).toBe(closed);
    expect(travelToSelectedDestination(closed, environment, release, {} as AcceptedLocalRoute)).toBe(closed);
  });

  it('revalidates live repair and destination during preflight', () => {
    const { world, release, hail, environment } = setup();
    const prepared = prepareLocalRoute(world, environment, release);
    if (prepared.kind !== 'accepted') throw Error('Expected preparation.');
    const repairing = {
      ...world,
      entities: world.entities.map(entity =>
        entity.kind === 'player-ship' ? { ...entity, condition: { ...entity.condition, repairing: true } } : entity
      ),
    };
    expect(travelToSelectedDestination(repairing, environment, release, prepared.route)).toBe(repairing);
    const stationPreparation = prepareLocalRoute(world, environment, hail);
    if (stationPreparation.kind !== 'accepted') throw Error('Expected station preparation.');
    const systems = environment.systems.map(system => ({
      ...system,
      stations: system.stations.map(station => ({ ...station, destinationSystemId: 3 })),
    }));
    expect(travelToSelectedDestination(world, { ...environment, systems }, hail, stationPreparation.route)).toBe(world);
  });

  it('uses the constructed record destination and rejects lost deployments and every unfinished/dead phase', () => {
    const { world, environment, hail } = setup();
    const station = world.entities.find(entity => entity.kind === 'station')!;
    const actor = { ...station, id: `entity-${world.nextEntitySequence}`, stationId: 'constructed-1' };
    const record = {
      id: 'constructed-1',
      structureDefinitionId: 2,
      systemId: 1,
      name: 'Relay',
      positionOffset: { x: 10, y: 20 },
      rotationDegrees: 0,
      destinationSystemId: 3,
      phase: { kind: 'complete' as const },
    };
    const candidate: WorldState = {
      ...world,
      nextEntitySequence: world.nextEntitySequence + 1,
      entities: [...world.entities, actor],
      construction: {
        revision: 0,
        nextStationSequence: 2,
        plans: [],
        stations: [record],
        deployments: [{ stationId: record.id, entityId: actor.id }],
      },
    };
    const env = { ...environment, rules: { ...environment.rules, construction: platformRules } };
    const intent = { ...hail, stationEntityId: actor.id };
    expect(resolveLocalRoute(candidate, env, intent)).toEqual({ kind: 'route', destinationSystemId: 3 });
    [
      { ...candidate.construction!, deployments: [] },
      { ...candidate.construction!, stations: [{ ...record, phase: { kind: 'pending' as const, progress: -1 } }] },
      { ...candidate.construction!, stations: [{ ...record, phase: { kind: 'destroyed' as const } }] },
      { ...candidate.construction!, stations: [{ ...record, hiddenUntilEntry: true as const }] },
    ].forEach(construction =>
      expect(resolveLocalRoute({ ...candidate, construction }, env, intent)).toEqual({ kind: 'unavailable' })
    );
  });

  it('the scene hold keeps a local aperture acceptance and reports zero travel after it closes', async () => {
    const { store, game, release } = setup();
    let finish!: () => void;
    const scenes = createTestScenes(game, store);
    const lifecycle = createTravelLifecycle(
      store,
      game,
      { departureDurationMs: 0, hidePlayerDuringDeparture: true },
      () => {},
      {
        ...scenes,
        prepare: () =>
          new Promise(resolve => {
            finish = () => resolve();
          }),
      }
    );
    // Field order differs from the schema's output; identity checks compare facts.
    lifecycle.depart({
      kind: 'object-release',
      objectId: release.objectId,
      originPlanetEntityId: release.originPlanetEntityId,
      originSystemId: 1,
      sessionRevision: release.sessionRevision,
    });
    expect(lifecycle.getSnapshot().phase).toBe('loading');
    store.getState().advanceWorld(IDLE_PLAYER_CONTROLS);
    expect(store.getState().world!.localRoutes!.objects[0]!.aperturePercent).toBe(50);
    finish();
    await vi.waitFor(() => expect(lifecycle.getSnapshot().phase).toBe('arriving'));
    expect(lifecycle.getSnapshot().travel).toMatchObject({ durationDays: 0, fuelUnits: 0, destinationSystemId: 2 });
    lifecycle.onViewReady(2);
    expect(() => store.getState().captureSaveSnapshot()).not.toThrow();
    lifecycle.dispose();
    scenes.cancel();
  });

  it('Transport applies local notice between surface work and boarding, with the last notice retained', () => {
    const { world, game } = setup(2, true);
    const target = world.entities.find(entity => entity.kind === 'npc-ship')!;
    expect(target).toBeDefined();
    const order: string[] = [];
    const localGame = {
      ...game,
      rules: {
        ...game.rules,
        transport: {
          canReachSurface: () => {
            order.push('surface');
            return false;
          },
          interactWithLocalObject: () => {
            order.push('local');
            return { code: 'surface-mission' as const, message: 'Relay signal.' };
          },
        },
        boarding: {
          ...game.rules.boarding!,
          beamOverMessage: 'Boarding signal.',
          assessBoarding: () => {
            order.push('boarding');
            return { inBeamRange: true, eligible: false };
          },
        },
      },
    };
    const candidate = { ...world, selectedTargetEntityId: target.id };
    const result = transport(candidate, localGame);
    expect(order).toEqual(['surface', 'local', 'boarding']);
    expect(selectPlayerEntity(result).feedback.notice!.message).toBe('Boarding signal.');
    expect(result.randomState).toBe(world.randomState);
    expect(result.localRoutes).toBe(world.localRoutes);
    expect(selectPlayerEntity(result).inventory).toBe(selectPlayerEntity(world).inventory);
    const invalid = {
      ...localGame,
      rules: {
        ...localGame.rules,
        transport: {
          ...localGame.rules.transport,
          interactWithLocalObject: () => ({ code: 'surface-mission' as const, message: '' }),
        },
      },
    };
    expect(() => transport(candidate, invalid)).toThrow();
    expect(selectPlayerEntity(candidate).feedback.notice).toBe(selectPlayerEntity(world).feedback.notice);
  });

  it('saves aperture and age exactly; invalid or missing state cannot replace the session', () => {
    const { store, updateAperture } = setup();
    store.getState().advanceWorld(IDLE_PLAYER_CONTROLS);
    const save = store.getState().captureSaveSnapshot();
    const calls = updateAperture.mock.calls.length;
    store.getState().restoreSaveSnapshot(save);
    expect(store.getState().world!.localRoutes).toEqual(save.world.localRoutes);
    expect(updateAperture).toHaveBeenCalledTimes(calls);
    const current = store.getState();
    const state = save.world.localRoutes!;
    const malformed = [
      undefined,
      { ...state, enteredTick: save.world.tick + 1 },
      { ...state, objects: [] },
      { ...state, objects: [{ ...state.objects[0], id: 'foreign' }] },
      { ...state, objects: [{ ...state.objects[0], aperturePercent: 101 }] },
      { ...state, objects: [{ ...state.objects[0], openingSequence: 10 }] },
    ];
    malformed.forEach(localRoutes => {
      expect(() => store.getState().restoreSaveSnapshot({ ...save, world: { ...save.world, localRoutes } })).toThrow();
      expect(store.getState()).toBe(current);
    });
  });

  it('updates aperture once after movement, and Transport uses committed facts without ticking', () => {
    const { store, game, updateAperture } = setup();
    store.getState().advanceWorld({ ...IDLE_PLAYER_CONTROLS, accelerate: true });
    const world = store.getState().world!;
    expect(updateAperture).toHaveBeenCalledTimes(1);
    expect(updateAperture.mock.calls[0]![0].playerPosition).toEqual(selectPlayerEntity(world).location.position);
    expect(updateAperture.mock.calls[0]![0].ageTicks).toBe(1);
    expect(createLocalRouteState(world, 2, game.rules, game.definition.systems)!.objects).toEqual([]);
    expect(
      resolveLocalRoute(
        world,
        { rules: { ...game.rules, localRoutes: undefined }, systems: game.definition.systems },
        {
          kind: 'object-release',
          objectId: 'relay',
          sessionRevision: 1,
          originSystemId: 1,
          originPlanetEntityId: world.entities.find(entity => entity.kind === 'planet')!.id,
        }
      )
    ).toEqual({ kind: 'unavailable' });
  });
});
