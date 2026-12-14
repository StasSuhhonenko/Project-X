/** Async React/Pixi ownership checks without requiring a browser DOM. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import demo from '../../modules/demo/public/game/module.json';
import { rules } from '../../modules/demo/rules';
import { createAppStore } from '../../src/app/app-store';
import { createScenePreparation } from '../../src/app/scene-preparation';
import { createGameModule } from '../../src/content/game-module';
import {
  createPresentedFrameSource,
  PresentedFrameSnapshotSchema,
} from '../../src/rendering/contracts/presented-frame';
import type {
  SpatialAttachment,
  SpatialPresentation,
  SpatialStateSource,
  SpatialView,
} from '../../src/rendering/contracts/spatial-presentation';
import { GameViewport } from '../../src/ui/game-viewport';

const lifecycle = vi.hoisted(() => ({
  host: null as unknown as HTMLDivElement,
  cleanup: undefined as undefined | (() => void),
  createView: vi.fn(),
}));

vi.mock('react', async importOriginal => {
  const actual = await importOriginal<typeof import('react')>();
  return {
    ...actual,
    useRef: () => ({ current: lifecycle.host }),
    useEffect: (effect: () => void | (() => void)) => {
      lifecycle.cleanup = effect() ?? undefined;
    },
  };
});

const game = createGameModule(demo, rules);
const appStore = createAppStore(game);
appStore.getState().startGame('surveyor');
const store: SpatialStateSource = appStore;
const spatial: SpatialPresentation = {
  prepareScene: async () => ({ attach: lifecycle.createView, dispose: vi.fn() }),
  dispose: vi.fn(),
};
const callbacks = {
  scenes: createScenePreparation(spatial, store.getState, () => 1),
  onSelectTarget: vi.fn(),
  onActivate: vi.fn(),
};
const definition = createGameModule(demo, rules).definition;
const flushPromises = async (): Promise<void> => {
  // Preparation, lease acquisition and attachment each own an async boundary.
  for (let step = 0; step < 15; step += 1) await Promise.resolve();
};

afterEach(() => {
  lifecycle.cleanup = undefined;
  lifecycle.createView.mockReset();
});

describe('game viewport async ownership', () => {
  it('keeps one snapshot source across attachments and rejects a retired writer', async () => {
    const { publish, source } = createPresentedFrameSource();
    const frame = (x: number) =>
      PresentedFrameSnapshotSchema.parse({
        camera: { x, y: 0 },
        zoom: 1,
        relativePositions: {},
      });
    const options = { ...callbacks, store, definition, onViewReady: vi.fn(), publishPresentedFrame: publish };
    let retired!: SpatialAttachment;
    let resolveRetired!: (view: SpatialView) => void;
    lifecycle.createView.mockImplementationOnce((attachment: SpatialAttachment) => {
      retired = attachment;
      return new Promise<SpatialView>(resolve => {
        resolveRetired = resolve;
      });
    });
    lifecycle.host = {} as HTMLDivElement;
    GameViewport(options);
    await flushPromises();
    retired.publishPresentedFrame?.(frame(1));
    expect(source.getSnapshot()?.camera.x).toBe(1);
    lifecycle.cleanup?.();
    expect(source.getSnapshot()).toBeNull();

    lifecycle.createView.mockImplementationOnce(async (attachment: SpatialAttachment) => {
      attachment.publishPresentedFrame?.(frame(2));
      return { render: vi.fn(), reset: vi.fn(), dispose: vi.fn() };
    });
    GameViewport(options);
    await flushPromises();
    expect(source.getSnapshot()?.camera.x).toBe(2);
    retired.publishPresentedFrame?.(frame(3));
    const dispose = vi.fn(() => retired.publishPresentedFrame?.(null));
    resolveRetired({ render: vi.fn(), reset: vi.fn(), dispose });
    await flushPromises();
    expect(dispose).toHaveBeenCalledOnce();
    expect(source.getSnapshot()?.camera.x).toBe(2);
    lifecycle.cleanup?.();
  });
  it('keeps publishing from the mounted view after a vessel preflight retires its lease', async () => {
    const { publish, source } = createPresentedFrameSource();
    const frame = (x: number) =>
      PresentedFrameSnapshotSchema.parse({ camera: { x, y: 0 }, zoom: 1, relativePositions: {} });
    let live!: SpatialAttachment;
    lifecycle.createView.mockImplementationOnce(async (attachment: SpatialAttachment) => {
      live = attachment;
      return { render: vi.fn(), reset: vi.fn(), dispose: vi.fn() };
    });
    lifecycle.host = {} as HTMLDivElement;
    GameViewport({ ...callbacks, store, definition, onViewReady: vi.fn(), publishPresentedFrame: publish });
    await flushPromises();
    // Preflight replaces the visit entry; the old view stays mounted whether
    // the replacement later succeeds or fails.
    await callbacks.scenes.prepare(store.getState().world!);
    live.publishPresentedFrame?.(frame(5));
    expect(source.getSnapshot()?.camera.x).toBe(5);
    lifecycle.cleanup?.();
    expect(source.getSnapshot()).toBeNull();
  });
  it('destroys a view that resolves after the component has unmounted', async () => {
    let resolveView!: (view: SpatialView) => void;
    lifecycle.createView.mockReturnValue(
      new Promise<SpatialView>(resolve => {
        resolveView = resolve;
      })
    );
    lifecycle.host = { textContent: '', setAttribute: vi.fn() } as unknown as HTMLDivElement;
    const onViewReady = vi.fn();
    const destroy = vi.fn();
    const view = {
      render: vi.fn(),
      reset: vi.fn(),
      setPlayerVisible: vi.fn(),
      captureBackdrop: vi.fn(),
      dispose: destroy,
    };

    GameViewport({ ...callbacks, store, definition, onViewReady });
    await flushPromises();
    lifecycle.cleanup?.();
    resolveView(view);
    await flushPromises();

    expect(onViewReady).toHaveBeenCalledOnce();
    expect(onViewReady).toHaveBeenCalledWith(null);
    expect(onViewReady).not.toHaveBeenCalledWith(view);
    expect(destroy).toHaveBeenCalledOnce();
  });

  it('reports an asynchronous creation failure while still mounted', async () => {
    lifecycle.createView.mockRejectedValueOnce(new Error('Synthetic view failure'));
    const setAttribute = vi.fn();
    lifecycle.host = { textContent: '', setAttribute } as unknown as HTMLDivElement;
    const onViewReady = vi.fn();
    const onViewError = vi.fn();

    GameViewport({ ...callbacks, store, definition, onViewReady, onViewError });
    await flushPromises();

    expect(lifecycle.host.textContent).toBe('The spatial view could not start: Synthetic view failure');
    expect(setAttribute).toHaveBeenCalledWith('role', 'alert');
    expect(onViewReady).not.toHaveBeenCalled();
    expect(onViewError).toHaveBeenCalledOnce();
    lifecycle.cleanup?.();
  });

  it('ignores a stale view failure after disposal', async () => {
    let rejectView!: (error: Error) => void;
    lifecycle.createView.mockReturnValue(
      new Promise<SpatialView>((_resolve, reject) => {
        rejectView = reject;
      })
    );
    lifecycle.host = { textContent: '', setAttribute: vi.fn() } as unknown as HTMLDivElement;
    const onViewError = vi.fn();
    GameViewport({ ...callbacks, store, definition, onViewReady: vi.fn(), onViewError });
    await flushPromises();
    lifecycle.cleanup?.();
    rejectView(new Error('late failure'));
    await flushPromises();
    expect(onViewError).not.toHaveBeenCalled();
  });
});

describe('local spatial intents', () => {
  it('forwards live releases and hints and refuses both after attachment retirement', async () => {
    const live = createAppStore(game);
    live.getState().startGame('surveyor');
    const scenes = createScenePreparation(spatial, live.getState, () => 1);
    let attachment!: SpatialAttachment;
    lifecycle.createView.mockImplementation(async (context: SpatialAttachment) => {
      attachment = context;
      return { render: vi.fn(), reset: vi.fn(), dispose: vi.fn() };
    });
    lifecycle.host = {} as HTMLDivElement;
    const release = vi.fn(),
      hint = vi.fn();
    GameViewport({
      ...callbacks,
      store: live,
      definition,
      scenes,
      onViewReady: vi.fn(),
      onReleaseLocalObject: release,
      onHint: hint,
    });
    await flushPromises();
    attachment.intents.releaseLocalObject?.('relay');
    attachment.intents.hint?.('Local hint');
    expect(release).toHaveBeenCalledExactlyOnceWith('relay');
    expect(hint).toHaveBeenCalledExactlyOnceWith('Local hint');
    live.getState().restartGame();
    attachment.intents.releaseLocalObject?.('relay');
    attachment.intents.hint?.('Stale hint');
    expect(release).toHaveBeenCalledOnce();
    expect(hint).toHaveBeenCalledOnce();
    lifecycle.cleanup?.();
    attachment.intents.releaseLocalObject?.('relay');
    expect(release).toHaveBeenCalledOnce();
    scenes.cancel();
  });
});
