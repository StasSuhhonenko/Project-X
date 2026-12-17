/** A new projectile always survives its first completed publication. */
import { expect, it, vi } from 'vitest';
import demo from '../../modules/demo/public/game/module.json';
import { createAppStore } from '../../src/app/app-store';
import { createGameModule } from '../../src/content/game-module';
import { advanceProjectiles, createProjectile } from '../../src/simulation/features/projectiles';
import { selectPlayerEntity } from '../../src/simulation/model/world-state';
import { rules } from '../fixtures/quiet-demo-rules';

it('does not move, collide, expire or remove an emission until a later tick', () => {
  const game = createGameModule(demo, rules);
  const store = createAppStore(game);
  store.getState().startGame('courier');
  const world = store.getState().world!;
  const player = selectPlayerEntity(world);
  const projectile = createProjectile(world, {
    emitterEntityId: player.id, emitterDefinitionId: player.definitionId, weaponDefinitionId: 102,
    targetEntityId: player.id, systemId: player.location.systemId, position: player.location.position,
    rotationDegrees: 0, launchSpeedPerFrame: 0, spawnedTick: world.tick,
  });
  // Even an already expired age cannot remove a just-created projectile.
  const emitted = { ...world, nextEntitySequence: world.nextEntitySequence + 1,
    projectiles: [{ ...projectile, ageTicks: 100000 }] };
  const motion = vi.fn(game.rules.advanceProjectileMotion);
  const environment = { rules: { ...game.rules, advanceProjectileMotion: motion }, definitions: game.catalog,
    systems: game.definition.systems, combatGeometry: game.definition.combatGeometry, lifecycle: game.definition.lifecycle };
  expect(advanceProjectiles(emitted, environment)).toBe(emitted);
  expect(motion).not.toHaveBeenCalled();
  expect(advanceProjectiles({ ...emitted, tick: emitted.tick + 1 }, environment).projectiles).toHaveLength(0);
});
