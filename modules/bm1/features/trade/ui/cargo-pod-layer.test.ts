import { Assets, Container, Texture } from 'pixi.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import type { SpatialSnapshot } from '@engine/rendering/contracts/spatial-presentation';
import { selectPlayerEntity } from '@engine/simulation/model/world-state';
import pack from '../../../public/game/module.json';
import { rules } from '../../../rules';
import { runtimeAssetUrl } from '../../../shell/artwork/runtime-assets';
import { cargoPodArt } from './cargo-pod-content';
import { createCargoPodEffects } from './cargo-pod-effects';
import { prepareCargoPodLayer } from './cargo-pod-layer';

afterEach(() => {
  Assets.cache.remove(runtimeAssetUrl(cargoPodArt.image));
  vi.restoreAllMocks();
});
function setup(differentAttachedWorld = false) {
  Assets.cache.set(runtimeAssetUrl(cargoPodArt.image), Texture.EMPTY);
  vi.spyOn(Math, 'random').mockReturnValue(0);
  const store = createAppStore(createGameModule(pack, rules));
  store.getState().startGame('earth-officer');
  const preview = store.getState().world!;
  const world = differentAttachedWorld
    ? {
        ...preview,
        tick: preview.tick + 10,
        entities: preview.entities.map(entity => {
          if (entity.kind === 'planet') return { ...entity, id: `${entity.id}-committed` };
          if (entity.kind === 'player-ship')
            return {
              ...entity,
              location: {
                ...entity.location,
                position: { x: entity.location.position.x + 123, y: entity.location.position.y + 456 },
              },
            };
          return entity;
        }),
      }
    : preview;
  let state: SpatialSnapshot = { world, sessionRevision: 1 };
  const listeners = new Set<(state: SpatialSnapshot) => void>();
  const effects = createCargoPodEffects();
  const container = new Container();
  const layer = prepareCargoPodLayer(preview, effects).create({
    container,
    source: {
      getState: () => state,
      subscribe: listener => {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
    },
    intents: { activate: vi.fn(), selectTarget: vi.fn() },
  });
  const publish = (next: SpatialSnapshot) => {
    state = next;
    listeners.forEach(listener => listener(next));
  };
  const render = (display = true) =>
    layer.render({
      world: state.world!,
      alpha: 1,
      zoom: 1,
      camera: selectPlayerEntity(world).location.position,
      display,
    });
  return { world, effects, container, layer, publish, render, listeners };
}

describe('cargo pod scene lifetime', () => {
  it('uses the attached destination when its identity, camera and tick differ from the prepared preview', () => {
    const h = setup(true);
    h.effects.spawn();
    h.publish({ world: { ...h.world, tick: h.world.tick + 1 }, sessionRevision: 1 });
    h.render();
    const root = h.container.children[0]!;
    expect(root.visible).toBe(true);
    expect([root.x, root.y, root.alpha]).toEqual([298, 195, 0.99]);
    h.effects.spawn();
    h.render();
    expect(root.visible).toBe(true);
    expect(root.alpha).toBe(1);
    h.layer.dispose();
  });
  it('does not reposition a moving pod when zoom changes between ticks', () => {
    const h = setup();
    const player = selectPlayerEntity(h.world);
    const moved = (tick: number, x: number, cameraZoom: number) => ({
      ...h.world,
      tick,
      cameraZoom,
      entities: h.world.entities.map(entity =>
        entity.id === player.id
          ? {
              ...player,
              location: {
                ...player.location,
                position: { x: player.location.position.x + x, y: player.location.position.y },
              },
            }
          : entity
      ),
    });
    h.effects.spawn();
    h.publish({ world: moved(h.world.tick + 1, 10, 1), sessionRevision: 1 });
    h.render();
    const root = h.container.children[0]!;
    expect(root.x).toBe(288);
    h.publish({ world: moved(h.world.tick + 1, 10, 2), sessionRevision: 1 });
    h.render();
    expect(root.x).toBe(288);
    const next = moved(h.world.tick + 2, 20, 2);
    h.publish({ world: next, sessionRevision: 1 });
    h.layer.render({ world: next, alpha: 0.5, zoom: 2, camera: player.location.position, display: true });
    expect(root.x).toBe(285.5);
    h.render();
    expect(root.x).toBe(283);
    h.layer.dispose();
  });
  it('draws one original bitmap, replaces it, fades and never mutates the world', () => {
    const h = setup();
    const snapshot = structuredClone(h.world);
    h.effects.spawn();
    h.render();
    const root = h.container.children[0]!;
    expect(root.visible).toBe(true);
    expect([root.x, root.y, root.alpha]).toEqual([298, 195, 1]);
    h.publish({ world: { ...h.world, tick: h.world.tick + 50 }, sessionRevision: 1 });
    h.render();
    expect(root.alpha).toBe(0.5);
    expect(root.angle).toBeCloseTo(500);
    h.effects.spawn();
    h.render();
    expect(root.alpha).toBe(1);
    expect(h.container.children).toHaveLength(1);
    h.publish({ world: { ...h.world, tick: h.world.tick + 150 }, sessionRevision: 1 });
    h.render();
    expect(root.visible).toBe(false);
    expect(h.world).toEqual(snapshot);
    h.layer.dispose();
  });
  it.each(['travel', 'reload', 'reset', 'departure'] as const)('clears for %s and disposes subscriptions', reason => {
    const h = setup();
    h.effects.spawn();
    h.render();
    if (reason === 'travel')
      h.publish({
        world: { ...h.world, entities: h.world.entities.filter(entity => entity.kind !== 'planet') },
        sessionRevision: 1,
      });
    if (reason === 'reload') h.publish({ world: h.world, sessionRevision: 2 });
    if (reason === 'reset') h.layer.reset(h.world);
    if (reason === 'departure') h.effects.clear();
    h.render();
    expect(h.container.children[0]!.visible).toBe(false);
    h.layer.dispose();
    expect(h.listeners.size).toBe(0);
    expect(() => h.effects.spawn()).not.toThrow();
  });
  it('captures without advancing age or drawing more randomness', () => {
    const h = setup();
    h.effects.spawn();
    const calls = vi.mocked(Math.random).mock.calls.length;
    h.render(false);
    h.render(false);
    expect(h.container.children[0]!.alpha).toBe(1);
    expect(vi.mocked(Math.random).mock.calls.length).toBe(calls);
    h.layer.dispose();
  });
});
