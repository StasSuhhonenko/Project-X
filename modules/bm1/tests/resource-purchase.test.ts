/** Source-derived planet service checks; no matching Flash playback is claimed. */
import { describe, expect, it } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import { purchaseResource } from '@engine/features/trade/resource-purchase';
import type { ResourcePurchaseContext } from '@engine/features/trade/trade-rules';
import { parseWorldState, selectPlayerEntity } from '@engine/simulation/model/world-state';
import { quoteResourcePurchase } from '../features/trade/resource-purchase';
import pack from '../public/game/module.json';
import { rules } from '../rules';

const game = createGameModule(pack, rules);
function setup() {
  const store = createAppStore(game);
  store.getState().startGame('earth-officer');
  const world = store.getState().world!;
  const player = selectPlayerEntity(world);
  const system = game.definition.systems.find(system => system.id === player.location.systemId)!;
  const vessel = game.catalog.getShipDefinition(player.definitionId)!;
  const context: ResourcePurchaseContext = {
    resourceId: 'antimatter',
    resources: { latinum: 1000, antimatter: 0, deuranium: 0 },
    system,
    populationBillions: system.initialPopulationBillions,
    vessel,
    playerPosition: system.planet.placement.position,
    cameraZoom: world.cameraZoom,
  };
  const withResources = (resources: ResourcePurchaseContext['resources']) =>
    parseWorldState({
      ...world,
      entities: world.entities.map(entity =>
        entity.id !== player.id
          ? entity
          : {
              ...player,
              location: { ...player.location, position: system.planet.placement.position },
              inventory: { ...player.inventory, resources },
            }
      ),
    });
  return { store, world, player, context, withResources };
}

describe('planet resource purchases (Page1:25841)', () => {
  it('buys exactly 1000 deuranium for 1000 bars and retains the contradictory source notice', () => {
    const { context } = setup();
    expect(quoteResourcePurchase({ ...context, resourceId: 'deuranium' })).toMatchObject({
      quantityUnits: 1000,
      amount: 1000,
      notice: 'You buy 10 units of deuranium...',
    });
    expect(quoteResourcePurchase({ ...context, resourceId: 'deuranium', resources: { latinum: 999 } })).toMatchObject({
      quantityUnits: 0,
      amount: 0,
      notice: 'You do not have enough latinum...',
    });
  });

  it('fills antimatter in whole increments at three bars each and permits the final increment past capacity', () => {
    const { context } = setup();
    const vessel = { ...context.vessel, sizeClass: 1, fuelEfficiency: 3 };
    expect(quoteResourcePurchase({ ...context, vessel })).toMatchObject({
      quantityUnits: 17,
      amount: 51,
      notice: 'Your antimatter stores are full...',
    });
    expect(quoteResourcePurchase({ ...context, vessel, resources: { latinum: 100, antimatter: 16.5 } })).toMatchObject({
      quantityUnits: 1,
      amount: 3,
    });
    expect(quoteResourcePurchase({ ...context, vessel, resources: { latinum: 100, antimatter: 17 } })).toMatchObject({
      quantityUnits: 0,
      amount: 0,
      notice: 'Your antimatter stores are full...',
    });
  });

  it('spends only affordable whole units and keeps insufficient antimatter funds silent', () => {
    const { context } = setup();
    expect(quoteResourcePurchase({ ...context, resources: { latinum: 8, antimatter: 0 } })).toEqual({
      resourceId: 'antimatter',
      currencyId: 'latinum',
      quantityUnits: 2,
      amount: 6,
    });
    expect(quoteResourcePurchase({ ...context, resources: { latinum: 2, antimatter: 0 } })).toEqual({
      resourceId: 'antimatter',
      currencyId: 'latinum',
      quantityUnits: 0,
      amount: 0,
    });
  });

  it.each(['antimatter', 'deuranium'])(
    'refuses %s on an unpopulated planet through the contact description',
    resourceId => {
      const { context } = setup();
      const result = quoteResourcePurchase({
        ...context,
        resourceId,
        populationBillions: 0,
      });
      expect(result).toMatchObject({ quantityUnits: 0, amount: 0 });
      expect(result?.description).toBe(
        resourceId === 'antimatter' ? 'There is no Antimatter available here.' : 'There is no deuranium available here.'
      );
    }
  );

  it('retains both unavailability and full-tank messages in original writer order', () => {
    const { context } = setup();
    expect(
      quoteResourcePurchase({
        ...context,
        resources: { antimatter: 10000, latinum: 1000 },
        populationBillions: 0,
      })
    ).toMatchObject({
      description: 'There is no Antimatter available here.',
      notice: 'Your antimatter stores are full...',
    });
  });

  it('agrees with the literal source loop across every maintained hull and fractional starting fuel', () => {
    const { context } = setup();
    game.definition.content.entityDefinitions
      .filter(vessel => vessel.category === 'ship')
      .forEach(vessel => {
        [0, 1, 10, 16.5, 10000].forEach(initial => {
          let credits = 1000;
          let fuel = initial;
          // Sequential parsing of the legacy loop is intentional test evidence;
          // maintained policy uses an O(1) calculation rather than repeated writes.
          while (credits >= 3 && 100 - ((fuel * 2 * vessel.fuelEfficiency) / (vessel.sizeClass * 100)) * 100 > 0) {
            credits -= 3;
            fuel += 1;
          }
          expect(
            quoteResourcePurchase({ ...context, vessel, resources: { latinum: 1000, antimatter: initial } })
          ).toMatchObject({ quantityUnits: fuel - initial, amount: 1000 - credits });
        });
      });
  });

  it('handles zero efficiency using the finite credit budget', () => {
    const { context } = setup();
    expect(
      quoteResourcePurchase({ ...context, vessel: { ...context.vessel, fuelEfficiency: 0 }, resources: { latinum: 8 } })
    ).toMatchObject({ quantityUnits: 2, amount: 6 });
  });

  it('rejects unknown resources and an out-of-bounds planet', () => {
    const { context } = setup();
    expect(quoteResourcePurchase({ ...context, resourceId: 'latinum' })).toBeNull();
    expect(quoteResourcePurchase({ ...context, playerPosition: { x: 1e6, y: 1e6 } })).toBeNull();
  });

  it('settles once, leaves cargo untouched and saves/reloads purchased balances', () => {
    const { store } = setup();
    const before = selectPlayerEntity(store.getState().world!);
    let publications = 0;
    const unsubscribe = store.subscribe(() => publications++);
    const outcome = store.getState().purchaseResource({ resourceId: 'deuranium' });
    unsubscribe();
    expect(outcome?.quantityUnits).toBe(1000);
    expect(publications).toBe(1);
    const after = selectPlayerEntity(store.getState().world!);
    expect(after.inventory.cargo).toEqual(before.inventory.cargo);
    expect(after.inventory.resources.deuranium).toBe(before.inventory.resources.deuranium! + 1000);
    expect(after.inventory.resources.latinum).toBe(before.inventory.resources.latinum! - 1000);
    const snapshot = store.getState().captureSaveSnapshot();
    store.getState().restoreSaveSnapshot(snapshot);
    expect(selectPlayerEntity(store.getState().world!).inventory.resources).toEqual(after.inventory.resources);
  });

  it('rejects malformed intents, repairing ships and balance overflow without publication', () => {
    const { world, player, withResources } = setup();
    expect(purchaseResource(world, game, { resourceId: '' }).world).toBe(world);
    const overflow = withResources({
      ...player.inventory.resources,
      latinum: 1000,
      deuranium: Number.MAX_SAFE_INTEGER,
    });
    expect(purchaseResource(overflow, game, { resourceId: 'deuranium' }).world).toBe(overflow);
    const repairing = parseWorldState({
      ...world,
      entities: world.entities.map(entity =>
        entity.id !== player.id
          ? entity
          : { ...player, condition: { ...player.condition, repairing: true, hull: player.condition.hull - 1 } }
      ),
    });
    expect(purchaseResource(repairing, game, { resourceId: 'deuranium' }).world).toBe(repairing);
  });

  it('rejects an unaffordable or identity-changing module quote', () => {
    const { world } = setup();
    const bad = createGameModule(pack, {
      ...rules,
      quoteResourcePurchase: () => ({
        resourceId: 'deuranium',
        currencyId: 'latinum',
        quantityUnits: 1,
        amount: Number.MAX_SAFE_INTEGER,
      }),
    });
    expect(purchaseResource(world, bad, { resourceId: 'deuranium' }).world).toBe(world);
    expect(purchaseResource(world, bad, { resourceId: 'antimatter' }).world).toBe(world);
  });

  it('keeps resource purchases independent of a completely full cargo hold', () => {
    const { withResources, player, context } = setup();
    const funded = withResources({ ...player.inventory.resources, latinum: 1000 });
    const full = parseWorldState({
      ...funded,
      entities: funded.entities.map(entity =>
        entity.id !== player.id
          ? entity
          : {
              ...selectPlayerEntity(funded),
              inventory: {
                ...player.inventory,
                resources: { ...player.inventory.resources, latinum: 1000 },
                cargo: [{ slot: 0, goodsId: 'medical-supplies', tons: context.vessel.cargoCapacity }],
              },
            }
      ),
    });
    const outcome = purchaseResource(full, game, { resourceId: 'deuranium' });
    expect(outcome.result?.quantityUnits).toBe(1000);
    expect(selectPlayerEntity(outcome.world).inventory.cargo).toEqual(selectPlayerEntity(full).inventory.cargo);
  });
});
