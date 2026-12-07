/** The target panel reads the same validated world ID used by the view. */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import demo from '../../modules/demo/public/game/module.json';
import { rules } from '../../modules/demo/rules';
import { createAppStore } from '../../src/app/app-store';
import { AppStoreProvider } from '../../src/app/app-store-context';
import { createGameModule } from '../../src/content/game-module';
import { TargetPanel } from '../../src/ui/target-panel';

describe('target panel', () => {
  it('shows selected station details and disappears on deselection or restart', () => {
    const module = createGameModule(demo, rules);
    const store = createAppStore(module);
    const render = () =>
      renderToStaticMarkup(
        createElement(
          AppStoreProvider,
          { store: { ...store, getInitialState: store.getState } },
          createElement(TargetPanel, { game: module })
        )
      );
    store.getState().startGame('surveyor');
    expect(render()).toBe('');
    store.getState().selectTarget('entity-3');
    expect(render()).toContain('Quiet Observatory');
    expect(render()).toContain('Field Observatory');
    expect(render()).toContain('entity-3');
    store.getState().selectTarget(null);
    expect(render()).toBe('');
    store.getState().selectTarget('entity-3');
    store.getState().startGame('surveyor');
    expect(render()).toBe('');
  });
});
