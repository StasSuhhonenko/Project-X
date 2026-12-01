import { z } from 'zod';
import type { CalendarDate, UnsequencedNotice } from '../../simulation/model/entity-components';
import type { PlayerSpatialView } from '../../ui/player-spatial-view';

export const TravelPresentationOptionsSchema = z
  .object({
    /** Minimum visible departure time. Asset loading may take longer. */
    departureDurationMs: z.number().finite().nonnegative().max(60_000),
    /** Authored actor overlay replaces only the normal player, retaining the world. */
    hidePlayerDuringDeparture: z.boolean().optional(),
  })
  .strict()
  .readonly();
export type TravelPresentationOptions = z.infer<typeof TravelPresentationOptionsSchema>;

/** The host supplies these journey facts across system remounts. */
export interface TravelPresentationView {
  readonly operationId: number;
  /** Monotonic start time in milliseconds, shared across world views. */
  readonly departureStartedAtMs: number;
  readonly originSystemId: number;
  readonly destinationSystemId: number;
  readonly playerDefinitionId: number;
  readonly originSpatial: PlayerSpatialView | null;
  readonly durationDays: number;
  readonly advanceDays: number;
  readonly fuelResourceId: string;
  readonly fuelUnits: number;
  readonly arrivalDate: CalendarDate;
  readonly completionNotices?: readonly UnsequencedNotice[];
}
