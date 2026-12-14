/** Probe original NPC combat scripts. Every draw is checked as it occurs, including
 * draws whose effects a later source assignment overwrites. */
import { describe, expect, it } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import type { NpcDecisionContext } from '@engine/simulation/contracts/npc-decision-rules';
import { quoteFleetAcquisition } from '@engine/simulation/features/fleet';
import { authenticateVesselOffer } from '@engine/simulation/features/vessel-offer';
import { createNpcCombatState } from '@engine/simulation/model/npc-state';
import { parseWorldState } from '@engine/simulation/model/world-state';
import { planNpcCombat } from '../features/combat/npc-combat-rules';
import { selectRosterShip } from '../features/population/createship';
import rosters from '../features/population/encounter-data.json';
import pack from '../public/game/module.json';
import { rules } from '../rules';

const game = createGameModule(pack, rules);
const origin = { x: 0, y: 0 };
function context(kind: 'station' | 'npc-ship' = 'station', peaceful = false): NpcDecisionContext {
  return {
    self: {
      orderId: null,
      id: 'entity-3',
      definitionId: kind === 'station' ? 75 : 33,
      kind,
      strengthPercent: 100,
      governmentId: 1,
      sizeClass: 4,
      maximumHull: 400,
      maximumShields: 600,
      condition: { hull: 400, shields: 600 },
      weaponDefinitionIds: [null, null, null],
      name: 'Probe',
      position: origin,
      rotationDegrees: 37,
      speedPerFrame: kind === 'station' ? 0 : 7,
      engineDisabledFrames: 0,
      combat: { ...createNpcCombatState(), alert: peaceful ? 'peaceful' : 'combat' },
      targetEntityId: 'entity-1',
      targetOffset: { x: 12345, y: -12345 },
      hailEligible: false,
      randomState: 123,
    },
    player: {
      selectedTargetEntityId: null,
      id: 'entity-1',
      position: { x: 100, y: 100 },
      cloaked: false,
      condition: { hull: 50, shields: 50 },
    },
    planetEntityId: 'entity-2',
    planetPosition: { x: 10000, y: 10000 },
    slots: [null, null, null],
    slotCount: 3,
    entryActorSlotCount: 2,
    localGovernmentId: 1,
    opposingGovernmentId: 2,
    localStanding: 0,
    cameraZoom: 2,
    getWeaponDefinition: id => game.catalog.getWeaponDefinition(id),
  };
}
/** A missing, extra or reordered random call fails immediately. */
function run(ctx: NpcDecisionContext, script: readonly (readonly [number, number])[]) {
  let cursor = 0;
  const result = planNpcCombat(ctx, bound => {
    const step = script[cursor++];
    expect(step, `unexpected random(${bound}) at ${cursor}`).toBeDefined();
    expect(bound).toBe(step![0]);
    expect(step![1]).toBeGreaterThanOrEqual(0);
    expect(step![1]).toBeLessThan(bound);
    return step![1];
  });
  expect(cursor).toBe(script.length);
  return result;
}
const combatDraws = [
  [50, 0],
  [100, 0],
  [10, 0],
  [20, 0],
] as const;

describe('NPC station and ship weapons', () => {
  it('draws fallback once after departure, saves it and retains scatter before station aim overwrite', () => {
    const ctx = context();
    const first = run(ctx, [...combatDraws, [200, 1], [13, 5], [20, 19], [20, 2]]);
    expect(first.departure).toBeNull();
    expect(first.combat.fallbackPrimaryWeaponId).toBe(6);
    expect(first.combat.primaryWeaponTimer).toBe(game.catalog.getWeaponDefinition(6)!.cooldownFrames * 2);
    expect(first.projectileShots).toEqual([
      { weaponDefinitionId: 6, targetEntityId: ctx.player.id, rotationDegrees: 135, launchSpeedPerFrame: 0 },
    ]);
    expect(first.targetOffset).toEqual({ x: 4, y: 0 }); // secondary follows torpedo zeroing
    const next = run({ ...ctx, self: { ...ctx.self, combat: { ...first.combat, primaryWeaponTimer: 0 } } }, [
      ...combatDraws,
      [200, 0],
      [20, 2],
      [20, 19],
    ]);
    expect(next.combat.fallbackPrimaryWeaponId).toBe(6);
    expect(next.projectileShots).toEqual(first.projectileShots);
    expect(next.targetOffset).toEqual(origin); // inert secondary no longer writes x
  });
  it('ship primary uses own heading plus ordered scatter and its launch speed', () => {
    const ctx = context('npc-ship');
    const result = run({ ...ctx, self: { ...ctx.self, weaponDefinitionIds: [6] } }, [
      ...combatDraws,
      [200, 0],
      [20, 19],
      [20, 2],
    ]);
    expect(result.projectileShots[0]).toMatchObject({ rotationDegrees: 54, launchSpeedPerFrame: 7 });
  });
  it.each([1999.99, 2000, 2000.01])('secondary installs before strict zoom2 range at %s', distance => {
    ['x', 'y'].forEach(axis => {
      const ctx = context();
      const result = run(
        {
          ...ctx,
          player: { ...ctx.player, position: { ...origin, [axis]: distance } },
          self: {
            ...ctx.self,
            weaponDefinitionIds: [1, 12],
            combat: { ...ctx.self.combat, primaryWeaponTimer: 'inert' },
          },
        },
        combatDraws
      );
      expect(result.combat.secondaryWeaponTimer).toBe(game.catalog.getWeaponDefinition(12)!.cooldownFrames * 2);
      expect(result.targetOffset).toEqual({ x: 4, y: -12345 });
      expect(result.projectileShots).toHaveLength(distance < 2000 ? 1 : 0);
      if (distance < 2000)
        expect(result.projectileShots[0]).toMatchObject({ rotationDegrees: axis === 'x' ? 90 : 180 });
    });
  });
  it('w0 installs inert out of range and never becomes ready or rewrites x', () => {
    const ctx = context();
    const input = { ...ctx, player: { ...ctx.player, position: { x: 3000, y: 3000 } } };
    const first = run(input, combatDraws);
    expect(first.combat.secondaryWeaponTimer).toBe('inert');
    expect(first.targetOffset.x).toBe(4);
    const next = run({ ...input, self: { ...ctx.self, combat: first.combat, targetOffset: origin } }, combatDraws);
    expect(next.combat.secondaryWeaponTimer).toBe('inert');
    expect(next.targetOffset).toEqual(origin);
  });
  it.each([299.99, 300])('primary strict zoom2 edge at %s; size6 timer multiplier is five', distance => {
    ['x', 'y'].forEach(axis => {
      const ctx = context();
      const result = run(
        {
          ...ctx,
          player: { ...ctx.player, position: { ...origin, [axis]: distance } },
          self: { ...ctx.self, sizeClass: 6, weaponDefinitionIds: [1] },
        },
        distance < 300 ? [...combatDraws, [200, 0]] : combatDraws
      );
      expect(result.beamShots).toHaveLength(distance < 300 ? 1 : 0);
      expect(result.combat.primaryWeaponTimer).toBe(distance < 300 ? 40 : null);
      expect(result.targetOffset.x).toBe(1); // secondary's unconditional size write
    });
  });
  it('station null target becomes planet without resetting incoming alert; station cannot arm hail', () => {
    const ctx = context('station', true);
    const result = run({ ...ctx, self: { ...ctx.self, targetEntityId: null, hailEligible: true } }, [
      [5000, 0],
      [50, 0],
    ]);
    expect(result.targetEntityId).toBe(ctx.planetEntityId);
    expect(result.combat.alert).toBe('peaceful');
    expect(result.combat.hail).toBe('none');
  });
  it('station scalar strength controls inclusive five-percent gate', () => {
    const ctx = context();
    run({ ...ctx, self: { ...ctx.self, strengthPercent: 4.99 } }, []);
    const enabled = run({ ...ctx, self: { ...ctx.self, strengthPercent: 5, condition: { hull: 0, shields: 0 } } }, [
      ...combatDraws,
      [200, 0],
      [13, 0],
    ]);
    expect(enabled.beamShots).toHaveLength(1);
  });
  it('rescue and reminders write station recipients', () => {
    const ctx = context('npc-ship');
    const station = {
      id: 'entity-4',
      kind: 'station' as const,
      governmentId: 1,
      position: origin,
      targetEntityId: ctx.planetEntityId,
      alert: 'peaceful' as const,
    };
    const rescue = run({ ...ctx, slots: [station, null, null], self: { ...ctx.self, engineDisabledFrames: 1 } }, []);
    expect(rescue.actorWrites).toEqual([{ actorId: station.id, targetEntityId: ctx.player.id, alert: 'combat' }]);
    const reminder = run(
      {
        ...ctx,
        slots: [null, station],
        self: {
          ...ctx.self,
          targetEntityId: station.id,
          weaponDefinitionIds: [1],
          combat: { ...ctx.self.combat, primaryWeaponTimer: 'inert' },
        },
      },
      [
        [50, 0],
        [100, 0],
        [10, 1],
        [20, 0],
      ]
    );
    expect(reminder.actorWrites).toEqual([{ actorId: station.id, targetEntityId: ctx.self.id, alert: 'combat' }]);
  });
  it('weapon26 keeps timer/scatter/strafe without emission; ship53 is unreachable through createship', () => {
    const ctx = context('npc-ship');
    const ship = game.catalog.getShipDefinition(53)!;
    expect(ship.startingWeaponIds).toEqual([26, 12, 22]);
    expect(
      pack.content.entityDefinitions.filter(entity => entity.startingWeaponIds[0] === 26).map(entity => entity.id)
    ).toEqual([53]);
    const result = run({ ...ctx, self: { ...ctx.self, definitionId: 53, weaponDefinitionIds: [26] } }, [
      ...combatDraws,
      [200, 0],
      [20, 19],
      [20, 2],
    ]);
    expect(result.projectileShots).toEqual([]);
    expect(result.combat.primaryWeaponTimer).toBe(game.catalog.getWeaponDefinition(26)!.cooldownFrames * 2);
    expect(result.combat.strafing).toBe(true);
    // Page-1-25841:397–437: direct trader/pirate picks are <=15; empty
    // roster fallback :597–623 is <=23. Reused previous types originate here.
    rosters.shipDefaults.forEach(row => {
      expect(row.roster).not.toContain(53);
      Array.from({ length: Math.max(1, row.roster.length) }, (_, index) => index).forEach(index => {
        expect(selectRosterShip(row.governmentIndex, bound => (bound === 23 ? 22 : index)).definitionId).not.toBe(53);
      });
    });
    // No shipped start authors an extra NPC (the slice Runabout was removed).
    expect(pack.starts.some(start => 'npcSpawn' in start)).toBe(false);
    const sellers = game.definition.systems.flatMap(system =>
      system.stations
        .filter(station => station.shipOffers?.includes(53))
        .map(station => ({ systemId: system.id, stationId: station.id }))
    );
    expect(sellers).toEqual([{ systemId: 30, stationId: 'ordinary-30-164' }]);
    expect(game.definition.systems.some(system => system.planet.offeredEntityDefinitionIds.includes(53))).toBe(false);
    expect(
      game.definition.combatGeometry.entities.some(entity => entity.entityDefinitionId === 53),
      'NPC weapon 26 becomes reachable through fleet purchase when hull 53 gains combat geometry; resolve its undefined-frame torpedo behaviour first.'
    ).toBe(false);
  });
  it('blocks the authored Reman Starbase fleet offer at the missing hull geometry boundary', () => {
    const content = structuredClone(pack);
    content.starts.find(start => start.id === 'earth-officer')!.player.systemId = 30;
    const remus = createGameModule(content, rules);
    const store = createAppStore(remus);
    store.getState().startGame('earth-officer');
    const original = store.getState().world!;
    const station = original.entities.find(
      entity => entity.kind === 'station' && entity.stationId === 'ordinary-30-164'
    )!;
    const world = parseWorldState({ ...original, selectedTargetEntityId: station.id });
    expect(authenticateVesselOffer(world, remus, 53, station.id)).toBeNull();
    expect(quoteFleetAcquisition(world, remus, 53, station.id)).toBeNull();
  });
});

describe('NPC departure and cloak order', () => {
  it.each(['station', 'npc-ship'] as const)('peaceful departure draw precedes offsets and lead completes: %s', kind => {
    [1, 16].forEach(governmentId => {
      const ctx = context(kind, true);
      const result = run({ ...ctx, self: { ...ctx.self, governmentId, weaponDefinitionIds: [1] } }, [
        [5000, 1],
        [50, 1],
        [500, 400],
        [500, 100],
        [500, 300],
        [500, 50],
      ]);
      expect(result.departure?.message ?? null).toBe(
        kind === 'npc-ship' && governmentId !== 16 ? 'Sensors indicate a ship has left this system...' : null
      );
      expect(result.targetOffset).toEqual({ x: 150, y: 125 });
      expect(result.combat.scanCursor).toBe(1);
    });
  });
  it.each(['station', 'npc-ship'] as const)('combat departure needs ship, non16 and absent field11: %s', kind => {
    [1, 16].forEach(governmentId =>
      [null, 1].forEach(primary => {
        const ctx = context(kind);
        const result = run({ ...ctx, self: { ...ctx.self, governmentId, weaponDefinitionIds: [primary] } }, [
          ...combatDraws,
          [200, 1],
          ...(kind === 'station' && primary === null ? [[13, 0] as const] : []),
        ]);
        expect(result.departure !== null).toBe(kind === 'npc-ship' && governmentId !== 16 && primary === null);
        expect(result.combat.secondaryWeaponTimer).toBe('inert'); // no early return
      })
    );
  });
  it('cloak draws follow all peaceful offset operands; second cloak draw wins', () => {
    const ctx = context('npc-ship', true);
    const result = run({ ...ctx, self: { ...ctx.self, weaponDefinitionIds: [1, 12, 22] } }, [
      [5000, 0],
      [50, 1],
      [500, 400],
      [500, 100],
      [500, 300],
      [500, 50],
      [100, 1],
      [5000, 1],
    ]);
    expect(result.combat).toMatchObject({ cloaked: false, opacity: 100 });
  });
  it.each([
    [1, 5, 0],
    [1, 0, 0],
    [16, 30, 25],
    [16, 25, 25],
  ])('cloaked fade government%s alpha%s -> %s', (governmentId, opacity, expected) => {
    const ctx = context('station', true);
    const result = run(
      {
        ...ctx,
        self: {
          ...ctx.self,
          governmentId,
          weaponDefinitionIds: [null, null, 22],
          combat: { ...ctx.self.combat, opacity },
        },
      },
      [
        [5000, 0],
        [50, 0],
        [100, 1],
        [5000, 0],
      ]
    );
    expect(result.combat).toMatchObject({ cloaked: true, opacity: expected });
  });
  it.each([95, 100])('peaceful uncloaked fade caps at100 from%s, without cloak equipment draws', opacity => {
    const ctx = context('npc-ship', true);
    expect(
      run({ ...ctx, self: { ...ctx.self, combat: { ...ctx.self.combat, opacity } } }, [
        [5000, 0],
        [50, 0],
      ]).combat.opacity
    ).toBe(100);
  });
  it.each([0, 95, 100])('combat decloak occurs before disabled gate; literal alpha<100 from%s', opacity => {
    const ctx = context();
    const result = run(
      {
        ...ctx,
        self: { ...ctx.self, engineDisabledFrames: 1, combat: { ...ctx.self.combat, cloaked: true, opacity } },
      },
      []
    );
    expect(result.combat).toMatchObject({ cloaked: opacity === 100, opacity: Math.min(100, opacity + 5) });
  });
});
