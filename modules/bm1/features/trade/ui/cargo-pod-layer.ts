import { Assets, Container, Matrix, Sprite } from 'pixi.js';
import type { PixiSceneLayerPreparation } from '@engine/rendering/pixi/pixi-game-view';
import { selectPlayerEntity } from '@engine/simulation/model/world-state';
import type { WorldState } from '@engine/simulation/model/world-state';
import { runtimeAssetUrl } from '../../../shell/artwork/runtime-assets';
import { cargoPodArt as art } from './cargo-pod-content';
import type { CargoPodEffects } from './cargo-pod-effects';
import { createCargoPodModel } from './cargo-pod-model';

export function prepareCargoPodLayer(world: WorldState, effects: CargoPodEffects): PixiSceneLayerPreparation {
  return {
    assets: [runtimeAssetUrl(art.image)],
    create: ({ container, source }) => {
      const root = new Container();
      const child = new Container();
      const m = art.transform;
      child.setFromMatrix(new Matrix(m.a, m.b, m.c, m.d, m.tx, m.ty));
      const sprite = new Sprite(Assets.get(runtimeAssetUrl(art.image)));
      sprite.width = art.nativeSize.width;
      sprite.height = art.nativeSize.height;
      child.addChild(sprite);
      root.addChild(child);
      root.visible = false;
      container.addChild(root);
      const model = createCargoPodModel();
      const attached = source.getState();
      const initialWorld = attached.world ?? world;
      const planetId = initialWorld.entities.find(entity => entity.kind === 'planet')?.id;
      let camera = { ...selectPlayerEntity(initialWorld).location.position };
      let tick = initialWorld.tick;
      let ownsScene = true;
      const clear = () => {
        model.clear();
        root.visible = false;
      };
      const unlisten = effects.subscribe(spawn => {
        if (!spawn) {
          clear();
          return;
        }
        if (!ownsScene) return;
        const current = source.getState().world;
        if (current) model.spawn(current.tick, camera);
      });
      const unsubscribe = source.subscribe(state => {
        ownsScene = Boolean(
          state.world &&
          state.sessionRevision === attached.sessionRevision &&
          state.world.entities.some(entity => entity.id === planetId)
        );
        if (!ownsScene || (state.world && state.world.tick < tick)) clear();
        if (ownsScene && state.world) {
          model.advance(state.world.tick, selectPlayerEntity(state.world).location.position, state.world.cameraZoom);
        }
        tick = state.world?.tick ?? tick;
      });
      return {
        reset: clear,
        render: ({ world: current, alpha, camera: nextCamera, display }) => {
          const sample = ownsScene ? model.sample(current.tick - 1 + alpha) : null;
          root.visible = sample !== null;
          if (sample) {
            root.position.set(sample.x, sample.y);
            root.angle = sample.rotationDegrees;
            root.alpha = sample.alpha;
          }
          if (display) camera = { ...nextCamera };
        },
        dispose: () => {
          unsubscribe();
          unlisten();
          clear();
          root.destroy({ children: true });
        },
      };
    },
  };
}
