import { expect, it, vi } from 'vitest';
import data from '../../modules/demo/public/game/module.json';
import { rules } from '../../modules/demo/rules';
import { createGameModule } from '../../src/content/game-module';
import { createDeferredGameplay, type GameplayClient } from '../../src/ui/module-client';
import { createTestSpatial } from '../fixtures/spatial-presentation';

function fixture(): GameplayClient {
  return { GameplayPresentation: () => null, spatial: createTestSpatial(createGameModule(data, rules).definition) };
}

it('does not prepare gameplay for entry and shares one successful preparation', async () => {
  const prepared = fixture();
  const load = vi.fn(async () => prepared);
  const client = createDeferredGameplay(load);
  expect(load).not.toHaveBeenCalled();
  const first = client.loadGameplay();
  expect(client.loadGameplay()).toBe(first);
  expect(await first).toEqual({ ...prepared, travelOptions: { departureDurationMs: 0 } });
  expect(await client.loadGameplay()).toBe(await first);
  expect(load).toHaveBeenCalledOnce();
  client.dispose();
});

it('retries rejected preparation without caching its failure', async () => {
  const prepared = fixture();
  const load = vi
    .fn<() => Promise<GameplayClient>>()
    .mockRejectedValueOnce(new Error('Spatial data unavailable'))
    .mockResolvedValueOnce(prepared);
  const client = createDeferredGameplay(load);
  await expect(client.loadGameplay()).rejects.toThrow('Spatial data unavailable');
  expect(await client.loadGameplay()).toMatchObject(prepared);
  expect(load).toHaveBeenCalledTimes(2);
  client.dispose();
});

it('disposes a late prepared adapter after page exit and rejects later requests', async () => {
  const prepared = fixture();
  const dispose = vi.spyOn(prepared.spatial, 'dispose');
  let complete!: (value: GameplayClient) => void;
  const client = createDeferredGameplay(
    () =>
      new Promise(resolve => {
        complete = resolve;
      })
  );
  const pending = client.loadGameplay();
  await Promise.resolve();
  client.dispose();
  complete(prepared);
  await expect(pending).rejects.toThrow('disposed');
  client.dispose();
  expect(dispose).toHaveBeenCalledOnce();
  await expect(client.loadGameplay()).rejects.toThrow('disposed');
});

it.each([
  { deathHoldDurationMs: -1 },
  { deathHoldDurationMs: NaN },
  { deathHoldDurationMs: Infinity },
  { deathHoldDurationMs: 60001 },
  { travelPresentation: { departureDurationMs: -1 } },
])('releases an invalid prepared client and permits corrected preparation (options=%s)', async options => {
  const invalid: GameplayClient = {
    ...fixture(),
    GameplayPresentation: Object.assign(() => null, options),
  };
  const dispose = vi.spyOn(invalid.spatial, 'dispose');
  const load = vi.fn<() => Promise<GameplayClient>>().mockResolvedValueOnce(invalid).mockResolvedValueOnce(fixture());
  const client = createDeferredGameplay(load);
  await expect(client.loadGameplay()).rejects.toThrow();
  expect(dispose).toHaveBeenCalledOnce();
  await expect(client.loadGameplay()).resolves.toBeDefined();
  client.dispose();
});

it('disposes successful preparation exactly once', async () => {
  const prepared = fixture();
  const dispose = vi.spyOn(prepared.spatial, 'dispose');
  const client = createDeferredGameplay(async () => prepared);
  await client.loadGameplay();
  client.dispose();
  client.dispose();
  expect(dispose).toHaveBeenCalledOnce();
});
