/** This module interprets BM1 order and mission numbers. The engine validates
 * ownership and references and publishes the resulting writes together. */
import { z } from 'zod';
import type { FleetOrderRules } from '@engine/simulation/contracts/fleet-rules';
import { devFreeze } from '@engine/simulation/dev-checks';
import { worldToSourceStage } from '../../world/source-geometry';

export const FleetCommandSchema = z.enum([
  'escort',
  'attack',
  'seek',
  'gather',
  'launch',
  'recall',
  'explore',
  'trade',
]);
export type FleetCommand = z.infer<typeof FleetCommandSchema>;
export const fleetKeyboardCommands = devFreeze([...FleetCommandSchema.options]);

/** Trade writes mission 1 (Symbol-3-91200.as:1–4). Key 8 writes the same roster field
 * (Symbol-2-6202.as:281–302). */
export const FLEET_TRADE_MISSION_ID = '1' as const;
/** Patrol writes mission 2 (Symbol-3-91522.as:1–4). Key 7 calls it Explore and writes
 * the same roster field (Symbol-2-6202.as:260–280). */
export const FLEET_PATROL_MISSION_ID = '2' as const;

/** Keyboard 3 deliberately writes attack; keyboard 4 deliberately says seek. */
export const fleetKeyboardNotices: Readonly<Record<FleetCommand, string>> = devFreeze({
  escort: 'Fleet ordered to follow you under green alert...',
  attack: 'Fleet ordered to attack your selected target...',
  seek: 'Fleet ordered to Seek and Destroy enemy targets...',
  gather: 'Fleet ordered to Seek and Destroy enemy targets...',
  launch: 'Launching all auxiliary craft...',
  recall: 'All nearby auxiliary craft loaded into shuttlebay...',
  explore: 'All ships in this system ordered to explore the galaxy...',
  trade: 'All ships in this system ordered to conduct trade missions...',
});
export const fleetPointerNotices = devFreeze({
  confirmed: 'Orders confirmed...',
  launch: 'Auxiliary craft deployed...',
  recall: 'Auxiliary craft loaded and secured...',
  tooSmall: 'This ship is too small to carry auxiliary craft...',
});
/** Strict stage pixels, not radial range or viewport-scaled browser pixels. */
export function inFleetStageRectangle(position: Readonly<{ x: number; y: number }>, bottom: number): boolean {
  return position.x > 0 && position.x < 650 && position.y > 0 && position.y < bottom;
}

export const fleetOrders: FleetOrderRules = devFreeze<FleetOrderRules>({
  declaredOrders: devFreeze(['1', '2', '3', '4'].map(id => devFreeze({ id, followsTravel: id === '1' }))),
  declaredMissions: devFreeze([FLEET_TRADE_MISSION_ID, FLEET_PATROL_MISSION_ID]),
  resolveOrder(context) {
    const [origin, input, ...extra] = context.commandId.split(':');
    if (extra.length > 0) throw new Error('Malformed fleet command.');
    if (origin !== 'keyboard' && origin !== 'pointer') throw new Error('Unknown fleet command origin.');
    const command = FleetCommandSchema.parse(input);
    if (!['escort', 'attack', 'seek', 'gather'].includes(command)) throw new Error('Expected a live fleet order.');
    const attack = command === 'attack' || (origin === 'keyboard' && command === 'seek');
    const orderId = attack ? '4' : command === 'escort' ? '1' : command === 'seek' ? '3' : '2';
    const targetEntityId = attack
      ? context.selectedTargetEntityId
      : command === 'escort'
        ? context.playerEntityId
        : context.planetEntityId;
    return {
      writes: context.recipientEntityIds.map(entityId => ({
        entityId,
        orderId,
        alert: attack ? ('combat' as const) : ('peaceful' as const),
        targetEntityId,
      })),
      // Keyboard scan feedback depends on live slots, including hostile slots,
      // which are intentionally outside this focused policy context. The UI
      // supplies it explicitly; pointer feedback belongs only to panel infotext.
      notice: null,
    };
  },
  canRecall(context) {
    if (context.playerVessel.sizeClass < 5 || context.craftVessel.sizeClass > 1) return false;
    return inFleetStageRectangle(
      worldToSourceStage(context.craftPosition, context.playerPosition, context.cameraZoom),
      500
    );
  },
});
