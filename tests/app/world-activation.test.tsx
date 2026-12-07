/** Mount the host and a neutral consumer with the same sequence-based
 * deduplication used by contact and construction reports. */
import { DOMImplementation } from '@xmldom/xmldom';
import { act, useEffect, useRef, useState, type ReactElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { App } from '../../src/app/app';
import { createAppStore } from '../../src/app/app-store';
import { AppStoreProvider } from '../../src/app/app-store-context';
import type { SpatialIntents } from '../../src/rendering/contracts/spatial-presentation';
import { selectPlayerEntity } from '../../src/simulation/model/world-state';
import { createStartConstructionIntent, selectConstructionView } from '../../src/ui/construction-view';
import type { GameplayPresentationProps } from '../../src/ui/gameplay-presentation';
import { createConstructionFixture } from '../fixtures/construction-module';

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

/** React manages real mounted effects and state. The XML DOM only hosts the
 * tree, so event dispatch and canvas rendering are supplied by the adapter. */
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

it.each([
  { kind: 'station' as const, throughAdapter: false },
  { kind: 'station' as const, throughAdapter: true },
  { kind: 'planet' as const, throughAdapter: true },
])(
  'consumes each $kind click after failed travel (adapter route: $throughAdapter)',
  async ({ kind, throughAdapter }) => {
    const game = createConstructionFixture();
    const store = createAppStore(game);
    store.getState().startGame('surveyor');
    const station = store.getState().world!.entities.find(entity => entity.kind === 'station')!;
    store.getState().selectTarget(station.id);
    const view = () => selectConstructionView(store.getState(), game)!;
    expect(store.getState().purchasePlan(view().offers[0]!.purchaseIntent)).toBe(true);
    expect(store.getState().startConstruction(createStartConstructionIntent(view(), 0, 'Research Site', null)!)).toBe(
      true
    );
    const planet = store.getState().world!.entities.find(entity => entity.kind === 'planet')!;
    const contact =
      kind === 'station'
        ? { id: view().sites[0]!.entityId!, kind, construction: 'pending' as const, selectedBefore: false }
        : { id: planet.id, kind, selectedBefore: false };

    let props!: GameplayPresentationProps;
    let closePanel!: () => void;
    let openPanel: 'contact' | 'retry' | null = null;
    const consumed = vi.fn();
    const mountConsumer = vi.fn();
    let adapterIntents: SpatialIntents | undefined;
    let rejectDestination = true;
    function Consumer(received: GameplayPresentationProps) {
      props = received;
      const seen = useRef<number | null>(null);
      const [panel, setPanel] = useState<'contact' | 'retry' | null>(null);
      openPanel = panel;
      closePanel = () => setPanel(null);
      const { onInputAvailabilityChange, routeErrorKind, routeErrorRevision, worldActivation } = received;
      useEffect(() => mountConsumer(), []);
      useEffect(() => {
        onInputAvailabilityChange(panel === null);
      }, [onInputAvailabilityChange, panel]);
      useEffect(() => {
        if (routeErrorKind === 'assets') setPanel('retry');
      }, [routeErrorKind, routeErrorRevision]);
      useEffect(() => {
        if (!worldActivation || worldActivation.sequence === seen.current) return;
        seen.current = worldActivation.sequence;
        consumed(worldActivation.id, worldActivation.sequence);
        setPanel('contact');
      }, [worldActivation]);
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
              entryPresentation={() => null}
              gameplayPresentation={Consumer}
              spatial={{
                prepareScene: async ({ world }) => {
                  if (rejectDestination && selectPlayerEntity(world).location.systemId === 2)
                    throw new Error('Offline');
                  return {
                    attach: async ({ intents }) => {
                      adapterIntents = intents;
                      return { render() {}, reset() {}, dispose() {} };
                    },
                    dispose() {},
                  };
                },
                dispose() {},
              }}
            />
          </AppStoreProvider>
        )
      );
      const click = () => {
        if (throughAdapter) return adapterIntents!.activate(contact);
        // Also exercise allocation in isolation from viewport lease validity.
        const viewport = props.viewport as ReactElement<{ onActivate: SpatialIntents['activate'] }>;
        viewport.props.onActivate(contact);
      };
      await act(async () => click());
      expect(consumed.mock.calls).toEqual([[contact.id, 1]]);
      expect(openPanel).toBe('contact');
      await act(async () => closePanel());
      await act(async () => props.onDepartTo(2));
      expect(props.routeErrorKind).toBe('assets');
      expect(openPanel).toBe('retry');
      expect(props.worldActivation).toBeNull();
      expect(mountConsumer).toHaveBeenCalledOnce();
      await act(async () => closePanel());

      await act(async () => click());
      expect(props.worldActivation?.sequence).toBe(2);
      expect(consumed.mock.calls).toEqual([
        [contact.id, 1],
        [contact.id, 2],
      ]);
      expect(openPanel).toBe('contact');
      await act(async () => closePanel());

      rejectDestination = false;
      await act(async () => props.onDepartTo(2));
      expect(selectPlayerEntity(store.getState().world!).location.systemId).toBe(2);
      expect(props.worldActivation).toBeNull();
      expect(consumed).toHaveBeenCalledTimes(2);
    } finally {
      await act(async () => root.unmount());
    }
  }
);
