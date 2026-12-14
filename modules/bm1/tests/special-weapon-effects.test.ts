/** Labeled acceptance fixtures route devices through the existing primary
 * channel. Ordinary source loadouts and equipment installation are unchanged. */
import { describe, expect, it } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import { IDLE_PLAYER_CONTROLS as idle } from '@engine/simulation/commands/player-controls';
import { parseWorldState, selectPlayerEntity } from '@engine/simulation/model/world-state';
import pack from '../public/game/module.json';
import { rules } from '../rules';
import { isolatePlayerCombat } from './isolated-player-combat';
import { isEncounterShip, nonEncounterNpcs } from './population';
import { withSeededRunabout } from './seeded-runabout';

function fixture(weaponId: number, energy = 1200, secondNpc = false) {
  const content = withSeededRunabout(pack);
  const ship = content.content.entityDefinitions.find(ship => ship.id === 1)!;
  ship.startingWeaponIds[0] = weaponId;
  content.content.weaponDefinitions.find(weapon => weapon.id === weaponId)!.cooldownFrames = 0;
  const start = content.starts.find(start => start.id === 'earth-officer')!;
  start.label = 'Primary-channel special weapon fixture';
  start.player.entityDefinitionId = 1;
  start.player.energy = energy;
  const store = createAppStore(createGameModule(content, isolatePlayerCombat(rules)));
  store.getState().startGame('earth-officer');
  const snapshot = store.getState().captureSaveSnapshot();
  // The special-weapon scan rule is isolated from the random visit
  // population; only the authored Runabout (and the optional second actor) remain.
  const npc = nonEncounterNpcs(snapshot.world)[0]!;
  const encounterIds = new Set(snapshot.world.entities.filter(isEncounterShip).map(entity => entity.id));
  const secondNpcId = `entity-${snapshot.world.nextEntitySequence}`;
  const additionalNpc = {
    ...npc,
    id: secondNpcId,
    governmentId: 1,
    definitionId: 6,
    condition: { hull: 30, shields: 50 },
    tradeOffer: null,
    tradeDemand: null,
    tradeSeed: null,
    encounter: null,
    location: { ...npc.location, position: { x: 0, y: 0 } },
    generation: {
      policyId: 'bm1-station-lifecycle',
      governmentId: 1,
      raceId: 2,
      name: 'ISS Miranda',
    },
  };
  store.getState().restoreSaveSnapshot({
    ...snapshot,
    world: parseWorldState({
      ...snapshot.world,
      nextEntitySequence: snapshot.world.nextEntitySequence + (secondNpc ? 1 : 0),
      specialActorSlots: [
        ...snapshot.world.specialActorSlots.filter(id => id === null || !encounterIds.has(id)),
        ...(secondNpc ? [secondNpcId] : []),
      ],
      entities: [
        ...snapshot.world.entities
          .filter(entity => !encounterIds.has(entity.id))
          .map(entity =>
            entity.id === npc.id ? { ...entity, location: { ...entity.location, position: { x: 0, y: 0 } } } : entity
          ),
        ...(secondNpc ? [additionalNpc] : []),
      ],
    }),
  });
  return {
    store,
    npcId: npc.id,
    secondNpcId,
    fire: () => store.getState().advanceWorld({ ...idle, firePrimary: true }),
    step: () => store.getState().advanceWorld(idle),
    world: () => store.getState().world!,
  };
}

describe('Primary-channel special weapon effects', () => {
  it.each([
    { id: 23, lastAge: 77, lastAlpha: 12.5 },
    { id: 24, lastAge: 38, lastAlpha: 3.515625 },
    { id: 26, lastAge: 302, lastAlpha: 18.75 },
  ])('matches source$id quantized terminal alpha and removal', ({ id, lastAge, lastAlpha }) => {
    const test = fixture(id);
    test.fire();
    Array.from({ length: lastAge }).forEach(test.step);
    expect(test.world().specialEffects[0]).toMatchObject({ ageTicks: lastAge, alphaPercent: lastAlpha });
    test.store.getState().restoreSaveSnapshot(test.store.getState().captureSaveSnapshot());
    test.step();
    expect(test.world().specialEffects).toHaveLength(0);
  });

  it('reveals the scanned NPC without turning a station or player into a reveal target', () => {
    const test = fixture(24);
    const snapshot = test.store.getState().captureSaveSnapshot();
    test.store.getState().restoreSaveSnapshot({
      ...snapshot,
      world: parseWorldState({
        ...snapshot.world,
        entities: snapshot.world.entities.map(entity =>
          entity.kind === 'npc-ship' ? { ...entity, combat: { ...entity.combat, cloaked: true, opacity: 0 } } : entity
        ),
      }),
    });
    test.fire();
    Array.from({ length: 17 }).forEach(test.step);
    const npc = test.world().entities.find(entity => entity.id === test.npcId)!;
    expect(npc.kind === 'npc-ship' && npc.combat.cloaked).toBe(false);
    expect(selectPlayerEntity(test.world()).specialStatus.cloaked).toBe(false);
  });

  it('preserves source23 skipping the first NPC, disables the second and resumes its saved scan', () => {
    const test = fixture(23, 1200, true);
    test.fire();
    const stations = test.world().entities.filter(entity => entity.kind === 'station');
    expect(test.world().specialEffects).toHaveLength(1);
    expect(test.world().specialEffects[0]).toMatchObject({ kind: 'pulse', cursor: null, ageTicks: 0 });
    test.step();
    const firstNpc = test.world().entities.find(entity => entity.id === test.npcId)!;
    expect(firstNpc.kind === 'npc-ship' && firstNpc.specialStatus.engineDisabledFrames).toBe(0);
    const npc = test.world().entities.find(entity => entity.id === test.secondNpcId)!;
    expect(npc.kind === 'npc-ship' && npc.specialStatus.engineDisabledFrames).toBe(200);
    const snapshot = test.store.getState().captureSaveSnapshot();
    test.store.getState().restoreSaveSnapshot(snapshot);
    test.step();
    const next = test.world().entities.find(entity => entity.id === test.secondNpcId)!;
    expect(next.location).toEqual(npc.location);
    expect(next.kind === 'npc-ship' && next.motion).toEqual(npc.kind === 'npc-ship' && npc.motion);
    expect(test.world().entities.filter(entity => entity.kind === 'station')).toEqual(stations);
  });

  it('retains paid no-effect27 and rejects an unaffordable double26 debit atomically', () => {
    const paid = fixture(27, 100);
    paid.fire();
    expect(selectPlayerEntity(paid.world()).condition.energy).toBeLessThan(100);
    expect(selectPlayerEntity(paid.world()).armament.shotSequence).toBe(1);
    expect(paid.world().specialEffects).toHaveLength(0);
    expect(paid.world().projectiles).toHaveLength(0);
    const refused = fixture(26, 990);
    refused.fire();
    expect(selectPlayerEntity(refused.world()).armament.shotSequence).toBe(0);
    expect(refused.world().specialEffects).toHaveLength(0);
    expect(refused.world().projectiles).toHaveLength(0);
  });

  it('saves cloak state, refuses underfunded enable and permits a free disable', () => {
    const cloaked = fixture(22, 201);
    cloaked.fire();
    expect(selectPlayerEntity(cloaked.world()).specialStatus.cloaked).toBe(true);
    cloaked.store.getState().restoreSaveSnapshot(cloaked.store.getState().captureSaveSnapshot());
    cloaked.fire();
    expect(selectPlayerEntity(cloaked.world()).specialStatus.cloaked).toBe(false);
    const refused = fixture(22, 190);
    refused.fire();
    expect(selectPlayerEntity(refused.world()).specialStatus.cloaked).toBe(false);
  });

  it('keeps26 area hit flags and local standing distinct from invented projectile damage', () => {
    const test = fixture(26);
    const before = test.world().entities.find(entity => entity.id === test.npcId)!;
    const standing = test.world().lifecycle.systemStanding.find(entry => entry.systemId === 1)!.value;
    test.fire();
    expect(test.world().projectiles).toHaveLength(0);
    test.step();
    expect(test.world().specialEffects[0]).toMatchObject({ cursor: 9, scalePercent: 1.5 });
    test.step();
    expect(test.world().entities.find(entity => entity.id === test.npcId)).toMatchObject({
      condition: before.kind === 'npc-ship' ? before.condition : {},
      specialStatus: { hitFlag: 100 },
    });
    expect(test.world().lifecycle.systemStanding.find(entry => entry.systemId === 1)!.value).toBe(standing - 1);
    expect(selectPlayerEntity(test.world()).specialStatus.hitFlag).toBe(10);
    Array.from({ length: 36 }).forEach(test.step);
    expect(test.world().specialEffects[0]).toMatchObject({ cursor: 342, scalePercent: 20 });
    test.step();
    expect(test.world().specialEffects[0]).toMatchObject({ cursor: 10, scalePercent: 20.5 });
  });

  it('coalesces overlapping Thaleron clouds into a saved station flag without direct retaliation or damage', () => {
    const test = fixture(26, 5000);
    const snapshot = test.store.getState().captureSaveSnapshot();
    const station = snapshot.world.entities.find(entity => entity.kind === 'station' && entity.combat)!;
    test.store.getState().restoreSaveSnapshot({
      ...snapshot,
      world: parseWorldState({
        ...snapshot.world,
        entities: snapshot.world.entities.map(entity =>
          entity.kind === 'player-ship'
            ? { ...entity, location: { ...entity.location, position: station.location.position } }
            : entity
        ),
      }),
    });
    test.fire();
    test.step();
    const first = test.world().entities.find(entity => entity.id === station.id)!;
    expect(first).toMatchObject({ combat: { hitFlag: 100 } });
    test.fire();
    test.step();
    const overlapping = test.world().entities.find(entity => entity.id === station.id)!;
    expect(overlapping).toMatchObject({ combat: { hitFlag: 100 } });
    if (station.kind !== 'station' || first.kind !== 'station' || overlapping.kind !== 'station')
      throw Error('Expected station');
    expect(overlapping.combat!.strength).toBe(station.combat!.strength);
    expect(overlapping.combat!.state).toEqual(station.combat!.state);
    expect(overlapping.combat!.navigation).toEqual(station.combat!.navigation);
    test.store.getState().restoreSaveSnapshot(test.store.getState().captureSaveSnapshot());
    expect(test.world().entities.find(entity => entity.id === station.id)).toEqual(overlapping);
  });

  it('starts tractor resetting atage2, persists its target and ends atage62', () => {
    const test = fixture(25);
    test.store.getState().selectTarget(test.npcId);
    test.fire();
    expect(test.world().specialEffects[0]).toMatchObject({ kind: 'tractor', targetEntityId: test.npcId });
    test.step();
    test.step();
    const npc = test.world().entities.find(entity => entity.id === test.npcId)!;
    expect(npc.kind === 'npc-ship' && npc.motion.speedPerFrame).toBe(0);
    test.store.getState().restoreSaveSnapshot(test.store.getState().captureSaveSnapshot());
    Array.from({ length: 57 }).forEach(test.step);
    const lastReset = test.world().entities.find(entity => entity.id === test.npcId)!;
    expect(lastReset.kind === 'npc-ship' && lastReset.motion.speedPerFrame).toBe(0);
    // A saved nonzero speed makes release observable even when this fixture's
    // near-planet source steering would otherwise settle at zero by itself.
    const releaseSnapshot = test.store.getState().captureSaveSnapshot();
    test.store.getState().restoreSaveSnapshot({
      ...releaseSnapshot,
      world: parseWorldState({
        ...releaseSnapshot.world,
        entities: releaseSnapshot.world.entities.map(entity =>
          entity.id === test.npcId && entity.kind === 'npc-ship'
            ? { ...entity, motion: { ...entity.motion, speedPerFrame: 9 } }
            : entity
        ),
      }),
    });
    test.step();
    const released = test.world().entities.find(entity => entity.id === test.npcId)!;
    expect(released.kind === 'npc-ship' && released.motion.speedPerFrame).toBeGreaterThan(0);
    test.step();
    test.step();
    expect(test.world().specialEffects).toHaveLength(0);
  });

  it('charges the source tractor dispatch when its selected target is outside range', () => {
    const test = fixture(25);
    const snapshot = test.store.getState().captureSaveSnapshot();
    test.store.getState().restoreSaveSnapshot({
      ...snapshot,
      world: parseWorldState({
        ...snapshot.world,
        entities: snapshot.world.entities.map(entity =>
          entity.id === test.npcId
            ? { ...entity, location: { ...entity.location, position: { x: 500, y: 0 } } }
            : entity
        ),
      }),
    });
    test.store.getState().selectTarget(test.npcId);
    const before = selectPlayerEntity(test.world()).condition.energy;
    test.fire();
    expect(selectPlayerEntity(test.world()).armament.shotSequence).toBe(1);
    expect(selectPlayerEntity(test.world()).condition.energy).toBeLessThan(before);
    expect(test.world().specialEffects).toHaveLength(0);
    expect(test.world().projectiles).toHaveLength(0);
  });
});
