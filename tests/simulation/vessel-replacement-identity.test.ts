import { expect, it } from 'vitest';
import demo from '../../modules/demo/public/game/module.json';
import { rules as demoRules } from '../../modules/demo/rules';
import { createAppStore } from '../../src/app/app-store';
import { createGameModule } from '../../src/content/game-module';
import { replacedPlayerVessel, replacePlayerVessel } from '../../src/simulation/features/vessel-replacement';
import { selectPlayerEntity, type WorldState } from '../../src/simulation/model/world-state';

it('recognises a same-hull replacement but not a command that only changes the player', () => {
  const game = createGameModule(demo, demoRules);
  const store = createAppStore(game);
  store.getState().startGame('surveyor');
  const world = store.getState().world!;
  const player = selectPlayerEntity(world);
  const refit = replacePlayerVessel(world, game, {
    vesselDefinitionId: player.definitionId,
    energy: player.condition.energy,
    motion: player.motion,
    rotationDegrees: player.location.rotationDegrees,
    resetCloak: false,
    refill: null,
  });
  expect(selectPlayerEntity(refit).definitionId).toBe(player.definitionId);
  expect(replacedPlayerVessel(world, refit)).toBe(true);
  expect(replacedPlayerVessel(world, world)).toBe(false);
  // Commands such as Transport rebuild the player but carry its weapons over.
  const changed: WorldState = {
    ...world,
    entities: world.entities.map(entity =>
      entity.id === player.id ? { ...player, inventory: { ...player.inventory } } : entity
    ),
  };
  expect(replacedPlayerVessel(world, changed)).toBe(false);
});
