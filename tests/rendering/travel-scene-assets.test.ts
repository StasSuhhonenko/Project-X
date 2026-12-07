/** Destination assets are a failure gate before authoritative travel commits. */
import { describe, expect, it, vi } from 'vitest';
import { createAppStore } from '../../src/app/app-store';
import { preloadTravelScene } from '../../src/rendering/pixi/travel-scene-assets';
import { rules } from '../fixtures/quiet-demo-rules';
import { createRenderingFixture, demoRenderingSource as demo } from '../fixtures/rendering-module';

const load = vi.hoisted(() => vi.fn());
vi.mock('pixi.js', () => ({ Assets: { load } }));

describe('travel scene preflight', () => {
  it('preloads absent replacement types and rejects their failed images without changing the world', async () => {
    const authored = structuredClone(demo);
    Object.assign(authored.lifecycle, { spawnShipDefinitionIds: [1], maximumSpawnsPerDeath: 1 });
    authored.visuals.entities.find(visual => visual.entityDefinitionId === 1)!.image = 'assets/relief-kite.svg';
    const gameModule = createRenderingFixture(authored, { ...rules, validateGeneratedActor: () => true });
    const store = createAppStore(gameModule);
    store.getState().startGame('lifecycle-survey');
    const source = store.getState().world!;
    expect(source.entities.some(entity => entity.kind !== 'planet' && entity.definitionId === 1)).toBe(false);
    load.mockImplementation(async (path: string) => {
      if (path.endsWith('relief-kite.svg')) throw new Error('Future defender image unavailable');
      return {};
    });
    await expect(preloadTravelScene(source, gameModule.definition)).rejects.toThrow(
      'Future defender image unavailable'
    );
    expect(store.getState().world).toBe(source);
    load.mockResolvedValue({});
    await expect(preloadTravelScene(source, gameModule.definition)).resolves.toBeUndefined();
    expect(load.mock.calls.filter(([path]) => path.endsWith('relief-kite.svg'))).toHaveLength(2);
    load.mockReset();
  });

  it('reports a failed destination image and succeeds on retry', async () => {
    const gameModule = createRenderingFixture(demo, rules);
    const store = createAppStore(gameModule);
    store.getState().startGame('surveyor');
    store.getState().selectDestination({ destinationSystemId: 2 });
    const destination = store.getState().travelToSelectedDestination()!;
    load.mockRejectedValueOnce(new Error('image unavailable'));
    load.mockResolvedValue({});
    await expect(preloadTravelScene(destination, gameModule.definition)).rejects.toThrow('image unavailable');
    await expect(preloadTravelScene(destination, gameModule.definition)).resolves.toBeUndefined();
    expect(load.mock.calls.map(([path]) => path)).toContain('/game/assets/planets/copper-vale.svg');
    load.mockReset();
  });
});
