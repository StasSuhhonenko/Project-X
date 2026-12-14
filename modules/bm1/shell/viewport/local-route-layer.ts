import { Assets, Container, Matrix, Sprite } from 'pixi.js';
import { selectLocalRouteObjects } from '@engine/features/travel/local-routes';
import type { PixiSceneDefinition } from '@engine/rendering/pixi/configuration';
import type { PixiSceneLayerPreparation } from '@engine/rendering/pixi/pixi-game-view';
import { worldToScreen } from '@engine/rendering/shared/world-camera';
import type { Position } from '@engine/simulation/model/entity-components';
import { selectPlayerEntity } from '@engine/simulation/model/world-state';
import type { WorldState } from '@engine/simulation/model/world-state';
import { specialLocationArt } from '../../features/travel/local-travel-content';
import { rules } from '../../rules';
import { runtimeAssetUrl } from '../artwork/runtime-assets';

/** Symbol-145-460.as:1-41 keeps aperture, spin and release on the same fixed tick.
 * Sharing the adapter's drawn camera also keeps picking and captures aligned. */
export function prepareLocalRouteLayer(world: WorldState, definition: PixiSceneDefinition): PixiSceneLayerPreparation {
  const systemId = selectPlayerEntity(world).location.systemId;
  const hasObject = Boolean(selectLocalRouteObjects(world, rules)?.length);
  const nebula = definition.systems.find(system => system.id === systemId)?.planet.hasNebula;
  const art = specialLocationArt.wormhole;
  return {
    assets: [
      ...(hasObject ? art.layers.map(layer => runtimeAssetUrl(layer.image)) : []),
      ...(nebula ? [runtimeAssetUrl(specialLocationArt.nebula.image)] : []),
    ],
    create: ({ container, source, intents }) => {
      const root = new Container();
      container.addChild(root);
      const layers = hasObject
        ? art.layers.map(layer => {
            // The source rotates a centred bitmap inside its translated child clip.
            const child = new Container();
            const m = layer.transform;
            child.setFromMatrix(new Matrix(m.a, m.b, m.c, m.d, m.tx, m.ty));
            const sprite = new Sprite(Assets.get(runtimeAssetUrl(layer.image)));
            sprite.anchor.set(layer.pivot.x, layer.pivot.y);
            sprite.width = layer.nativeSize.width;
            sprite.height = layer.nativeSize.height;
            child.addChild(sprite);
            root.addChild(child);
            return { sprite, layer };
          })
        : [];
      // Page-1-25841.as:145-151 adds this above the scene at source (0,0).
      if (nebula) {
        const { bounds, image, opacity } = specialLocationArt.nebula;
        const overlay = new Sprite(Assets.get(runtimeAssetUrl(image)));
        overlay.position.set(bounds.left, bounds.top);
        overlay.width = bounds.right - bounds.left;
        overlay.height = bounds.bottom - bounds.top;
        overlay.alpha = opacity;
        container.addChild(overlay);
      }
      const attached = source.getState();
      const planetId = attached.world?.entities.find(entity => entity.kind === 'planet')?.id;
      const read = (next: WorldState) => selectLocalRouteObjects(next, rules)?.[0] ?? null;
      let current = read(attached.world ?? world);
      let previous = current;
      let tick = attached.world?.tick ?? world.tick;
      let displayed: { point: Position; scale: number; age: number } | null = null;
      let cursor: Position | null = null;
      let pressed: number | null = null;
      let hint = '';
      const publishHint = (text: string) => {
        if (hint === text) return;
        hint = text;
        intents.hint?.(text);
      };
      const hit = (point: Position) => {
        if (!displayed || displayed.scale <= 0) return false;
        const x = (point.x - displayed.point.x) / displayed.scale;
        const y = (point.y - displayed.point.y) / displayed.scale;
        // Undo the displayed parent, authored child and bitmap rotation in order.
        return art.layers.some(layer => {
          if (!layer.interactive) return false;
          const m = layer.transform;
          const determinant = m.a * m.d - m.b * m.c;
          const dx = x - m.tx;
          const dy = y - m.ty;
          const localX = (m.d * dx - m.c * dy) / determinant;
          const localY = (-m.b * dx + m.a * dy) / determinant;
          const radians = (displayed!.age * layer.rotationDegreesPerTick * Math.PI) / 180;
          const bx = localX * Math.cos(radians) + localY * Math.sin(radians);
          const by = -localX * Math.sin(radians) + localY * Math.cos(radians);
          return (
            bx >= -layer.nativeSize.width * layer.pivot.x &&
            bx <= layer.nativeSize.width * (1 - layer.pivot.x) &&
            by >= -layer.nativeSize.height * layer.pivot.y &&
            by <= layer.nativeSize.height * (1 - layer.pivot.y)
          );
        });
      };
      const hover = () => {
        if (!cursor || !current || !hit(cursor)) {
          publishHint('');
          return;
        }
        if (current.object.aperturePercent > 50) {
          publishHint('Click to enter this wormhole...');
          return;
        }
        publishHint('This wormhole is closed...');
      };
      const reset = (next: WorldState) => {
        current = read(next);
        previous = current;
        tick = next.tick;
        displayed = null;
        cursor = null;
        pressed = null;
        publishHint('');
      };
      const unsubscribe = source.subscribe(state => {
        if (
          !state.world ||
          state.sessionRevision !== attached.sessionRevision ||
          !state.world.entities.some(entity => entity.id === planetId)
        ) {
          current = null;
          displayed = null;
          cursor = null;
          pressed = null;
          publishHint('');
          return;
        }
        const next = read(state.world);
        if (
          state.world.tick < tick ||
          next?.systemId !== current?.systemId ||
          (next && current && next.ageTicks < current.ageTicks)
        ) {
          reset(state.world);
          return;
        }
        if (state.world.tick > tick) previous = current;
        current = next;
        tick = state.world.tick;
      });
      return {
        reset,
        render: ({ alpha, camera, zoom, display }) => {
          root.visible = current !== null && hasObject;
          if (!current) return;
          const prior = previous ?? current;
          const aperture =
            prior.object.aperturePercent + (current.object.aperturePercent - prior.object.aperturePercent) * alpha;
          const age = prior.ageTicks + (current.ageTicks - prior.ageTicks) * alpha;
          const point = worldToScreen(current.position, camera, definition.viewport, zoom);
          const scale = aperture / 100 / zoom;
          root.position.set(point.x, point.y);
          root.scale.set(scale);
          layers.forEach(({ sprite, layer }) => {
            sprite.rotation = (age * layer.rotationDegreesPerTick * Math.PI) / 180;
          });
          if (!display) return;
          displayed = { point, scale, age };
          hover();
        },
        pointer: (kind, point, event) => {
          if (kind === 'pointerleave' || kind === 'pointercancel') {
            cursor = null;
            pressed = null;
            publishHint('');
            return false;
          }
          cursor = point;
          const inside = hit(point);
          hover();
          if (kind === 'pointerdown') {
            if (event.button !== 0 || !inside) return false;
            pressed = event.pointerId;
            return true;
          }
          if (kind !== 'pointerup') return false;
          const released = pressed === event.pointerId && event.button === 0;
          pressed = null;
          if (released && inside && current) intents.releaseLocalObject?.(current.object.id);
          return released;
        },
        dispose: () => {
          unsubscribe();
          publishHint('');
          container.destroy({ children: true });
        },
      };
    },
  };
}
