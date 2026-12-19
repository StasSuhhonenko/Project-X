import type { AsteroidRules } from '@engine/features/asteroids/asteroid-rules';
import { nextRandomInteger } from '@engine/random/seeded-random';
import { sourceStageToWorld, worldToSourceStage } from '../../world/source-geometry';
import { hasAsteroidPass } from '../equipment/purchase-rules';

const canSpawn: AsteroidRules['canSpawn'] = system => system.planet.hasAsteroids;

export const asteroids: AsteroidRules = {
  worldToStage: ({ position, playerPosition, cameraZoom }) => worldToSourceStage(position, playerPosition, cameraZoom),
  stageToWorld: ({ stagePosition, playerPosition, cameraZoom }) =>
    sourceStageToWorld(stagePosition, playerPosition, cameraZoom),
  canSpawn,
  // Release enters frame 3 immediately. Thirteen ticks later frame 16 removes the actor.
  harvestStartFrame: 3,
  harvestDurationTicks: 13,
  acceptsAsteroid(asteroid) {
    return (
      Number.isInteger(asteroid.scalePercent) &&
      asteroid.scalePercent >= 26 &&
      asteroid.scalePercent <= 100 &&
      asteroid.artType >= 1 &&
      asteroid.artType <= 3 &&
      Number.isInteger(asteroid.spinDegreesPerTick) &&
      asteroid.spinDegreesPerTick >= 1 &&
      asteroid.spinDegreesPerTick <= 5
    );
  },
  spawn(facts) {
    let randomState = facts.randomState;
    const none = () => ({ randomState, asteroid: null });
    if (!canSpawn(facts.system) || facts.speedPerFrame >= 0) return none();
    const draw = (bound: number) => {
      const step = nextRandomInteger(randomState, Math.floor(bound));
      randomState = step.state;
      return step.value;
    };
    if (draw(Math.max(3, 20 - Math.abs(facts.speedPerFrame))) !== 1) return none();
    const scalePercent = draw(75) + 26;
    const artType = draw(3) + 1;
    const edge = draw(3);
    const stage = edge === 0 ? { x: draw(600), y: -50 } : { x: edge === 1 ? 620 : -50, y: draw(450) };
    const spinDegreesPerTick = draw(5) + 1;
    return {
      randomState,
      asteroid: {
        position: sourceStageToWorld(stage, facts.playerPosition, facts.cameraZoom),
        scalePercent,
        artType,
        spinDegreesPerTick,
      },
    };
  },
  outsideBounds({ position, playerPosition, cameraZoom }) {
    const { x, y } = worldToSourceStage(position, playerPosition, cameraZoom);
    return x > 800 || x < -200 || y > 650 || y < -200;
  },
  resolveRelease(facts) {
    const notice = (message: string) => ({ code: 'asteroid-release', message });
    if (facts.scalePercent > 75) return { kind: 'refuse', notice: notice('Unable to transport such a large mass...') };
    const gain = Math.min(Math.floor(facts.scalePercent / 10), facts.freeCargoTons);
    if (gain === 0) return { kind: 'latch', notice: notice('Cargo hold is full...unable to transport.') };
    return {
      kind: 'harvest',
      resourceId: 'deuranium',
      gain,
      standingDelta:
        (facts.strength > 0 || facts.populationBillions > 0) &&
        facts.governmentId !== 16 &&
        !hasAsteroidPass(facts.technologyWeaponIds)
          ? -1
          : 0,
      notice: notice(`You transport ${gain} tons of deuranium aboard.`),
    };
  },
};
