import { devFreeze } from '../../simulation/dev-checks';
import type { Position } from '../../simulation/model/entity-components';
import type { WorldState } from '../../simulation/model/world-state';

export interface AsteroidView {
  readonly id: string;
  readonly position: Position;
  readonly scalePercent: number;
  readonly artType: number;
  readonly rotationDegrees: number;
  readonly phase: 'drifting' | 'latched' | 'harvesting';
  readonly harvestFrame: number | null;
  readonly stagePosition: Position | null;
}

/** Rotation stops with age during harvesting. The saved frame is already 1-based. */
export function selectAsteroids(world: WorldState | null): readonly AsteroidView[] | null {
  if (!world?.asteroids) return null;
  return devFreeze(
    world.asteroids.objects.map(asteroid => ({
      id: asteroid.id,
      position: asteroid.position,
      scalePercent: asteroid.scalePercent,
      artType: asteroid.artType,
      rotationDegrees: asteroid.spinDegreesPerTick * asteroid.ageTicks,
      phase: asteroid.phase,
      harvestFrame: asteroid.harvestFrame,
      stagePosition: asteroid.stagePosition,
    }))
  );
}
