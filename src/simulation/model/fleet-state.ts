/** Persistent ownership, independent of disposable visit actor identity.
 * Allocator IDs never recycle, including after death or release. */
import { z } from 'zod';
import { EncounterNameSchema } from '../contracts/encounter-rules';
import { PositiveDefinitionIdSchema, RuntimeEntityIdSchema, SystemIdSchema } from './entity-components';

export const OwnedShipIdSchema = z.string().regex(/^owned-[1-9][0-9]*$/);
export type OwnedShipId = z.infer<typeof OwnedShipIdSchema>;
export const OwnedShipSchema = z
  .object({
    id: OwnedShipIdSchema,
    definitionId: PositiveDefinitionIdSchema,
    name: EncounterNameSchema,
    raceId: z.number().int().positive().nullable(),
    /** Null means stowed aboard the player; content validation gates this on orders. */
    systemId: SystemIdSchema.nullable(),
    missionId: z.string().min(1).nullable().optional(),
  })
  .strict()
  .readonly();
export const FleetStateSchema = z
  .object({
    nextOwnedShipSequence: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    ships: z.array(OwnedShipSchema).readonly(),
    deployments: z
      .array(
        z
          .object({
            ownedShipId: OwnedShipIdSchema,
            entityId: RuntimeEntityIdSchema,
            orderId: z.string().min(1).nullable().optional(),
            /** Present only when a live actor joined the fleet in this visit
             * (capture). Such an actor keeps the presentation it was created
             * with, e.g. its overview marker, until a later visit re-creates
             * it as an owned ship. Absent for purchased and re-entered ships. */
            captured: z.literal(true).optional(),
          })
          .strict()
          .readonly()
      )
      .readonly(),
  })
  .strict()
  .superRefine((fleet, context) => {
    const shipIds = fleet.ships.map(ship => ship.id);
    if (
      new Set(shipIds).size !== shipIds.length ||
      fleet.ships.some(
        ship =>
          !Number.isSafeInteger(Number(ship.id.slice(6))) || Number(ship.id.slice(6)) >= fleet.nextOwnedShipSequence
      )
    )
      context.addIssue({ code: 'custom', message: 'Owned IDs must be unique and below the allocator.' });
    if (
      new Set(fleet.deployments.map(link => link.ownedShipId)).size !== fleet.deployments.length ||
      new Set(fleet.deployments.map(link => link.entityId)).size !== fleet.deployments.length ||
      fleet.deployments.some(
        link =>
          !shipIds.includes(link.ownedShipId) ||
          fleet.ships.find(ship => ship.id === link.ownedShipId)?.systemId === null
      )
    )
      context.addIssue({ code: 'custom', message: 'Deployments must join unique roster ships and actors.' });
  })
  .readonly();
export type OwnedShip = z.infer<typeof OwnedShipSchema>;

/** Travel has discarded visit links. Null removes a row rather than stowing it. */
export function updateTravelFleetLocation(
  fleet: FleetState | undefined,
  shipId: OwnedShipId,
  systemId: number | null
): FleetState {
  const ship = fleet?.ships.find(row => row.id === shipId);
  if (!fleet || fleet.deployments.length || !ship || ship.systemId === null)
    throw Error('Fleet travel update requires an existing located ship without a visit link.');
  return FleetStateSchema.parse({
    ...fleet,
    ships: systemId === null
      ? fleet.ships.filter(row => row !== ship)
      : fleet.ships.map(row => row === ship ? { ...row, systemId } : row),
  });
}
export type FleetState = z.infer<typeof FleetStateSchema>;

/** Sole acquisition allocator, shared by purchase and capture. Links an existing
 * actor ID without changing that actor's condition, stream or birth provenance.
 * `captured` marks a link made from a live actor rather than a created one. */
export function appendFleetDeployment(
  fleet: FleetState,
  ship: Omit<OwnedShip, 'id'>,
  entityId: string,
  captured = false
): FleetState {
  const owned = { ...ship, id: `owned-${fleet.nextOwnedShipSequence}` };
  return FleetStateSchema.parse({
    nextOwnedShipSequence: fleet.nextOwnedShipSequence + 1,
    ships: [...fleet.ships, owned],
    deployments: [
      ...fleet.deployments,
      {
        ownedShipId: owned.id,
        entityId,
        ...(Object.hasOwn(ship, 'missionId') ? { orderId: null } : {}),
        ...(captured ? { captured: true } : {}),
      },
    ],
  });
}

/** Reconcile death before world parsing so no dangling deployment is published.
 * This pure projection also serves the outcome-free destruction compatibility host. */
export function fleetAfterDeaths(fleet: FleetState, entityIds: ReadonlySet<string>): FleetState {
  const removed = new Set(fleet.deployments.filter(link => entityIds.has(link.entityId)).map(link => link.ownedShipId));
  if (removed.size === 0) return fleet;
  return FleetStateSchema.parse({
    ...fleet,
    ships: fleet.ships.filter(ship => !removed.has(ship.id)),
    deployments: fleet.deployments.filter(link => !removed.has(link.ownedShipId)),
  });
}
