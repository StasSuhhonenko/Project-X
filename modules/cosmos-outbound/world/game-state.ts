import { z } from 'zod';
import { HeadingSchema, PositionSchema, RAIL_STATION_COUNT, type GameContent } from './content-schema';
import { currentSystem, stationById } from './content-view';
import type { Position } from './geometry';

const elapsedSeconds = z.number().finite().nonnegative();
const railFields = { railId: z.string().min(1), direction: z.union([z.literal(1), z.literal(-1)]) };
export const GameStateSchema = z
  .object({
    systemId: z.string().min(1),
    ship: z
      .object({
        position: PositionSchema,
        heading: HeadingSchema,
        speed: z.number().finite().nonnegative(),
        throttle: z.number().min(0).max(1),
      })
      .strict()
      .readonly(),
    travel: z.discriminatedUnion('mode', [
      z
        .object({ mode: z.literal('docked'), stationId: z.string().min(1) })
        .strict()
        .readonly(),
      z
        .object({ mode: z.literal('manoeuvre') })
        .strict()
        .readonly(),
      z
        .object({ mode: z.literal('cruise') })
        .strict()
        .readonly(),
      z
        .object({
          mode: z.literal('rail-approach'),
          ...railFields,
          stationIndex: z
            .number()
            .int()
            .min(0)
            .max(RAIL_STATION_COUNT - 1),
          elapsedSeconds,
          originPosition: PositionSchema,
          originHeading: HeadingSchema,
        })
        .strict()
        .readonly(),
      z
        .object({ mode: z.literal('rail'), ...railFields })
        .strict()
        .readonly(),
      z
        .object({ mode: z.literal('port-transit'), portId: z.string().min(1), elapsedSeconds })
        .strict()
        .readonly(),
    ]),
    credits: z.number().int().nonnegative().safe(),
    cargo: z.number().int().nonnegative().safe(),
    gameTimeSeconds: z.number().finite(),
  })
  .strict()
  .readonly();
export type GameState = z.infer<typeof GameStateSchema>;
export type CommandResult = Readonly<{ ok: true; state: GameState }> | Readonly<{ ok: false; message: string }>;

/** Docking exits and port arrivals share the same stopped-ship contract. */
export function atExit(state: GameState, exit: Readonly<{ position: Position; heading: number }>): GameState {
  return {
    ...state,
    ship: { position: { ...exit.position }, heading: exit.heading, speed: 0, throttle: 0 },
    travel: { mode: 'manoeuvre' },
  };
}

export function createNewGame(content: GameContent): GameState {
  const station = stationById(currentSystem(content.start, content), content.start.stationId)!;
  return {
    systemId: content.start.systemId,
    ship: { position: { ...station.position }, heading: station.exit.heading, speed: 0, throttle: 0 },
    travel: { mode: 'docked', stationId: station.id },
    credits: content.start.credits,
    cargo: 0,
    gameTimeSeconds: Date.parse(content.start.date) / 1000,
  };
}
