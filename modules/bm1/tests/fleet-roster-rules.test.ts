/** Fleet roster rules: price/staffing boundaries, deterministic draws and the
 * government-16 player-target warning. Engine atomicity is tested separately. */
import { describe, expect, it } from 'vitest';
import { ShipDefinitionSchema } from '@engine/content/schemas/game-content';
import { SystemDefinitionSchema } from '@engine/content/schemas/game-module';
import {
  FleetAcquisitionDecisionSchema,
  FleetShipCreationSchema,
  type FleetAcquisitionContext,
} from '@engine/simulation/contracts/fleet-rules';
import type { NpcDecisionContext } from '@engine/simulation/contracts/npc-decision-rules';
import { createNpcCombatState } from '@engine/simulation/model/npc-state';
import pack from '../public/game/module.json';
import { planNpcCombat } from '../features/combat/npc-combat-rules';
import { selectRawShipName, selectShipName } from '../features/population/createship';
import { fleet } from '../features/fleet/fleet-rules';

const vessel = ShipDefinitionSchema.parse(pack.content.entityDefinitions.find(ship => ship.id === 7));
const system = SystemDefinitionSchema.parse(pack.systems.find(entry => entry.id === 1));
const fundsText = 'You do not have enough latinum to buy this ship.';
const staffingText = 'You do not have a sufficient population in your empire to staff another ship.';
function acquisition(overrides: Partial<FleetAcquisitionContext> = {}): FleetAcquisitionContext {
  return {
    sourceKind: 'planet',
    vessel,
    system,
    localGovernmentId: 1,
    marketAdjustment: null,
    resources: { latinum: 100000, deuranium: 100000 },
    ownedShipCount: 0,
    empire: [],
    ...overrides,
  };
}
const placement = { vessel, system, randomState: 123, playerPosition: { x: 1000, y: -500 }, cameraZoom: 2 };

describe('BM1 fleet roster rules', () => {
  it.each(['planet', 'station'] as const)('quotes full ordinary B+A and empire B/4 for %s', sourceKind => {
    [null, 75, -50].forEach(marketAdjustment => {
      const ordinary = fleet.evaluateAcquisition(acquisition({ sourceKind, marketAdjustment }));
      expect(ordinary).toEqual({
        price: { resourceId: 'latinum', amount: vessel.basePrice + (marketAdjustment ?? 0) },
        refusal: null,
      });
      expect(FleetAcquisitionDecisionSchema.parse(ordinary)).toEqual(ordinary);
      expect(fleet.evaluateAcquisition(acquisition({ sourceKind, marketAdjustment, localGovernmentId: 16 }))).toEqual({
        price: { resourceId: 'deuranium', amount: vessel.basePrice / 4 },
        refusal: null,
      });
    });
    expect(fleet.ownedGovernmentId).toBe(16);
  });

  it.each([1, 16])(
    'accepts equal funds, refuses below, and checks funds before staffing (government %s)',
    localGovernmentId => {
      const empire = localGovernmentId === 16;
      const resourceId = empire ? 'deuranium' : 'latinum';
      const amount = empire ? vessel.basePrice / 4 : vessel.basePrice + 25;
      const input = acquisition({ localGovernmentId, marketAdjustment: 25, resources: { [resourceId]: amount } });
      expect(fleet.evaluateAcquisition(input).refusal).toBeNull();
      expect(fleet.evaluateAcquisition({ ...input, resources: { [resourceId]: amount - 0.01 } }).refusal).toBe(
        fundsText
      );
      expect(fleet.evaluateAcquisition({ ...input, resources: {}, ownedShipCount: 100 }).refusal).toBe(fundsText);
      expect(fleet.evaluateAcquisition({ ...input, ownedShipCount: 100 }).refusal).toBe(staffingText);
    }
  );

  it('includes the captain in the staffing edge and sums only empire systems 1..51', () => {
    expect(fleet.evaluateAcquisition(acquisition({ ownedShipCount: 9 })).refusal).toBeNull();
    expect(fleet.evaluateAcquisition(acquisition({ ownedShipCount: 10 })).refusal).toBe(staffingText);
    const empire = [
      { systemId: 1, governmentId: 16, populationBillions: 0.25 },
      { systemId: 51, governmentId: 16, populationBillions: 0.75 },
      { systemId: 2, governmentId: 1, populationBillions: 100 },
      { systemId: 52, governmentId: 16, populationBillions: 100 },
    ];
    expect(fleet.evaluateAcquisition(acquisition({ empire, ownedShipCount: 19 })).refusal).toBeNull();
    expect(fleet.evaluateAcquisition(acquisition({ empire, ownedShipCount: 20 })).refusal).toBe(staffingText);
  });

  it('draws the raw name first, then x-left/right and y-left/right from seed 123', () => {
    // Pinned draws: random219=62; random200=87,7,44,71. Stage=(378,168).
    const result = fleet.createOwnedShip(placement);
    expect(result.name).toBe('Fitzgerald');
    expect(result.raceId).toBeNull();
    expect(result.position.x).toBeCloseTo(1159.4, 10);
    expect(result.position.y).toBeCloseTo(-554.5, 10);
    expect(result.rotationDegrees).toBe(0);
    expect(result.randomState).toBe(1543727538);
    expect(FleetShipCreationSchema.parse(result)).toEqual(result);
  });

  it('revisits with four position draws and no name draw', () => {
    // Pinned random200=56,87,7,44. Stage=(267,158).
    const result = fleet.placeOwnedShip({ ...placement, name: 'Existing name' });
    expect(result.position.x).toBeCloseTo(937.4, 10);
    expect(result.position.y).toBeCloseTo(-574.5, 10);
    expect(result.randomState).toBe(948671967);
    expect(result.rotationDegrees).toBe(0);
  });

  it('keeps ordinary race prefixes around the same authoritative raw draw', () => {
    expect(
      selectRawShipName(bound => {
        expect(bound).toBe(219);
        return 62;
      })
    ).toBe('Fitzgerald');
    expect(selectShipName(2, () => 62)).toBe('ISS Fitzgerald');
  });

  it('releases for full base latinum and independent government 12', () => {
    expect(fleet.quoteRelease({ vessel, system, resources: {} })).toEqual({
      resourceId: 'latinum',
      credit: vessel.basePrice,
      releasedGovernmentId: 12,
    });
  });
});

function brain(peaceful = false, cloaked = false, governmentId = 16): NpcDecisionContext {
  const origin = { x: 0, y: 0 };
  return {
    self: {
      orderId: null,
      id: 'entity-3',
      definitionId: 7,
      kind: 'npc-ship',
      strengthPercent: 100,
      governmentId,
      sizeClass: 2,
      maximumHull: 50,
      maximumShields: 50,
      weaponDefinitionIds: [null, null, null],
      name: 'Owned probe',
      position: origin,
      rotationDegrees: 0,
      speedPerFrame: 0,
      condition: { hull: 50, shields: 50 },
      engineDisabledFrames: 0,
      combat: {
        ...createNpcCombatState(),
        alert: peaceful ? 'peaceful' : 'combat',
        primaryWeaponTimer: 'inert',
        secondaryWeaponTimer: 'inert',
      },
      targetEntityId: 'entity-1',
      targetOffset: origin,
      hailEligible: false,
      randomState: 123,
    },
    player: {
      selectedTargetEntityId: null,
      id: 'entity-1',
      position: origin,
      cloaked,
      condition: { hull: 50, shields: 50 },
    },
    planetEntityId: 'entity-2',
    planetPosition: { x: 10000, y: 10000 },
    slots: [null],
    slotCount: 1,
    entryActorSlotCount: 1,
    localGovernmentId: 1,
    opposingGovernmentId: 2,
    localStanding: 0,
    cameraZoom: 1,
    getWeaponDefinition: () => undefined,
  };
}

describe('Player government fleet stations', () => {
  it.each([false, true])('warns and restores peaceful alert, including player cloak=%s', cloaked => {
    const result = planNpcCombat(brain(false, cloaked), () => 0);
    expect(result.notice).toEqual({ code: 'fleet-player-warning', message: 'Captain, what are you doing?!?!?' });
    expect(result.combat.alert).toBe('peaceful');
    expect(result.targetEntityId).toBe(cloaked ? 'entity-2' : 'entity-1');
  });
  it('does not warn for ordinary hostile ships', () => {
    const result = planNpcCombat(brain(false, false, 12), () => 0);
    expect(result.notice).toBeNull();
    expect(result.combat.alert).toBe('combat');
  });
  it('keeps a peaceful owned ship locally targeting the player with ordinary wandering', () => {
    const script = [
      [5000, 1],
      [50, 1],
      [500, 100],
      [500, 20],
      [500, 30],
      [500, 40],
    ];
    const result = planNpcCombat(brain(true), bound => {
      const next = script.shift()!;
      expect(bound).toBe(next[0]);
      return next[1]!;
    });
    expect(script).toEqual([]);
    expect(result.departure).toBeNull();
    expect(result.targetEntityId).toBe('entity-1');
    expect(result.targetOffset).toEqual({ x: 80, y: -10 });
    expect(result.notice).toBeNull();
    expect(result.combat.alert).toBe('peaceful');
  });
});
