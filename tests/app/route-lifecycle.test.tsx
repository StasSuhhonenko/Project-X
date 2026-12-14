/** Retained module intents enter the existing asynchronous host preflight. */
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EntryPresentation } from '../../modules/demo/entry-presentation';
import demo from '../../modules/demo/public/game/module.json';
import { rules } from '../../modules/demo/rules';
import { App } from '../../src/app/app';
import { createAppStore } from '../../src/app/app-store';
import { AppStoreProvider } from '../../src/app/app-store-context';
import type { ScenePreparation } from '../../src/app/scene-preparation';
import { createGameModule } from '../../src/content/game-module';
import type { PixiGameView } from '../../src/rendering/pixi/pixi-game-view';
import { selectPlayerEntity } from '../../src/simulation/model/world-state';
import type { GameplayPresentationProps } from '../../src/ui/gameplay-presentation';
import { createTestSpatial } from '../fixtures/spatial-presentation';

const prepare = vi.hoisted(() => vi.fn<ScenePreparation['prepare']>());
vi.mock(import('../../src/app/scene-preparation'), async importOriginal => {
  const { createScenePreparation } = await importOriginal();
  return {
    createScenePreparation: (...args) => ({ ...createScenePreparation(...args), prepare }),
  };
});
afterEach(() => {
  vi.resetAllMocks();
  vi.useRealTimers();
});

function mount(departureDurationMs = 0, hidePlayerDuringDeparture = false) {
  const gameModule = createGameModule(demo, rules);
  const store = createAppStore(gameModule);
  store.getState().startGame('surveyor');
  let props!: GameplayPresentationProps;
  function Selected(received: GameplayPresentationProps) {
    props = received;
    return null;
  }
  Selected.travelPresentation = { departureDurationMs, hidePlayerDuringDeparture };
  renderToStaticMarkup(
    <AppStoreProvider store={{ ...store, getInitialState: store.getState }}>
      <App
        store={store}
        gameModule={gameModule}
        spatial={createTestSpatial(gameModule.definition)}
        entryPresentation={EntryPresentation}
        gameplayPresentation={Selected}
      />
    </AppStoreProvider>
  );
  return { store, props };
}
const flush = async () => {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
};

describe('module route intents through host travel lifecycle', () => {
  it('omits local route inputs and facts when the selected module has no capability', () => {
    const { props } = mount();
    expect(props.localRouteObjects).toBeNull();
    expect(props.onHailLocalStation).toBeUndefined();
    expect(
      (props.viewport as ReactElement<{ onReleaseLocalObject?: unknown }>).props.onReleaseLocalObject
    ).toBeUndefined();
  });
  it('shows committed destination player paint before any Continue acknowledgment', async () => {
    let finish!: () => void;
    prepare.mockImplementation(
      () =>
        new Promise<void>(resolve => {
          finish = resolve;
        })
    );
    const { store, props } = mount(0, true);
    const viewport = props.viewport as ReactElement<{ onViewReady: (view: PixiGameView | null) => void }>;
    const view = {
      render: vi.fn(),
      reset: vi.fn(),
      destroy: vi.fn(),
      setPlayerVisible: vi.fn(),
      captureStill: vi.fn(() => null),
      captureBackdrop: vi.fn(),
    };
    props.onDepartTo(2);
    viewport.props.onViewReady(view);
    expect(view.setPlayerVisible).toHaveBeenLastCalledWith(false);
    finish();
    await flush();
    expect(selectPlayerEntity(store.getState().world!).location.systemId).toBe(2);
    viewport.props.onViewReady(view);
    expect(view.setPlayerVisible).toHaveBeenLastCalledWith(true);
    // This retained source callback cannot acknowledge destination readiness,
    // proving paint restoration does not depend on finishTravel or Continue.
    expect(() => store.getState().captureSaveSnapshot()).toThrow('Travel must finish');
  });

  it('does not commit fast-loaded travel before the host-owned departure interval', async () => {
    vi.useFakeTimers();
    prepare.mockResolvedValue(undefined);
    const { store, props } = mount(120);
    props.onDepartTo(2);
    const source = store.getState().world!;
    await vi.advanceTimersByTimeAsync(119);
    expect(store.getState().world).toBe(source);
    expect(selectPlayerEntity(source).inventory.resources.fuel).toBe(20);
    await vi.advanceTimersByTimeAsync(1);
    expect(selectPlayerEntity(store.getState().world!).location.systemId).toBe(2);
    expect(selectPlayerEntity(store.getState().world!).inventory.resources.fuel).toBe(16);
  });

  it('rejects a source replacement after fast preload while the departure interval is outstanding', async () => {
    vi.useFakeTimers();
    prepare.mockResolvedValue(undefined);
    const { store, props } = mount(120);
    props.onDepartTo(2);
    await flush();
    store.getState().restartGame();
    const replacement = store.getState().world;
    await vi.advanceTimersByTimeAsync(120);
    expect(store.getState().world).toBe(replacement);
    expect(selectPlayerEntity(replacement!).inventory.resources.fuel).toBe(20);
  });

  it('releases the departure hold on preload failure without a debit or save lock', async () => {
    vi.useFakeTimers();
    prepare.mockRejectedValueOnce(new Error('offline'));
    const { store, props } = mount(120);
    props.onDepartTo(2);
    await flush();
    expect(vi.getTimerCount()).toBe(0);
    expect(selectPlayerEntity(store.getState().world!).inventory.resources.fuel).toBe(20);
    expect(() => store.getState().captureSaveSnapshot()).not.toThrow();
  });
  it('selects the clicked marker, freezes further intents during preflight, then atomically commits once', async () => {
    let finish!: () => void;
    prepare.mockImplementation(
      () =>
        new Promise<void>(resolve => {
          finish = resolve;
        })
    );
    const { store, props } = mount();
    props.onDepartTo(2);
    const source = store.getState().world!;
    expect(source.selectedDestinationSystemId).toBe(2);
    expect(selectPlayerEntity(source).location.systemId).toBe(1);
    expect(selectPlayerEntity(source).inventory.resources.fuel).toBe(20);
    props.onDepartTo(2);
    props.onSelectDestination(null);
    props.onDepart();
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(store.getState().world).toBe(source);
    finish();
    await flush();
    const arrival = store.getState().world!;
    expect(selectPlayerEntity(arrival).location.systemId).toBe(2);
    expect(selectPlayerEntity(arrival).inventory.resources.fuel).toBe(16);
    expect(arrival.selectedDestinationSystemId).toBeNull();
    props.onDepartTo(2);
    expect(prepare).toHaveBeenCalledTimes(1);
    // Host view readiness/rollback retains the exact arrival identity contract.
    expect(() => store.getState().captureSaveSnapshot()).toThrow('Travel must finish');
    store.getState().rollbackFailedTravel(arrival);
    expect(store.getState().world).toBe(source);
  });

  it('discards a delayed preflight after session replacement, even at the same origin', async () => {
    let finish!: () => void;
    prepare.mockImplementation(
      () =>
        new Promise<void>(resolve => {
          finish = resolve;
        })
    );
    const { store, props } = mount();
    props.onDepartTo(2);
    store.getState().restartGame();
    const replacement = store.getState().world;
    finish();
    await flush();
    expect(store.getState().world).toBe(replacement);
    expect(selectPlayerEntity(replacement!).inventory.resources.fuel).toBe(20);
    props.onDepartTo(2);
    expect(prepare).toHaveBeenCalledTimes(1);
  });

  it('preserves source fuel/date and save availability after failed preload', async () => {
    prepare.mockRejectedValueOnce(new Error('offline'));
    const { store, props } = mount();
    const before = store.getState().world!;
    props.onDepartTo(2);
    const selected = store.getState().world!;
    await flush();
    expect(store.getState().world).toBe(selected);
    expect(selected.date).toBe(before.date);
    expect(selectPlayerEntity(selected).inventory.resources.fuel).toBe(20);
    expect(() => store.getState().captureSaveSnapshot()).not.toThrow();
  });
});
