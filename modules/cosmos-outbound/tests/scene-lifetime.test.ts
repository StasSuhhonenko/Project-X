import { Group } from 'three';
import { afterEach, expect, it, vi } from 'vitest';
import published from '../public/game/module.json';
import { startSystemScene } from '../shell/scene/system-scene';
import { GameContentSchema } from '../world/content-schema';
import { createNewGame } from '../world/game-state';

// Keep real scene scheduling and cleanup, replacing only GPU and asset work.
vi.mock('three', async importOriginal => ({
  ...(await importOriginal<typeof import('three')>()),
  WebGLRenderer: class {
    domElement = Object.assign(new EventTarget(), { style: {}, dataset: {}, remove: vi.fn() });
    setSize = vi.fn();
    setPixelRatio = vi.fn();
    dispose = vi.fn();
    forceContextLoss = vi.fn();
    render = vi.fn();
  },
}));
vi.mock('../shell/scene/models', () => ({
  loadModels: async () => ({ instantiate: () => ({ root: new Group(), diameter: 10 }), dispose: vi.fn() }),
}));
vi.mock('../shell/scene/system-objects', () => ({
  createSystemObjects: () => ({ root: new Group(), update: () => [], dispose: vi.fn() }),
}));

afterEach(() => vi.unstubAllGlobals());

it('runs simulation only between a successful first frame and context loss', async () => {
  const content = GameContentSchema.parse(published);
  const game = createNewGame(content);
  const stop = vi.fn();
  const onReady = vi.fn(() => stop);
  const fail = vi.fn();
  let canvas!: EventTarget;
  const host = {
    clientWidth: 800,
    clientHeight: 600,
    append: vi.fn(),
    appendChild: (node: EventTarget) => {
      canvas = node;
    },
  };
  let frame!: FrameRequestCallback;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frame = callback;
    return 1;
  });
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe = vi.fn();
      disconnect = vi.fn();
    }
  );
  vi.stubGlobal('window', { devicePixelRatio: 1 });
  vi.stubGlobal('document', { createElement: () => ({ style: {}, remove: vi.fn() }) });
  const dispose = startSystemScene(
    host as unknown as HTMLElement,
    () => ({
      content,
      getState: () => game,
      selectedId: null,
      onSelect: vi.fn(),
      onCursorWorld: vi.fn(),
      onReady,
    }),
    fail
  );
  await Promise.resolve();
  expect(onReady).not.toHaveBeenCalled();
  frame(0);
  frame(17);
  expect(fail).not.toHaveBeenCalled();
  expect(onReady).toHaveBeenCalledOnce();
  canvas.dispatchEvent(new Event('webglcontextlost'));
  expect(fail).toHaveBeenCalledWith(expect.stringContaining('context was lost'));
  expect(stop).toHaveBeenCalledOnce();
  frame(34);
  dispose();
  expect(onReady).toHaveBeenCalledOnce();
  expect(stop).toHaveBeenCalledOnce();
});
