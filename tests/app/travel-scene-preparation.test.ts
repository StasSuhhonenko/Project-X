/** Delayed asset completion cannot authorize a stale scene commit. */
import { describe, expect, it, vi } from 'vitest';
import demo from '../../modules/demo/public/game/module.json';
import { rules } from '../../modules/demo/rules';
import { createAppStore } from '../../src/app/app-store';
import { prepareTravelScene } from '../../src/app/travel-scene-preparation';
import { createGameModule } from '../../src/content/game-module';

const gameModule = createGameModule(demo, rules);
const destination = (() => {
  const store = createAppStore(gameModule);
  store.getState().startGame('surveyor');
  store.getState().selectDestination({ destinationSystemId: 2 });
  return store.getState().travelToSelectedDestination()!;
})();

describe('travel scene preparation', () => {
  it('discards asset completion after cancellation and allows retry', async () => {
    let finish!: () => void;
    const load = vi.fn(
      () =>
        new Promise<void>(resolve => {
          finish = resolve;
        })
    );
    let current = true;
    const stale = prepareTravelScene(destination, gameModule.definition, () => current, load);
    current = false;
    finish();
    await expect(stale).resolves.toBe(false);
    current = true;
    const retry = prepareTravelScene(destination, gameModule.definition, () => current, load);
    finish();
    await expect(retry).resolves.toBe(true);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('propagates a load failure so the source world can remain active', async () => {
    const load = vi.fn().mockRejectedValue(new Error('offline'));
    await expect(prepareTravelScene(destination, gameModule.definition, () => true, load)).rejects.toThrow('offline');
  });
});
