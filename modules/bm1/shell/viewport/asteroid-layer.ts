import { Assets, Container, Sprite } from 'pixi.js';
import { selectAsteroids, type AsteroidView } from '@engine/features/asteroids/asteroids-view';
import type { PixiSceneDefinition } from '@engine/rendering/pixi/configuration';
import type { PixiSceneLayerPreparation } from '@engine/rendering/pixi/pixi-game-view';
import { worldToScreen } from '@engine/rendering/shared/world-camera';
import type { Position } from '@engine/simulation/model/entity-components';
import type { WorldState } from '@engine/simulation/model/world-state';
import { runtimeAssetUrl } from '../artwork/runtime-assets';
import { asteroidArt } from './asteroid-content';

export function prepareAsteroidLayer(world: WorldState, definition: PixiSceneDefinition): PixiSceneLayerPreparation {
  const present = selectAsteroids(world) !== null;
  const assets = present ? [...asteroidArt.art, ...asteroidArt.flash].map(row => runtimeAssetUrl(row.image)) : [];
  return {
    assets,
    create: ({ container, source, intents }) => {
      const attached = source.getState();
      const planetId = world.entities.find(entity => entity.kind === 'planet')?.id;
      let current = selectAsteroids(attached.world ?? world) ?? [];
      let previous = current;
      let tick = world.tick;
      let pressed: { id: string; pointer: number } | null = null;
      let disposed = false;
      const nodes = new Map<string, { root: Container; art: Sprite; flash: Sprite }>();
      let displayed: readonly { asteroid: AsteroidView; point: Position; scale: number; rotation: number }[] = [];
      const clear = () => {
        displayed = [];
        pressed = null;
      };
      const reset = (next: WorldState) => {
        current = selectAsteroids(next) ?? [];
        previous = current;
        tick = next.tick;
        clear();
      };
      const unsubscribe = source.subscribe(state => {
        if (
          !state.world ||
          state.sessionRevision !== attached.sessionRevision ||
          !state.world.entities.some(entity => entity.id === planetId)
        ) {
          current = [];
          previous = [];
          clear();
          return;
        }
        if (state.world.tick < tick) {
          reset(state.world);
          return;
        }
        if (state.world.tick > tick) previous = current;
        current = selectAsteroids(state.world) ?? [];
        tick = state.world.tick;
      });
      const hit = (point: Position) =>
        [...displayed].reverse().find(row => {
          const live = current.find(asteroid => asteroid.id === row.asteroid.id);
          // A newer tick can hide art before the next browser paint. Intercept
          // the art still on screen; the command owner checks live eligibility.
          if (!live || (row.asteroid.harvestFrame !== null && row.asteroid.harvestFrame > 9)) return false;
          const art = asteroidArt.art[row.asteroid.artType - 1];
          if (!art || row.scale <= 0) return false;
          const x = (point.x - row.point.x) / row.scale,
            y = (point.y - row.point.y) / row.scale;
          const c = Math.cos(row.rotation),
            s = Math.sin(row.rotation);
          const dx = x * c + y * s - art.transform.tx,
            dy = -x * s + y * c - art.transform.ty;
          const m = art.transform,
            determinant = m.a * m.d - m.b * m.c;
          const bx = (m.d * dx - m.c * dy) / determinant,
            by = (-m.b * dx + m.a * dy) / determinant;
          // Flash's movie-clip hit area is the transformed artwork envelope. The
          // surrounding transporter flash never enlarges the release target.
          return bx >= 0 && bx <= art.width && by >= 0 && by <= art.height;
        });
      return {
        reset,
        render: ({ alpha, camera, zoom, display }) => {
          if (disposed || !present) return;
          const ids = new Set(current.map(asteroid => asteroid.id));
          nodes.forEach((node, id) => {
            if (!ids.has(id)) {
              node.root.destroy({ children: true });
              nodes.delete(id);
            }
          });
          const drawn = current.map(asteroid => {
            let node = nodes.get(asteroid.id);
            if (!node) {
              node = { root: new Container(), art: new Sprite(), flash: new Sprite() };
              node.root.addChild(node.art, node.flash);
              container.addChild(node.root);
              nodes.set(asteroid.id, node);
            }
            const prior = previous.find(row => row.id === asteroid.id) ?? asteroid;
            // Harvesting freezes the source stage position. Projecting historical
            // world coordinates at a new zoom would move it between fixed ticks.
            const point =
              asteroid.stagePosition ??
              worldToScreen(
                {
                  x: prior.position.x + (asteroid.position.x - prior.position.x) * alpha,
                  y: prior.position.y + (asteroid.position.y - prior.position.y) * alpha,
                },
                camera,
                definition.viewport,
                zoom
              );
            const scale = asteroid.scalePercent / 100 / zoom;
            const rotation =
              ((asteroid.phase === 'harvesting'
                ? asteroid.rotationDegrees
                : prior.rotationDegrees + (asteroid.rotationDegrees - prior.rotationDegrees) * alpha) *
                Math.PI) /
              180;
            node.root.position.set(point.x, point.y);
            node.root.scale.set(scale);
            node.root.rotation = rotation;
            const art = asteroidArt.art[asteroid.artType - 1]!;
            node.art.texture = Assets.get(runtimeAssetUrl(art.image));
            const m = art.transform;
            node.art.position.set(m.tx, m.ty);
            node.art.scale.set(m.a, m.d);
            // Authored dimensions keep decoder resolution from changing the
            // source registration or the bitmap's visible size.
            node.art.width = art.width * Math.abs(m.a);
            node.art.height = art.height * Math.abs(m.d);
            node.art.visible = asteroid.harvestFrame === null || asteroid.harvestFrame <= 9;
            const flash = asteroidArt.flash.find(frame => frame.frame === asteroid.harvestFrame);
            node.flash.visible = Boolean(flash);
            if (flash) {
              node.flash.texture = Assets.get(runtimeAssetUrl(flash.image));
              node.flash.position.set(-50, -50);
              node.flash.width = 100;
              node.flash.height = 100;
            }
            return { asteroid, point, scale, rotation };
          });
          if (display) displayed = drawn;
        },
        pointer: (kind, point, event) => {
          if (disposed) return false;
          if (kind === 'pointercancel' || kind === 'pointerleave') {
            pressed = null;
            return false;
          }
          const target = hit(point);
          if (kind === 'pointerdown') {
            if (event.button !== 0 || !target) return false;
            pressed = { id: target.asteroid.id, pointer: event.pointerId };
            return true;
          }
          if (kind !== 'pointerup') return false;
          const held = pressed;
          pressed = null;
          if (!held || held.pointer !== event.pointerId || event.button !== 0) return false;
          if (target?.asteroid.id === held.id) intents.releaseAsteroid?.(held.id);
          return true;
        },
        dispose: () => {
          if (disposed) return;
          disposed = true;
          unsubscribe();
          clear();
          nodes.clear();
          container.destroy({ children: true });
        },
      };
    },
  };
}
