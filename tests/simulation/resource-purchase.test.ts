/** Contrasting independent policy proves settlement knows no concrete currency,
 * package quantity, tank formula or population rule. */
import { expect, it } from 'vitest';
import pack from '../../modules/demo/public/game/module.json';
import { rules } from '../../modules/demo/rules';
import { createAppStore } from '../../src/app/app-store';
import { createGameModule } from '../../src/content/game-module';
import { selectPlayerEntity } from '../../src/simulation/model/world-state';

it('settles an independent fixed fuel package with different currency and feedback', () => {
  const game = createGameModule(pack, {
    ...rules,
    quoteResourcePurchase: context => {
      if (context.resourceId !== 'fuel') return null;
      return { resourceId: 'fuel', currencyId: 'credits', quantityUnits: 2, amount: 7, notice: 'Fuel delivered.' };
    },
  });
  const store = createAppStore(game);
  store.getState().startGame(game.definition.starts[0]!.id);
  const before = selectPlayerEntity(store.getState().world!);
  expect(store.getState().purchaseResource({ resourceId: 'fuel' })?.quantityUnits).toBe(2);
  const after = selectPlayerEntity(store.getState().world!);
  expect(after.inventory.resources.fuel).toBe(before.inventory.resources.fuel! + 2);
  expect(after.inventory.resources.credits).toBe(before.inventory.resources.credits! - 7);
  expect(after.feedback.notice?.message).toBe('Fuel delivered.');
});
