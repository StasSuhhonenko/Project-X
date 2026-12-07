/** A scene mounted for a new session stays hidden and inert until revealed:
 * it renders frames for the reveal gate but never advances the world. */
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EntryPresentation } from '../../modules/demo/entry-presentation';
import demo from '../../modules/demo/public/game/module.json';
import { rules } from '../../modules/demo/rules';
import { App } from '../../src/app/app';
import { createAppStore, type AppStore } from '../../src/app/app-store';
import { AppStoreProvider } from '../../src/app/app-store-context';
import { createGameModule } from '../../src/content/game-module';
import type { GameplayPresentationProps } from '../../src/ui/gameplay-presentation';
import { createTestSpatial } from '../fixtures/spatial-presentation';

const harness = vi.hoisted(() => ({
  effects: [] as Array<() => void | (() => void)>,
  options: null as null | { update: () => void; render?: (alpha: number, timeMs: number) => void },
  gate: {
    getSnapshot: vi.fn(() => ({ phase: 'preparing' as const, error: null })),
    subscribe: vi.fn(() => () => undefined),
    reportPresentation: vi.fn(),
    reportFirstFrame: vi.fn(),
    reportFailure: vi.fn(),
  },
}));
vi.mock('react', async original => ({
  ...(await original<typeof import('react')>()),
  useEffect: (effect: () => void | (() => void)) => {
    harness.effects.push(effect);
  },
}));
vi.mock('../../src/platform/keyboard/keyboard-controls', () => ({
  createKeyboardControls: () => ({ reset: vi.fn(), dispose: vi.fn(), sample: vi.fn() }),
}));
vi.mock('../../src/platform/browser/browser-simulation-lifecycle', () => ({
  createBrowserSimulationLifecycle: (options: NonNullable<typeof harness.options>) => {
    harness.options = options;
    return { start: vi.fn(), stop: vi.fn() };
  },
}));
vi.mock('../../src/app/scene-reveal', () => ({ createSceneRevealGate: () => harness.gate }));

afterEach(() => {
  harness.effects.length = 0;
  harness.options = null;
  vi.clearAllMocks();
});

describe('hidden scene preparation', () => {
  it('withholds ticks, reports a first frame and forwards presentation readiness', () => {
    const gameModule = createGameModule(demo, rules);
    const live = createAppStore(gameModule);
    live.getState().startGame('surveyor');
    // Server rendering reads getInitialState; expose the started session there.
    const store: AppStore = { ...live, getInitialState: live.getState };
    const before = store.getState().world!;
    let props!: GameplayPresentationProps;
    function Selected(received: GameplayPresentationProps) {
      props = received;
      return null;
    }
    const markup = renderToStaticMarkup(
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
    // The previous screen (the entry) stays in an inert cover; the scene is hidden.
    expect(markup).toContain('class="app-transition-layer"');
    expect(markup).toContain('data-scene-revealed="false"');
    expect(props.revealed).toBe(false);

    harness.effects.at(-1)!();
    expect(harness.options).not.toBeNull();
    harness.options!.update();
    harness.options!.update();
    expect(store.getState().world).toBe(before);

    // No view attached yet: a frame callback proves nothing.
    harness.options!.render?.(0, 16);
    expect(harness.gate.reportFirstFrame).not.toHaveBeenCalled();
    const view = { render: vi.fn(), reset: vi.fn(), setPlayerVisible: vi.fn() };
    (props.viewport as { props: { onViewReady: (view: unknown) => void } }).props.onViewReady(view);
    harness.options!.render?.(0, 32);
    expect(view.render).toHaveBeenCalledWith(0, expect.objectContaining({ worldFrozen: true }));
    expect(harness.gate.reportFirstFrame).toHaveBeenCalledOnce();

    props.onPresentationReadyChange('ready');
    expect(harness.gate.reportPresentation).toHaveBeenCalledWith('ready');
  });
});
