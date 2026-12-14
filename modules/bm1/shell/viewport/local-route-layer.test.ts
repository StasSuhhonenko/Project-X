import { Assets, Container, Sprite, Texture } from 'pixi.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import { selectLocalRouteObjects } from '@engine/features/travel/local-routes';
import type { SpatialSnapshot } from '@engine/rendering/contracts/spatial-presentation';
import { createPixiSceneDefinition } from '@engine/rendering/pixi/configuration';
import { pickWorldContact } from '@engine/rendering/pixi/world-hit-test';
import { worldToScreen } from '@engine/rendering/shared/world-camera';
import type { WorldState } from '@engine/simulation/model/world-state';
import { specialLocationArt } from '../../features/travel/local-travel-content';
import pack from '../../public/game/module.json';
import spatial from '../../public/game/spatial.json';
import { rules } from '../../rules';
import { runtimeAssetUrl } from '../artwork/runtime-assets';
import { prepareLocalRouteLayer } from './local-route-layer';

afterEach(() => {
  [...specialLocationArt.wormhole.layers.map(layer => layer.image), specialLocationArt.nebula.image].forEach(image =>
    Assets.cache.remove(runtimeAssetUrl(image))
  );
  vi.restoreAllMocks();
});
function setup(systemId = 47) {
  [...specialLocationArt.wormhole.layers.map(layer => layer.image), specialLocationArt.nebula.image].forEach(image =>
    Assets.cache.set(runtimeAssetUrl(image), Texture.EMPTY)
  );
  const data = structuredClone(pack);
  data.starts.find(row => row.id === 'earth-officer')!.player.systemId = systemId;
  const game = createGameModule(data, rules);
  const store = createAppStore(game);
  store.getState().startGame('earth-officer');
  let world = store.getState().world!;
  const definition = createPixiSceneDefinition(game.definition, spatial);
  const listeners = new Set<(state: SpatialSnapshot) => void>();
  const source = {
    getState: () => ({ world, sessionRevision: 1 }),
    subscribe: (listener: (state: SpatialSnapshot) => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  const publish = (next: WorldState) => {
    world = next;
    listeners.forEach(listener => listener(source.getState()));
  };
  const container = new Container();
  const intents = { activate: vi.fn(), selectTarget: vi.fn(), releaseLocalObject: vi.fn(), hint: vi.fn() };
  const prepared = prepareLocalRouteLayer(world, definition);
  const layer = prepared.create({ container, source, intents });
  const object = selectLocalRouteObjects(world, rules)?.[0];
  const camera = object?.position ?? { x: 0, y: 0 };
  const render = (alpha = 1, zoom = 1, display = true) => layer.render({ world, alpha, zoom, camera, display });
  const tick = (aperturePercent: number) =>
    publish({
      ...world,
      tick: world.tick + 1,
      localRoutes: {
        ...world.localRoutes!,
        objects: world.localRoutes!.objects.map(object => ({ ...object, aperturePercent })),
      },
    });
  return { prepared, layer, container, intents, render, tick, source, publish, listeners, definition, camera };
}

describe('local route spatial layer', () => {
  it('lets an outer-only pointer select a ship without releasing the wormhole', () => {
    const h = setup();
    h.render();
    const center = worldToScreen(h.camera, h.camera, h.definition.viewport, 1);
    const point = { x: center.x + 100, y: center.y };
    const event = { button: 0, pointerId: 1 } as PointerEvent;
    const world = h.source.getState().world;
    const ship = world.entities.find(entity => entity.kind === 'npc-ship')!;
    const candidate: WorldState = {
      ...world,
      entities: world.entities.map(entity =>
        entity.id === ship.id
          ? { ...ship, location: { ...ship.location, position: { x: h.camera.x + 100, y: h.camera.y } } }
          : entity
      ),
    };
    const consumed = h.layer.pointer?.('pointerdown', point, event);
    expect(consumed).toBe(false);
    if (!consumed) {
      const contact = pickWorldContact(point, candidate, h.definition, {
        player: h.camera,
        zoom: 1,
        transforms: new Map([
          [ship.id, { x: h.camera.x + 100, y: h.camera.y, rotationDegrees: ship.location.rotationDegrees }],
        ]),
      });
      h.intents.selectTarget(contact?.id ?? null);
    }
    expect(h.intents.selectTarget).toHaveBeenCalledExactlyOnceWith(ship.id);
    expect(h.layer.pointer?.('pointerup', point, event)).toBe(false);
    expect(h.intents.releaseLocalObject).not.toHaveBeenCalled();
    expect(h.intents.hint).not.toHaveBeenCalledWith('Click to enter this wormhole...');
    h.layer.dispose();
  });
  it('rotates centred bitmap children inside authored transforms and interpolates fixed-tick aperture and age', () => {
    const h = setup();
    expect(new Set(h.prepared.assets)).toEqual(
      new Set(specialLocationArt.wormhole.layers.map(layer => runtimeAssetUrl(layer.image)))
    );
    const root = h.container.children[0] as Container;
    const children = root.children as Container[];
    expect(children).toHaveLength(3);
    children.forEach((child, index) => {
      const art = specialLocationArt.wormhole.layers[index]!;
      expect(child.position.x).toBeCloseTo(art.transform.tx);
      expect(child.position.y).toBeCloseTo(art.transform.ty);
      const bitmap = child.children[0] as Sprite;
      expect(bitmap.anchor.x).toBe(0.5);
      expect(bitmap.width).toBe(art.nativeSize.width);
    });
    h.tick(90);
    h.render(0.5, 2);
    expect(root.scale.x).toBeCloseTo(0.475);
    const screen = worldToScreen(h.camera, h.camera, h.definition.viewport, 2);
    expect(root.position.x).toBe(screen.x);
    expect(root.position.y).toBe(screen.y);
    children.forEach((child, index) =>
      expect((child.children[0] as Sprite).rotation).toBeCloseTo(
        (0.5 * specialLocationArt.wormhole.layers[index]!.rotationDegreesPerTick * Math.PI) / 180
      )
    );
    // Same-tick notices/selection never create another animation interval.
    h.publish({ ...h.source.getState().world });
    h.render(0.5, 2);
    expect(root.scale.x).toBeCloseTo(0.475);
    h.layer.reset(h.source.getState().world);
    h.render(0.25, 2);
    expect(root.scale.x).toBeCloseTo(0.45);
    h.layer.dispose();
    expect(h.listeners.size).toBe(0);
    expect(h.container.destroyed).toBe(true);
  });

  it('releases the displayed object without contact activation, updates hover across 50 and cancels on leave', () => {
    const h = setup();
    h.render();
    const point = worldToScreen(h.camera, h.camera, h.definition.viewport, 1);
    const pointer = (kind: Parameters<NonNullable<typeof h.layer.pointer>>[0], location = point, pointerId = 1) =>
      h.layer.pointer?.(kind, location, { button: 0, pointerId } as PointerEvent);
    pointer('pointermove');
    expect(h.intents.hint).toHaveBeenLastCalledWith('Click to enter this wormhole...');
    h.tick(50);
    h.render();
    expect(h.intents.hint).toHaveBeenLastCalledWith('This wormhole is closed...');
    expect(pointer('pointerdown')).toBe(true);
    pointer('pointerup');
    expect(h.intents.releaseLocalObject).toHaveBeenCalledExactlyOnceWith('wormhole');
    expect(h.intents.selectTarget).not.toHaveBeenCalled();
    expect(h.intents.activate).not.toHaveBeenCalled();
    pointer('pointerdown');
    pointer('pointerleave');
    pointer('pointerup');
    pointer('pointerdown');
    pointer('pointerup', point, 2);
    expect(h.intents.releaseLocalObject).toHaveBeenCalledOnce();
    pointer('pointermove', { x: point.x + 1000, y: point.y });
    expect(h.intents.hint).toHaveBeenLastCalledWith('');
    // A capture redraw must not replace the last displayed hit geometry.
    h.tick(100);
    h.render(1, 0.1, false);
    expect(pointer('pointerdown', { x: point.x + 200, y: point.y })).toBe(false);
    h.layer.dispose();
  });

  it.each([32, 33, 34])('draws the flagged system %i nebula in screen space above the scene', systemId => {
    const h = setup(systemId);
    expect(h.prepared.assets).toEqual([runtimeAssetUrl(specialLocationArt.nebula.image)]);
    const overlay = h.container.children[1] as Sprite;
    expect(overlay.alpha).toBe(0.25);
    expect(overlay.position.x).toBe(specialLocationArt.nebula.bounds.left);
    expect(overlay.position.y).toBe(specialLocationArt.nebula.bounds.top);
    h.render(0.2, 4);
    expect(overlay.position.x).toBe(specialLocationArt.nebula.bounds.left);
    expect(overlay.scale.x).not.toBe(0.25);
    h.layer.dispose();
  });

  it('adds no images or pickable ink in an ordinary system', () => {
    const h = setup(1);
    expect(h.prepared.assets).toEqual([]);
    h.render();
    expect(h.container.children[0]!.visible).toBe(false);
    expect(h.layer.pointer?.('pointerdown', { x: 300, y: 225 }, { button: 0, pointerId: 1 } as PointerEvent)).toBe(
      false
    );
    h.layer.dispose();
  });
});
