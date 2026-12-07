/** Independent fake adapter verifies ownership without allocating graphics. */
import { expect, it, vi } from 'vitest';
import data from '../../modules/demo/public/game/module.json';
import { rules } from '../../modules/demo/rules';
import { createAppStore } from '../../src/app/app-store';
import { createScenePreparation } from '../../src/app/scene-preparation';
import { createTravelLifecycle } from '../../src/app/travel-lifecycle';
import { createGameModule } from '../../src/content/game-module';
import type { PreparedSpatialScene, ScenePreparationRequest } from '../../src/rendering/contracts/spatial-presentation';

function setup(seed: () => number = () => 17) {
  const game = createGameModule(data, rules);
  const store = createAppStore(game);
  store.getState().startGame('surveyor');
  const requests: ScenePreparationRequest[] = [];
  const owners: PreparedSpatialScene[] = [];
  const finish: Array<{ resolve: (scene: PreparedSpatialScene) => void; reject: (error: Error) => void }> = [];
  const scenes = createScenePreparation(
    {
      prepareScene: request => {
        requests.push(request);
        return new Promise((resolve, reject) => finish.push({ resolve, reject }));
      },
      dispose: vi.fn(),
    },
    store.getState,
    seed
  );
  const resolve = (index: number) => {
    const owner = { attach: vi.fn(), dispose: vi.fn() };
    owners[index] = owner;
    finish[index]!.resolve(owner);
    return owner;
  };
  const reject = (index: number) => finish[index]!.reject(new Error('Destination assets are unavailable.'));
  const travel = createTravelLifecycle(store, game, { departureDurationMs: 0 }, vi.fn(), scenes);
  const depart = (id: number) => {
    store.getState().selectDestination({ destinationSystemId: id });
    travel.depart();
  };
  return { store, scenes, requests, resolve, reject, travel, depart };
}

it('shares one preflight/attachment choice and releases a prepared lease exactly once', async () => {
  const { store, scenes, requests, resolve } = setup();
  const world = store.getState().world!;
  const prepared = scenes.prepare(world);
  await Promise.resolve();
  const owner = resolve(0);
  await prepared;
  const lease = await scenes.acquire(world);
  expect(requests).toHaveLength(1);
  expect(requests[0]!.cosmeticSeed).toBe(17);
  expect(lease.owner).toBe(owner);
  expect(owner.dispose).not.toHaveBeenCalled();
  lease.release();
  lease.release();
  scenes.cancel();
  expect(owner.dispose).toHaveBeenCalledOnce();
  expect(lease.isCurrent()).toBe(false);
});

it('disposes an unabortable cancelled preparation after its late completion', async () => {
  const { store, scenes, requests, resolve } = setup();
  const pending = scenes.prepare(store.getState().world!);
  const rejected = expect(pending).rejects.toThrow('superseded');
  await Promise.resolve();
  scenes.cancel();
  expect(requests[0]!.signal.aborted).toBe(true);
  const owner = resolve(0);
  await rejected;
  expect(owner.dispose).toHaveBeenCalledOnce();
});

it('keeps cancelled attachment resources alive until the outstanding lease releases', async () => {
  const { store, scenes, resolve } = setup();
  const pending = scenes.acquire(store.getState().world!);
  await Promise.resolve();
  scenes.cancel();
  const owner = resolve(0);
  const lease = await pending;
  expect(lease.isCurrent()).toBe(false);
  expect(owner.dispose).not.toHaveBeenCalled();
  lease.release();
  expect(owner.dispose).toHaveBeenCalledOnce();
});

it('gives same-hull replacement a distinct generation and rejects retired authority', async () => {
  const { store, scenes, requests, resolve } = setup();
  const world = store.getState().world!;
  const first = scenes.acquire(world);
  await Promise.resolve();
  resolve(0);
  const old = await first;
  const refit = scenes.prepare(world);
  await Promise.resolve();
  resolve(1);
  await refit;
  const next = await scenes.acquire(world);
  expect(requests).toHaveLength(2);
  expect(next.generation).toBeGreaterThan(old.generation);
  expect(old.isCurrent()).toBe(false);
  expect(next.isCurrent()).toBe(true);
  old.release();
  next.release();
});

it('keeps the origin cosmetic seed after rejected destination preload and a refit', async () => {
  let draws = 0;
  const { store, scenes, requests, resolve, reject, travel, depart } = setup(() => ++draws);
  const pending = scenes.acquire(store.getState().world!);
  await Promise.resolve();
  resolve(0);
  const origin = await pending;
  depart(2);
  await Promise.resolve();
  reject(1);
  await vi.waitFor(() => expect(travel.getSnapshot().errorKind).toBe('assets'));
  expect(origin.isCurrent()).toBe(true);
  const refit = scenes.prepare(store.getState().world!);
  await Promise.resolve();
  resolve(2);
  await refit;
  expect(requests.map(request => request.cosmeticSeed)).toEqual([1, 2, 1]);
  origin.release();
  scenes.cancel();
});

it('promotes a destination seed on readiness and draws afresh for a genuine return, restart and restore', async () => {
  let draws = 0;
  const { store, scenes, requests, resolve, travel, depart } = setup(() => ++draws);
  const prepare = async () => {
    const ready = scenes.prepare(store.getState().world!);
    await Promise.resolve();
    resolve(requests.length - 1);
    await ready;
  };
  const jump = async (id: number) => {
    depart(id);
    await Promise.resolve();
    resolve(requests.length - 1);
    await vi.waitFor(() => expect(travel.getSnapshot().phase).toBe('arriving'));
    const lease = await scenes.acquire(store.getState().world!);
    travel.onViewReady(id);
    travel.dismiss();
    lease.release();
  };
  await prepare();
  await prepare();
  await jump(2);
  await prepare();
  await jump(1);
  await prepare();
  const snapshot = store.getState().captureSaveSnapshot();
  store.getState().restartGame();
  await prepare();
  store.getState().restoreSaveSnapshot(snapshot);
  await prepare();
  expect(requests.map(request => request.cosmeticSeed)).toEqual([1, 1, 2, 2, 3, 3, 4, 5]);
  scenes.cancel();
});

it.each(['cancel before publication', 'roll back after publication'])(
  'keeps the origin visit after %s with a prepared destination',
  async failure => {
    let draws = 0;
    const { store, scenes, requests, resolve, travel, depart } = setup(() => ++draws);
    const origin = scenes.prepare(store.getState().world!);
    await Promise.resolve();
    resolve(0);
    await origin;
    depart(2);
    await Promise.resolve();
    resolve(1);
    if (failure === 'cancel before publication') travel.dispose();
    if (failure === 'roll back after publication') {
      await vi.waitFor(() => expect(travel.getSnapshot().phase).toBe('arriving'));
      travel.onViewError(new Error('Unable to attach.'), 2);
    }
    const refit = scenes.prepare(store.getState().world!);
    await Promise.resolve();
    resolve(2);
    await refit;
    expect(requests.map(request => request.cosmeticSeed)).toEqual([1, 2, 1]);
    scenes.cancel();
  }
);
