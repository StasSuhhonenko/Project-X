import { z } from 'zod';

export const MODULE_ID = 'cosmos-outbound';
export const RAIL_STATION_COUNT = 6;
export const PositionSchema = z.object({ x: z.number().finite(), y: z.number().finite() }).strict().readonly();
export const HeadingSchema = z.number().min(0).lt(360);
const id = z.string().min(1);
const positive = z.number().finite().positive();
const whole = z.number().int().nonnegative().safe();
const exit = z.object({ position: PositionSchema, heading: HeadingSchema }).strict().readonly();
const body = z.object({ name: id, position: PositionSchema, radius: positive }).strict().readonly();
const scale = z.object({ speedScale: positive, clockRate: positive }).strict().readonly();
const station = z
  .object({
    id,
    name: id,
    position: PositionSchema,
    dockingRadius: positive,
    exit,
    // Prices are credits per ton: buy is paid by the player; sell is received.
    buyPrice: whole,
    sellPrice: whole,
  })
  .strict()
  .readonly();
const rail = z
  .object({
    id,
    name: id,
    start: PositionSchema,
    end: PositionSchema,
    stationIds: z.array(id).length(RAIL_STATION_COUNT).readonly(),
  })
  .strict()
  .readonly();
const port = z
  .object({
    id,
    name: id,
    position: PositionSchema,
    pairedPortId: id,
    interactionRadius: positive,
    exit,
  })
  .strict()
  .readonly();

/** Content uses contracted metres, seconds, degrees and whole credits/tons. */
export const GameContentSchema = z
  .object({
    id: z.literal(MODULE_ID),
    version: id,
    title: id,
    systems: z
      .array(
        z
          .object({
            id,
            name: id,
            star: body,
            planet: body,
            stations: z.array(station).min(1).readonly(),
            rails: z.array(rail).min(1).readonly(),
            port,
          })
          .strict()
          .readonly()
      )
      .min(2)
      .readonly(),
    commodity: z.object({ id, name: id }).strict().readonly(),
    ship: z
      .object({
        manoeuvreSpeed: positive,
        cruiseSpeed: positive,
        railSpeed: positive,
        manoeuvreAcceleration: positive,
        cruiseAcceleration: positive,
        turnRate: positive,
        throttleRate: positive,
        cargoCapacity: whole,
      })
      .strict()
      .readonly(),
    travelModes: z.object({ manoeuvre: scale, cruise: scale, rail: scale }).strict().readonly(),
    railEngageRadius: positive,
    railLaunchSeconds: positive,
    portTransitSeconds: positive,
    start: z.object({ systemId: id, stationId: id, credits: whole, date: z.string().datetime() }).strict().readonly(),
  })
  .strict()
  .superRefine((content, ctx) => {
    const reject = (message: string) => ctx.addIssue({ code: 'custom', message });
    const ids = content.systems.flatMap(system => [
      system.id,
      system.port.id,
      ...system.stations.map(item => item.id),
      ...system.rails.flatMap(item => [item.id, ...item.stationIds]),
    ]);
    if (new Set(ids).size !== ids.length) reject('All system and object ids must be unique.');
    content.systems.forEach(system => {
      system.stations.forEach(item => {
        if (item.sellPrice > item.buyPrice) reject('A station sell price cannot exceed its buy price.');
      });
      system.rails.forEach(item => {
        if (item.start.x === item.end.x && item.start.y === item.end.y) reject('A rail must have distinct ends.');
      });
      const partner = content.systems.find(other => other.port.id === system.port.pairedPortId);
      if (!partner || partner.id === system.id || partner.port.pairedPortId !== system.port.id) {
        reject('Ports must pair mutually across different systems.');
      }
    });
    const start = content.systems.find(system => system.id === content.start.systemId);
    if (!start?.stations.some(item => item.id === content.start.stationId))
      reject('Start station must belong to start system.');
    if (content.ship.cruiseSpeed <= content.ship.manoeuvreSpeed || content.ship.railSpeed <= content.ship.cruiseSpeed) {
      reject('Travel speeds must increase from manoeuvre to cruise to rail.');
    }
  })
  .readonly();
export type GameContent = z.infer<typeof GameContentSchema>;
export type SystemContent = GameContent['systems'][number];
export type RailContent = SystemContent['rails'][number];

export async function loadModuleDefinition(fetcher: typeof fetch = fetch): Promise<GameContent> {
  const response = await fetcher('/game/module.json');
  if (!response.ok) throw new Error(`Could not load game module: HTTP ${response.status}.`);
  return GameContentSchema.parse(await response.json());
}
