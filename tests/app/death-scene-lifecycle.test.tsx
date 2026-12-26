/** Exercise real React scene ownership with independent content and an XML DOM host. */
import { DOMImplementation } from '@xmldom/xmldom';
import { act, StrictMode, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import demo from '../../modules/demo/public/game/module.json';
import { rules } from '../../modules/demo/rules';
import { App } from '../../src/app/app';
import { createAppStore, type AppStore } from '../../src/app/app-store';
import { AppStoreProvider } from '../../src/app/app-store-context';
import { createGameModule } from '../../src/content/game-module';
import { commitPlayerDurability } from '../../src/simulation/features/destruction';
import type { GameplayPresentation, GameplayPresentationProps } from '../../src/ui/gameplay-presentation';
import { createTestAudio, flushAudio } from '../fixtures/browser-audio';
import { createTestSpatial } from '../fixtures/spatial-presentation';

const services = vi.hoisted(() => ({
  stop: vi.fn(),
  view: { render: vi.fn(), reset: vi.fn(), dispose: vi.fn(), setPlayerVisible: vi.fn() },
  unmount: vi.fn(),
  update: null as null | (() => void),
}));
vi.mock('../../src/ui/game-viewport', () => ({
  GameViewport: (props: { onViewReady: (view: typeof services.view | null) => void }) => {
    useEffect(() => {
      props.onViewReady(services.view);
      return () => props.onViewReady(null);
    }, [props.onViewReady]);
    return <div data-viewport="true" />;
  },
}));
// Storage-free save panel: start immediately, never autosave.
vi.mock('../../src/ui/save-panel', () => ({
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
vi.mock('../../src/platform/browser/browser-simulation-lifecycle', () => ({
  createBrowserSimulationLifecycle: (options: { update: () => void }) => {
    services.update = options.update;
    return { start() {}, stop: services.stop };
  },
}));
vi.mock('../../src/app/scene-reveal', () => ({
  createSceneRevealGate: () => {
    const snapshot = { phase: 'revealed', error: null };
    return { getSnapshot: () => snapshot, subscribe: () => () => {}, reportPresentation() {}, reportFirstFrame() {} };
  },
}));
vi.mock('../../src/ui/touch-controls/use-coarse-pointer', () => ({ useCoarsePointer: () => true }));
let root: Root | undefined;
afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  root = undefined;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
async function fixture(duration: number, strict = false, touch = false) {
  vi.useFakeTimers();
  const document = new DOMImplementation().createDocument('http://www.w3.org/1999/xhtml', 'main', null);
  const host = document.documentElement;
  const create = document.createElement.bind(document);
  const createNS = document.createElementNS.bind(document);
  const properties = () => ({ style: {}, addEventListener: vi.fn(), removeEventListener: vi.fn() });
  document.createElement = (tag: string) => Object.assign(create(tag), properties());
  Object.assign(document, {
    createElementNS: (namespace: string | null, tag: string) => Object.assign(createNS(namespace, tag), properties()),
    ...properties(),
  });
  Object.assign(host, properties());
  vi.stubGlobal('document', document);
  const window = Object.assign(new EventTarget(), { document, HTMLIFrameElement: class {} });
  const body = Object.assign(document.createElement('body'), properties());
  Object.assign(document, { body });
  vi.stubGlobal('window', window);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const gameModule = createGameModule(
    { ...demo, audio: { communication: 'assets/report.wav', travel: 'assets/travel.wav' } },
    rules
  );
  const live = createAppStore(gameModule);
  live.getState().startGame('surveyor');
  live.getState().selectDestination({ destinationSystemId: 2 });
  let state = { ...live.getState(), advanceWorld: vi.fn() };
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
  const panelKeys = vi.fn();
  const Selected: GameplayPresentation = props => {
    received = props;
    useEffect(() => {
      props.onInputAvailabilityChange(props.hud.hull > 0);
    }, [props.hud.hull]);
    useEffect(() => {
      if (props.hud.hull === 0) return;
      const key = (event: Event) => {
        if ((event as KeyboardEvent).key === 'q') panelKeys();
      };
      window.addEventListener('keydown', key);
      return () => window.removeEventListener('keydown', key);
    }, [props.hud.hull]);
    useEffect(() => services.unmount, []);
    return (
      <div data-gameplay="true" data-markers={props.spatialOverview?.length ?? 0}>
        {props.viewport}
        <div data-open-panel="true" />
      </div>
    );
  };
  Object.assign(Selected, {
    deathHoldDurationMs: duration,
    ...(touch ? { touchControls: 'player-controls' } : {}),
    travelPresentation: { departureDurationMs: 2000, hidePlayerDuringDeparture: true },
  });
  const audio = createTestAudio();
  audio.gesture();
  root = createRoot(host);
  const tree = (
    <AppStoreProvider store={store}>
      <App
        audio={audio.audio}
        store={store}
        gameModule={gameModule}
        entryPresentation={() => null}
        gameplayPresentation={Selected}
        terminalPresentation={() => <div data-terminal="true" />}
        spatial={createTestSpatial(gameModule.definition)}
      />
    </AppStoreProvider>
  );
  await act(async () => root!.render(strict ? <StrictMode>{tree}</StrictMode> : tree));
  return {
    host,
    audio,
    window,
    body,
    panelKeys,
    props: () => received,
    startCue: async () => {
      await act(async () => {
        const previous = state;
        state = {
          ...state,
          world: {
            ...state.world!,
            entities: state.world!.entities.map(entity =>
              entity.kind === 'player-ship'
                ? {
                    ...entity,
                    feedback: {
                      ...entity.feedback,
                      communication: { sequence: 1, code: 'report', message: 'New report' },
                    },
                  }
                : entity
            ),
          },
        };
        listeners.forEach(listener => listener(state, previous));
      });
      received.onPlayCommunicationCue?.(1);
      await flushAudio();
    },
    advance: state.advanceWorld,
    die: async (zoom = 1, heading = 0) => {
      await act(async () => {
        const previous = state;
        state = {
          ...state,
          world: commitPlayerDurability(
            {
              ...state.world!,
              cameraZoom: zoom,
              entities: state.world!.entities.map(entity =>
                entity.kind === 'player-ship'
                  ? { ...entity, location: { ...entity.location, rotationDegrees: heading } }
                  : entity
              ),
            },
            { hull: 0, shields: 0 }
          ),
        };
        listeners.forEach(listener => listener(state, previous));
      });
    },
  };
}
it.each([false, true])('keeps the scene and releases each active audio handle once (StrictMode=%s)', async strict => {
  const f = await fixture(500, strict, true);
  await f.startCue();
  const activeCues = f.audio.sources;
  expect(activeCues.length).toBeGreaterThan(0);
  activeCues.forEach(cue => expect(cue.stop).not.toHaveBeenCalled());
  const kept = f.props();
  const event = Object.assign(new Event('keydown', { cancelable: true }), { key: 'q', code: 'KeyQ' });
  f.window.dispatchEvent(event);
  expect(f.panelKeys).toHaveBeenCalledOnce();
  expect(f.body.toString()).toContain('touch-controls');
  const markers = f.host.toString().match(/data-markers="(\d+)"/)?.[1];
  expect(Number(markers)).toBeGreaterThan(0);
  await f.die();
  expect(f.host.toString()).toContain(`data-markers="${markers}"`);
  expect(f.host.toString()).toContain('data-gameplay="true"');
  f.panelKeys.mockClear();
  f.window.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { key: 'q', code: 'KeyQ' }));
  expect(f.panelKeys).not.toHaveBeenCalled();
  const flight = Object.assign(new Event('keydown', { cancelable: true }), { key: 'ArrowUp', code: 'ArrowUp' });
  f.window.dispatchEvent(flight);
  expect(flight.defaultPrevented).toBe(false);
  expect(f.body.toString()).not.toContain('touch-controls');
  expect(kept.onSelectTarget?.(null)).toBe(false);
  expect(kept.onDiscardCargo?.({ slots: [0] })).toBeNull();
  activeCues.forEach(cue => expect(cue.stop).not.toHaveBeenCalled());
  expect(f.host.toString()).not.toContain('data-terminal="true"');
  services.update!();
  expect(f.advance).not.toHaveBeenCalled();
  expect(services.stop).toHaveBeenCalledTimes(strict ? 1 : 0);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(500);
  });
  expect(f.host.toString()).not.toContain('data-gameplay="true"');
  expect(f.host.toString()).toContain('data-terminal="true"');
  expect(services.unmount).toHaveBeenCalledTimes(strict ? 2 : 1);
  expect(services.stop).toHaveBeenCalledTimes(strict ? 2 : 1);
  activeCues.forEach(cue => expect(cue.stop).toHaveBeenCalledOnce());
});
it('disposes the independent zero-hold scene immediately', async () => {
  const f = await fixture(0);
  await f.die();
  expect(f.host.toString()).not.toContain('data-gameplay="true"');
  expect(f.host.toString()).toContain('data-terminal="true"');
  expect(services.stop).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});

it('uses final lethal zoom and heading for the retained explosion projection', async () => {
  const f = await fixture(500);
  await f.die(2, 90);
  expect(f.props().playerSpatial).toMatchObject({ zoom: 2, headingDegrees: 90 });
});
it('cancels a preparing departure and restores the player before holding death', async () => {
  const f = await fixture(500);
  await act(async () => {
    f.props().onDepart();
    await flushAudio();
  });
  expect(f.props().travel).not.toBeNull();
  const departureCue = f.audio.sources.find(cue => cue.start.mock.calls.length > 0)!;
  expect(departureCue.stop).not.toHaveBeenCalled();
  expect(services.view.setPlayerVisible).toHaveBeenLastCalledWith(false);
  await f.die();
  expect(f.props().travel).toBeNull();
  expect(f.props().routePhase).toBe('ready');
  expect(departureCue.stop).toHaveBeenCalledOnce();
  expect(services.view.setPlayerVisible).toHaveBeenLastCalledWith(true);
  expect(f.host.toString()).toContain('data-gameplay="true"');
  await act(async () => {
    await vi.advanceTimersByTimeAsync(2500);
  });
  expect(f.host.toString()).toContain('data-terminal="true"');
});
