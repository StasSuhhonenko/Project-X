/** Effect ownership harness: execute the actual scene cleanup after a same-session death. */
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EntryPresentation } from '../../modules/demo/entry-presentation';
import demo from '../../modules/demo/public/game/module.json';
import { rules } from '../../modules/demo/rules';
import { App } from '../../src/app/app';
import { createAppStore, type AppStore, type AppStoreState } from '../../src/app/app-store';
import { AppStoreProvider } from '../../src/app/app-store-context';
import { createGameModule } from '../../src/content/game-module';
import type { PixiGameView } from '../../src/rendering/pixi/pixi-game-view';
import { commitPlayerDurability } from '../../src/simulation/features/destruction';
import type { GameplayPresentationProps } from '../../src/ui/gameplay-presentation';
import { createTestSpatial } from '../fixtures/spatial-presentation';

const lifecycle = vi.hoisted(() => ({
  effects: [] as Array<() => void | (() => void)>,
  keyboard: { reset: vi.fn(), dispose: vi.fn(), sample: vi.fn() },
  scheduler: { start: vi.fn(), stop: vi.fn() },
}));
vi.mock('react', async original => ({
  ...(await original<typeof import('react')>()),
  useEffect: (effect: () => void | (() => void)) => {
    lifecycle.effects.push(effect);
  },
}));
vi.mock('../../src/platform/keyboard/keyboard-controls', () => ({
  createKeyboardControls: () => lifecycle.keyboard,
}));
vi.mock('../../src/platform/browser/browser-simulation-lifecycle', () => ({
  createBrowserSimulationLifecycle: () => lifecycle.scheduler,
}));

afterEach(() => {
  lifecycle.effects.length = 0;
  vi.clearAllMocks();
});

describe('terminal scene service lifetime', () => {
  it.each([false, true])(
    'disposes active services once and captures only an unchanged dying session (replacement=%s)',
    replaced => {
      const gameModule = createGameModule(demo, rules);
      const liveStore = createAppStore(gameModule);
      liveStore.getState().startGame('surveyor');
      let state: AppStoreState = liveStore.getState();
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
      let props!: GameplayPresentationProps;
      function Selected(received: GameplayPresentationProps) {
        props = received;
        return null;
      }
      renderToStaticMarkup(
        <AppStoreProvider store={store}>
          <App
            store={store}
            gameModule={gameModule}
            spatial={createTestSpatial(gameModule.definition)}
            entryPresentation={EntryPresentation}
            gameplayPresentation={Selected}
          />
        </AppStoreProvider>
      );
      const serviceCleanup = lifecycle.effects.at(-1)!() as () => void;
      expect(lifecycle.scheduler.start).toHaveBeenCalledOnce();
      const view = {
        render: vi.fn(),
        reset: vi.fn(),
        destroy: vi.fn(),
        setPlayerVisible: vi.fn(),
        captureStill: vi.fn(() => null),
        captureBackdrop: vi.fn(() => 'data:image/png;base64,fixture'),
      };
      const viewport = props.viewport as ReactElement<{ onViewReady: (view: PixiGameView | null) => void }>;
      viewport.props.onViewReady(view);
      const dead = commitPlayerDurability(state.world!, { hull: 0, shields: 0 });
      const previousState = state;
      state = { ...state, world: dead, sessionRevision: state.sessionRevision + (replaced ? 1 : 0) };
      listeners.forEach(listener => listener(state, previousState));
      serviceCleanup();
      serviceCleanup();
      expect(lifecycle.scheduler.stop).toHaveBeenCalledOnce();
      expect(lifecycle.keyboard.dispose).toHaveBeenCalledOnce();
      expect(view.captureBackdrop).toHaveBeenCalledTimes(replaced ? 0 : 1);
      expect(state.world).toBe(dead);
      // Child viewport disposal remains independently owned and tested in
      // game-viewport.test.tsx; parent cleanup must capture before that teardown.
      expect(view.destroy).not.toHaveBeenCalled();
    }
  );
});
