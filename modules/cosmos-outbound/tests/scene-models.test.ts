import { readFile } from 'node:fs/promises';
import { Mesh, type Object3D } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadModels } from '../shell/scene/models';

const firstMesh = (root: Object3D): Mesh => {
  let mesh: Mesh | undefined;
  root.traverse(node => {
    if (!mesh && node instanceof Mesh) mesh = node;
  });
  if (!mesh) throw new Error('Expected model geometry.');
  return mesh;
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function serveModels(failRail = false) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (failRail && url.endsWith('/rail-station.glb')) return new Response(null, { status: 404 });
      const bytes = await readFile(new URL(`../public${url}`, import.meta.url));
      return new Response(bytes);
    })
  );
}

describe('system model ownership', () => {
  it('shares model geometry between clones and disposes it only with the model bank', async () => {
    serveModels();
    const bank = await loadModels(new AbortController().signal);
    const first = bank.instantiate('rail-station');
    const second = bank.instantiate('rail-station');
    expect(first.root).not.toBe(second.root);
    expect(firstMesh(first.root).geometry).toBe(firstMesh(second.root).geometry);
    expect(first.diameter).toBeGreaterThan(500);
    const dispose = vi.spyOn(firstMesh(first.root).geometry, 'dispose');
    bank.dispose();
    bank.dispose();
    expect(dispose).toHaveBeenCalledTimes(1);
  });

  it('rejects invalid envelopes before parsing', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(new Uint8Array(32)))
    );
    const parse = vi.spyOn(GLTFLoader.prototype, 'parseAsync');
    await expect(loadModels(new AbortController().signal)).rejects.toThrow('Invalid local GLB envelope');
    expect(parse).not.toHaveBeenCalled();
  });

  it('releases successfully parsed siblings when one model fails', async () => {
    serveModels(true);
    const original = GLTFLoader.prototype.parseAsync;
    const disposals: ReturnType<typeof vi.spyOn>[] = [];
    vi.spyOn(GLTFLoader.prototype, 'parseAsync').mockImplementation(async function (this: GLTFLoader, data, path) {
      const gltf = await original.call(this, data, path);
      disposals.push(vi.spyOn(firstMesh(gltf.scene).geometry, 'dispose'));
      return gltf;
    });
    await expect(loadModels(new AbortController().signal)).rejects.toThrow('rail-station: HTTP 404');
    expect(disposals).toHaveLength(3);
    disposals.forEach(dispose => expect(dispose).toHaveBeenCalledTimes(1));
  });

  it('releases models whose parse completes after unmount cancellation', async () => {
    serveModels();
    const controller = new AbortController();
    const original = GLTFLoader.prototype.parseAsync;
    const disposals: ReturnType<typeof vi.spyOn>[] = [];
    vi.spyOn(GLTFLoader.prototype, 'parseAsync').mockImplementation(async function (this: GLTFLoader, data, path) {
      const gltf = await original.call(this, data, path);
      disposals.push(vi.spyOn(firstMesh(gltf.scene).geometry, 'dispose'));
      controller.abort();
      return gltf;
    });
    await expect(loadModels(controller.signal)).rejects.toThrow('Scene loading was cancelled');
    expect(disposals).toHaveLength(4);
    disposals.forEach(dispose => expect(dispose).toHaveBeenCalledTimes(1));
  });
});
