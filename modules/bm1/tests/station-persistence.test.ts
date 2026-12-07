/** Real commands against source400 strength: no runtime damage/death setters. */
import { describe, expect, it } from 'vitest';
import { createAppStore, type AppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import { selectPlayerEntity } from '@engine/simulation/model/world-state';
import { standingDefaults } from '../features/population/lifecycle-content';
import pack from '../public/game/module.json';
import { rules } from '../rules';
import { withCombatPilot } from './combat-pilot';
import { isolatePlayerCombat } from './isolated-player-combat';
import { withoutVisitTraffic } from './isolated-traffic';
import { nonEncounterNpcs } from './population';

const idle = { accelerate: false, decelerate: false, turnLeft: false, turnRight: false };
// Retain C10b's funded hull; C10d isolates automatic shots/departure so this
// campaign still measures exact player-owned damage, replacements and rollback.
const module = createGameModule(withCombatPilot(pack), withoutVisitTraffic(isolatePlayerCombat(rules)));
// The standing scenario below flies a scripted impulse path from the authored
// static Vulcan arrival; the source's moving, distant jump arrival
// (travel-arrival.test.ts) would carry it away from the university.
const staticArrivalModule = createGameModule(withCombatPilot(pack), {
  ...withoutVisitTraffic(isolatePlayerCombat(rules)),
  createTravelArrival: undefined,
});
const create = () => {
  const store = createAppStore(module);
  store.getState().startGame('c2c-vulcan-acceptance');
  return store;
};
function fireUntil(store: AppStore, predicate: () => boolean) {
  // Sequential real ticks are necessary: cooldown, recharge and shot resolution
  // determine the next state. Bound the loop so a broken fire gate fails clearly.
  let ticks = 0;
  while (!predicate() && ticks++ < 20000) store.getState().advanceWorld({ ...idle, firePrimary: true });
  expect(predicate()).toBe(true);
}
function travel(store: AppStore, destinationSystemId: number) {
  store.getState().selectDestination({ destinationSystemId });
  const arrival = store.getState().travelToSelectedDestination();
  expect(arrival).not.toBeNull();
  store.getState().finishTravel(arrival!);
}
// Each campaign fires hundreds of real shots (2.5-8 s alone, 2-4x slower
// in a full parallel module run, where 5 s and 15 s limits timed out; 2026-11-25).
describe('C2c actual primary-fire persistent consumer', { timeout: 30_000 }, () => {
  it('accepts a paid scalar hit against the newly supported nearby fifth Vulcan station', () => {
    const store = create();
    store.getState().selectTarget('entity-7');
    const initial = store.getState().world!;
    expect(initial.entities.find(entity => entity.id === 'entity-7')).toMatchObject({
      stationId: 'vulcan-59',
      combat: { strength: 700 },
    });
    fireUntil(store, () => selectPlayerEntity(store.getState().world!).armament.shotSequence === 1);
    const after = store.getState().world!;
    expect(after.selectedTargetEntityId).toBe('entity-7');
    expect(selectPlayerEntity(after).armament.shotSequence).toBe(1);
    expect(selectPlayerEntity(after).condition.energy).toBeLessThan(selectPlayerEntity(initial).condition.energy);
    expect(after.lifecycle).toEqual(initial.lifecycle);
    expect(after.entities.find(entity => entity.id === 'entity-7')).toMatchObject({ combat: { strength: 697 } });
  });
  it('saves partial strength exactly, resets it on revisit, and retains consumed start standing', () => {
    const store = create();
    store.getState().selectTarget('entity-3');
    fireUntil(store, () => selectPlayerEntity(store.getState().world!).armament.shotSequence === 1);
    expect(
      store.getState().world!.entities.find(entity => entity.kind === 'station' && entity.id === 'entity-3')
    ).toMatchObject({
      combat: {
        strength: 397,
        maximumStrength: 400,
        navigation: { targetEntityId: store.getState().world!.playerEntityId },
      },
    });
    const active = store.getState().captureSaveSnapshot();
    const restored = create();
    restored.getState().restoreSaveSnapshot(active);
    expect(restored.getState().world).toEqual(store.getState().world);
    travel(restored, 1);
    expect(restored.getState().world!.lifecycle.systemStanding).toEqual(standingDefaults('c2c-vulcan-acceptance'));
    const away = restored.getState().captureSaveSnapshot();
    restored.getState().restoreSaveSnapshot(away);
    travel(restored, 12);
    expect(restored.getState().world!.entities.filter(entity => entity.kind === 'station')).toHaveLength(5);
    expect(
      restored
        .getState()
        .world!.entities.find(entity => entity.kind === 'station' && entity.stationId === 'vulcan-university')
    ).toMatchObject({ combat: { strength: 400, navigation: { targetEntityId: null }, state: { blameDeath: false } } });
    expect(restored.getState().world!.lifecycle.stationMembershipOverrides).toEqual([]);
  });
  it('takes134 real shots, removes55 and selection, creates an actual defender and persists death across both systems', () => {
    const store = create();
    store.getState().selectTarget('entity-3');
    fireUntil(store, () => !store.getState().world!.entities.some(entity => entity.id === 'entity-3'));
    const dead = store.getState().world!;
    expect(selectPlayerEntity(dead).armament.shotSequence).toBe(134);
    expect(dead.selectedTargetEntityId).toBeNull();
    expect(dead.lifecycle.stationMembershipOverrides).toEqual([
      { stationRecordId: 'bm1-station-record-055', present: false },
    ]);
    expect(dead.lifecycle.stationSpawnSlots).toEqual([null, null, 'entity-4', 'entity-5', 'entity-6', 'entity-7']);
    expect(dead.entities.filter(entity => entity.kind === 'station')).toHaveLength(4);
    const defender = nonEncounterNpcs(dead)[0];
    expect(defender).toMatchObject({
      generation: { policyId: 'bm1-station-lifecycle', governmentId: 5, raceId: 6 },
      tradeOffer: null,
    });
    expect(dead.scheduledNotices.map(entry => entry.notice.code)).toContain('actor-destroyed');
    const standing = dead.lifecycle.systemStanding;
    const saved = store.getState().captureSaveSnapshot();
    const sourceGeneration = defender!.kind === 'npc-ship' ? defender!.generation! : null;
    const invalidGenerations = [
      null,
      undefined,
      { ...sourceGeneration, raceId: 999 },
      { ...sourceGeneration, governmentId: 1 },
      { ...sourceGeneration, name: 'Unknown' },
    ];
    invalidGenerations.forEach(generation => {
      const invalid = {
        ...saved,
        world: {
          ...saved.world,
          entities: saved.world.entities.map(entity =>
            entity.id === defender!.id ? { ...entity, generation } : entity
          ),
        },
      };
      expect(() => store.getState().restoreSaveSnapshot(invalid)).toThrow();
      expect(store.getState().world).toBe(dead);
    });
    expect(() => store.getState().restoreSaveSnapshot({ ...saved, startId: 'earth-officer' })).toThrow();
    expect(store.getState().world).toBe(dead);
    store.getState().restoreSaveSnapshot(saved);
    // Death events are transient presentation: a restore never replays them.
    expect(store.getState().world).toEqual({ ...dead, actorDeathEvents: [] });
    travel(store, 1);
    const away = store.getState().captureSaveSnapshot();
    store.getState().restoreSaveSnapshot(away);
    travel(store, 12);
    expect(store.getState().world!.entities.filter(entity => entity.kind === 'station')).toHaveLength(4);
    expect(
      store
        .getState()
        .world!.entities.some(entity => entity.kind === 'station' && entity.stationId === 'vulcan-university')
    ).toBe(false);
    expect(store.getState().world!.lifecycle.stationSpawnSlots).toHaveLength(5);
    expect(store.getState().world!.lifecycle.systemStanding).toEqual(standing);
    expect(nonEncounterNpcs(store.getState().world!)).toHaveLength(0);
  });
  // Heavy full-continuation case: the real pilot may execute 30,000 simulation
  // ticks, so allow parallel regression load without raising other test limits.
  it('kills a real generated defender with navigation/fire commands and settles a second replacement exactly once', () => {
    const store = create();
    store.getState().selectTarget('entity-3');
    fireUntil(store, () => !store.getState().world!.entities.some(entity => entity.id === 'entity-3'));
    const first = nonEncounterNpcs(store.getState().world!)[0]!;
    const before = store.getState().world!;
    store.getState().selectTarget(first.id);
    // A deterministic test pilot steers with the same player intents as keyboard
    // controls. It keeps impulse speed <=18 and fires through the actual gate.
    let ticks = 0;
    while (store.getState().world!.entities.some(entity => entity.id === first.id) && ticks++ < 30000) {
      const world = store.getState().world!,
        player = selectPlayerEntity(world);
      const actor = world.entities.find(entity => entity.id === first.id)!;
      const dx = actor.location.position.x - player.location.position.x;
      const dy = actor.location.position.y - player.location.position.y;
      const wanted = (Math.atan2(dx, -dy) * 180) / Math.PI;
      const angle = ((wanted - player.location.rotationDegrees + 540) % 360) - 180;
      const distance = Math.hypot(dx, dy);
      const aligned = Math.abs(angle) < 15;
      const turn = module.catalog.getShipDefinition(player.definitionId)!.turnDegreesPerFrame;
      store.getState().advanceWorld({
        firePrimary: true,
        turnLeft: angle < -turn / 2,
        turnRight: angle > turn / 2,
        accelerate: aligned && distance > 180 && player.motion.speedPerFrame > -18,
        decelerate: !aligned || distance < 180,
      });
    }
    const after = store.getState().world!;
    expect(after.entities.some(entity => entity.id === first.id)).toBe(false);
    expect(after.nextEntitySequence).toBe(before.nextEntitySequence + 1);
    expect(nonEncounterNpcs(after)).toHaveLength(1);
    expect(nonEncounterNpcs(after)[0]!.id).not.toBe(first.id);
    expect(after.lifecycle.stationMembershipOverrides).toEqual(before.lifecycle.stationMembershipOverrides);
    expect(after.lifecycle.stationSpawnSlots).toEqual(before.lifecycle.stationSpawnSlots);
    expect(after.lifecycle.systemStanding.find(entry => entry.systemId === 12)!.value).toBeLessThan(
      before.lifecycle.systemStanding.find(entry => entry.systemId === 12)!.value
    );
    // The death notice waits for the explosion frames (six ticks).
    expect(after.scheduledNotices.at(-1)).toEqual({
      dueTick: after.tick + 6,
      notice: expect.objectContaining({ code: 'actor-destroyed' }),
    });
    Array.from({ length: 5 }).forEach(() => store.getState().advanceWorld({ ...idle, firePrimary: true }));
    expect(store.getState().world!.nextEntitySequence).toBe(after.nextEntitySequence);
    expect(store.getState().world!.lifecycle.systemStanding).toEqual(after.lifecycle.systemStanding);
  }, 30_000);
  it('consumes the actual Borg start negative standing without clamping it upward', () => {
    const store = createAppStore(staticArrivalModule);
    store.getState().startGame('borg');
    expect(store.getState().world!.lifecycle.systemStanding).toEqual(standingDefaults('borg'));
    travel(store, 12);
    // Real impulse movement brings the source university into primary range.
    Array.from({ length: 20 }).forEach(() => store.getState().advanceWorld({ ...idle, accelerate: true }));
    Array.from({ length: 10 }).forEach(() => store.getState().advanceWorld({ ...idle, decelerate: true }));
    const station = store
      .getState()
      .world!.entities.find(entity => entity.kind === 'station' && entity.stationId === 'vulcan-university')!;
    store.getState().selectTarget(station.id);
    fireUntil(store, () => !store.getState().world!.entities.some(entity => entity.id === station.id));
    expect(store.getState().world!.lifecycle.systemStanding.find(entry => entry.systemId === 12)!.value).toBeLessThan(
      -50
    );
    const snapshot = store.getState().captureSaveSnapshot();
    store.getState().restoreSaveSnapshot(snapshot);
    expect(store.getState().world!.lifecycle.systemStanding.find(entry => entry.systemId === 12)!.value).toBeLessThan(
      -50
    );
  });
  it.each(['throw-after-draw', 'unknown-membership', 'invalid-spawn'])(
    'rolls back paid-shot candidates atomically for %s',
    failure => {
      const faulty = {
        ...rules,
        resolveLifecycleHit: (context: Parameters<NonNullable<typeof rules.resolveLifecycleHit>>[0]) => {
          const result = rules.resolveLifecycleHit!(context)!;
          if (context.actor.remainingStrength > 0) return result;
          if (failure === 'throw-after-draw') throw new Error('generation failed after local RNG draw');
          if (failure === 'unknown-membership')
            return {
              ...result,
              stationMembershipUpdates: [{ stationRecordId: 'bm1-station-record-056', present: false }],
            };
          return {
            ...result,
            spawns: [
              {
                definitionId: 999999,
                position: { x: 0, y: 0 },
                rotationDegrees: 0,
                targetEntityId: null,
                governmentId: 5,
                raceId: 6,
                name: 'Miranda',
              },
            ],
          };
        },
      };
      const store = createAppStore(createGameModule(pack, withoutVisitTraffic(isolatePlayerCombat(faulty))));
      store.getState().startGame('c2c-vulcan-acceptance');
      store.getState().selectTarget('entity-3');
      fireUntil(store, () => selectPlayerEntity(store.getState().world!).armament.shotSequence === 133);
      // Clear the penultimate real shot's cooldown without applying another hit.
      const cooldown = selectPlayerEntity(store.getState().world!).armament.cooldownRemainingFrames;
      Array.from({ length: Math.ceil(cooldown) }).forEach(() => store.getState().advanceWorld(idle));
      const before = store.getState().world!;
      let publications = 0;
      expect(before.entities.find(entity => entity.id === 'entity-3')).toMatchObject({ combat: { strength: 1 } });
      const unsubscribe = store.subscribe(() => {
        publications++;
      });
      expect(() => store.getState().advanceWorld({ ...idle, firePrimary: true })).toThrow();
      unsubscribe();
      expect(store.getState().world).toBe(before);
      expect(publications).toBe(0);
    }
  );
});
