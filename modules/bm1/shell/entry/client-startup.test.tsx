/** The page keeps gameplay preparation; each mounted entry owns only its
 * progress subscription. Aborting that subscription must retain cached work. */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { createGameModule } from '@engine/content/game-module';
import type { GameplayClient } from '@engine/ui/module-client';
import { SILENT_CUE } from '@engine/ui/sound-player';
import { createTestSpatial } from '../../../../tests/fixtures/spatial-presentation';
import { createModuleClient } from '../../client';
import pack from '../../public/game/module.json';
import { rules } from '../../rules';
import type { OptionsController } from '../options/options-controller';
import type { StartupDependencies } from './startup-sequence';

const bindings = vi.hoisted(() => ({
  prepare: null as StartupDependencies['prepare'] | null,
  createGameplay: vi.fn<() => Promise<GameplayClient>>(),
  options: null as OptionsController | null,
  attach: null as (() => void) | null,
  cursor: { setEnabled: vi.fn(), dispose: vi.fn() },
  createCursor: vi.fn(),
}));
vi.mock('./entry-presentation', () => ({
  EntryPresentation: (props: {
    prepareGameplay: StartupDependencies['prepare'];
    options: OptionsController;
    onSourceCursorAttach: () => void;
  }) => {
    bindings.prepare = props.prepareGameplay;
    bindings.options = props.options;
    bindings.attach = props.onSourceCursorAttach;
    return null;
  },
}));
vi.mock('../../gameplay-client', () => ({ createGameplayClient: bindings.createGameplay }));
vi.mock('../cursor/original-cursor', () => ({
  createOriginalCursor: () => {
    bindings.createCursor();
    return bindings.cursor;
  },
}));
vi.mock('../artwork/use-artwork', () => ({
  artworkStore: { acquire: () => ({ release() {} }), dispose() {} },
}));

const game = createGameModule(pack, rules);
describe('startup gameplay progress lifetime', () => {
  it('retains Options across entry remounts and owns lazy cursor attachment, reset and disposal', async () => {
    const client = await createModuleClient(game);
    const props = {
      definition: game.definition,
      onStart() {},
      saveTools: null,
      audioTools: null,
      sound: { cue: () => SILENT_CUE, preload() {}, setMusic() {}, stopAll() {}, soundAwaitsInput: async () => false },
    };
    bindings.createCursor.mockClear();
    bindings.cursor.setEnabled.mockClear();
    bindings.cursor.dispose.mockClear();
    renderToStaticMarkup(createElement(client.EntryPresentation, props));
    const options = bindings.options!;
    expect(bindings.createCursor).not.toHaveBeenCalled();
    bindings.attach!();
    expect(bindings.createCursor).toHaveBeenCalledOnce();
    options.toggle('background');
    options.toggle('cursor');
    expect(bindings.cursor.setEnabled).toHaveBeenLastCalledWith(false);
    renderToStaticMarkup(createElement(client.EntryPresentation, props));
    expect(bindings.options).toBe(options);
    bindings.attach!();
    expect(bindings.cursor.setEnabled).toHaveBeenLastCalledWith(true);
    expect(options.getSnapshot()).toMatchObject({ cursorCaption: 'X', backgroundVisible: false });
    expect(bindings.createCursor).toHaveBeenCalledOnce();
    client.dispose();
    expect(bindings.cursor.dispose).toHaveBeenCalledOnce();
    bindings.cursor.setEnabled.mockClear();
    options.toggle('cursor');
    expect(bindings.cursor.setEnabled).not.toHaveBeenCalled();
  });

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
          audioTools: null,
          sound: {
            cue: () => SILENT_CUE,
            preload() {},
            setMusic() {},
            stopAll() {},
            soundAwaitsInput: async () => false,
          },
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
          audioTools: null,
          sound: {
            cue: () => SILENT_CUE,
            preload() {},
            setMusic() {},
            stopAll() {},
            soundAwaitsInput: async () => false,
          },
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
