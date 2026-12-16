/** Entry integration exercises host commands and module-owned save placement. */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { EntryPresentation as DemoEntry } from '../../modules/demo/entry-presentation';
import { GameplayPresentation } from '../../modules/demo/gameplay-presentation';
import demo from '../../modules/demo/public/game/module.json';
import { rules } from '../../modules/demo/rules';
import { App } from '../../src/app/app';
import { createAppStore } from '../../src/app/app-store';
import { AppStoreProvider } from '../../src/app/app-store-context';
import { createSceneSound } from '../../src/app/scene-sound';
import { createGameModule } from '../../src/content/game-module';
import { EntryPresentation as DefaultEntry } from '../../src/ui/default-entry-presentation';
import type { EntryPresentationProps } from '../../src/ui/entry-presentation';
import { createTestSpatial } from '../fixtures/spatial-presentation';

describe('selected entry presentation', () => {
  it('lets the selected entry place save tools and validates its named start intent', () => {
    const gameModule = createGameModule(demo, rules);
    const store = createAppStore(gameModule);
    let entryProps: EntryPresentationProps | undefined;
    function Entry(props: EntryPresentationProps) {
      entryProps = props;
      return <main>Authored entry</main>;
    }
    const renderEntry = () =>
      renderToStaticMarkup(
        <AppStoreProvider store={store}>
          <App
            store={store}
            gameModule={gameModule}
            spatial={createTestSpatial(gameModule.definition)}
            entryPresentation={Entry}
            gameplayPresentation={GameplayPresentation}
          />
        </AppStoreProvider>
      );

    const markup = renderEntry();
    expect(markup).toContain('Authored entry');
    expect(markup).not.toContain('Save and load');
    expect(entryProps!.definition).toBe(gameModule.definition);
    expect(renderToStaticMarkup(<>{entryProps!.saveTools}</>)).toContain('Load browser save');

    const before = store.getState();
    expect(() => entryProps!.onStart('missing-start')).toThrow();
    expect(store.getState()).toBe(before);
    entryProps!.onStart('surveyor');
    expect(store.getState()).toMatchObject({ screen: 'game', activeStartId: 'surveyor' });
    expect(store.getState().world?.tick).toBe(0);
  });

  it.each([DemoEntry, DefaultEntry])('retains generic entry choices through the contract', Entry => {
    const definition = createGameModule(demo, rules).definition;
    const markup = renderToStaticMarkup(
      <Entry
        sound={createSceneSound(undefined).player}
        audioTools={null}
        definition={definition}
        onStart={() => undefined}
        saveTools={<aside>Browser adaptation</aside>}
      />
    );
    expect(markup).toContain(definition.title);
    definition.starts.forEach(start => expect(markup).toContain(start.label));
    expect(markup.indexOf('Browser adaptation')).toBeGreaterThan(markup.indexOf('</main>'));
  });
});
