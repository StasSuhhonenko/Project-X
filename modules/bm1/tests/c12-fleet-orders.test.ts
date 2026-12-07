/** Source-value and draw-position probes. Integration tests exercise the same
 * BM1 policy through engine state/transaction owners, without UI geometry. */
import { describe, expect, it } from 'vitest';
import { createGameModule } from '@engine/content/game-module';
import { FleetOrderResolutionSchema } from '@engine/simulation/contracts/fleet-rules';
import type { NpcDecisionContext } from '@engine/simulation/contracts/npc-decision-rules';
import { createNpcCombatState } from '@engine/simulation/model/npc-state';
import { planNpcCombat } from '../features/combat/npc-combat-rules';
import { fleetOrders, inFleetStageRectangle } from '../features/fleet/fleet-order-rules';
import pack from '../public/game/module.json';
import { rules } from '../rules';
import { sourceStageToWorld } from '../world/source-geometry';

const game = createGameModule(pack, rules);
const point = { x: 0, y: 0 };
function brain(orderId: string | null, alert: 'peaceful' | 'combat' = 'combat'): NpcDecisionContext {
  return {
    self: {
      id: 'entity-3',
      definitionId: 7,
      kind: 'npc-ship',
      orderId,
      strengthPercent: 4,
      governmentId: 16,
      sizeClass: 1,
      maximumHull: 50,
      maximumShields: 50,
      weaponDefinitionIds: [null, null, null],
      name: 'Order probe',
      position: point,
      rotationDegrees: 0,
      speedPerFrame: 0,
      condition: { hull: 4, shields: 0 },
      engineDisabledFrames: 0,
      combat: { ...createNpcCombatState(), alert, scanCursor: 0 },
      targetEntityId: 'entity-4',
      targetOffset: point,
      hailEligible: false,
      randomState: 123,
    },
    player: {
      id: 'entity-1',
      selectedTargetEntityId: 'entity-5',
      position: point,
      cloaked: false,
      condition: { hull: 50, shields: 50 },
    },
    planetEntityId: 'entity-2',
    planetPosition: point,
    slots: [null, null],
    slotCount: 2,
    entryActorSlotCount: 1,
    localGovernmentId: 1,
    opposingGovernmentId: 2,
    localStanding: 0,
    cameraZoom: 1,
    getWeaponDefinition: id => game.catalog.getWeaponDefinition(id),
  };
}
const slot = (id: string, governmentId: number) => ({
  id,
  governmentId,
  kind: 'npc-ship' as const,
  position: point,
  targetEntityId: null,
  alert: 'peaceful' as const,
});

describe('C12 BM1 order meaning', () => {
  it.each(['bad:escort', 'keyboard:escort:extra', 'pointer:unknown', 'keyboard:launch'])(
    'rejects invalid live order command %s',
    commandId => {
      expect(() =>
        fleetOrders.resolveOrder({
          commandId,
          recipientEntityIds: [],
          playerEntityId: 'entity-1',
          planetEntityId: 'entity-2',
          selectedTargetEntityId: null,
        })
      ).toThrow();
    }
  );
  it.each([
    ['pointer:escort', '1', 'peaceful', 'entity-1'],
    ['pointer:attack', '4', 'combat', 'entity-9'],
    ['pointer:seek', '3', 'peaceful', 'entity-2'],
    ['pointer:gather', '2', 'peaceful', 'entity-2'],
    ['keyboard:escort', '1', 'peaceful', 'entity-1'],
    ['keyboard:attack', '4', 'combat', 'entity-9'],
    ['keyboard:seek', '4', 'combat', 'entity-9'],
    ['keyboard:gather', '2', 'peaceful', 'entity-2'],
  ])('%s writes exact source order/alert/target', (commandId, orderId, alert, targetEntityId) => {
    const result = fleetOrders.resolveOrder({
      commandId,
      recipientEntityIds: ['entity-3', 'entity-4'],
      playerEntityId: 'entity-1',
      planetEntityId: 'entity-2',
      selectedTargetEntityId: 'entity-9',
    });
    expect(FleetOrderResolutionSchema.parse(result)).toEqual({
      writes: ['entity-3', 'entity-4'].map(entityId => ({ entityId, orderId, alert, targetEntityId })),
      notice: null,
    });
    expect(
      fleetOrders.resolveOrder({
        commandId,
        recipientEntityIds: [],
        playerEntityId: 'entity-1',
        planetEntityId: 'entity-2',
        selectedTargetEntityId: null,
      }).writes
    ).toEqual([]);
  });
  it('declares only escort following and the two persisted mission IDs', () => {
    expect(fleetOrders.declaredOrders).toEqual([
      { id: '1', followsTravel: true },
      { id: '2', followsTravel: false },
      { id: '3', followsTravel: false },
      { id: '4', followsTravel: false },
    ]);
    expect(fleetOrders.declaredMissions).toEqual(['1', '2']);
  });
  it.each([
    [0, 10],
    [650, 10],
    [10, 0],
    [10, 500],
    [-1, 20],
    [20, 501],
  ])('recall excludes strict rectangle edge/outside %s,%s', (x, y) => {
    expect(
      fleetOrders.canRecall({
        playerVessel: game.catalog.getShipDefinition(4)!,
        craftVessel: game.catalog.getShipDefinition(7)!,
        playerPosition: point,
        craftPosition: sourceStageToWorld({ x, y }, point, 2),
        cameraZoom: 2,
      })
    ).toBe(false);
  });
  it('recall allows size equality/interior, refuses both size guards, and Nearby has its separate bottom', () => {
    const context = {
      playerVessel: game.catalog.getShipDefinition(4)!,
      craftVessel: game.catalog.getShipDefinition(7)!,
      playerPosition: point,
      craftPosition: sourceStageToWorld({ x: 649, y: 499 }, point, 2),
      cameraZoom: 2,
    };
    expect(fleetOrders.canRecall(context)).toBe(true);
    expect(fleetOrders.canRecall({ ...context, playerVessel: { ...context.playerVessel, sizeClass: 4 } })).toBe(false);
    expect(fleetOrders.canRecall({ ...context, craftVessel: { ...context.craftVessel, sizeClass: 2 } })).toBe(false);
    expect(inFleetStageRectangle({ x: 100, y: 400 }, 400)).toBe(false);
    expect(inFleetStageRectangle({ x: 100, y: 399 }, 400)).toBe(true);
  });
});

describe('C12 combat-lead order position', () => {
  it.each([0, 1, 2, 9])('attack random10=%s retargets only at one and draws exactly at the source position', value => {
    const bounds: number[] = [];
    const result = planNpcCombat(brain('4'), bound => {
      bounds.push(bound);
      return value;
    });
    // Below flight strength isolates the order branch, before navigation draws.
    expect(bounds).toEqual([10]);
    expect(result.targetEntityId).toBe(value === 1 ? 'entity-5' : 'entity-4');
  });
  it('draws before rejecting an owned selection, while other orders and non-owned actors consume no attack draw', () => {
    const context = { ...brain('4'), slots: [null, slot('entity-5', 16)] };
    const bounds: number[] = [];
    expect(
      planNpcCombat(context, bound => {
        bounds.push(bound);
        return 1;
      }).targetEntityId
    ).toBe('entity-4');
    expect(bounds).toEqual([10]);
    ['1', '2', '3', null].forEach(orderId =>
      planNpcCombat(brain(orderId), () => {
        throw Error('Unexpected draw');
      })
    );
    const nonOwned = brain('4');
    planNpcCombat({ ...nonOwned, self: { ...nonOwned.self, governmentId: 12 } }, () => {
      throw Error('Unexpected draw');
    });
  });
  it('attack null selection becomes planet/peaceful before player handling', () => {
    const context = brain('4');
    const result = planNpcCombat({ ...context, player: { ...context.player, selectedTargetEntityId: null } }, () => 1);
    expect(result).toMatchObject({ targetEntityId: 'entity-2', combat: { alert: 'peaceful' }, notice: null });
  });
  it.each(['entity-2', 'entity-5'])('attack accepts planet or non-owned actor selection %s', selectedTargetEntityId => {
    const context = brain('4');
    expect(
      planNpcCombat({ ...context, player: { ...context.player, selectedTargetEntityId } }, () => 1).targetEntityId
    ).toBe(selectedTargetEntityId);
  });
  it.each([-1, 0, 50, 51])(
    'seek uses standing %s, last match, excludes allocation cursor, draws nothing',
    localStanding => {
      const context = brain('3');
      const result = planNpcCombat(
        {
          ...context,
          localStanding,
          slotCount: 5,
          self: { ...context.self, targetEntityId: context.planetEntityId },
          slots: [null, slot('entity-6', 15), slot('entity-7', 1), slot('entity-8', 2), null, slot('entity-9', 15)],
        },
        () => {
          throw Error('Seek draws nothing below flight gate');
        }
      );
      expect(result.targetEntityId).toBe(localStanding < 0 ? 'entity-7' : localStanding > 50 ? 'entity-8' : 'entity-6');
    }
  );
  it('seeks only for null/player/planet targets and the peaceful lead never consumes an order', () => {
    const context = brain('3');
    expect(planNpcCombat({ ...context, slots: [null, slot('entity-5', 15)] }, () => 0).targetEntityId).toBe('entity-4');
    const bounds: number[] = [];
    expect(
      planNpcCombat(brain('4', 'peaceful'), bound => {
        bounds.push(bound);
        return 0;
      }).targetEntityId
    ).toBe('entity-4');
    expect(bounds).toEqual([5000, 50]);
  });
});
