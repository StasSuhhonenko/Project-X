/** Real BM1 content, decision host, projectile flight, collision and ship death outcomes.
 * Detached arrangements isolate the named actors from ambient combat; no rule,
 * damage statistic, geometry or outcome policy is substituted. */
import { describe, expect, it } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import { nextRandomInteger } from '@engine/random/seeded-random';
import { advanceNpcCombat } from '@engine/simulation/features/npc-combat';
import { advanceProjectiles } from '@engine/simulation/features/projectiles';
import { freezeWorld } from '@engine/simulation/model/world-schema';
import {
  parseWorldState,
  selectPlayerEntity,
  selectWorldTarget,
  type WorldState,
} from '@engine/simulation/model/world-state';
import { NPC_DEPARTURE_TICKS } from '../features/combat/npc-combat-rules';
import pack from '../public/game/module.json';
import { rules } from '../rules';
import { withSeededRunabout } from './seeded-runabout';

const game = createGameModule(withSeededRunabout(pack), rules);
const environment = {
  rules,
  definitions: game.catalog,
  systems: game.definition.systems,
  lifecycle: game.definition.lifecycle,
  progression: game.definition.progression,
  combatGeometry: game.definition.combatGeometry,
};
function setup() {
  const store = createAppStore(game);
  store.getState().startGame('earth-officer');
  const world = store.getState().world!;
  const station = world.entities.find(actor => actor.kind === 'station' && actor.definitionId === 70)!;
  const fallback = world.entities.find(actor => actor.kind === 'station' && actor.definitionId === 83)!;
  const ship = world.entities.find(actor => actor.kind === 'npc-ship' && actor.encounter)!;
  return { store, world, station, fallback, ship };
}
function phase(world: WorldState, ids: string[]) {
  return advanceNpcCombat(parseWorldState({ ...world, tick: world.tick + 1 }), environment, new Set(ids));
}
/** Sequential ticks exercise the real collision latch and delayed impact. */
function fly(world: WorldState, count: number) {
  return Array.from({ length: count }).reduce<WorldState>(
    state =>
      // The real host also increments tick before effects catch up their ages;
      // validate only the completed tick, not this intentional intermediate state.
      state.status !== 'active'
        ? state
        : parseWorldState(
            advanceProjectiles(
              freezeWorld({
                ...state,
                tick: state.tick + 1,
                actorDeathEvents: [],
                projectiles: state.projectiles.map(shot => ({ ...shot, ageTicks: shot.ageTicks + 1 })),
              }),
              environment
            )
          ),
    world
  );
}
function reload(store: ReturnType<typeof createAppStore>, world: WorldState) {
  store.getState().restoreSaveSnapshot({ ...store.getState().captureSaveSnapshot(), world });
  const snapshot = JSON.parse(JSON.stringify(store.getState().captureSaveSnapshot()));
  const restored = createAppStore(game);
  restored.getState().restoreSaveSnapshot(snapshot);
  expect(restored.getState().world).toEqual({ ...world, actorDeathEvents: [] });
  return restored;
}
/** Choose actual actor-stream states by their exact source draws, not by
 * replacing the production adapter. No seed search mutates a live world. */
function seedFor(bounds: number[], accept: (draws: number[]) => boolean) {
  const seed = Array.from({ length: 100000 }, (_, seed) => seed).find(seed => {
    let state = seed;
    const draws = bounds.map(bound => {
      const next = nextRandomInteger(state, bound);
      state = next.state;
      return next.value;
    });
    return accept(draws);
  });
  expect(seed).toBeDefined();
  return seed!;
}

describe('BM1 NPC weapons, departure and cloak', () => {
  it('size10 primary uses timer factor five but original field3 ten for beam power', () => {
    const { world, ship } = setup();
    const definition = game.catalog.getShipDefinition(55)!;
    const arranged = parseWorldState({
      ...world,
      entities: world.entities.map(actor => {
        if (actor.id !== ship.id || actor.kind !== 'npc-ship') return actor;
        return {
          ...actor,
          definitionId: 55,
          condition: { hull: definition.maximumHull, shields: definition.maximumShields },
          location: { ...actor.location, position: selectPlayerEntity(world).location.position },
          navigation: { ...actor.navigation, targetEntityId: world.playerEntityId },
          combat: { ...actor.combat, alert: 'combat', secondaryWeaponTimer: 'inert' },
        };
      }),
    });
    const fired = phase(arranged, [ship.id]);
    const weapon = game.catalog.getWeaponDefinition(1)!;
    expect(fired.entities.find(actor => actor.id === ship.id)).toMatchObject({
      combat: {
        primaryWeaponTimer: weapon.cooldownFrames * 5,
      },
    });
    expect(selectPlayerEntity(fired).condition.shields).toBe(50 - weapon.baseDamage * definition.sizeClass);
    expect(fired.npcBeamEvents).toMatchObject([{ emitterEntityId: ship.id, weaponDefinitionId: 1 }]);
  });
  it('station acquires at negative standing, then beams with original constructionScale power', () => {
    const { world, station } = setup();
    const arranged = parseWorldState({
      ...world,
      lifecycle: {
        ...world.lifecycle,
        systemStanding: world.lifecycle.systemStanding.map(row => (row.systemId === 1 ? { ...row, value: -1 } : row)),
      },
      entities: world.entities.map(actor => {
        if (actor.kind === 'player-ship')
          return { ...actor, location: { ...actor.location, position: station.location.position } };
        if (actor.id !== station.id || actor.kind !== 'station') return actor;
        return {
          ...actor,
          combat: {
            ...actor.combat!,
            state: { ...actor.combat!.state, scanCursor: world.specialActorSlots.length + 1 },
          },
        };
      }),
    });
    const acquired = phase(arranged, [station.id]);
    expect(acquired.entities.find(actor => actor.id === station.id)).toMatchObject({
      combat: {
        navigation: { targetEntityId: world.playerEntityId },
        state: { alert: 'combat' },
      },
    });
    expect(acquired.npcBeamEvents).toEqual([]); // peaceful lead completes
    const fired = phase(acquired, [station.id]);
    expect(fired.npcBeamEvents).toMatchObject([{ emitterEntityId: station.id, weaponDefinitionId: 1 }]);
    const power =
      game.catalog.getWeaponDefinition(1)!.baseDamage * game.catalog.getStructureDefinition(70)!.constructionScale;
    expect(selectPlayerEntity(fired).condition.shields).toBe(selectPlayerEntity(arranged).condition.shields - power);
    expect(fired.entities.find(actor => actor.id === station.id)).toMatchObject({
      combat: { state: { primaryWeaponTimer: 8 } },
    });
  });
  it('armed station secondary impacts once with original field3 power and delayed damage', () => {
    const { world, station } = setup();
    const arranged = parseWorldState({
      ...world,
      entities: world.entities.map(actor => {
        if (actor.kind === 'player-ship')
          return { ...actor, location: { ...actor.location, position: station.location.position } };
        if (actor.id !== station.id || actor.kind !== 'station') return actor;
        return {
          ...actor,
          combat: {
            ...actor.combat!,
            navigation: { ...actor.combat!.navigation, targetEntityId: world.playerEntityId },
            state: { ...actor.combat!.state, alert: 'combat', primaryWeaponTimer: 'inert' },
          },
        };
      }),
    });
    const fired = phase(arranged, [station.id]);
    expect(fired.projectiles).toMatchObject([
      {
        emitterEntityId: station.id,
        emitterDefinitionId: 70,
        weaponDefinitionId: 11,
        launchSpeedPerFrame: 0,
        ageTicks: 0,
      },
    ]);
    expect(selectPlayerEntity(fired).condition).toEqual(selectPlayerEntity(arranged).condition);
    const delay = rules.getProjectileFlight!(11)!.impactDelayTicks;
    const latched = fly(fired, 1);
    expect(latched.projectiles[0]!.impactAgeTicks).toBe(0);
    expect(selectPlayerEntity(fly(latched, delay - 1)).condition).toEqual(selectPlayerEntity(arranged).condition);
    const hit = fly(latched, delay);
    const power =
      game.catalog.getWeaponDefinition(11)!.baseDamage * game.catalog.getStructureDefinition(70)!.constructionScale;
    expect(selectPlayerEntity(hit).condition.shields).toBe(Math.max(0, 50 - power));
    expect(selectPlayerEntity(hit).condition.hull).toBe(Math.max(0, 30 - Math.max(0, power - 50)));
    expect(fly(hit, rules.getProjectileFlight!(11)!.impactDurationTicks).projectiles).toEqual([]);
    expect(selectPlayerEntity(fly(hit, 3)).condition).toEqual(selectPlayerEntity(hit).condition);
  });
  it('NPC torpedo kills an opposing NPC, with one Mercinary outcome and no station census loss', () => {
    const { world, ship } = setup();
    const victim = world.entities.find(actor => actor.kind === 'npc-ship' && actor.governmentId === 2)!;
    expect(victim).toBeDefined();
    const arranged = parseWorldState({
      ...world,
      entities: world.entities.map(actor => {
        if (actor.id === ship.id && actor.kind === 'npc-ship') {
          const definition = game.catalog.getShipDefinition(33)!;
          return {
            ...actor,
            definitionId: 33,
            governmentId: 1,
            condition: { hull: definition.maximumHull, shields: definition.maximumShields },
            location: { ...actor.location, position: victim.location.position },
            navigation: { ...actor.navigation, targetEntityId: victim.id },
            combat: { ...actor.combat, alert: 'combat', primaryWeaponTimer: 'inert' },
          };
        }
        if (actor.id !== victim.id || actor.kind !== 'npc-ship') return actor;
        return {
          ...actor,
          condition: { hull: 1, shields: 0 },
          navigation: { ...actor.navigation, targetEntityId: world.playerEntityId },
        };
      }),
    });
    const fired = phase(arranged, [ship.id]);
    expect(fired.projectiles).toMatchObject([
      { emitterEntityId: ship.id, weaponDefinitionId: 16, targetEntityId: victim.id },
    ]);
    const killed = fly(fired, 1 + rules.getProjectileFlight!(16)!.impactDelayTicks);
    expect(killed.entities.some(actor => actor.id === victim.id)).toBe(false);
    expect(killed.actorDeathEvents.map(event => event.actorEntityId)).toEqual([victim.id]);
    expect(killed.progression!.tallies.mercenary).toBe(world.progression!.tallies.mercenary! + 1);
    expect(killed.lifecycle.systemStrength).toEqual(world.lifecycle.systemStrength);
    expect(killed.lifecycle.systemStanding).not.toEqual(world.lifecycle.systemStanding);
    // The notice is posted six ticks later, after the explosion frames.
    expect(killed.scheduledNotices.map(entry => entry.notice.code)).toContain('actor-destroyed');
    expect(fly(killed, 5).progression).toEqual(killed.progression);
  });
  it('peaceful departure completes intent, plays the sixteen-frame warp-out inertly, then removes the actor with notice and no death outcomes', () => {
    const { world, ship } = setup();
    const randomState = seedFor([5000, 50], draws => draws[0] === 1 && draws[1] !== 1);
    const arranged = parseWorldState({
      ...world,
      selectedTargetEntityId: ship.id,
      entities: world.entities.map(actor =>
        actor.id === ship.id && actor.kind === 'npc-ship' ? { ...actor, randomState } : actor
      ),
    });
    const slot = world.specialActorSlots.indexOf(ship.id);
    const notice = selectPlayerEntity(arranged).feedback.notice;
    // gotoAndPlay(14): the ship stays in its slot, warping, from the deciding tick.
    const leaving = phase(arranged, [ship.id]);
    const warping = leaving.entities.find(actor => actor.id === ship.id);
    expect(warping?.kind === 'npc-ship' && warping.departure).toEqual({
      elapsedTicks: 0,
      durationTicks: NPC_DEPARTURE_TICKS,
      notice: { code: 'npc-departed', message: 'Sensors indicate a ship has left this system...' },
    });
    expect(leaving.specialActorSlots[slot]).toBe(ship.id);
    // It is no longer a contact, and the notice waits for the final frame.
    expect(leaving.selectedTargetEntityId).toBeNull();
    expect(() => selectWorldTarget(leaving, ship.id)).toThrow('not a selectable target');
    expect(selectPlayerEntity(leaving).feedback.notice).toEqual(notice);
    // Frames 15–29: no decisions (stream untouched), no movement.
    const lastFrame = Array.from({ length: NPC_DEPARTURE_TICKS - 1 }).reduce<WorldState>(
      state => phase(state, [ship.id]),
      leaving
    );
    const held = lastFrame.entities.find(actor => actor.id === ship.id);
    expect(held?.kind === 'npc-ship' && held.departure?.elapsedTicks).toBe(NPC_DEPARTURE_TICKS - 1);
    expect(held?.location).toEqual(warping?.location);
    expect(held?.kind === 'npc-ship' && held.randomState).toBe(warping?.kind === 'npc-ship' && warping.randomState);
    expect(selectPlayerEntity(lastFrame).feedback.notice).toEqual(notice);
    // Frame 30 (Symbol-12-26922.as): notice, slot hole and removal.
    const departed = phase(lastFrame, [ship.id]);
    expect(departed.entities.some(actor => actor.id === ship.id)).toBe(false);
    expect(departed.specialActorSlots[slot]).toBeNull();
    expect(selectPlayerEntity(departed).feedback.notice?.message).toBe(
      'Sensors indicate a ship has left this system...'
    );
    expect(departed.lifecycle).toEqual(world.lifecycle);
    expect(departed.progression).toEqual(world.progression);
    expect(departed.randomState).toBe(world.randomState);
    expect(departed.nextEntitySequence).toBe(world.nextEntitySequence);
  });
  it('peaceful cloak refuses selection for real ships and stations, including clicked-target quirk', () => {
    const { world, ship, station } = setup();
    const randomState = seedFor(
      [5000, 50, 100, 5000],
      draws => draws[0] !== 1 && draws[1] !== 1 && draws[2] === 1 && draws[3] !== 1
    );
    const definition = game.catalog.getShipDefinition(27)!;
    const arranged = parseWorldState({
      ...world,
      entities: world.entities.map(actor => {
        if (actor.id === ship.id && actor.kind === 'npc-ship')
          return {
            ...actor,
            definitionId: 27,
            randomState,
            condition: { hull: definition.maximumHull, shields: definition.maximumShields },
          };
        if (actor.id === station.id && actor.kind === 'station')
          return {
            ...actor,
            combat: { ...actor.combat!, state: { ...actor.combat!.state, cloaked: true, opacity: 95 } },
          };
        return actor;
      }),
    });
    const cloaked = phase(arranged, [ship.id]);
    expect(cloaked.entities.find(actor => actor.id === ship.id)).toMatchObject({
      combat: { cloaked: true, opacity: 95 },
    });
    expect(selectWorldTarget(cloaked, ship.id)).toBe(cloaked);
    expect(selectWorldTarget(cloaked, station.id)).toBe(cloaked);
    const target = world.entities.find(actor => actor.kind === 'npc-ship' && actor.id !== ship.id)!;
    const quirk = parseWorldState({
      ...cloaked,
      entities: cloaked.entities.map(actor =>
        actor.id === target.id && actor.kind === 'npc-ship'
          ? { ...actor, navigation: { ...actor.navigation, targetEntityId: station.id } }
          : actor
      ),
    });
    expect(selectWorldTarget(quirk, target.id)).toBe(quirk);
  });
  it('JSON reload retains in-flight station torpedo, saved fallback and exact flight continuation', () => {
    const { store, world, fallback } = setup();
    const randomState = seedFor(
      [50, 100, 10, 20, 200, 13],
      draws => draws[0] !== 1 && draws[1] !== 1 && draws[5]! >= 5
    );
    const arranged = parseWorldState({
      ...world,
      entities: world.entities.map(actor => {
        if (actor.kind === 'player-ship')
          return { ...actor, location: { ...actor.location, position: fallback.location.position } };
        if (actor.id !== fallback.id || actor.kind !== 'station') return actor;
        return {
          ...actor,
          combat: {
            ...actor.combat!,
            randomState,
            navigation: { ...actor.combat!.navigation, targetEntityId: world.playerEntityId },
            state: { ...actor.combat!.state, alert: 'combat' },
          },
        };
      }),
    });
    const fired = phase(arranged, [fallback.id]);
    const savedStation = fired.entities.find(actor => actor.id === fallback.id)!;
    expect(
      savedStation.kind === 'station' && savedStation.combat!.state.fallbackPrimaryWeaponId
    ).toBeGreaterThanOrEqual(6);
    expect(fired.projectiles).toHaveLength(1);
    const restored = reload(store, fired);
    expect(fly(restored.getState().world!, 10)).toEqual(fly(fired, 10));
  });
});
