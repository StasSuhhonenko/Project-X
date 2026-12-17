/** Independent module exercises the complete shared transaction and host
 * readiness contract, including failure isolation and save ownership. */
import { describe, expect, it, vi } from 'vitest';
import data from '../../modules/demo/public/game/module.json';
import { rules } from '../../modules/demo/rules';
import { createAppStore } from '../../src/app/app-store';
import { createVesselPurchaseLifecycle } from '../../src/app/vessel-purchase-lifecycle';
import { createGameModule } from '../../src/content/game-module';
import { IDLE_PLAYER_CONTROLS } from '../../src/simulation/commands/player-controls';
import { applyProgressionDelta } from '../../src/simulation/model/progression-state';
import { selectPlayerEntity } from '../../src/simulation/model/world-state';
import { selectFleetView } from '../../src/ui/fleet-view';
import { selectVesselOffers } from '../../src/ui/vessel-purchase-view';
import { createFleetFixture } from '../fixtures/fleet-module';

const flush = async () => {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
};
function setup() {
  const game = createGameModule(data, rules),
    store = createAppStore(game);
  store.getState().startGame('surveyor');
  const intent = selectVesselOffers(store.getState(), game).find(
    offer => offer.intent.vesselDefinitionId === 3
  )!.intent;
  return { game, store, intent };
}

describe('atomic vessel transaction and scene readiness', () => {
  it('announces fleet acquisition only after readiness, excluding a rolled-back purchase', async () => {
    const game = createFleetFixture();
    const store = createAppStore(game);
    store.getState().startGame('courier');
    const intent = selectFleetView(store.getState(), game)!.acquisitionOffers.find(
      offer => offer.intent.vesselDefinitionId === 3
    )!.intent;
    const source = store.getState().world;
    const lifecycle = createVesselPurchaseLifecycle(store, game, vi.fn(), async () => {});
    lifecycle.acquireFleet(intent);
    await flush();
    expect(lifecycle.pausesWorld()).toBe(true);
    expect(lifecycle.getSnapshot().fleetAcquisitionRevision).toBe(0);
    const hull = selectPlayerEntity(store.getState().world!).definitionId;
    lifecycle.onViewError(Error('device lost'), hull);
    expect(store.getState().world).toBe(source);
    expect(lifecycle.getSnapshot().fleetAcquisitionRevision).toBe(0);
    lifecycle.acquireFleet(intent);
    await flush();
    expect(lifecycle.getSnapshot().fleetAcquisitionRevision).toBe(0);
    lifecycle.onViewReady(hull);
    expect(lifecycle.getSnapshot().fleetAcquisitionRevision).toBe(1);
    expect(lifecycle.getSnapshot().playerVesselRevision).toBe(0);
    lifecycle.onViewReady(hull);
    expect(lifecycle.getSnapshot().fleetAcquisitionRevision).toBe(1);
    lifecycle.dispose();
  });
  it('preserves earned captain progression across vessel replacement', () => {
    const { store, game } = setup();
    const save = store.getState().captureSaveSnapshot();
    const earned = applyProgressionDelta(
      save.world,
      {
        experience: { pathfinding: 7.5, fieldcraft: 3.25 },
        tallies: { journeys: 4 },
      },
      game.definition.progression
    );
    store.getState().restoreSaveSnapshot({ ...save, world: earned });
    const intent = selectVesselOffers(store.getState(), game).find(
      offer => offer.intent.vesselDefinitionId === 3
    )!.intent;
    const replacement = store.getState().purchaseVessel(intent)!;
    expect(replacement.progression).toEqual(earned.progression);
    expect(replacement.progression!.experience.pathfinding).toBe(7.5);
  });
  it('replaces equipment and charges once, preserving identity/world and restoring the acquired hull', () => {
    const { store, intent } = setup(),
      before = store.getState().world!,
      player = selectPlayerEntity(before);
    const replacement = store.getState().purchaseVessel(intent)!;
    expect(selectPlayerEntity(replacement)).toMatchObject({
      id: player.id,
      identity: player.identity,
      definitionId: 3,
      inventory: { resources: { credits: 225, fuel: 20 } },
      armament: { weaponDefinitionId: 101, shotSequence: 0 },
    });
    expect(replacement.entities.filter(e => e.kind !== 'player-ship')).toEqual(
      before.entities.filter(e => e.kind !== 'player-ship')
    );
    expect(replacement.progression).toEqual(before.progression);
    expect(replacement.lifecycle).toEqual(before.lifecycle);
    expect([replacement.tick, replacement.randomState, replacement.nextEntitySequence]).toEqual([
      before.tick,
      before.randomState,
      before.nextEntitySequence,
    ]);
    expect(store.getState().purchaseVessel(intent)).toBeNull();
    store.getState().advanceWorld(IDLE_PLAYER_CONTROLS);
    store.getState().selectTarget('entity-3');
    store.getState().beginRepair();
    expect(store.getState().world).toBe(replacement);
    expect(() => store.getState().captureSaveSnapshot()).toThrow('Vessel replacement');
    store.getState().finishVesselPurchase(replacement);
    const saved = store.getState().captureSaveSnapshot();
    store.getState().restoreSaveSnapshot(JSON.parse(JSON.stringify(saved)));
    expect(selectPlayerEntity(store.getState().world!).definitionId).toBe(3);
    expect(store.getState().world).toEqual(replacement);
  });

  it.each(['sessionRevision', 'playerDefinitionId', 'systemId', 'planetEntityId', 'vesselDefinitionId'] as const)(
    'rejects a stale/foreign %s without publication',
    key => {
      const { store, intent } = setup(),
        before = store.getState().world;
      const changed = { ...intent, [key]: key === 'planetEntityId' ? 'entity-999' : 999 };
      expect(store.getState().purchaseVessel(changed)).toBeNull();
      expect(store.getState().world).toBe(before);
    }
  );

  it('waits for preflight, blocks duplicates, ignores unrelated view readiness, then commits once', async () => {
    const { store, game, intent } = setup();
    let ready!: () => void;
    const load = vi.fn(
      () =>
        new Promise<void>(resolve => {
          ready = resolve;
        })
    );
    const lifecycle = createVesselPurchaseLifecycle(store, game, vi.fn(), load),
      before = store.getState().world;
    lifecycle.purchase(intent);
    lifecycle.purchase(intent);
    expect(load).toHaveBeenCalledTimes(1);
    expect(store.getState().world).toBe(before);
    ready();
    await flush();
    const replacement = store.getState().world;
    expect(replacement).not.toBe(before);
    expect(lifecycle.isBusy()).toBe(true);
    lifecycle.onViewReady(1);
    expect(lifecycle.isBusy()).toBe(true);
    expect(lifecycle.getSnapshot().playerVesselRevision).toBe(0);
    lifecycle.onViewReady(3);
    expect(lifecycle.isBusy()).toBe(false);
    expect(lifecycle.getSnapshot().playerVesselRevision).toBe(1);
    lifecycle.dispose();
    expect(store.getState().world).toBe(replacement);
  });

  it('keeps the world running while the art loads, then pauses only for the view replacement', async () => {
    const { store, game, intent } = setup();
    let ready!: () => void;
    const lifecycle = createVesselPurchaseLifecycle(
      store,
      game,
      vi.fn(),
      () =>
        new Promise<void>(resolve => {
          ready = resolve;
        })
    );
    lifecycle.purchase(intent);
    expect(lifecycle.isBusy()).toBe(true);
    expect(lifecycle.pausesWorld()).toBe(false);
    // The source purchase is instant: ticks during preflight do not cancel it.
    store.getState().advanceWorld(IDLE_PLAYER_CONTROLS);
    const ticked = store.getState().world!;
    ready();
    await flush();
    const replacement = store.getState().world!;
    expect(selectPlayerEntity(replacement).definitionId).toBe(3);
    expect(replacement.tick).toBe(ticked.tick);
    expect(lifecycle.pausesWorld()).toBe(true);
    lifecycle.onViewReady(3);
    expect(lifecycle.pausesWorld()).toBe(false);
    lifecycle.dispose();
  });

  it.each(['assets', 'view', 'dispose'] as const)(
    'preserves the exact world on %s failure and permits retry',
    async failure => {
      const { store, game, intent } = setup(),
        before = store.getState().world;
      const load = vi.fn(async () => {
        if (failure === 'assets') throw Error('offline');
      });
      const lifecycle = createVesselPurchaseLifecycle(store, game, vi.fn(), load);
      lifecycle.purchase(intent);
      await flush();
      if (failure === 'view') lifecycle.onViewError(Error('device lost'), 3);
      if (failure === 'dispose') lifecycle.dispose();
      expect(lifecycle.getSnapshot().playerVesselRevision).toBe(0);
      expect(store.getState().world).toBe(before);
      expect(() => store.getState().captureSaveSnapshot()).not.toThrow();
      lifecycle.activate();
      load.mockResolvedValue(undefined);
      lifecycle.purchase(intent);
      await flush();
      lifecycle.onViewReady(3);
      expect(selectPlayerEntity(store.getState().world!).inventory.resources.credits).toBe(225);
      lifecycle.dispose();
    }
  );

  it('invalidates an asynchronous request across restore and disposal/reactivation', async () => {
    const { store, game, intent } = setup();
    let ready!: () => void;
    const lifecycle = createVesselPurchaseLifecycle(
      store,
      game,
      vi.fn(),
      () =>
        new Promise<void>(resolve => {
          ready = resolve;
        })
    );
    const save = store.getState().captureSaveSnapshot();
    lifecycle.purchase(intent);
    store.getState().restoreSaveSnapshot(save);
    const restored = store.getState().world;
    ready();
    await flush();
    expect(store.getState().world).toBe(restored);
    const current = selectVesselOffers(store.getState(), game).find(
      offer => offer.intent.vesselDefinitionId === 3
    )!.intent;
    lifecycle.purchase(current);
    lifecycle.dispose();
    lifecycle.activate();
    ready();
    await flush();
    expect(store.getState().world).toBe(restored);
    lifecycle.dispose();
  });

  it('rebuilds a same-hull refit and rejects malformed module payment before publishing', async () => {
    const { store, game } = setup();
    const intent = selectVesselOffers(store.getState(), game).find(
      offer => offer.intent.vesselDefinitionId === 1
    )!.intent;
    const lifecycle = createVesselPurchaseLifecycle(store, game, vi.fn(), async () => {});
    lifecycle.purchase(intent);
    await flush();
    expect(lifecycle.getSnapshot().viewRevision).toBe(1);
    expect(lifecycle.getSnapshot().playerVesselRevision).toBe(0);
    lifecycle.onViewReady(1);
    expect(lifecycle.getSnapshot().playerVesselRevision).toBe(1);
    expect(selectPlayerEntity(store.getState().world!).inventory.resources.credits).toBe(225);
    lifecycle.dispose();
    const invalid = createGameModule(data, {
      ...rules,
      evaluateVesselPurchase: context => ({ ...rules.evaluateVesselPurchase!(context)!, cost: Infinity }),
    });
    const badStore = createAppStore(invalid);
    badStore.getState().startGame('surveyor');
    const before = badStore.getState().world;
    expect(() =>
      badStore.getState().purchaseVessel({ ...intent, sessionRevision: badStore.getState().sessionRevision })
    ).toThrow();
    expect(badStore.getState().world).toBe(before);
  });
});
