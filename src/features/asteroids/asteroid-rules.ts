import { z } from 'zod';
import type { SystemDefinition } from '../../content/schemas/game-module';
import { UnsequencedNoticeSchema, type Position } from '../../simulation/model/entity-components';
import type { AsteroidState } from './asteroids-state';

export type AsteroidSpawn = Pick<AsteroidState, 'position' | 'scalePercent' | 'artType' | 'spinDegreesPerTick'>;
export interface AsteroidSpawnResult {
  readonly randomState: number;
  readonly asteroid: AsteroidSpawn | null;
}
export const AsteroidReleaseDecisionSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('refuse'), notice: UnsequencedNoticeSchema }).strict(),
  z.object({ kind: z.literal('latch'), notice: UnsequencedNoticeSchema }).strict(),
  z
    .object({
      kind: z.literal('harvest'),
      notice: UnsequencedNoticeSchema,
      resourceId: z.string().min(1),
      gain: z.number().finite().positive(),
      standingDelta: z.number().finite(),
    })
    .strict(),
]);
export interface AsteroidCameraFacts {
  readonly playerPosition: Position;
  readonly cameraZoom: number;
}
export interface AsteroidReleaseFacts {
  readonly scalePercent: number;
  readonly freeCargoTons: number;
  readonly governmentId: number | null;
  readonly strength: number;
  readonly populationBillions: number;
  readonly technologyWeaponIds: readonly (number | null)[];
}
export interface AsteroidRules {
  readonly harvestDurationTicks: number;
  readonly harvestStartFrame: number;
  worldToStage(facts: AsteroidCameraFacts & Readonly<{ position: Position }>): Position;
  stageToWorld(facts: AsteroidCameraFacts & Readonly<{ stagePosition: Position }>): Position;
  canSpawn(system: SystemDefinition): boolean;
  acceptsAsteroid(asteroid: AsteroidSpawn): boolean;
  spawn(
    facts: AsteroidCameraFacts &
      Readonly<{
        system: SystemDefinition;
        speedPerFrame: number;
        randomState: number;
      }>
  ): AsteroidSpawnResult;
  outsideBounds(facts: AsteroidCameraFacts & Readonly<{ position: Position }>): boolean;
  resolveRelease(facts: AsteroidReleaseFacts): z.infer<typeof AsteroidReleaseDecisionSchema>;
}
