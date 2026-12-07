/** Boarding integration uses independent content and real store/save owners. */
import { describe, expect, it, vi } from 'vitest';
import { boarding } from '../../modules/demo/boarding-rules';
import data from '../../modules/demo/public/game/module.json';
import { rules } from '../../modules/demo/rules';
import { createAppStore } from '../../src/app/app-store';
import { createGameModule } from '../../src/content/game-module';
import { createMissionIntents } from '../../src/features/missions/mission-intent';
import { transportToSurface } from '../../src/features/missions/missions';
import { initializeCommerce } from '../../src/features/trade/commerce';
import { createSaveSnapshot, parseSaveSnapshot } from '../../src/persistence/save-snapshot';
import { nextRandomInteger } from '../../src/random/seeded-random';
import type { BoardingContext, BoardingResult, BoardingRules } from '../../src/simulation/contracts/boarding-rules';
import type { GameRules } from '../../src/simulation/contracts/game-rules';
import { boardSelectedShip } from '../../src/simulation/features/boarding';
import { initializeFleetPresence, releaseFleetShip } from '../../src/simulation/features/fleet';
import { transport } from '../../src/simulation/features/transport';
import { createEncounterActor } from '../../src/simulation/model/encounter-actor';
import {
  parseWorldState,
  selectPlayerEntity,
  type NpcShipEntity,
  type WorldState,
} from '../../src/simulation/model/world-state';
import { tenderFleetRules } from '../fixtures/fleet-module';

const pillage: BoardingResult = {
  randomState: 72,
  standingDelta: 2,
  message: 'Cache secured.',
  outcome: { kind: 'pillage', resourceId: 'credits', amount: 9 },
  selfDestruct: true,
};
const capture: BoardingResult = { ...pillage, outcome: { kind: 'capture' }, selfDestruct: false };
function setup(
  result = pillage,
  extra: Partial<GameRules> = {},
  policy: Partial<BoardingRules> = {},
  generated = false
) {
  const resolve = vi.fn((_context: BoardingContext) => result);
  const game = createGameModule(data, {
    ...rules,
    createVisitEncounter: context => ({ ships: [], randomState: context.randomState }),
    fleet: tenderFleetRules,
    boarding: { ...boarding, resolveBoarding: resolve, ...policy },
    resolveProgression: event =>
      event.kind === 'ship-boarded'
        ? { delta: { experience: {}, tallies: { journeys: 4 } }, randomState: event.randomState }
        : null,
    ...extra,
  });
  const store = createAppStore(game);
  store.getState().startGame('lifecycle-survey');
  const initial = store.getState().world!,
    player = selectPlayerEntity(initial);
  const vessel = game.catalog.getShipDefinition(1)!;
  const created = createEncounterActor(
    initial.nextEntitySequence,
    player.location.systemId,
    vessel,
    1,
    { name: 'Archive Moth', raceId: 1 },
    { position: player.location.position, rotationDegrees: 0 },
    player.id
  );
  const actor: NpcShipEntity = {
    ...created,
    condition: { hull: 1, shields: 0 },
    ...(generated
      ? {
          encounter: null,
          generation: { policyId: 'survey-retirement', governmentId: 1, name: 'Archive Moth', raceId: 1 },
        }
      : {}),
  };
  const world = initializeCommerce(
    parseWorldState({
      ...initial,
      nextEntitySequence: initial.nextEntitySequence + 1,
      selectedTargetEntityId: actor.id,
      specialActorSlots: [...initial.specialActorSlots, actor.id],
      entities: [...initial.entities, actor],
    }),
    game,
    'lifecycle-survey'
  );
  store.getState().restoreSaveSnapshot(createSaveSnapshot(world, 'lifecycle-survey', game));
  return {
    game,
    store,
    resolve,
    actor: world.entities.find(entity => entity.id === actor.id) as NpcShipEntity,
    world: store.getState().world!,
  };
}
function credits(world: WorldState) {
  return selectPlayerEntity(world).inventory.resources.credits!;
}

describe('immediate optional boarding', () => {
  it('settles reward, standing, progression and one death in one publication, retaining blame', () => {
    const { game, store, world, actor, resolve } = setup();
    const surface = transportToSurface(world, game);
    const publications = vi.fn();
    store.subscribe(publications);
    expect(store.getState().transportToSurface()).toBe(true);
    const next = store.getState().world!;
    expect(publications).toHaveBeenCalledTimes(1);
    expect(credits(next)).toBe(credits(world) + 9);
    expect(next.lifecycle.systemStanding.find(entry => entry.systemId === 3)!.value).toBe(
      surface.lifecycle.systemStanding.find(entry => entry.systemId === 3)!.value + pillage.standingDelta
    );
    expect(next.randomState).toBe(world.randomState);
    expect(next.progression!.randomState).toBe(world.progression!.randomState);
    expect(next.progression!.tallies.journeys).toBe(world.progression!.tallies.journeys! + 5);
    expect(next.actorDeathEvents.filter(event => event.actorEntityId === actor.id)).toHaveLength(1);
    expect(next.entities.some(entity => entity.id === actor.id)).toBe(false);
    expect(next.selectedTargetEntityId).toBeNull();
    expect(selectPlayerEntity(next).feedback.notice?.message).toBe(pillage.message);
    expect(resolve).toHaveBeenCalledTimes(1);
    expect(resolve.mock.calls[0]![0]).toMatchObject({ randomState: actor.randomState });
    expect(boardSelectedShip(next, game)).toBe(next);
    const loaded = parseSaveSnapshot(JSON.parse(JSON.stringify(store.getState().captureSaveSnapshot())), game).world;
    expect(credits(loaded)).toBe(credits(next));
    expect(loaded.lifecycle.systemStanding).toEqual(next.lifecycle.systemStanding);
    expect(loaded.progression).toEqual(next.progression);
  });
  it.each([false, true])(
    'captures the existing actor, preserving birth provenance (%s), and restores/revisits',
    generated => {
      const { game, store, world, actor } = setup(capture, {}, {}, generated);
      const next = boardSelectedShip(world, game);
      expect(next.nextEntitySequence).toBe(world.nextEntitySequence);
      expect(next.fleet!.ships).toEqual([
        { id: 'owned-1', definitionId: actor.definitionId, name: 'Archive Moth', raceId: 1, systemId: 3 },
      ]);
      expect(next.entities.find(entity => entity.id === actor.id)).toMatchObject({
        ...actor,
        governmentId: tenderFleetRules.ownedGovernmentId,
        randomState: capture.randomState,
      });
      const snapshot = createSaveSnapshot(next, 'lifecycle-survey', game);
      store.getState().restoreSaveSnapshot(JSON.parse(JSON.stringify(snapshot)));
      expect(store.getState().world!.fleet).toEqual(next.fleet);
      expect(store.getState().world!.entities.find(entity => entity.id === actor.id)).toEqual(
        next.entities.find(entity => entity.id === actor.id)
      );
      const revisiting = parseWorldState({
        ...next,
        selectedTargetEntityId: null,
        fleet: { ...next.fleet!, deployments: [] },
        specialActorSlots: next.specialActorSlots.filter(id => id !== actor.id),
        entities: next.entities.filter(entity => entity.id !== actor.id),
      });
      const placed = initializeFleetPresence(revisiting, game);
      expect(placed.fleet!.deployments).toHaveLength(1);
      expect(placed.entities.find(entity => entity.id === placed.fleet!.deployments[0]!.entityId)).toMatchObject({
        condition: {
          hull: game.catalog.getShipDefinition(actor.definitionId)!.maximumHull,
          shields: game.catalog.getShipDefinition(actor.definitionId)!.maximumShields,
        },
      });
    }
  );
  it('saves owned allegiance without a deployment but rejects a deployment with foreign government on restore', () => {
    const { game, world, actor } = setup(capture, {}, {}, true);
    // Allegiance alone is not roster ownership: an opposing encounter can share it.
    expect(() =>
      createSaveSnapshot(
        parseWorldState({
          ...world,
          entities: world.entities.map(entity => (entity.id === actor.id ? { ...actor, governmentId: 2 } : entity)),
        }),
        'lifecycle-survey',
        game
      )
    ).not.toThrow();
    const next = boardSelectedShip(world, game),
      save = createSaveSnapshot(next, 'lifecycle-survey', game);
    expect(() =>
      parseSaveSnapshot(
        {
          ...save,
          world: {
            ...next,
            entities: next.entities.map(entity => (entity.id === actor.id ? { ...entity, governmentId: 1 } : entity)),
          },
        },
        game
      )
    ).toThrow('owned-government');
  });
  it('releases a captured generated actor, preserving birth identity and restoring released allegiance without deployment', () => {
    const { game: base, world, actor } = setup(capture, {}, {}, true);
    const game = createGameModule(
      { ...data, governments: [...data.governments, { id: 3, name: 'Independent Archives' }] },
      {
        ...base.rules,
        fleet: {
          ...tenderFleetRules,
          quoteRelease: () => ({ resourceId: 'credits', credit: 7, releasedGovernmentId: 3 }),
        },
      }
    );
    const captured = boardSelectedShip(world, game);
    const released = releaseFleetShip(captured, game, {
      sessionRevision: 0,
      rosterRevision: captured.fleet!.nextOwnedShipSequence,
      ownedShipId: 'owned-1',
      entityId: actor.id,
    })!;
    expect(released).not.toBeNull();
    expect(released.fleet!.ships).toHaveLength(0);
    expect(released.fleet!.deployments).toHaveLength(0);
    expect(released.entities.find(entity => entity.id === actor.id)).toMatchObject({
      generation: actor.generation,
      governmentId: 3,
    });
    expect(parseSaveSnapshot(createSaveSnapshot(released, 'lifecycle-survey', game), game).world.entities).toEqual(
      released.entities
    );
  });
  it('acknowledges already-owned capture without duplicate roster or allocator changes', () => {
    const { game, world } = setup(capture);
    const first = boardSelectedShip(world, game),
      second = boardSelectedShip(first, game);
    expect(second.fleet).toEqual(first.fleet);
    expect(second.entities).toHaveLength(first.entities.length);
    expect(selectPlayerEntity(second).feedback.notice?.message).toBe(capture.message);
  });
  it('removes an already-owned pillaged actor through the death owner exactly once', () => {
    const captured = setup(capture),
      first = boardSelectedShip(captured.world, captured.game);
    const death = vi.fn(rules.resolveLifecycleHit!);
    const game = createGameModule(data, {
      ...captured.game.rules,
      resolveLifecycleHit: death,
      boarding: { ...boarding, resolveBoarding: () => pillage },
    });
    const next = boardSelectedShip(first, game);
    expect(next.fleet!.ships).toHaveLength(0);
    expect(next.fleet!.deployments).toHaveLength(0);
    expect(death).toHaveBeenCalledTimes(1);
    expect(death.mock.calls[0]![0].actor.blameDeath).toBe(captured.actor.combat.blameDeath);
    expect(death.mock.calls[0]![0].actor.governmentId).toBe(tenderFleetRules.ownedGovernmentId);
    expect(next.actorDeathEvents).toHaveLength(1);
    expect(boardSelectedShip(next, game)).toBe(next);
  });
  it.each([
    { ...pillage, randomState: -1 },
    { ...pillage, standingDelta: Infinity },
    { ...pillage, outcome: { kind: 'pillage', resourceId: 'unknown', amount: 1 } },
    { ...pillage, outcome: { kind: 'salvage', weaponDefinitionId: 999 } },
    { ...capture, selfDestruct: true },
    { ...pillage, outcome: { kind: 'pillage', resourceId: 'credits', amount: Number.MAX_SAFE_INTEGER } },
  ])('rejects malformed/foreign outcome before any publication ($outcome.kind)', invalid => {
    const { store, world } = setup(invalid as BoardingResult);
    const publications = vi.fn();
    store.subscribe(publications);
    expect(() => store.getState().transportToSurface()).toThrow();
    expect(store.getState().world).toBe(world);
    expect(publications).not.toHaveBeenCalled();
  });
  it('rejects capture without fleet even though boarding itself can be declared without fleet', () => {
    const { store, world } = setup(capture, { fleet: undefined });
    expect(() => store.getState().transportToSurface()).toThrow('fleet capability');
    expect(store.getState().world).toBe(world);
  });
  it.each([null, 101])(
    'salvages %s into the first empty slot without changing loaded channels, then restores',
    weaponDefinitionId => {
      const { game, world } = setup({ ...pillage, outcome: { kind: 'salvage', weaponDefinitionId } });
      const before = selectPlayerEntity(world),
        next = boardSelectedShip(world, game),
        player = selectPlayerEntity(next);
      const expected = [...before.equipment!.ownedWeaponIds],
        slot = expected.indexOf(null);
      if (weaponDefinitionId !== null) expected[slot] = weaponDefinitionId;
      expect(player.equipment!.ownedWeaponIds).toEqual(expected);
      expect(player.armament).toEqual(before.armament);
      expect(parseSaveSnapshot(createSaveSnapshot(next, 'lifecycle-survey', game), game).world.entities).toEqual(
        next.entities
      );
    }
  );
  it('silently loses salvage when all positions are occupied', () => {
    const { game, world } = setup({ ...pillage, outcome: { kind: 'salvage', weaponDefinitionId: 101 } });
    const player = selectPlayerEntity(world);
    const full = parseWorldState({
      ...world,
      entities: world.entities.map(entity =>
        entity.id === player.id
          ? {
              ...player,
              equipment: {
                ...player.equipment!,
                ownedWeaponIds: player.equipment!.ownedWeaponIds.map(id => id ?? 101),
              },
            }
          : entity
      ),
    });
    const next = boardSelectedShip(full, game);
    expect(selectPlayerEntity(next).equipment).toEqual(selectPlayerEntity(full).equipment);
    expect(selectPlayerEntity(next).feedback.notice?.message).toBe(pillage.message);
  });
  it('runs surface first, then boarding, and rolls both back when boarding fails', () => {
    const session = setup(pillage, {}, { assessBoarding: () => ({ eligible: true, inBeamRange: true }) });
    const surface = transportToSurface(session.world, session.game),
      next = transport(session.world, session.game);
    expect(surface.missions!.surfaceMissionIndex).toBe(0);
    expect(next.missions).toEqual(surface.missions);
    expect(selectPlayerEntity(next).feedback.notice?.message).toBe(pillage.message);
    const bad = setup({ ...pillage, standingDelta: NaN });
    expect(() => bad.store.getState().transportToSurface()).toThrow();
    expect(bad.store.getState().world).toBe(bad.world);
    expect(bad.world.missions!.surfaceMissionIndex).toBe(1);
  });
  it('boards away from the planet and without any mission capability through the same intent', () => {
    const { game, store, resolve } = setup(pillage, { missions: undefined });
    const intents = createMissionIntents(store, null, store.getState().sessionRevision);
    expect(intents.transportToSurface()).toBe(true);
    expect(resolve).toHaveBeenCalledTimes(1);
    const old = createMissionIntents(store, null, store.getState().sessionRevision);
    store.getState().restoreSaveSnapshot(store.getState().captureSaveSnapshot());
    expect(old.transportToSurface()).toBe(false);
    expect(game.rules.missions).toBeUndefined();
  });
  it('runs boarding when the existing surface geometry refuses reach', () => {
    const { world, game: base, resolve } = setup();
    const game = createGameModule(data, {
      ...base.rules,
      transport: { canReachSurface: () => false },
    });
    expect(transportToSurface(world, game)).toBe(world);
    const next = transport(world, game);
    expect(next.missions).toEqual(world.missions);
    expect(credits(next)).toBe(credits(world) + 9);
    expect(resolve).toHaveBeenCalledTimes(1);
  });
  it('settles failed capture without granting a resource or fleet identity', () => {
    const { world, game } = setup({ ...pillage, outcome: { kind: 'failed-capture' } });
    const next = boardSelectedShip(world, game);
    expect(credits(next)).toBe(credits(world));
    expect(next.fleet!.ships).toHaveLength(0);
    expect(next.actorDeathEvents).toHaveLength(1);
  });
  it('retains exact surface behavior and streams when boarding is omitted', () => {
    const { game, world, resolve } = setup(pillage, { boarding: undefined });
    expect(transport(world, game)).toEqual(transportToSurface(world, game));
    expect(boardSelectedShip(world, game)).toBe(world);
    expect(resolve).not.toHaveBeenCalled();
  });
  it('uses the independent demo actor draw and no capture capability', () => {
    const { world } = setup(pillage, { fleet: undefined });
    const game = createGameModule(data, rules);
    const target = world.entities.find(entity => entity.id === world.selectedTargetEntityId) as NpcShipEntity;
    const next = boardSelectedShip(world, game),
      draw = nextRandomInteger(target.randomState, 4);
    expect(credits(next)).toBe(credits(world) + 3 + draw.value);
    expect(next.randomState).toBe(world.randomState);
    expect(rules.fleet).toBeUndefined();
  });
  it.each(['none', 'station', 'healthy', 'distant'] as const)('does not resolve an ineligible %s target', kind => {
    const { game, world, actor, resolve } = setup();
    const candidate = parseWorldState({
      ...world,
      selectedTargetEntityId:
        kind === 'none'
          ? null
          : kind === 'station'
            ? world.entities.find(entity => entity.kind === 'station')!.id
            : actor.id,
      entities: world.entities.map(entity =>
        entity.id === actor.id
          ? {
              ...actor,
              ...(kind === 'healthy' ? { condition: { hull: 20, shields: 0 } } : {}),
              ...(kind === 'distant' ? { location: { ...actor.location, position: { x: 100000, y: 100000 } } } : {}),
            }
          : entity
      ),
    });
    boardSelectedShip(candidate, game);
    expect(resolve).not.toHaveBeenCalled();
  });
});
