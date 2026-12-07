/** Capability presence controls the host prop without changing demo behavior. */
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { EntryPresentation } from '../../modules/demo/entry-presentation';
import content from '../../modules/demo/public/game/module.json';
import { rules } from '../../modules/demo/rules';
import { App } from '../../src/app/app';
import { createAppStore } from '../../src/app/app-store';
import { AppStoreProvider } from '../../src/app/app-store-context';
import { createGameModule } from '../../src/content/game-module';
import type { GameplayPresentationProps } from '../../src/ui/gameplay-presentation';
import { createTestSpatial } from '../fixtures/spatial-presentation';

it.each([false, true])('exposes the host text intent only with capability=%s', enabled => {
  const game = createGameModule(content, { ...rules, ...(enabled ? { resolveTextCommand: () => null } : {}) });
  const store = createAppStore(game);
  store.getState().startGame('surveyor');
  const before = store.getState().world;
  let received!: GameplayPresentationProps;
  function Presentation(props: GameplayPresentationProps) {
    received = props;
    return null;
  }
  renderToStaticMarkup(
    <AppStoreProvider store={{ ...store, getInitialState: store.getState }}>
      <App
        store={store}
        gameModule={game}
        spatial={createTestSpatial(game.definition)}
        entryPresentation={EntryPresentation}
        gameplayPresentation={Presentation}
      />
    </AppStoreProvider>
  );
  expect(Object.hasOwn(received, 'onSubmitTextCommand')).toBe(enabled);
  expect(store.getState().submitTextCommand({ text: 'arbitrary' })).toBe(false);
  expect(store.getState().world).toBe(before);
});
