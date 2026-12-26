/** BM1 sound policy and the real host retain the same playback scope until terminal entry. */
import { DOMImplementation } from '@xmldom/xmldom';
import { act, StrictMode, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { App } from '@engine/app/app';
import { createAppStore, type AppStore } from '@engine/app/app-store';
import { AppStoreProvider } from '@engine/app/app-store-context';
import { createGameModule } from '@engine/content/game-module';
import { commitPlayerDurability } from '@engine/simulation/features/destruction';
import type { GameplayPresentation, GameplayPresentationProps } from '@engine/ui/gameplay-presentation';
import { createTestAudio, flushAudio } from '../../../tests/fixtures/browser-audio';
import { createTestSpatial } from '../../../tests/fixtures/spatial-presentation';
import { createSoundSession } from '../features/audio/sound-session';
import pack from '../public/game/module.json';
import spatial from '../public/game/spatial.json';
import { rules } from '../rules';

const view = vi.hoisted(() => ({ render() {}, reset() {}, dispose() {}, setPlayerVisible() {} }));
vi.mock('@engine/ui/game-viewport', () => ({
  GameViewport: (props: { onViewReady: (value: typeof view | null) => void }) => {
    useEffect(() => {
      props.onViewReady(view);
      return () => props.onViewReady(null);
    }, [props.onViewReady]);
    return <div data-viewport="true" />;
  },
}));
// Storage-free save panel: start immediately, never autosave.
vi.mock('@engine/ui/save-panel', () => ({
  useSavePanel: () => ({
    tools: null,
    slots: undefined,
    session: {
      startNewGame: (start: () => boolean) => {
        start();
        return Promise.resolve();
      },
      autosave: () => Promise.resolve(),
    },
  }),
}));
vi.mock('@engine/platform/browser/browser-simulation-lifecycle', () => ({
  createBrowserSimulationLifecycle: () => ({ start() {}, stop() {} }),
}));
vi.mock('@engine/app/scene-reveal', () => ({
  createSceneRevealGate: () => {
    const snapshot = { phase: 'revealed', error: null };
    return { getSnapshot: () => snapshot, subscribe: () => () => {}, reportPresentation() {}, reportFirstFrame() {} };
  },
}));
let root: Root | undefined;
afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  root = undefined;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it.each([false, true])(
  'plays no player explosion and stops scene cues only at terminal entry (StrictMode=%s)',
  async strict => {
    vi.useFakeTimers();
    const document = new DOMImplementation().createDocument('http://www.w3.org/1999/xhtml', 'main', null);
    const host = document.documentElement;
    const create = document.createElement.bind(document);
    const createNS = document.createElementNS.bind(document);
    const properties = () => ({ style: {}, addEventListener: vi.fn(), removeEventListener: vi.fn() });
    document.createElement = (tag: string) => Object.assign(create(tag), properties());
    Object.assign(document, {
      ...properties(),
      createElementNS: (namespace: string | null, tag: string) => Object.assign(createNS(namespace, tag), properties()),
      body: Object.assign(create('body'), properties()),
    });
    Object.assign(host, properties());
    vi.stubGlobal('document', document);
    vi.stubGlobal('window', Object.assign(new EventTarget(), { document, HTMLIFrameElement: class {} }));
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const game = createGameModule(pack, rules);
    const live = createAppStore(game);
    live.getState().startGame('earth-officer');
    let state = live.getState();
    const listeners = new Set<Parameters<AppStore['subscribe']>[0]>();
    const store: AppStore = {
      getState: () => state,
      getInitialState: () => state,
      subscribe: listener => {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
    };
    let received!: GameplayPresentationProps;
    const Selected: GameplayPresentation = Object.assign(
      (props: GameplayPresentationProps) => {
        received = props;
        useEffect(() => {
          props.onInputAvailabilityChange(props.hud.hull > 0);
        }, [props.hud.hull]);
        useEffect(() => {
          const session = createSoundSession(props.worldPublicationSource, props.sound, spatial.viewport);
          return session.dispose;
        }, [props.worldPublicationSource, props.sound]);
        return <div data-gameplay="true">{props.viewport}</div>;
      },
      { deathHoldDurationMs: 6000 / 13 }
    );
    const audio = createTestAudio();
    audio.gesture();
    root = createRoot(host);
    const tree = (
      <AppStoreProvider store={store}>
        <App
          audio={audio.audio}
          store={store}
          gameModule={game}
          entryPresentation={() => null}
          gameplayPresentation={Selected}
          terminalPresentation={() => <div data-terminal="true" />}
          spatial={createTestSpatial(game.definition)}
        />
      </AppStoreProvider>
    );
    await act(async () => root!.render(strict ? <StrictMode>{tree}</StrictMode> : tree));
    received.sound.cue('comm').play();
    await flushAudio();
    const cue = audio.sources[0]!;
    expect(cue).toBeDefined();
    await act(async () => {
      const before = state;
      state = { ...state, world: commitPlayerDurability(state.world!, { hull: 0, shields: 0 }) };
      listeners.forEach(listener => listener(state, before));
      await flushAudio();
    });
    expect(host.toString()).toContain('data-gameplay="true"');
    expect(host.toString()).not.toContain('data-terminal="true"');
    expect(cue.stop).not.toHaveBeenCalled();
    expect(audio.sources).toHaveLength(1);
    expect(audio.fetch).toHaveBeenCalledExactlyOnceWith('/game/assets/audio/hail.wav', {
      signal: expect.any(AbortSignal),
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000 / 13 - 1);
    });
    expect(cue.stop).not.toHaveBeenCalled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2);
    });
    expect(host.toString()).toContain('data-terminal="true"');
    expect(cue.stop).toHaveBeenCalledOnce();
  }
);
