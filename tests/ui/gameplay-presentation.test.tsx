/** Selected gameplay integrates frozen views, commands and host-owned services. */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { EntryPresentation } from '../../modules/demo/entry-presentation';
import { GameplayPresentation as DemoGameplay } from '../../modules/demo/gameplay-presentation';
import demo from '../../modules/demo/public/game/module.json';
import { rules } from '../../modules/demo/rules';
import { App } from '../../src/app/app';
import { createAppStore } from '../../src/app/app-store';
import { AppStoreProvider } from '../../src/app/app-store-context';
import { GameSceneErrorBoundary } from '../../src/app/game-scene-error-boundary';
import { createGameModule } from '../../src/content/game-module';
import { selectPlayerEntity } from '../../src/simulation/model/world-state';
import { selectPlanetContactView, selectSelectedContactView } from '../../src/ui/contact-selector';
import { PlanetContactViewSchema, SelectedContactViewSchema } from '../../src/ui/contact-view';
import { GameplayPresentation as DefaultGameplay } from '../../src/ui/default-gameplay-presentation';
import { selectGameHudView } from '../../src/ui/game-hud-selector';
import { GameHudViewSchema } from '../../src/ui/game-hud-view';
import type { GameplayPresentationProps } from '../../src/ui/gameplay-presentation';
import { PlayerSpatialViewSchema } from '../../src/ui/player-spatial-view';
import { selectPlayerSpatialView, selectRepairView } from '../../src/ui/repair-selector';
import { RepairViewSchema } from '../../src/ui/repair-view';
import { selectSelectedTargetView } from '../../src/ui/selected-target-selector';
import { SelectedTargetViewSchema } from '../../src/ui/selected-target-view';
import { createTestSpatial } from '../fixtures/spatial-presentation';

describe('selected gameplay presentation', () => {
  it.each([DemoGameplay, DefaultGameplay])(
    'wires payable repair and cancel intents through the independent host capability',
    Presentation => {
      const authored = structuredClone(demo);
      authored.starts[0]!.player.hull = 70;
      authored.starts[0]!.player.shields = 20;
      const gameModule = createGameModule(authored, rules);
      const store = createAppStore(gameModule);
      store.getState().startGame('surveyor');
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
      expect(render()).toContain('Begin repairs · 4 Credits');
      received!.onBeginRepair();
      const active = store.getState().world;
      expect(selectPlayerEntity(active!).inventory.resources.credits).toBe(246);
      received!.onBeginRepair();
      expect(store.getState().world).toBe(active);
      const repairing = render();
      expect(repairing.match(/Cancel repairs/g)).toHaveLength(1);
      expect(repairing).not.toContain('Begin repairs');
      received!.onCancelRepair();
      const cancelled = store.getState().world;
      expect(selectPlayerEntity(cancelled!).condition.repairing).toBe(false);
      expect(selectPlayerEntity(cancelled!).inventory.resources.credits).toBe(246);
      received!.onCancelRepair();
      expect(store.getState().world).toBe(cancelled);
      expect(render()).toContain('Begin repairs · 4 Credits');
      received!.onReturnToMenu();
      received!.onBeginRepair();
      received!.onCancelRepair();
      expect(store.getState().world).toBeNull();
    }
  );

  it('supplies a frozen focused view and lets the module place each host slot once', () => {
    const gameModule = createGameModule(demo, rules);
    const store = createAppStore(gameModule);
    store.getState().startGame('surveyor');
    store.getState().selectTarget('entity-3');
    let received: GameplayPresentationProps | undefined;
    function Selected(props: GameplayPresentationProps) {
      received = props;
      return (
        <main aria-label="Authored gameplay">
          {props.viewport}
          <section aria-label="Slice adaptation">
            {props.sliceTools}
            {props.saveTools}
          </section>
        </main>
      );
    }
    const markup = renderToStaticMarkup(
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
    expect(markup).toContain('Authored gameplay');
    expect(markup).not.toContain('class="game-hud"');
    expect(markup.match(/class="save-panel"/g)).toHaveLength(1);
    expect(markup.match(/class="game-viewport"/g)).toHaveLength(1);
    expect(Object.keys(received!)).toEqual([
      'definition',
      'identity',
      'hud',
      'target',
      'standing',
      'progression',
      'communication',
      'onPlayCommunicationCue',
      'onClearTarget',
      'planetContact',
      'selectedContact',
      'worldActivation',
      'spatialOverview',
      'presentedFrameSource',
      'actorDeathSource',
      'repair',
      'playerSpatial',
      'onBeginRepair',
      'onCancelRepair',
      'purchase',
      'onPurchaseCargo',
      'cargoHold',
      'commodityMarket',
      'missions',
      'onAcceptContract',
      'onNegotiateContract',
      'onTransportToSurface',
      'onCargoTrade',
      'resourceSales',
      'onPurchaseResource',
      'onSellResource',
      'equipment',
      'onEquipmentCommand',
      'vesselOffers',
      'fleet',
      'onSelectTarget',
      'onIssueFleetOrder',
      'onSetFleetMission',
      'onLaunchStowedFleet',
      'onRecallFleet',
      'onPublishFleetNotice',
      'fleetBusy',
      'fleetMessage',
      'onAcquireFleetShip',
      'onReleaseFleetShip',
      'vesselPurchaseBusy',
      'vesselPurchaseError',
      'onPurchaseVessel',
      'route',
      'routePhase',
      'routeError',
      'routeErrorKind',
      'routeErrorRevision',
      'travel',
      'onDismissTravel',
      'onSelectDestination',
      'onDepart',
      'onDepartTo',
      'viewport',
      'sliceTools',
      'saveTools',
      'onReturnToMenu',
      'onInputAvailabilityChange',
      'revealed',
      'onPresentationReadyChange',
    ]);
    expect(received!.fleet).toBeNull();
    expect(Object.isFrozen(received!.hud)).toBe(true);
    expect(received!.identity).toEqual(selectPlayerEntity(store.getState().world!).identity);
    expect(Object.isFrozen(received!.identity)).toBe(true);
    expect(Object.isFrozen(received!.hud.resources)).toBe(true);
    expect(GameHudViewSchema.safeParse(received!.hud).success).toBe(true);
    expect(SelectedTargetViewSchema.safeParse(received!.target).success).toBe(true);
    expect(Object.isFrozen(received!.target)).toBe(true);
    expect(PlanetContactViewSchema.safeParse(received!.planetContact).success).toBe(true);
    expect(SelectedContactViewSchema.safeParse(received!.selectedContact).success).toBe(true);
    expect(Object.isFrozen(received!.planetContact)).toBe(true);
    expect(Object.isFrozen(received!.selectedContact)).toBe(true);
    expect(RepairViewSchema.safeParse(received!.repair).success).toBe(true);
    expect(PlayerSpatialViewSchema.safeParse(received!.playerSpatial).success).toBe(true);
    expect(Object.isFrozen(received!.repair)).toBe(true);
    expect(Object.isFrozen(received!.playerSpatial)).toBe(true);
    expect(markup).not.toContain('class="repair-panel"');
    expect(markup).not.toContain('class="target-panel"');
    received!.onClearTarget();
    expect(store.getState().world!.selectedTargetEntityId).toBeNull();
    received!.onReturnToMenu();
    expect(store.getState()).toMatchObject({ screen: 'main-menu', world: null });
  });

  it.each([DemoGameplay, DefaultGameplay])(
    'retains independent generic rendering through focused props',
    Presentation => {
      const gameModule = createGameModule(demo, rules);
      const store = createAppStore(gameModule);
      store.getState().startGame('surveyor');
      const hud = selectGameHudView(store.getState())!;
      store.getState().selectTarget('entity-3');
      const target = selectSelectedTargetView(store.getState());
      const markup = renderToStaticMarkup(
        <Presentation
          definition={gameModule.definition}
          standing={null}
          communication={null}
          onPlayCommunicationCue={() => undefined}
          hud={hud}
          identity={null}
          target={target}
          onClearTarget={() => undefined}
          planetContact={selectPlanetContactView(store.getState(), gameModule.definition)}
          selectedContact={selectSelectedContactView(store.getState())}
          repair={selectRepairView(store.getState(), gameModule)!}
          playerSpatial={selectPlayerSpatialView(
            store.getState(),
            createTestSpatial(gameModule.definition).projectPlayer
          )!}
          onBeginRepair={() => undefined}
          onCancelRepair={() => undefined}
          purchase={null}
          onPurchaseCargo={() => undefined}
          vesselOffers={[]}
          vesselPurchaseBusy={false}
          vesselPurchaseError={null}
          onPurchaseVessel={() => undefined}
          route={null}
          routePhase="ready"
          routeError={null}
          routeErrorKind={null}
          routeErrorRevision={0}
          onSelectDestination={() => undefined}
          travel={null}
          onDismissTravel={() => undefined}
          onDepart={() => undefined}
          onDepartTo={() => undefined}
          viewport={<div>Spatial slot</div>}
          sliceTools={<div>Supported actions</div>}
          saveTools={<div>Browser saves</div>}
          onReturnToMenu={() => undefined}
          onInputAvailabilityChange={() => undefined}
          revealed
          onPresentationReadyChange={() => undefined}
        />
      );
      expect(markup).toContain('<span>Hull</span>');
      expect(markup).toContain('Spatial slot');
      expect(markup).toContain('Supported actions');
      expect(markup).toContain('Browser saves');
      expect(markup).toContain('Return to menu');
      expect(markup.match(/class="repair-panel"/g)).toHaveLength(1);
      expect(markup).toContain('Repair service unavailable.');
      expect(markup).toContain('Clear target');
      expect(markup.match(/class="target-panel"/g)).toHaveLength(1);
      expect(markup).toContain('Inspect planet contact');
      expect(markup).toContain('Inspect selected contact');
      expect(markup).toContain('<h2>Quiet Reach</h2>');
      expect(markup).toContain('<h2>Quiet Observatory</h2>');
      expect(markup).toContain('A calm survey hub surrounded by sparse mineral fields.');
    }
  );

  it('provides one visible recovery path after a render failure and a fresh boundary starts clean', () => {
    const onReturnToMenu = () => undefined;
    const props = { children: <div>Live scene</div>, onReturnToMenu, saveTools: <div>Browser saves</div> };
    const boundary = new GameSceneErrorBoundary(props);
    boundary.state = GameSceneErrorBoundary.getDerivedStateFromError(new Error('Unsupported authored glyph'));
    const markup = renderToStaticMarkup(boundary.render());
    expect(markup).toContain('Unsupported authored glyph');
    expect(markup).toContain('Return to menu');
    expect(markup).not.toContain('Live scene');
    expect(markup.match(/Browser saves/g)).toHaveLength(1);
    expect(renderToStaticMarkup(new GameSceneErrorBoundary(props).render())).toContain('Live scene');
  });

  it.each([new Error(''), ''])('shows useful recovery for an error without a message', error => {
    const boundary = new GameSceneErrorBoundary({
      children: <div>Failed scene</div>,
      onReturnToMenu: () => undefined,
      saveTools: null,
    });
    boundary.state = GameSceneErrorBoundary.getDerivedStateFromError(error);
    const markup = renderToStaticMarkup(boundary.render());
    expect(markup).toContain('An unexpected presentation error occurred.');
    expect(markup).not.toContain('Failed scene');
  });
});
