/** BM1 source price/launch rules exercised through the production world/save
 * boundary. Fixture edits are explicit test inputs, never browser acceptance. */
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import { authenticateVesselOffer } from '@engine/simulation/features/vessel-offer';
import { inspectVesselOffer, purchaseVessel } from '@engine/simulation/features/vessel-purchase';
import { selectPlayerEntity } from '@engine/simulation/model/world-state';
import { selectVesselOffers } from '@engine/ui/vessel-purchase-view';
import pack from '../public/game/module.json';
import { rules } from '../rules';
import { hasRecoveryEvidence } from './recovery-evidence';

const game = createGameModule(pack, rules);
function setup(options: { funds?: number; cargo?: number } = {}) {
  const store = createAppStore(game);
  store.getState().startGame('earth-officer');
  const save = structuredClone(store.getState().captureSaveSnapshot());
  const player = save.world.entities.find(e => e.kind === 'player-ship')!;
  const input = {
    ...save,
    world: {
      ...save.world,
      entities: save.world.entities.map(e =>
        e !== player
          ? e
          : {
              ...player,
              condition: { ...player.condition, hull: 5, shields: 1, energy: 2 },
              inventory: {
                resources: { ...player.inventory.resources, latinum: options.funds ?? 1500 },
                cargo: options.cargo ? [{ slot: 0, goodsId: 'metal', tons: options.cargo }] : [],
              },
            }
      ),
    },
  };
  store.getState().restoreSaveSnapshot(input);
  const intent = selectVesselOffers(store.getState(), game).find(
    offer => offer.intent.vesselDefinitionId === 7
  )!.intent;
  return { store, intent };
}
describe('Player ship trade-in at a planet', () => {
  it('pays1100 for the Runabout, keeps cargo/identity and launches with source defaults', () => {
    const { store, intent } = setup({ cargo: 9 });
    store.getState().setPowerAllocation({ channelId: 'reserves', percent: 100 });
    const before = store.getState().world!;
    const old = selectPlayerEntity(before);
    const next = store.getState().purchaseVessel(intent)!;
    expect(next).not.toBeNull();
    expect(before.powerAllocation?.reserves).toBe(100);
    expect(next.powerAllocation).toEqual({ reserves: 50, engines: 50, weapons: 50, shields: 50 });
    expect(selectPlayerEntity(next)).toMatchObject({
      id: old.id,
      identity: old.identity,
      definitionId: 7,
      inventory: {
        resources: { latinum: 400, deuranium: 0, antimatter: 10 },
        cargo: [{ slot: 0, goodsId: 'metal', tons: 9 }],
      },
      condition: {
        hull: game.catalog.getShipDefinition(7)!.maximumHull,
        shields: game.catalog.getShipDefinition(7)!.maximumShields,
        energy: 250,
      },
      armament: { weaponDefinitionId: game.catalog.getShipDefinition(7)!.startingWeaponIds[0], shotSequence: 0 },
    });
    store.getState().finishVesselPurchase(next);
    const save = store.getState().captureSaveSnapshot();
    store.getState().restoreSaveSnapshot(JSON.parse(JSON.stringify(save)));
    expect(store.getState().world).toEqual(next);
  });
  it('keeps an unaffordable preview available but refuses payment without a partial launch', () => {
    const { store, intent } = setup({ funds: 1099 });
    const before = store.getState().world!;
    expect(inspectVesselOffer(before, game, 7)?.cost).toBe(1100);
    expect(store.getState().purchaseVessel(intent)).toBeNull();
    expect(store.getState().world).toBe(before);
  });
  it('refuses low standing, missing offers, remote previews and incompatible cargo', () => {
    const { store } = setup();
    const before = store.getState().world!;
    const player = selectPlayerEntity(before);
    const variants = [
      {
        ...before,
        lifecycle: {
          ...before.lifecycle,
          systemStanding: before.lifecycle.systemStanding.map(s => (s.systemId === 1 ? { ...s, value: 14 } : s)),
        },
      },
      {
        ...before,
        entities: before.entities.map(e =>
          e.id !== player.id ? e : { ...player, location: { ...player.location, position: { x: 100000, y: 100000 } } }
        ),
      },
      {
        ...before,
        entities: before.entities.map(e =>
          e.id !== player.id
            ? e
            : {
                ...player,
                definitionId: 34,
                inventory: { ...player.inventory, cargo: [{ slot: 0, goodsId: 'ore', tons: 51 }] },
              }
        ),
      },
    ];
    variants.forEach(world => expect(purchaseVessel(world, game, 7)).toBe(world));
    expect(purchaseVessel(before, game, 3)).toBe(before);
  });
  it('clamps a downgrade to zero debit and retains coasting speed', () => {
    const { store } = setup();
    const before = store.getState().world!,
      player = selectPlayerEntity(before);
    const world = {
      ...before,
      entities: before.entities.map(e =>
        e.id !== player.id ? e : { ...player, definitionId: 34, motion: { ...player.motion, speedPerFrame: -12 } }
      ),
    };
    const next = purchaseVessel(world, game, 7);
    expect(selectPlayerEntity(next)).toMatchObject({
      definitionId: 7,
      motion: { speedPerFrame: -12 },
      inventory: { resources: { latinum: 1500 } },
    });
  });
  it('retains the empire old-price guard and refuses its source overdraw anomaly', () => {
    const empire = createGameModule(
      {
        ...pack,
        // The staged pack declares government 16 for the player.
        systems: pack.systems.map(system => (system.id === 1 ? { ...system, governmentId: 16 } : system)),
      },
      rules
    );
    const { store } = setup();
    const before = store.getState().world!,
      player = selectPlayerEntity(before);
    const withBalance = (deuranium: number) => ({
      ...before,
      entities: before.entities.map(e =>
        e.id !== player.id
          ? e
          : { ...player, inventory: { ...player.inventory, resources: { ...player.inventory.resources, deuranium } } }
      ),
    });
    const insufficientGuard = withBalance(499);
    expect(purchaseVessel(insufficientGuard, empire, 7)).toBe(insufficientGuard);
    const enough = withBalance(500),
      next = purchaseVessel(enough, empire, 7);
    expect(selectPlayerEntity(next).inventory.resources).toEqual({ latinum: 1500, deuranium: 225, antimatter: 10 });
    // Old-price500 guard passes, but a15125 debit would overdraw: refuse all.
    expect(inspectVesselOffer(enough, empire, 34)).toMatchObject({ cost: 15125, minimumBalance: 500 });
    expect(purchaseVessel(enough, empire, 34)).toBe(enough);
  });
  it("offers the recovered Jem'Hadar Battlecruiser at Blender but still refuses hull 53", () => {
    // Hull 48 gained its original flight sprite, and with it combat geometry.
    const store = createAppStore(game);
    store.getState().startGame('dominion-soldier');
    const world = store.getState().world!;
    expect(selectPlayerEntity(world).location.systemId).toBe(29);
    expect(authenticateVesselOffer(world, game, 48)).not.toBeNull();
    expect(game.definition.combatGeometry.entities.some(row => row.entityDefinitionId === 53)).toBe(false);
  });
  it.skipIf(!hasRecoveryEvidence)('reproduces original release price arithmetic in finite token-adapted probes', () => {
    const original = readFileSync('analysis/bm1/scripts/Symbol-3-85811.as', 'utf8');
    const release = original
      .split(/\non\s*\(rollOver\)/)[0]!
      .replace(/^on\s*\(release\)\s*\{/, '')
      .replace(/\}\s*$/, '')
      .replace(/\band\b/g, '&&')
      .replace(/\bor\b/g, '||')
      .replace(/\badd\b/g, '+');
    [0, 5, 999].forEach(adjust => {
      const table: number[] = [];
      table[10] = 2000;
      table[23] = 3100;
      const root = {
        itemdescArray: table,
        mylatinum: 1500,
        mydeuranium: 0,
        planetGovts: [1],
        myplanet: 0,
        priceadjust: adjust,
        playership: 1,
        loadplayer: () => {},
        shiplaunch: { start: () => {} },
      };
      const context = {
        _root: root,
        buyshiptype: 2,
        shiplaunch: { start: () => {} },
        set: () => {},
        removeMovieClip: () => {},
      };
      vm.runInNewContext(release, context, { timeout: 1000 });
      expect(root.mylatinum).toBe(400);
      expect(root.playership).toBe(2);
    });
  });
});
