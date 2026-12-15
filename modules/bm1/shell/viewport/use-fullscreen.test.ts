/** Isolated hook lifecycle; native fullscreen is also exercised in Chromium. */
import { afterEach, describe, expect, it, vi } from 'vitest';
// Evaluate against mocked React primitives, not a live component/hook render.
import { useFullscreen as evaluateFullscreenHarness } from './use-fullscreen';

const hooks = vi.hoisted(() => ({
  effects: [] as (() => void | (() => void))[],
  setters: [] as ReturnType<typeof vi.fn>[],
}));
vi.mock('react', () => ({
  useEffect: (effect: () => void | (() => void)) => hooks.effects.push(effect),
  useState: (initial: unknown) => {
    const setter = vi.fn();
    hooks.setters.push(setter);
    return [initial, setter];
  },
}));

afterEach(() => {
  hooks.effects = [];
  hooks.setters = [];
  vi.unstubAllGlobals();
});

function setup(requestFullscreen?: () => Promise<void>, initiallyFullscreen = false) {
  const frame = { requestFullscreen } as HTMLElement;
  const documentState = {
    fullscreenElement: initiallyFullscreen ? frame : (null as HTMLElement | null),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    exitFullscreen: vi.fn(() => Promise.resolve()),
  };
  vi.stubGlobal('document', documentState);
  const view = evaluateFullscreenHarness({ current: frame });
  const dispose = hooks.effects[0]!();
  return { frame, documentState, view, dispose };
}

describe('module fullscreen ownership', () => {
  it('tracks the owning frame and releases the exact listener on unmount', () => {
    const { frame, documentState, dispose } = setup();
    const [event, changed] = documentState.addEventListener.mock.calls[0]!;
    expect(event).toBe('fullscreenchange');
    documentState.fullscreenElement = frame;
    changed();
    expect(hooks.setters[0]).toHaveBeenLastCalledWith(true);
    documentState.fullscreenElement = {} as HTMLElement;
    changed();
    expect(hooks.setters[0]).toHaveBeenLastCalledWith(false);
    if (dispose) dispose();
    expect(documentState.removeEventListener).toHaveBeenCalledWith(event, changed);
  });

  it('requests fullscreen on the stable shell rather than the disposable gameplay frame', async () => {
    const request = vi.fn(() => Promise.resolve());
    const { frame, view } = setup();
    const shell = { requestFullscreen: request } as unknown as HTMLElement;
    frame.closest = vi.fn(() => shell) as HTMLElement['closest'];
    view.toggleFullscreen();
    expect(frame.closest).toHaveBeenCalledWith('.app-shell');
    expect(request).toHaveBeenCalledOnce();
  });

  it('observes fullscreen immediately when a new gameplay frame mounts after a return', () => {
    setup(undefined, true);
    expect(hooks.setters[0]).toHaveBeenLastCalledWith(true);
  });

  it('uses native entry and document-wide exit semantics', async () => {
    const request = vi.fn(() => Promise.resolve());
    const { documentState, view } = setup(request);
    view.toggleFullscreen();
    expect(request).toHaveBeenCalledOnce();
    documentState.fullscreenElement = {} as HTMLElement;
    view.toggleFullscreen();
    expect(documentState.exitFullscreen).toHaveBeenCalledOnce();
    await Promise.resolve();
    expect(hooks.setters[1]).toHaveBeenLastCalledWith(null);
  });

  it('retains distinct unavailable and rejected-request feedback', async () => {
    const { view } = setup();
    view.toggleFullscreen();
    expect(hooks.setters[1]).toHaveBeenLastCalledWith('Full screen is unavailable in this browser.');
    const rejected = setup(() => Promise.reject(new Error('denied')));
    rejected.view.toggleFullscreen();
    await Promise.resolve();
    expect(hooks.setters[3]).toHaveBeenLastCalledWith('Full screen could not be opened.');
  });
});
