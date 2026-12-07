/** Neutral route capability: immutable facts, narrow invalidation and bound intents. */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { EntryPresentation } from '../../modules/demo/entry-presentation';
import { GameplayPresentation as DemoGameplay } from '../../modules/demo/gameplay-presentation';
import demo from '../../modules/demo/public/game/module.json';
import { rules } from '../../modules/demo/rules';
import { App } from '../../src/app/app';
import { createAppStore } from '../../src/app/app-store';
import { AppStoreProvider } from '../../src/app/app-store-context';
import { createGameModule } from '../../src/content/game-module';
import { createRouteIntents } from '../../src/features/travel/route-intent';
import { selectRouteView } from '../../src/features/travel/route-view';
import { IDLE_PLAYER_CONTROLS } from '../../src/simulation/commands/player-controls';
import { GameplayPresentation as DefaultGameplay } from '../../src/ui/default-gameplay-presentation';
import type { GameplayPresentationProps } from '../../src/ui/gameplay-presentation';
import { createTestSpatial } from '../fixtures/spatial-presentation';

function session(input: unknown = demo) {
  const gameModule = createGameModule(input, rules);
  const store = createAppStore(gameModule);
  store.getState().startGame('surveyor');
  const view = () => selectRouteView(store.getState(), gameModule)!;
  return { gameModule, store, view };
}

describe('route presentation capability', () => {
  it('owns deeply frozen geometry and simulation quotes without mutating selection', () => {
    const { store, gameModule, view } = session();
    const before = store.getState().world;
    const route = view();
    expect(route.departureStatus).toBe('no-destination');
    expect(route.destinations[1]!.quote).toMatchObject({ status: 'estimated', durationDays: 7, fuelUnits: 4 });
    expect(route).toMatchObject({
      systemId: 1,
      currentSystemName: 'Quiet Reach',
      destinationSystemId: null,
      quote: null,
    });
    expect(route).not.toHaveProperty('world');
    expect(Object.isFrozen(route)).toBe(true);
    expect(Object.isFrozen(route.destinations)).toBe(true);
    expect(Object.isFrozen(route.destinations[1])).toBe(true);
    expect(Object.isFrozen(route.destinations[1]!.quote)).toBe(true);
    expect(Object.isFrozen(route.destinations[1]!.mapPosition)).toBe(true);
    expect(route.destinations[1]!.mapPosition).not.toBe(gameModule.definition.systems[1]!.mapPosition);
    expect(() => Object.assign(route.destinations[1]!.mapPosition!, { x: 0 })).toThrow();
    expect(store.getState().world).toBe(before);
    store.getState().selectDestination({ destinationSystemId: 2 });
    expect(view()).toMatchObject({
      departureStatus: 'ready',
      fuelBalance: 20,
      fuelLabel: 'Fuel',
      destinationName: 'Copper Vale',
    });
  });

  it('ignores clock, flight, targets and unrelated resources; observes selection, fuel and session availability', () => {
    const { store, view } = session();
    store.getState().selectDestination({ destinationSystemId: 2 });
    const selected = view();
    store.getState().advanceWorld(IDLE_PLAYER_CONTROLS);
    store.getState().advanceWorld({ ...IDLE_PLAYER_CONTROLS, turnRight: true });
    store.getState().selectTarget('entity-3');
    expect(view()).toBe(selected);
    const snapshot = structuredClone(store.getState().captureSaveSnapshot()) as unknown as {
      world: { entities: { kind: string; inventory: { resources: Record<string, number> } }[] };
    };
    const player = snapshot.world.entities.find(entity => entity.kind === 'player-ship')!;
    player.inventory.resources.credits = 0;
    store.getState().restoreSaveSnapshot(snapshot);
    expect(view()).toBe(selected);
    player.inventory.resources.fuel = 0;
    store.getState().restoreSaveSnapshot(snapshot);
    expect(view().departureStatus).toBe('insufficient-fuel');
    store.getState().selectDestination({ destinationSystemId: null });
    expect(view().departureStatus).toBe('no-destination');
    store.getState().returnToMenu();
    expect(view()).toBeNull();
  });

  it('reports unavailable geometry, resource, vessel and repairing readiness concretely', () => {
    const variants = [
      {
        change: (input: any) => {
          input.systems[1].mapPosition = null;
        },
        status: 'map-geometry-unavailable',
      },
      {
        change: (input: any) => {
          input.content.entityDefinitions[0].fuelEfficiency = 0;
        },
        status: 'vessel-cannot-travel',
      },
    ];
    for (const variant of variants) {
      const authored = structuredClone(demo);
      variant.change(authored);
      const { store, view } = session(authored);
      store.getState().selectDestination({ destinationSystemId: 2 });
      expect(view().departureStatus).toBe(variant.status);
    }
  });

  it('rejects malformed/current IDs and stale selection, busy, session, menu and changed-system callbacks', () => {
    const { store, view } = session();
    const depart = vi.fn();
    let busy = false;
    const intents = () => createRouteIntents(store, view(), store.getState().sessionRevision, () => busy, depart);
    const empty = intents();
    empty.onSelectDestination(1);
    empty.onSelectDestination(99);
    empty.onSelectDestination(Number.NaN);
    expect(store.getState().world!.selectedDestinationSystemId).toBeNull();
    empty.onDepartTo(2);
    expect(depart).toHaveBeenCalledTimes(1);
    expect(store.getState().world!.selectedDestinationSystemId).toBe(2);
    empty.onDepartTo(2);
    expect(depart).toHaveBeenCalledTimes(1);
    const selected = intents();
    busy = true;
    selected.onSelectDestination(null);
    selected.onDepart();
    expect(store.getState().world!.selectedDestinationSystemId).toBe(2);
    expect(depart).toHaveBeenCalledTimes(1);
    busy = false;
    const arrival = store.getState().travelToSelectedDestination()!;
    store.getState().finishTravel(arrival);
    selected.onDepart();
    selected.onSelectDestination(null);
    expect(depart).toHaveBeenCalledTimes(1);
    const newSystem = intents();
    store.getState().restartGame();
    newSystem.onDepartTo(1);
    expect(store.getState().world!.selectedDestinationSystemId).toBeNull();
    const current = intents();
    store.getState().restoreSaveSnapshot(store.getState().captureSaveSnapshot());
    current.onDepartTo(2);
    expect(depart).toHaveBeenCalledTimes(1);
    store.getState().returnToMenu();
    current.onSelectDestination(2);
    expect(store.getState().world).toBeNull();
  });

  it.each([DemoGameplay, DefaultGameplay])(
    'module owns one independent generic map; host slot contains no map',
    Presentation => {
      const { store, gameModule } = session();
      let props: GameplayPresentationProps | undefined;
      function Selected(received: GameplayPresentationProps) {
        props = received;
        return <Presentation {...received} />;
      }
      const html = renderToStaticMarkup(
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
      expect(html.match(/aria-label="System map"/g)).toHaveLength(1);
      expect(renderToStaticMarkup(<>{props!.sliceTools}</>)).not.toContain('map-panel');
      expect(props!.route?.destinations[1]!.quote).toMatchObject({ durationDays: 7, fuelUnits: 4 });
    }
  );
});
