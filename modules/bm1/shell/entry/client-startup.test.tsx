/** The page keeps gameplay preparation; each mounted entry owns only its
 * progress subscription. Aborting that subscription must retain cached work. */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { createGameModule } from '@engine/content/game-module';
import type { GameplayClient } from '@engine/ui/module-client';
import { createTestSpatial } from '../../../../tests/fixtures/spatial-presentation';
import { createModuleClient } from '../../client';
import pack from '../../public/game/module.json';
import { rules } from '../../rules';
import type { StartupDependencies } from './startup-sequence';

const bindings = vi.hoisted(() => ({
  prepare: null as StartupDependencies['prepare'] | null,
  createGameplay: vi.fn<() => Promise<GameplayClient>>(),
}));
vi.mock('./entry-presentation', () => ({
  EntryPresentation: (props: { prepareGameplay: StartupDependencies['prepare'] }) => {
    bindings.prepare = props.prepareGameplay;
    return null;
  },
}));
vi.mock('../../gameplay-client', () => ({ createGameplayClient: bindings.createGameplay }));
vi.mock('../cursor/original-cursor', () => ({ attachOriginalCursor: () => () => {} }));
vi.mock('../artwork/use-artwork', () => ({
  artworkStore: { acquire: () => ({ release() {} }), dispose() {} },
}));

const game = createGameModule(pack, rules);
describe('startup gameplay progress lifetime', () => {
  it('detaches an aborted entry before the import milestone without cancelling page preparation', async () => {
    let finish!: (client: GameplayClient) => void;
    bindings.createGameplay.mockImplementation(
      () =>
        new Promise(resolve => {
          finish = resolve;
        })
    );
    const client = await createModuleClient(game);
    try {
      renderToStaticMarkup(
        createElement(client.EntryPresentation, {
          definition: game.definition,
          onStart: () => {},
          saveTools: null,
        })
      );
      const progress = vi.fn();
      const lifetime = new AbortController();
      const pending = bindings.prepare!(progress, lifetime.signal);
      lifetime.abort();
      await vi.waitFor(() => expect(bindings.createGameplay).toHaveBeenCalled());
      expect(progress).not.toHaveBeenCalled();
      const gameplay: GameplayClient = {
        GameplayPresentation: () => null,
        spatial: createTestSpatial(game.definition),
      };
      finish(gameplay);
      await pending;
      expect(progress).not.toHaveBeenCalled();
      expect(await client.loadGameplay()).toMatchObject(gameplay);
    } finally {
      client.dispose();
      bindings.createGameplay.mockClear();
    }
  });

  it('delivers completion to a later entry sharing the pending client', async () => {
    let finish!: (client: GameplayClient) => void;
    bindings.createGameplay.mockImplementation(
      () =>
        new Promise(resolve => {
          finish = resolve;
        })
    );
    const client = await createModuleClient(game);
    try {
      renderToStaticMarkup(
        createElement(client.EntryPresentation, {
          definition: game.definition,
          onStart: () => {},
          saveTools: null,
        })
      );
      const previous = vi.fn();
      const lifetime = new AbortController();
      const first = bindings.prepare!(previous, lifetime.signal);
      await vi.waitFor(() => expect(bindings.createGameplay).toHaveBeenCalledOnce());
      expect(previous).toHaveBeenCalledWith(0.5);
      lifetime.abort();
      const current = vi.fn();
      const second = bindings.prepare!(current, new AbortController().signal);
      finish({ GameplayPresentation: () => null, spatial: createTestSpatial(game.definition) });
      await Promise.all([first, second]);
      expect(previous).not.toHaveBeenCalledWith(1);
      expect(current).toHaveBeenCalledExactlyOnceWith(1);
      expect(bindings.createGameplay).toHaveBeenCalledOnce();
    } finally {
      client.dispose();
      bindings.createGameplay.mockClear();
    }
  });
});
