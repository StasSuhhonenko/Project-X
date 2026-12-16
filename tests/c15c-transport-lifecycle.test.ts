import { describe, expect, it, vi } from 'vitest';
import { createAppStore } from '../src/app/app-store';
import { createVesselPurchaseLifecycle } from '../src/app/vessel-purchase-lifecycle';
import { createGameModule } from '../src/content/game-module';
import { IDLE_PLAYER_CONTROLS } from '../src/simulation/commands/player-controls';
import { selectPlayerEntity } from '../src/simulation/model/world-state';
import { createGovernmentFixture, surveyGovernments } from './fixtures/governments-module';

const flush = async () => {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
};
function setup(reward: () => number | null = () => 3) {
  const base = createGovernmentFixture();
  const game = createGameModule(base.definition, {
    ...base.rules,
    missions: undefined,
    boarding: undefined,
    transport: { canReachSurface: () => true },
    governments: {
      ...surveyGovernments,
      colonise: facts => ({
        outcome: 'claimed',
        randomState: facts.randomState + 1,
        notice: 'Settled.',
        effects: [{ kind: 'assignGovernment', assignment: { systemId: facts.systemId, governmentId: 71 } }],
      }),
      victory: facts => {
        const vesselDefinitionId = reward();
        return {
          kind: 'award',
          governmentId: 71,
          notice: 'Awarded.',
          refit:
            vesselDefinitionId === null
              ? null
              : {
                  vesselDefinitionId,
                  energy: 7,
                  motion: facts.player.motion,
                  rotationDegrees: facts.player.rotationDegrees,
                  resetCloak: true,
                  refill: null,
                },
        };
      },
    },
  });
  const store = createAppStore(game);
  store.getState().startGame('surveyor');
  return { game, store };
}

describe('Transport through the vessel lifecycle', () => {
  it('preloads once, recomputes on the running world, locks the commit and acknowledges readiness', async () => {
    const { game, store } = setup();
    let ready!: () => void;
    const load = vi.fn(
      () =>
        new Promise<void>(resolve => {
          ready = resolve;
        })
    );
    const lifecycle = createVesselPurchaseLifecycle(store, game, vi.fn(), load);
    const source = store.getState().world!;
    expect(lifecycle.transport()).toBe(true);
    expect(lifecycle.transport()).toBe(false);
    expect(load).toHaveBeenCalledOnce();
    expect(store.getState().world).toBe(source);
    expect(lifecycle.pausesWorld()).toBe(false);
    store.getState().advanceWorld(IDLE_PLAYER_CONTROLS);
    const live = store.getState().world!;
    ready();
    await flush();
    const next = store.getState().world!;
    expect(next.tick).toBe(live.tick);
    expect(next.randomState).toBe(live.randomState + 1);
    expect(next.governmentVictory).toEqual({ governmentId: 71 });
    expect(selectPlayerEntity(next).definitionId).toBe(3);
    expect(lifecycle.pausesWorld()).toBe(true);
    expect(() => store.getState().captureSaveSnapshot()).toThrow('Vessel replacement');
    expect(store.getState().transportToSurface()).toBe(false);
    lifecycle.onViewReady(1);
    expect(lifecycle.isBusy()).toBe(true);
    lifecycle.onViewReady(3);
    expect(lifecycle.isBusy()).toBe(false);
    expect(store.getState().captureSaveSnapshot().world).toEqual(next);
    lifecycle.dispose();
    expect(store.getState().world).toBe(next);
  });

  it.each(['assets', 'view', 'dispose'] as const)(
    'preserves or restores the exact source on %s failure',
    async failure => {
      const { game, store } = setup();
      const source = store.getState().world;
      const lifecycle = createVesselPurchaseLifecycle(store, game, vi.fn(), async () => {
        if (failure === 'assets') throw Error('offline');
      });
      lifecycle.transport();
      await flush();
      if (failure === 'view') lifecycle.onViewError(Error('device lost'), 3);
      if (failure === 'dispose') lifecycle.dispose();
      expect(store.getState().world).toBe(source);
      expect(store.getState().world!.governmentVictory).toBeUndefined();
      expect(() => store.getState().captureSaveSnapshot()).not.toThrow();
      if (failure !== 'dispose') expect(lifecycle.getSnapshot().error).not.toContain('purchase');
      lifecycle.dispose();
    }
  );

  it('rejects a different live reward hull without publishing any Transport effects', async () => {
    let hull = 3;
    const { game, store } = setup(() => hull);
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
    const source = store.getState().world;
    lifecycle.transport();
    hull = 1;
    ready();
    await flush();
    expect(store.getState().world).toBe(source);
    expect(lifecycle.isBusy()).toBe(false);
    expect(lifecycle.getSnapshot().error).toContain('Transport');
    expect(lifecycle.getSnapshot().error).not.toContain('purchase');
    lifecycle.dispose();
  });

  it('ignores a delayed completion after session replacement and after disposal', async () => {
    const { game, store } = setup();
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
    lifecycle.transport();
    store.getState().restartGame();
    const restarted = store.getState().world;
    ready();
    await flush();
    expect(store.getState().world).toBe(restarted);
    expect(lifecycle.getSnapshot().error).toContain('Transport');
    lifecycle.transport();
    lifecycle.dispose();
    lifecycle.activate();
    ready();
    await flush();
    expect(store.getState().world).toBe(restarted);
    lifecycle.dispose();
  });

  it('settles a no-refit award synchronously without announcing a vessel replacement', () => {
    const hull = null;
    const { game, store } = setup(() => hull);
    const load = vi.fn(async () => {});
    const lifecycle = createVesselPurchaseLifecycle(store, game, vi.fn(), load);
    const before = store.getState().world!;
    expect(lifecycle.transport()).toBe(true);
    expect(load).not.toHaveBeenCalled();
    expect(lifecycle.isBusy()).toBe(false);
    expect(store.getState().world!.governmentVictory).toEqual({ governmentId: 71 });
    expect(store.getState().world!.randomState).toBe(before.randomState + 1);
    expect(lifecycle.getSnapshot().playerVesselRevision).toBe(0);
    expect(() => store.getState().captureSaveSnapshot()).not.toThrow();
    lifecycle.dispose();
  });

  it('confirms a same-hull refit only after renderer readiness and rolls back a failed attempt silently', async () => {
    const { game, store } = setup(() => 1);
    const load = vi.fn(async () => {});
    const lifecycle = createVesselPurchaseLifecycle(store, game, vi.fn(), load);
    const source = store.getState().world;
    expect(lifecycle.transport()).toBe(true);
    await flush();
    expect(load).toHaveBeenCalledOnce();
    expect(lifecycle.pausesWorld()).toBe(true);
    expect(lifecycle.getSnapshot().playerVesselRevision).toBe(0);
    lifecycle.onViewError(Error('device lost'), 1);
    expect(store.getState().world).toBe(source);
    expect(lifecycle.getSnapshot().playerVesselRevision).toBe(0);
    lifecycle.transport();
    await flush();
    expect(selectPlayerEntity(store.getState().world!).condition.energy).toBe(7);
    expect(lifecycle.getSnapshot().playerVesselRevision).toBe(0);
    lifecycle.onViewReady(1);
    expect(lifecycle.isBusy()).toBe(false);
    expect(lifecycle.getSnapshot().playerVesselRevision).toBe(1);
    expect(store.getState().world!.governmentVictory).toEqual({ governmentId: 71 });
    expect(() => store.getState().captureSaveSnapshot()).not.toThrow();
    lifecycle.dispose();
  });

  it('rejects a mismatched expected hull in the store and recovers when preload throws synchronously', () => {
    const { game, store } = setup();
    const source = store.getState().world;
    expect(store.getState().transportToSurfaceWithRefit(1)).toBeNull();
    expect(store.getState().world).toBe(source);
    const lifecycle = createVesselPurchaseLifecycle(store, game, vi.fn(), () => {
      throw Error('no loader');
    });
    lifecycle.transport();
    expect(store.getState().world).toBe(source);
    expect(lifecycle.isBusy()).toBe(false);
    expect(lifecycle.getSnapshot().error).toContain('no loader');
    lifecycle.dispose();
  });
});
