/** S14 source-bounded merchant purchase and replay checkpoint. */
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import { selectPurchaseView } from '@engine/features/trade/purchase-view';
import { PurchaseReadout } from '@engine/features/trade/trade-panel';
import { selectPlayerEntity } from '@engine/simulation/model/world-state';
import { rules } from '../rules';
import { withSeededRunabout } from './seeded-runabout';

const module = createGameModule(
  withSeededRunabout(JSON.parse(readFileSync('modules/bm1/public/game/module.json', 'utf8'))),
  rules
);
const idle = { accelerate: false, decelerate: false, turnLeft: false, turnRight: false };

describe('BM1 merchant fixture', () => {
  it('buys source-range goods at a fixed fixture quote and reproduces subsequent ticks', () => {
    const create = () => {
      const store = createAppStore(module);
      store.getState().startGame('earth-officer');
      const npc = store.getState().world!.entities.find(entity => entity.kind === 'npc-ship')!;
      store.getState().selectTarget(npc.id);
      return store;
    };
    const first = create();
    const second = create();
    const renderTrade = () =>
      renderToStaticMarkup(
        createElement(PurchaseReadout, {
          definition: module.definition,
          purchase: selectPurchaseView(first.getState(), module),
          onPurchaseCargo: first.getState().purchaseCargo,
        })
      );
    expect(renderTrade()).toContain('Buy 1 ton');
    [first, second].forEach(store => {
      store.getState().purchaseCargo(8);
      Array.from({ length: 12 }).forEach(() => store.getState().advanceWorld(idle));
    });
    expect(first.getState().world).toEqual(second.getState().world);
    const world = first.getState().world!;
    expect(selectPlayerEntity(world).inventory).toEqual({
      resources: { latinum: 1476, deuranium: 0, antimatter: 5 },
      cargo: [{ slot: 0, goodsId: 'medical-supplies', tons: 8 }],
    });
    const npc = world.entities.find(entity => entity.kind === 'npc-ship')!;
    expect(npc.tradeOffer?.stockTons).toBe(0);
    expect(renderTrade()).toContain('disabled=""');
    first.getState().purchaseCargo(1);
    expect(first.getState().world).toBe(world);
  });
});
