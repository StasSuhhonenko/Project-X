/** The terminal world unmounts gameplay and exposes explicit React choices. */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { EntryPresentation } from '../../modules/demo/entry-presentation';
import { GameplayPresentation } from '../../modules/demo/gameplay-presentation';
import demo from '../../modules/demo/public/game/module.json';
import { rules } from '../../modules/demo/rules';
import { App } from '../../src/app/app';
import { createAppStore, type AppStore, type AppStoreState } from '../../src/app/app-store';
import { AppStoreProvider } from '../../src/app/app-store-context';
import { createGameModule } from '../../src/content/game-module';
import { commitPlayerDurability } from '../../src/simulation/features/destruction';
import { createTestSpatial } from '../fixtures/spatial-presentation';

describe('player death screen', () => {
  it('replaces the live scene and a restart reconstructs the selected start', () => {
    const gameModule = createGameModule(demo, rules);
    const liveStore = createAppStore(gameModule);
    liveStore.getState().startGame('surveyor');
    liveStore.getState().advanceWorld({ accelerate: true, decelerate: false, turnLeft: false, turnRight: false });
    const activeState = liveStore.getState();
    const deadState: AppStoreState = {
      ...activeState,
      world: commitPlayerDurability(activeState.world!, { hull: 0, shields: 0 }),
    };
    const deadStore: AppStore = Object.freeze({
      getState: () => deadState,
      getInitialState: () => deadState,
      subscribe: () => () => undefined,
    });

    const markup = renderToStaticMarkup(
      createElement(
        AppStoreProvider,
        { store: deadStore },
        createElement(App, {
          spatial: createTestSpatial(gameModule.definition),
          store: deadStore,
          gameModule,
          entryPresentation: EntryPresentation,
          gameplayPresentation: GameplayPresentation,
        })
      )
    );

    expect(markup).toContain('Vessel destroyed');
    expect(markup).toContain('>Restart</button>');
    expect(markup).toContain('>Return to menu</button>');
    expect(markup).not.toContain('game-viewport');

    liveStore.getState().restartGame();
    expect(liveStore.getState()).toMatchObject({ screen: 'game', activeStartId: 'surveyor' });
    expect(liveStore.getState().world).toMatchObject({ status: 'active', tick: 0 });
    liveStore.getState().returnToMenu();
    expect(liveStore.getState()).toMatchObject({ screen: 'main-menu', world: null, activeStartId: null });
    expect(() => liveStore.getState().restartGame()).toThrow('No active start');
  });
});
