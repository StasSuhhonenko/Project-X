import { z } from 'zod';

const localOrigin = {
  sessionRevision: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  originSystemId: z.number().int().positive(),
  originPlanetEntityId: z.string().regex(/^entity-[1-9][0-9]*$/),
};
export const LocalRouteIntentSchema = z
  .discriminatedUnion('kind', [
    z.object({ ...localOrigin, kind: z.literal('object-release'), objectId: z.string().min(1) }).strict(),
    z
      .object({
        ...localOrigin,
        kind: z.literal('station-hail'),
        stationEntityId: z.string().regex(/^entity-[1-9][0-9]*$/),
      })
      .strict(),
  ])
  .readonly();
export type LocalRouteIntent = z.infer<typeof LocalRouteIntentSchema>;
export type TravelRequest = Readonly<{ kind: 'selected-map' }> | LocalRouteIntent;
