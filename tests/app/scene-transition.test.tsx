/** A scene mounted for a new session stays hidden and inert until revealed:
 * it renders frames for the reveal gate but never advances the world. */
import { Children, isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EntryPresentation } from '../../modules/demo/entry-presentation';
import demo from '../../modules/demo/public/game/module.json';
import { rules } from '../../modules/demo/rules';
import { App } from '../../src/app/app';
import { createAppStore, type AppStore } from '../../src/app/app-store';
import { AppStoreProvider } from '../../src/app/app-store-context';
import { createGameModule } from '../../src/content/game-module';
import type { PreparedSpatialScene, SpatialView } from '../../src/rendering/contracts/spatial-presentation';
import type { GameplayPresentationProps } from '../../src/ui/gameplay-presentation';
import { selectVesselOffers } from '../../src/ui/vessel-purchase-view';
import { createTestSpatial } from '../fixtures/spatial-presentation';

const harness = vi.hoisted(() => ({
  effects: [] as Array<() => void | (() => void)>,
  options: null as null | { update: () => void; render?: (alpha: number, timeMs: number) => void },
  gate: {
    getSnapshot: vi.fn(() => ({ phase: 'preparing' as 'preparing' | 'revealed', error: null })),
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
  harness.gate.getSnapshot.mockReturnValue({ phase: 'preparing', error: null });
});

describe('hidden scene preparation', () => {
  it('binds persistent save capture to the scene lifecycle throughout artwork preflight', async () => {
    harness.gate.getSnapshot.mockReturnValue({ phase: 'revealed', error: null });
    const gameModule = createGameModule(demo, rules);
    const live = createAppStore(gameModule);
    live.getState().startGame('surveyor');
    const store: AppStore = { ...live, getInitialState: live.getState };
    const capture = vi.spyOn(store.getState(), 'captureSaveSnapshot');
    let prepared!: (scene: PreparedSpatialScene) => void;
    const spatial = {
      ...createTestSpatial(gameModule.definition),
      prepareScene: vi.fn(
        () =>
          new Promise<PreparedSpatialScene>(resolve => {
            prepared = resolve;
          })
      ),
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
          spatial={spatial}
          entryPresentation={EntryPresentation}
          gameplayPresentation={Selected}
        />
      </AppStoreProvider>
    );
    const cleanups = harness.effects.map(effect => effect());
    props.onInputAvailabilityChange(true);
    const viewport = props.viewport as ReactElement<{ onViewReady: (view: SpatialView) => void }>;
    viewport.props.onViewReady({ render() {}, reset() {}, dispose() {} });
    const intent = selectVesselOffers(store.getState(), gameModule).find(
      offer => offer.intent.vesselDefinitionId === 3
    )!.intent;
    props.onPurchaseVessel(intent);
    await Promise.resolve();
    expect(spatial.prepareScene).toHaveBeenCalledOnce();
    type Control = { children?: ReactNode; onClick?: () => void };
    const findExport = (node: ReactNode): ReactElement<Control> | undefined =>
      Children.toArray(node)
        .flatMap(child => {
          if (!isValidElement<Control>(child)) return [];
          if (child.type === 'button' && child.props.children === 'Export file') return [child];
          const nested = findExport(child.props.children);
          return nested ? [nested] : [];
        })
        .at(0);
    findExport(props.saveTools)!.props.onClick!();
    expect(capture).not.toHaveBeenCalled();
    prepared({ attach: async () => ({ render() {}, reset() {}, dispose() {} }), dispose() {} });
    cleanups.reverse().forEach(cleanup => {
      if (typeof cleanup === 'function') cleanup();
    });
    await Promise.resolve();
  });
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

describe('local route host binding', () => {
  it('shares one guarded departure for local station hails and object releases and rejects a replaced session', async () => {
    harness.gate.getSnapshot.mockReturnValue({ phase: 'revealed', error: null });
    const gameModule = createGameModule(
      {
        ...demo,
        systems: demo.systems.map((system, index) =>
          index
            ? system
            : {
                ...system,
                stations: system.stations.map(station => ({ ...station, destinationSystemId: 2 })),
              }
        ),
      },
      {
        ...rules,
        estimateTravel: context =>
          context.routeKind === 'local'
            ? { durationDays: 0, advanceDays: 0, fuelUnits: 0, fuelResourceId: 'fuel' }
            : rules.estimateTravel(context),
        localRoutes: {
          objects: [
            {
              id: 'relay',
              systemId: 1,
              positionOffset: { x: 30, y: 40 },
              initialAperturePercent: 60,
              aperture: { minimumPercent: 15, stepPercent: 5 },
            },
          ],
          stationStructureDefinitionIds: [2],
          updateAperture: ({ object }) => ({ aperturePercent: object.aperturePercent, opened: false }),
          resolveRelease: () => ({ kind: 'route', destinationSystemId: 2 }),
        },
      }
    );
    const live = createAppStore(gameModule);
    live.getState().startGame('surveyor');
    const store: AppStore = { ...live, getInitialState: live.getState };
    let finish!: (prepared: PreparedSpatialScene) => void;
    const spatial = {
      ...createTestSpatial(gameModule.definition),
      prepareScene: vi.fn(
        () =>
          new Promise<PreparedSpatialScene>(resolve => {
            finish = resolve;
          })
      ),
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
          spatial={spatial}
          entryPresentation={EntryPresentation}
          gameplayPresentation={Selected}
        />
      </AppStoreProvider>
    );
    const cleanups = harness.effects.map(effect => effect());
    const viewport = props.viewport as ReactElement<{ onReleaseLocalObject: (id: string) => void }>;
    const source = store.getState().world!;
    const station = source.entities.find(entity => entity.kind === 'station')!;
    props.onHailLocalStation?.(station.id);
    expect(spatial.prepareScene).not.toHaveBeenCalled();
    props.onInputAvailabilityChange(true);
    props.onHailLocalStation?.(station.id);
    viewport.props.onReleaseLocalObject('relay');
    await Promise.resolve();
    expect(spatial.prepareScene).toHaveBeenCalledOnce();
    expect(store.getState().world).toBe(source);
    expect(props.localRouteObjects?.[0]?.object.id).toBe('relay');
    store.getState().restartGame();
    const replaced = store.getState().world;
    finish({ attach: async () => ({ render() {}, reset() {}, dispose() {} }), dispose() {} });
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    props.onHailLocalStation?.(station.id);
    viewport.props.onReleaseLocalObject('relay');
    expect(spatial.prepareScene).toHaveBeenCalledOnce();
    expect(store.getState().world).toBe(replaced);
    cleanups.reverse().forEach(cleanup => {
      if (typeof cleanup === 'function') cleanup();
    });
  });
});
