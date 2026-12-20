import { Assets, Container, Sprite, Texture, TextureSource } from 'pixi.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import type { AsteroidState } from '@engine/features/asteroids/asteroids-state';
import type { SpatialSnapshot } from '@engine/rendering/contracts/spatial-presentation';
import { createPixiSceneDefinition } from '@engine/rendering/pixi/configuration';
import { worldToScreen } from '@engine/rendering/shared/world-camera';
import type { WorldState } from '@engine/simulation/model/world-state';
import pack from '../../public/game/module.json';
import spatial from '../../public/game/spatial.json';
import { rules } from '../../rules';
import { runtimeAssetUrl } from '../artwork/runtime-assets';
import { asteroidArt } from './asteroid-content';
import { prepareAsteroidLayer } from './asteroid-layer';

const asteroid = (id = 'a', artType = 1): AsteroidState => ({
  id,
  artType,
  position: { x: 0, y: 0 },
  scalePercent: 50,
  spinDegreesPerTick: 2,
  ageTicks: 10,
  phase: 'drifting',
  harvestFrame: null,
  stagePosition: null,
});
afterEach(() =>
  [...asteroidArt.art, ...asteroidArt.flash].forEach(row => Assets.cache.remove(runtimeAssetUrl(row.image)))
);
function fixture(objects = [asteroid()], absent = false) {
  [...asteroidArt.art, ...asteroidArt.flash].forEach(row => {
    const width = 'width' in row ? row.width : 100,
      height = 'height' in row ? row.height : 100;
    Assets.cache.set(runtimeAssetUrl(row.image), new Texture({ source: new TextureSource({ width, height }) }));
  });
  const game = createGameModule(pack, rules),
    store = createAppStore(game);
  store.getState().startGame('earth-officer');
  let world: WorldState = {
    ...store.getState().world!,
    asteroids: absent ? undefined : { visitId: 'v', enteredTick: 0, nextSerial: 4, objects },
  };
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
  const container = new Container(),
    intents = { selectTarget: vi.fn(), activate: vi.fn(), releaseAsteroid: vi.fn() };
  const definition = createPixiSceneDefinition(game.definition, spatial),
    prepared = prepareAsteroidLayer(world, definition);
  const layer = prepared.create({ container, source, intents });
  const publish = (next: WorldState, sessionRevision = 1) => {
    world = next;
    listeners.forEach(listener => listener({ world, sessionRevision }));
  };
  const update = (rows: readonly AsteroidState[], ticks = 1) =>
    publish({ ...world, tick: world.tick + ticks, asteroids: { ...world.asteroids!, objects: rows } });
  const render = (zoom = 1, camera = { x: 0, y: 0 }, display = true, alpha = 1) =>
    layer.render({ world, camera, zoom, display, alpha });
  const center = worldToScreen({ x: 0, y: 0 }, { x: 0, y: 0 }, definition.viewport, 1);
  const click = (point = center, pointerId = 1) => {
    const event = { button: 0, pointerId } as PointerEvent;
    return [layer.pointer?.('pointerdown', point, event), layer.pointer?.('pointerup', point, event)];
  };
  return {
    layer,
    container,
    prepared,
    intents,
    update,
    render,
    click,
    center,
    listeners,
    publish,
    world: () => world,
    definition,
  };
}
describe('asteroid scene layer', () => {
  it('uses the three reachable registrations, signed flip and native bitmap dimensions', () => {
    const h = fixture([asteroid('a', 1), asteroid('b', 2), asteroid('c', 3)]);
    h.render();
    h.container.children.forEach((root, index) => {
      const art = asteroidArt.art[index]!,
        sprite = (root as Container).children[0] as Sprite;
      expect(sprite.position.x).toBe(art.transform.tx);
      expect(sprite.position.y).toBe(art.transform.ty);
      expect(sprite.scale.x).toBeCloseTo(art.transform.a);
      expect(sprite.scale.y).toBeCloseTo(art.transform.d);
      expect(root.rotation).toBeCloseTo((20 * Math.PI) / 180);
    });
    expect(h.prepared.assets).toHaveLength(17);
    h.layer.dispose();
  });
  it.each([1, 2, 4])('scales artwork, flash and picking with zoom %s', zoom => {
    const h = fixture();
    h.render(zoom);
    const root = h.container.children[0]!;
    expect(root.scale.x).toBe(0.5 / zoom);
    const center = worldToScreen({ x: 0, y: 0 }, { x: 0, y: 0 }, h.definition.viewport, zoom);
    expect(h.click(center)).toEqual([true, true]);
    expect(h.intents.releaseAsteroid).toHaveBeenCalledWith('a');
    expect(h.click({ x: center.x + 30 / zoom, y: center.y })).toEqual([false, false]);
    h.update([{ ...asteroid(), phase: 'harvesting', stagePosition: h.center, harvestFrame: 9 }]);
    h.render(zoom);
    expect((root as Container).children[1]!.visible).toBe(true);
    expect(root.scale.x).toBe(0.5 / zoom);
    h.layer.dispose();
  });
  it('consumes both pointer phases over the last attached art, protecting ships beneath it', () => {
    const h = fixture([asteroid('older'), asteroid('newer')]);
    h.render();
    expect(h.click()).toEqual([true, true]);
    expect(h.intents.releaseAsteroid).toHaveBeenCalledExactlyOnceWith('newer');
    h.layer.dispose();
  });
  it('interpolates spin between ticks and picks the rotated, mirrored bitmap envelope', () => {
    const h = fixture();
    h.update([{ ...asteroid(), ageTicks: 11 }]);
    h.render(1, { x: 0, y: 0 }, true, 0.5);
    const root = h.container.children[0]!;
    expect(root.rotation).toBeCloseTo((21 * Math.PI) / 180);
    const art = asteroidArt.art[0]!,
      m = art.transform;
    const point = (bx: number, by: number) => {
      const x = m.a * bx + m.tx,
        y = m.d * by + m.ty;
      return {
        x: h.center.x + 0.5 * (x * Math.cos(root.rotation) - y * Math.sin(root.rotation)),
        y: h.center.y + 0.5 * (x * Math.sin(root.rotation) + y * Math.cos(root.rotation)),
      };
    };
    expect(h.click(point(art.width - 1, art.height - 1))).toEqual([true, true]);
    expect(h.click(point(art.width + 1, art.height / 2))).toEqual([false, false]);
    h.layer.dispose();
  });
  it('hits art only through frame 9 and never hits the wider flash', () => {
    const h = fixture();
    [3, 8, 9, 10, 15, 16].forEach(frame => {
      h.update([{ ...asteroid(), phase: 'harvesting', stagePosition: h.center, harvestFrame: frame }]);
      h.render();
      expect(h.click()).toEqual(frame <= 9 ? [true, true] : [false, false]);
      expect((h.container.children[0] as Container).children[0]!.visible).toBe(frame <= 9);
      expect(h.click({ x: h.center.x + 25, y: h.center.y })).toEqual([false, false]);
    });
    h.layer.dispose();
  });
  it('keeps intercepting displayed frame 9 until frame 10 is rendered', () => {
    const h = fixture();
    h.update([{ ...asteroid(), phase: 'harvesting', stagePosition: h.center, harvestFrame: 9 }]);
    h.render();
    h.update([{ ...asteroid(), phase: 'harvesting', stagePosition: h.center, harvestFrame: 10 }]);
    expect(h.click()).toEqual([true, true]);
    expect(h.intents.releaseAsteroid).toHaveBeenCalledExactlyOnceWith('a');
    h.render();
    expect(h.click()).toEqual([false, false]);
    h.layer.dispose();
  });
  it('keeps a harvesting asteroid fixed on stage throughout zoom and camera interpolation', () => {
    const h = fixture();
    const rock: AsteroidState = {
      ...asteroid(),
      position: { x: 100, y: 0 },
      phase: 'harvesting',
      harvestFrame: 6,
      stagePosition: { x: h.center.x + 100, y: h.center.y },
    };
    h.publish({
      ...h.world(),
      cameraZoom: 1,
      entities: h
        .world()
        .entities.map(entity =>
          entity.kind === 'player-ship'
            ? { ...entity, location: { ...entity.location, position: { x: 0, y: 0 } } }
            : entity
        ),
      asteroids: { ...h.world().asteroids!, objects: [rock] },
    });
    h.layer.reset(h.world());
    h.render();
    const root = h.container.children[0]!;
    const point = { x: root.position.x, y: root.position.y };
    expect(point).toEqual({ x: h.center.x + 100, y: h.center.y });
    [2, 4, 1].forEach(zoom => {
      h.publish({ ...h.world(), cameraZoom: zoom });
      [0, 0.5, 1].forEach(alpha => {
        h.render(zoom, { x: 0, y: 0 }, true, alpha);
        expect(root.position.x).toBe(point.x);
        expect(root.position.y).toBe(point.y);
        expect(root.scale.x).toBe(0.5 / zoom);
      });
      h.update([{ ...rock, position: { x: 40 + 100 * zoom, y: -20 } }]);
      [0, 0.5, 1].forEach(alpha => {
        h.render(zoom, { x: 40 * alpha, y: -20 * alpha }, true, alpha);
        expect(root.position.x).toBe(point.x);
        expect(root.position.y).toBe(point.y);
      });
    });
    h.layer.dispose();
  });
  it('plays each prepared flash frame at source registration and follows the frozen screen projection', () => {
    const h = fixture();
    asteroidArt.flash.forEach(frame => {
      const camera = { x: 30, y: -20 };
      h.update([
        { ...asteroid(), position: camera, phase: 'harvesting', stagePosition: h.center, harvestFrame: frame.frame },
      ]);
      h.render(1, camera);
      const root = h.container.children[0] as Container,
        flash = root.children[1] as Sprite;
      expect(root.position.x).toBe(h.center.x);
      expect(root.position.y).toBe(h.center.y);
      expect(flash.texture).toBe(Assets.get(runtimeAssetUrl(frame.image)));
      expect(flash.position.x).toBe(-50);
      expect(flash.position.y).toBe(-50);
      expect(root.rotation).toBeCloseTo((20 * Math.PI) / 180);
    });
    h.layer.dispose();
  });
  it('keeps picking on the displayed camera during a capture and rejects stale publications', () => {
    const h = fixture();
    h.render();
    h.render(4, { x: 500, y: 500 }, false);
    expect(h.click()).toEqual([true, true]);
    h.publish(h.world(), 2);
    expect(h.click()).toEqual([false, false]);
    h.layer.dispose();
  });
  it('removes expired sprites, resets input, and disposes subscription and children once', () => {
    const h = fixture();
    h.render();
    const root = h.container.children[0]!;
    h.update([]);
    h.render();
    expect(root.destroyed).toBe(true);
    h.layer.reset(h.world());
    expect(h.click()).toEqual([false, false]);
    h.layer.dispose();
    h.layer.dispose();
    expect(h.listeners.size).toBe(0);
    expect(h.container.destroyed).toBe(true);
  });
  it('prepares no content without the capability', () => {
    const h = fixture([], true);
    h.render();
    expect(h.prepared.assets).toEqual([]);
    expect(h.container.children).toEqual([]);
    h.layer.dispose();
  });
});
