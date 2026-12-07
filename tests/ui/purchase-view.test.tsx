/** Independent purchase capability: ownership, invalidation and command lifecycle. */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { shallow } from 'zustand/vanilla/shallow';
import { EntryPresentation } from '../../modules/demo/entry-presentation';
import { GameplayPresentation as DemoGameplay } from '../../modules/demo/gameplay-presentation';
import demo from '../../modules/demo/public/game/module.json';
import { rules } from '../../modules/demo/rules';
import { App } from '../../src/app/app';
import { createAppStore } from '../../src/app/app-store';
import { AppStoreProvider } from '../../src/app/app-store-context';
import { createGameModule } from '../../src/content/game-module';
import { selectPurchaseView } from '../../src/features/trade/purchase-view';
import { createPurchaseIntent } from '../../src/features/trade/trade-intent';
import { IDLE_PLAYER_CONTROLS } from '../../src/simulation/commands/player-controls';
import { commitPlayerDurability, settleNpcDestruction } from '../../src/simulation/features/destruction';
import { selectPlayerEntity } from '../../src/simulation/model/world-state';
import { GameplayPresentation as DefaultGameplay } from '../../src/ui/default-gameplay-presentation';
import type { GameplayPresentationProps } from '../../src/ui/gameplay-presentation';
import { createTestSpatial } from '../fixtures/spatial-presentation';

function session(stockTons = 5, pricePerTon = 12, capacity = 12, credits = 250) {
  const authored = structuredClone(demo) as unknown as Record<string, any>;
  authored.content.entityDefinitions[0].cargoCapacity = capacity;
  authored.starts[0].player.resources.credits = credits;
  authored.starts[0].npcSpawn = {
    shipDefinitionId: 1,
    governmentId: 1,
    encounterId: 'station-patrol',
    seed: 7,
    tradeOffer: { goodsId: 'survey-crystals', label: 'Survey Crystals', stockTons, pricePerTon, currencyId: 'credits' },
  };
  const gameModule = createGameModule(authored, rules);
  const store = createAppStore(gameModule);
  store.getState().startGame('surveyor');
  store.getState().selectTarget('entity-4');
  const view = () => selectPurchaseView(store.getState(), gameModule);
  const intent = () => createPurchaseIntent(store, view(), store.getState().sessionRevision);
  return { store, gameModule, view, intent };
}

describe('purchase presentation capability', () => {
  it('owns frozen scalar facts and quotes both quantities without world aliases or mutations', () => {
    const { store, view } = session();
    const before = store.getState().world;
    const purchase = view()!;
    expect(purchase).toEqual({
      merchantEntityId: 'entity-4',
      merchantDefinitionId: 1,
      systemId: 1,
      goodsId: 'survey-crystals',
      label: 'Survey Crystals',
      stockTons: 5,
      pricePerTon: 12,
      currencyId: 'credits',
      cargoTons: 0,
      cargoCapacity: 12,
      balance: 250,
      canPurchaseOne: true,
      canPurchaseStock: true,
    });
    expect(Object.isFrozen(purchase)).toBe(true);
    expect(() => Object.assign(purchase, { balance: 0 })).toThrow();
    expect(store.getState().world).toBe(before);
    expect(session(5, 12, 3).view()).toMatchObject({ canPurchaseOne: true, canPurchaseStock: false });
    expect(session(5, 100).view()).toMatchObject({ canPurchaseOne: true, canPurchaseStock: false });
    expect(session(5, 12, 12, 0).view()).toMatchObject({ canPurchaseOne: false, canPurchaseStock: false });
  });

  it('ignores movement/clock/durability while publishing atomic purchase facts and cleans subscriptions', () => {
    const { store, view, intent } = session();
    let previous = view();
    let changed = 0;
    const unsubscribe = store.subscribe(() => {
      const next = view();
      if (!shallow(previous, next)) changed += 1;
      previous = next;
    });
    store.getState().advanceWorld(IDLE_PLAYER_CONTROLS);
    store.getState().advanceWorld({ ...IDLE_PLAYER_CONTROLS, turnRight: true });
    store.getState().beginRepair();
    expect(changed).toBe(0);
    const buy = intent();
    buy(1);
    expect(changed).toBe(1);
    expect(view()).toMatchObject({ stockTons: 4, cargoTons: 1, balance: 238 });
    const partial = store.getState().world;
    // The original full-stock quantity is now stale; no partial transfer occurs.
    buy(5);
    expect(store.getState().world).toBe(partial);
    buy(4);
    expect(changed).toBe(2);
    expect(view()).toMatchObject({
      stockTons: 0,
      cargoTons: 5,
      balance: 190,
      canPurchaseOne: false,
      canPurchaseStock: false,
    });
    const depleted = store.getState().world;
    [1, 0, -1, NaN, 1.5].forEach(quantity => buy(quantity));
    expect(store.getState().world).toBe(depleted);
    expect(changed).toBe(2);
    unsubscribe();
    store.getState().selectTarget(null);
    expect(changed).toBe(2);
    expect(view()).toBeNull();
  });

  it('rejects stale selection, destroyed, replaced-session, menu and travel callbacks', () => {
    const { store, gameModule, view, intent } = session();
    const buy = intent();
    store.getState().selectTarget('entity-3');
    const station = store.getState().world;
    buy(1);
    expect(store.getState().world).toBe(station);
    store.getState().selectTarget('entity-4');
    const snapshot = store.getState().captureSaveSnapshot();
    store.getState().restoreSaveSnapshot(snapshot);
    const restored = store.getState().world;
    buy(1);
    expect(store.getState().world).toBe(restored);
    const dead = { ...store.getState(), world: commitPlayerDurability(restored!, { hull: 0, shields: 0 }) };
    expect(selectPurchaseView(dead, gameModule)).toBeNull();
    const currentBuy = intent();
    store.getState().selectDestination({ destinationSystemId: 2 });
    const arrival = store.getState().travelToSelectedDestination();
    expect(arrival).not.toBeNull();
    currentBuy(1);
    expect(store.getState().world).toBe(arrival);
    expect(view()).toBeNull();
    store.getState().returnToMenu();
    currentBuy(1);
    expect(view()).toBeNull();
    store.getState().startGame('surveyor');
    store.getState().selectTarget('entity-4');
    const restarted = store.getState().world;
    buy(1);
    expect(store.getState().world).toBe(restarted);
    expect(view()).toMatchObject({ stockTons: 5, cargoTons: 0, balance: 250 });
  });

  it('pins the displayed merchant when selection moves to another authored contact', () => {
    const { store, view, intent } = session();
    const buyOriginal = intent();
    // Only one ordinary starting encounter is authored. An actual station is
    // the other selectable contact; no impossible second merchant is imported.
    store.getState().selectTarget('entity-3');
    const selectedReplacement = store.getState().world;
    expect(view()).toBeNull();
    buyOriginal(1);
    expect(store.getState().world).toBe(selectedReplacement);
    store.getState().selectTarget('entity-4');
    intent()(1);
    expect(view()).toMatchObject({ merchantEntityId: 'entity-4', stockTons: 4, balance: 238 });
  });

  it('removes the capability when its merchant is destroyed', () => {
    const { store, view, intent } = session();
    const snapshot = store.getState().captureSaveSnapshot();
    const settled = settleNpcDestruction({
      ...snapshot.world,
      entities: snapshot.world.entities.map(entity =>
        entity.kind === 'npc-ship' ? { ...entity, condition: { ...entity.condition, hull: 0 } } : entity
      ),
    });
    const buy = intent();
    store.getState().restoreSaveSnapshot({ ...snapshot, world: settled });
    expect(view()).toBeNull();
    const destroyed = store.getState().world;
    buy(1);
    expect(store.getState().world).toBe(destroyed);
  });

  it.each([DemoGameplay, DefaultGameplay])(
    'places one generic purchase readout and delegates live host commands',
    Presentation => {
      const { store, gameModule } = session();
      let received: GameplayPresentationProps | undefined;
      function Selected(props: GameplayPresentationProps) {
        received = props;
        return <Presentation {...props} />;
      }
      const render = () =>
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
      const markup = render();
      expect(markup.match(/class="trade-panel"/g)).toHaveLength(1);
      expect(markup).toContain('Trade with Survey Kite');
      expect(markup).toContain('Buy available stock');
      const slots = renderToStaticMarkup(
        <AppStoreProvider store={{ ...store, getInitialState: store.getState }}>
          {received!.sliceTools}
        </AppStoreProvider>
      );
      expect(slots).not.toContain('trade-panel');
      received!.onPurchaseCargo(5);
      expect(selectPlayerEntity(store.getState().world!).inventory.resources.credits).toBe(190);
      expect(render()).toContain('0 tons available');
      expect(received!.purchase).toMatchObject({ stockTons: 0, canPurchaseStock: false });
    }
  );
});
