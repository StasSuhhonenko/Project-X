import { Box3, LoadingManager, Vector3, type Object3D } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { validateSelfContainedGlb } from '@engine/rendering/three/glb-validation';
import { disposeLoadedModel } from '@engine/rendering/three/resources';

const names = ['ship', 'trading-station', 'rail-station', 'chord-port'] as const;
export type ModelName = (typeof names)[number];
export type ModelBank = Readonly<{
  instantiate: (name: ModelName) => Readonly<{ root: Object3D; diameter: number }>;
  dispose: () => void;
}>;

export async function loadModels(signal: AbortSignal): Promise<ModelBank> {
  const loaded = new Map<ModelName, { root: Object3D; diameter: number }>();
  const results = await Promise.allSettled(
    names.map(async name => {
      const response = await fetch(`/game/assets/models/${name}.glb`, { signal });
      if (!response.ok) throw new Error(`Could not load ${name}: HTTP ${response.status}.`);
      const bytes = await response.arrayBuffer();
      validateSelfContainedGlb(bytes);
      const manager = new LoadingManager();
      manager.setURLModifier(() => {
        throw new Error('External model resources are forbidden.');
      });
      const gltf = await new GLTFLoader(manager).parseAsync(bytes, '');
      const size = new Box3().setFromObject(gltf.scene).getSize(new Vector3());
      loaded.set(name, { root: gltf.scene, diameter: Math.max(size.x, size.y, size.z, 1) });
    })
  );
  const dispose = () => {
    loaded.forEach(model => disposeLoadedModel(model.root));
    loaded.clear();
  };
  const failed = results.find(result => result.status === 'rejected');
  if (signal.aborted || failed) {
    dispose();
    throw failed?.status === 'rejected' ? failed.reason : new Error('Scene loading was cancelled.');
  }
  return {
    instantiate: name => {
      const model = loaded.get(name)!;
      // Clones share immutable geometry and materials, owned by this bank.
      return { root: model.root.clone(true), diameter: model.diameter };
    },
    dispose,
  };
}
