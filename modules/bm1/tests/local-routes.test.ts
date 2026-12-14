import { describe, expect, it, vi } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import { advanceLocalRoutes, selectLocalRouteObjects } from '@engine/features/travel/local-routes';
import type { LocalRouteIntent } from '@engine/features/travel/travel-request';
import { nextRandomInteger } from '@engine/random/seeded-random';
import { IDLE_PLAYER_CONTROLS } from '@engine/simulation/commands/player-controls';
import { boardSelectedShip } from '@engine/simulation/features/boarding';
import { startConstruction } from '@engine/simulation/features/construction';
import { initializeFleetPresence } from '@engine/simulation/features/fleet';
import { transport } from '@engine/simulation/features/transport';
import { selectPlayerEntity, type WorldState } from '@engine/simulation/model/world-state';
import {
  localRoutes,
  overlapsWormhole,
  WORMHOLE_NAVIGATION_MESSAGE,
  WORMHOLE_TRANSPORT_MESSAGE,
} from '../features/travel/local-travel';
import { specialLocationArt } from '../features/travel/local-travel-content';
import pack from '../public/game/module.json';
import { rules } from '../rules';

function setup(systemId = 47, navigation = 200, antimatter = 10) {
  const data = structuredClone(pack);
  const start = data.starts.find(row => row.id === 'earth-officer')!;
  start.player.systemId = systemId;
  start.player.resources.antimatter = antimatter;
  const settleArrival = vi.fn(rules.production!.settleArrival);
  const createTravelArrival = vi.fn(rules.createTravelArrival!);
  const createVisitEncounter = vi.fn(rules.createVisitEncounter!);
  const game = createGameModule(data, {
    ...rules,
    production: { ...rules.production!, settleArrival },
    createTravelArrival,
    createVisitEncounter,
  });
  const store = createAppStore(game);
  store.getState().startGame('earth-officer');
  const save = store.getState().captureSaveSnapshot();
  store.getState().restoreSaveSnapshot({
    ...save,
    world: {
      ...save.world,
      progression: { ...save.world.progression!, experience: { ...save.world.progression!.experience, navigation } },
    },
  });
  const world = store.getState().world!;
  const origin = {
    sessionRevision: store.getState().sessionRevision,
    originSystemId: systemId,
    originPlanetEntityId: world.entities.find(row => row.kind === 'planet')!.id,
  };
  const release: LocalRouteIntent = { ...origin, kind: 'object-release', objectId: 'wormhole' };
  const hail = (stationId: string): LocalRouteIntent => ({
    ...origin,
    kind: 'station-hail',
    stationEntityId: world.entities.find(row => row.kind === 'station' && row.stationId === stationId)!.id,
  });
  return { store, game, world, release, hail, settleArrival, createTravelArrival, createVisitEncounter };
}
function withAperture(world: WorldState, aperturePercent: number): WorldState {
  return {
    ...world,
    localRoutes: {
      ...world.localRoutes!,
      objects: world.localRoutes!.objects.map(object => ({ ...object, aperturePercent })),
    },
  };
}

describe('BM1 local route rules', () => {
  function piratesHaven() {
    const test = setup(33, 100);
    const station = test.world.entities.find(entity => entity.kind === 'station' && entity.definitionId === 85)!;
    const arrival = test.store.getState().travelToSelectedDestination({
      sessionRevision: test.release.sessionRevision,
      originSystemId: 33,
      originPlanetEntityId: test.release.originPlanetEntityId,
      kind: 'station-hail',
      stationEntityId: station.id,
    })!;
    expect(selectPlayerEntity(arrival).location.systemId).toBe(52);
    test.store.getState().finishTravel(arrival);
    return { ...test, world: arrival };
  }
  function restoreAndReturn(test: ReturnType<typeof piratesHaven>, world: WorldState) {
    const save = test.store.getState().captureSaveSnapshot();
    test.store.getState().restoreSaveSnapshot({ ...save, world });
    expect(test.store.getState().world!.lifecycle.systemStanding).toEqual(test.world.lifecycle.systemStanding);
    const restored = test.store.getState().world!;
    const slip = restored.entities.find(entity => entity.kind === 'station' && entity.definitionId === 85)!;
    const returned = test.store.getState().travelToSelectedDestination({
      kind: 'station-hail',
      stationEntityId: slip.id,
      originSystemId: 52,
      originPlanetEntityId: restored.entities.find(entity => entity.kind === 'planet')!.id,
      sessionRevision: test.store.getState().sessionRevision,
    })!;
    expect(selectPlayerEntity(returned).location.systemId).toBe(33);
    test.store.getState().finishTravel(returned);
  }

  it.each([0, 1])('Transport preserves undeclared standing in Pirates Haven with mission %s', missionIndex => {
    const test = piratesHaven();
    const planet = test.world.entities.find(entity => entity.kind === 'planet')!;
    const candidate: WorldState = {
      ...test.world,
      missions: { ...test.world.missions!, surfaceMissionIndex: missionIndex },
      entities: test.world.entities.map(entity =>
        entity.kind === 'player-ship'
          ? { ...entity, location: { ...entity.location, position: planet.location.position } }
          : entity
      ),
    };
    const next = transport(candidate, test.game);
    expect(next.missions!.surfaceMissionIndex).toBe(0);
    expect(next.lifecycle.systemStanding).toEqual(candidate.lifecycle.systemStanding);
    expect(next.governments).toEqual(candidate.governments);
    expect(selectPlayerEntity(next).feedback.notice!.code).toBe('surface-mission');
    if (missionIndex === 0) expect(next.progression).toEqual(candidate.progression);
    if (missionIndex !== 0) expect(next.progression).not.toEqual(candidate.progression);
    restoreAndReturn(test, next);
  });

  it('builds with a plan and ore in Pirates Haven without declaring standing', () => {
    const test = piratesHaven();
    const candidate: WorldState = {
      ...test.world,
      construction: { ...test.world.construction!, plans: [70, ...test.world.construction!.plans.slice(1)] },
      entities: test.world.entities.map(entity =>
        entity.kind === 'player-ship'
          ? {
              ...entity,
              inventory: { ...entity.inventory, resources: { ...entity.inventory.resources, deuranium: 1000000 } },
            }
          : entity
      ),
    };
    const next = startConstruction(candidate, test.game, test.store.getState().sessionRevision, {
      sessionRevision: test.store.getState().sessionRevision,
      revision: candidate.construction!.revision,
      planIndex: 0,
      structureDefinitionId: 70,
      name: 'Haven outpost',
      destinationSystemId: null,
    });
    expect(next.construction!.stations).toHaveLength(candidate.construction!.stations.length + 1);
    expect(selectPlayerEntity(next).inventory.resources.deuranium).toBeLessThan(1000000);
    expect(next.randomState).toBe(nextRandomInteger(candidate.randomState, 360).state);
    expect(next.lifecycle.systemStanding).toEqual(candidate.lifecycle.systemStanding);
    restoreAndReturn(test, next);
  });

  it('boards an Independent ship in Pirates Haven without declaring standing', () => {
    const test = piratesHaven();
    const target = test.world.entities.find(entity => entity.kind === 'npc-ship' && entity.definitionId <= 69)!;
    expect(target).toBeDefined();
    const player = selectPlayerEntity(test.world);
    const candidate: WorldState = {
      ...test.world,
      selectedTargetEntityId: target.id,
      entities: test.world.entities.map(entity =>
        entity.id === target.id && entity.kind === 'npc-ship'
          ? {
              ...entity,
              governmentId: 12,
              randomState: 6,
              condition: { hull: 1, shields: 0 },
              location: { ...entity.location, position: player.location.position },
            }
          : entity
      ),
    };
    const next = boardSelectedShip(candidate, test.game);
    expect(next).not.toBe(candidate);
    expect(selectPlayerEntity(next).feedback.notice!.code).toBe('ship-boarded');
    expect(next.progression).not.toEqual(candidate.progression);
    expect(next.lifecycle.systemStanding).toEqual(candidate.lifecycle.systemStanding);
    restoreAndReturn(test, next);
  });
  it.each([50.1, 10])('rejects impossible saved aperture %s without replacing the session', aperture => {
    const { store, world } = setup();
    const save = store.getState().captureSaveSnapshot();
    const current = store.getState();
    expect(() => store.getState().restoreSaveSnapshot({ ...save, world: withAperture(world, aperture) })).toThrow();
    expect(store.getState()).toBe(current);
  });

  it.each([20, 100])('restores valid aperture %s', aperture => {
    const { store, world } = setup();
    store
      .getState()
      .restoreSaveSnapshot({ ...store.getState().captureSaveSnapshot(), world: withAperture(world, aperture) });
    expect(store.getState().world!.localRoutes!.objects[0]!.aperturePercent).toBe(aperture);
  });
  it('uses the staged composition and complete parent bounds rather than the inner child', () => {
    const { world, game } = setup();
    const facts = selectLocalRouteObjects(world, game.rules)![0]!;
    expect(specialLocationArt.wormhole.bounds).toEqual({ left: -156.5, right: 156.45, top: -157, bottom: 157 });
    const centered = { ...facts, playerPosition: facts.position };
    expect(overlapsWormhole(centered)).toBe(true);
    expect(
      overlapsWormhole({ ...centered, position: { x: centered.playerPosition.x + 120, y: centered.playerPosition.y } })
    ).toBe(true);
    expect(
      overlapsWormhole({ ...centered, position: { x: centered.playerPosition.x + 1000, y: centered.playerPosition.y } })
    ).toBe(false);
    expect(overlapsWormhole({ ...centered, cameraZoom: 4 })).toBe(true);
    expect(overlapsWormhole({ ...centered, ageTicks: 45, playerHeadingDegrees: 123 })).toBe(true);
  });

  it('starts at100, closes by10 to20 and opens once per transition from20', () => {
    const { world } = setup();
    expect(world.localRoutes!.objects[0]!.aperturePercent).toBe(100);
    const far = Array.from({ length: 10 }).reduce<WorldState>(
      state => advanceLocalRoutes({ ...state, tick: state.tick + 1 }, rules),
      world
    );
    expect(far.localRoutes!.objects[0]).toMatchObject({ aperturePercent: 20, openingSequence: 0 });
    const position = selectLocalRouteObjects(far, rules)![0]!.position;
    const near = {
      ...far,
      entities: far.entities.map(entity =>
        entity.kind === 'player-ship' ? { ...entity, location: { ...entity.location, position } } : entity
      ),
    };
    const opened = Array.from({ length: 10 }).reduce<WorldState>(
      state => advanceLocalRoutes({ ...state, tick: state.tick + 1 }, rules),
      near
    );
    expect(opened.localRoutes!.objects[0]).toMatchObject({ aperturePercent: 100, openingSequence: 1 });
  });

  it.each([199.9, 200])('checks navigation %s before the closed-aperture gate', navigation => {
    const { world } = setup(47, navigation);
    const facts = selectLocalRouteObjects(withAperture(world, 50), rules)![0]!;
    const decision = localRoutes.resolveRelease({ ...facts, progression: world.progression });
    expect(decision.kind).toBe(navigation < 200 ? 'refused' : 'unavailable');
    if (decision.kind === 'refused') expect(decision.notice.message).toBe(WORMHOLE_NAVIGATION_MESSAGE);
    const open = localRoutes.resolveRelease({
      ...facts,
      object: { ...facts.object, aperturePercent: 60 },
      progression: world.progression,
    });
    expect(open.kind).toBe(navigation < 200 ? 'refused' : 'route');
  });

  it.each([0, 1])('preserves strict reserve with %s antimatter on the zero-day route', antimatter => {
    const { store, release, world } = setup(47, 200, antimatter);
    const result = store.getState().travelToSelectedDestination(release);
    expect(result === null).toBe(antimatter === 0);
    if (!result) expect(store.getState().world).toBe(world);
    if (result) expect(selectPlayerEntity(result).inventory.resources.antimatter).toBe(antimatter);
  });

  it('publishes the low-navigation refusal without entering or paying, even when closed', () => {
    const { store, world, release, settleArrival } = setup(47, 199.9);
    const save = store.getState().captureSaveSnapshot();
    store.getState().restoreSaveSnapshot({ ...save, world: withAperture(world, 20) });
    expect(
      store.getState().travelToSelectedDestination({ ...release, sessionRevision: store.getState().sessionRevision })
    ).toBeNull();
    const refused = store.getState().world!;
    expect(selectPlayerEntity(refused).feedback.notice!.message).toBe(WORMHOLE_NAVIGATION_MESSAGE);
    expect(selectPlayerEntity(refused).inventory).toEqual(selectPlayerEntity(world).inventory);
    expect(refused.progression).toEqual(world.progression);
    expect(refused.localRoutes!.objects[0]!.aperturePercent).toBe(20);
    expect(settleArrival).not.toHaveBeenCalled();
  });

  it('carries a live escort through zero-day settlement and allocates its new visit actor once', () => {
    const { store, game, world, release } = setup();
    const save = store.getState().captureSaveSnapshot();
    const roster: WorldState = {
      ...world,
      fleet: {
        ...world.fleet!,
        nextOwnedShipSequence: 2,
        ships: [
          {
            id: 'owned-1',
            definitionId: selectPlayerEntity(world).definitionId,
            name: 'Escort',
            raceId: null,
            systemId: 47,
            missionId: null,
          },
        ],
      },
    };
    const deployed = initializeFleetPresence(roster, game);
    const originalActor = deployed.fleet!.deployments[0]!.entityId;
    store.getState().restoreSaveSnapshot({
      ...save,
      world: {
        ...deployed,
        fleet: {
          ...deployed.fleet!,
          deployments: deployed.fleet!.deployments.map(link => ({ ...link, orderId: '1' })),
        },
      },
    });
    const arrival = store
      .getState()
      .travelToSelectedDestination({ ...release, sessionRevision: store.getState().sessionRevision })!;
    expect(arrival).not.toBeNull();
    expect(arrival.fleet!.ships[0]!.systemId).toBe(51);
    expect(arrival.fleet!.deployments).toHaveLength(1);
    expect(arrival.fleet!.deployments[0]!.entityId).not.toBe(originalActor);
  });

  it.each([
    [47, 51],
    [51, 47],
  ])('settles %s -> %s production, rewards, arrival and entry exactly once', (from, to) => {
    const { store, release, world, settleArrival, createTravelArrival, createVisitEncounter } = setup(from);
    const entryCalls = createVisitEncounter.mock.calls.length;
    const navigationDraw = nextRandomInteger(world.progression!.randomState, 2);
    const arrived = store.getState().travelToSelectedDestination(release)!;
    expect(arrived).not.toBeNull();
    expect(selectPlayerEntity(arrived).location.systemId).toBe(to);
    expect(arrived.date).toEqual(world.date);
    expect(arrived.progression!.experience.navigation).toBe(200 + (navigationDraw.value + 1) * 0.1);
    expect(arrived.progression!.tallies.explorer).toBe(world.progression!.tallies.explorer! + 0.5);
    expect(arrived.progression!.randomState).toBe(navigationDraw.state);
    expect(settleArrival).toHaveBeenCalledTimes(1);
    expect(settleArrival.mock.calls[0]![0]).toMatchObject({ durationDays: 0, advanceDays: 0 });
    expect(createTravelArrival).toHaveBeenCalledTimes(1);
    expect(createVisitEncounter).toHaveBeenCalledTimes(entryCalls + 1);
    store.getState().finishTravel(arrived);
    const saved = store.getState().captureSaveSnapshot();
    store.getState().restoreSaveSnapshot(saved);
    expect(settleArrival).toHaveBeenCalledTimes(1);
    expect(createVisitEncounter).toHaveBeenCalledTimes(entryCalls + 1);
  });

  it('type85 hails have no200-navigation gate and obey the100-navigation nebula boundary', () => {
    const hidden = setup(33, 100);
    const x8 = hidden.world.entities.find(row => row.kind === 'station' && row.definitionId === 85)!;
    const arrival = hidden.store.getState().travelToSelectedDestination({
      sessionRevision: hidden.release.sessionRevision,
      originSystemId: 33,
      originPlanetEntityId: hidden.release.originPlanetEntityId,
      kind: 'station-hail',
      stationEntityId: x8.id,
    })!;
    expect(selectPlayerEntity(arrival).location.systemId).toBe(52);
    [99.9, 100].forEach(navigation => {
      const { world } = setup(52, navigation);
      expect(
        rules.canDepart({
          routeKind: 'local',
          origin: null,
          destination: null,
          destinationSystemId: 33,
          progression: world.progression,
          estimate: { durationDays: 0, advanceDays: 0, fuelResourceId: 'antimatter', fuelUnits: 0 },
          fuelBalance: 1,
          fuelEfficiency: 1,
        })
      ).toBe(navigation === 100);
    });
  });

  it('Transport at a closed wormhole has no crew/resource/progression/random effect or aperture update', () => {
    const { world, game } = setup();
    const position = selectLocalRouteObjects(world, rules)![0]!.position;
    const candidate = withAperture(
      {
        ...world,
        entities: world.entities.map(entity =>
          entity.kind === 'player-ship' ? { ...entity, location: { ...entity.location, position } } : entity
        ),
      },
      20
    );
    const before = selectPlayerEntity(candidate);
    const result = transport(candidate, game);
    const after = selectPlayerEntity(result);
    expect(after.feedback.notice!.message).toBe(WORMHOLE_TRANSPORT_MESSAGE);
    expect(after.inventory).toEqual(before.inventory);
    expect(result.progression).toBe(candidate.progression);
    expect(result.randomState).toBe(candidate.randomState);
    expect(result.localRoutes).toBe(candidate.localRoutes);
    expect(result.tick).toBe(candidate.tick);
  });

  it('equipped BM1 tick advances the aperture once, and reload preserves a partial aperture', () => {
    const { store, game } = setup();
    const save = store.getState().captureSaveSnapshot();
    const playerPosition = { x: 100000, y: 100000 };
    store.getState().restoreSaveSnapshot({
      ...save,
      world: {
        ...save.world,
        entities: save.world.entities.map(entity =>
          entity.kind === 'player-ship'
            ? { ...entity, location: { ...entity.location, position: playerPosition } }
            : entity
        ),
      },
    });
    store.getState().advanceWorld(IDLE_PLAYER_CONTROLS);
    expect(store.getState().world!.localRoutes!.objects[0]!.aperturePercent).toBe(90);
    const partial = store.getState().captureSaveSnapshot();
    store.getState().restoreSaveSnapshot(partial);
    expect(store.getState().world!.localRoutes).toEqual(partial.world.localRoutes);
    expect(selectLocalRouteObjects(store.getState().world!, game.rules)![0]!.ageTicks).toBe(1);
  });
});
