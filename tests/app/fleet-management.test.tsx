/** Exercise the selected presentation contract and the live host callback. */
import { DOMImplementation } from '@xmldom/xmldom';
import { act, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import demo from '../../modules/demo/public/game/module.json';
import { rules as demoRules } from '../../modules/demo/rules';
import { App } from '../../src/app/app';
import { createAppStore } from '../../src/app/app-store';
import { AppStoreProvider } from '../../src/app/app-store-context';
import { createGameModule } from '../../src/content/game-module';
import { IDLE_PLAYER_CONTROLS } from '../../src/simulation/commands/player-controls';
import { selectPlayerEntity } from '../../src/simulation/model/world-state';
import { selectFleetView } from '../../src/ui/fleet-view';
import type { GameplayPresentationProps } from '../../src/ui/gameplay-presentation';
import { createFleetManagementFixture, MISSION_IDS } from '../fixtures/fleet-management-module';
import { createTestSpatial } from '../fixtures/spatial-presentation';

vi.mock('../../src/app/scene-reveal', () => {
  const revealed = { phase: 'revealed', error: null };
  return {
    createSceneRevealGate: () => ({ getSnapshot: () => revealed, subscribe: () => () => undefined }),
  };
});
vi.mock('../../src/platform/keyboard/keyboard-controls', () => ({
  createKeyboardControls: () => ({ reset: vi.fn(), dispose: vi.fn() }),
}));
vi.mock('../../src/platform/browser/browser-simulation-lifecycle', () => ({
  createBrowserSimulationLifecycle: () => ({ start: vi.fn(), stop: vi.fn() }),
}));

afterEach(() => vi.unstubAllGlobals());

/** A DOM host for React effects without a canvas or a live browser loop. */
function createHost() {
  const document = new DOMImplementation().createDocument('http://www.w3.org/1999/xhtml', 'main', null);
  const host = document.documentElement;
  const createElement = document.createElement.bind(document);
  document.createElement = (tag: string) => Object.assign(createElement(tag), { style: {} });
  Object.assign(document, { addEventListener: vi.fn(), removeEventListener: vi.fn() });
  Object.assign(host, { addEventListener: vi.fn(), removeEventListener: vi.fn() });
  vi.stubGlobal('document', document);
  vi.stubGlobal('window', { document, HTMLIFrameElement: class {} });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  return host;
}

it('omits management props, state, saved keys and draws in the demo', () => {
  const game = createGameModule(demo, demoRules);
  const store = createAppStore(game);
  const control = createAppStore(game);
  [store, control].forEach(entry => entry.getState().startGame('surveyor'));
  let props!: GameplayPresentationProps;
  function Consumer(received: GameplayPresentationProps) {
    props = received;
    return null;
  }
  renderToStaticMarkup(
    <AppStoreProvider store={{ ...store, getInitialState: store.getState }}>
      <App
        store={store}
        gameModule={game}
        spatial={createTestSpatial(game.definition)}
        entryPresentation={() => null}
        gameplayPresentation={Consumer}
      />
    </AppStoreProvider>
  );
  expect(Object.hasOwn(props, 'fleetManagement')).toBe(false);
  expect(Object.hasOwn(props, 'onManageFleet')).toBe(false);
  const initial = store.getState().world!;
  expect(
    store.getState().manageFleet({ kind: 'decommission', stationEntityId: 'entity-2', ownedShipId: 'owned-1' })
  ).toBe(false);
  expect(store.getState().world).toBe(initial);
  [store, control].forEach(entry => entry.getState().advanceWorld(IDLE_PLAYER_CONTROLS));
  const saved = store.getState().captureSaveSnapshot().world;
  expect(saved).toEqual(control.getState().captureSaveSnapshot().world);
  expect(Object.hasOwn(saved, 'fleet')).toBe(false);
  expect(Object.hasOwn(saved, 'fleetManagement')).toBe(false);
});

it('publishes through an attached station after selection changes and refuses session, input and transition races', async () => {
  const { game, store, buy, world } = createFleetManagementFixture();
  const row = buy();
  const spatial = createTestSpatial(game.definition);
  let finishPreflight!: () => void;
  const preflight = new Promise<void>(resolve => {
    finishPreflight = resolve;
  });
  const prepareScene = vi.fn<typeof spatial.prepareScene>(async context => {
    if (selectPlayerEntity(context.world).location.systemId === 2) await preflight;
    return spatial.prepareScene(context);
  });
  let props!: GameplayPresentationProps;
  function Consumer(received: GameplayPresentationProps) {
    props = received;
    const { onInputAvailabilityChange } = received;
    useEffect(() => {
      onInputAvailabilityChange(true);
      return () => onInputAvailabilityChange(false);
    }, [onInputAvailabilityChange]);
    return received.viewport;
  }

  const root = createRoot(createHost());
  try {
    await act(async () =>
      root.render(
        <AppStoreProvider store={store}>
          <App
            store={store}
            gameModule={game}
            spatial={{ ...spatial, prepareScene }}
            entryPresentation={() => null}
            gameplayPresentation={Consumer}
          />
        </AppStoreProvider>
      )
    );
    const stationEntityId = props.fleetManagement!.stationEntityIds[0]!;
    const command = props.onManageFleet!;
    const intent = { kind: 'set-mission', stationEntityId, ownedShipId: row.id, missionId: MISSION_IDS[0] } as const;
    const live = world().fleet!.deployments[0]!;
    await act(async () => store.getState().selectTarget(live.entityId));
    const observe = vi.fn();
    const unsubscribe = store.subscribe(observe);
    await act(async () => expect(command(intent)).toBe(true));
    unsubscribe();
    expect(observe).toHaveBeenCalledOnce();
    expect(world().selectedTargetEntityId).toBe(live.entityId);
    const second = { ...intent, missionId: MISSION_IDS[1] };

    props.onInputAvailabilityChange(false);
    expect(command(second)).toBe(false);
    props.onInputAvailabilityChange(true);

    // Direct store transitions retain the exact rollback world until acknowledgment.
    const offer = selectFleetView(store.getState(), game)!.acquisitionOffers[0]!;
    await act(async () => {
      const refit = store.getState().acquireFleetShip(offer.intent)!;
      expect(refit).not.toBeNull();
      expect(command(second)).toBe(false);
      store.getState().finishVesselPurchase(refit);
    });
    const beforeTravel = world();
    await act(async () => props.onDepartTo(2));
    expect(prepareScene).toHaveBeenCalled();
    expect(command(second)).toBe(false);
    expect(world().fleet).toEqual(beforeTravel.fleet);
    await act(async () => {
      finishPreflight();
    });

    await act(async () => store.getState().startGame('surveyor'));
    let recreated!: ReturnType<typeof buy>;
    await act(async () => {
      recreated = buy();
    });
    expect(recreated.id).toBe(row.id);
    expect(props.fleetManagement!.stationEntityIds).toContain(stationEntityId);
    expect(command(second)).toBe(false);
    await act(async () => expect(props.onManageFleet!(second)).toBe(true));
  } finally {
    finishPreflight();
    await act(async () => root.unmount());
  }
});
