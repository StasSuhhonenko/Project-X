/** Terminal display facts and exits stay independent of active gameplay services. */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { EntryPresentation } from '../../modules/demo/entry-presentation';
import demo from '../../modules/demo/public/game/module.json';
import { rules } from '../../modules/demo/rules';
import { TerminalPresentation as DemoTerminal } from '../../modules/demo/terminal-presentation';
import { App } from '../../src/app/app';
import { createAppStore } from '../../src/app/app-store';
import { AppStoreProvider } from '../../src/app/app-store-context';
import {
  captureTerminalBackdrop,
  createTerminalIntents,
  selectTerminalView,
} from '../../src/app/terminal-presentation';
import { createGameModule } from '../../src/content/game-module';
import { createSaveSnapshot } from '../../src/persistence/save-snapshot';
import { IDLE_PLAYER_CONTROLS } from '../../src/simulation/commands/player-controls';
import { commitPlayerDurability } from '../../src/simulation/features/destruction';
import { TerminalViewSchema, type TerminalPresentationProps } from '../../src/ui/terminal-presentation';
import { createTestSpatial } from '../fixtures/spatial-presentation';

function session() {
  const gameModule = createGameModule(demo, rules);
  const store = createAppStore(gameModule);
  store.getState().startGame('surveyor');
  const active = store.getState().world!;
  const saved = createSaveSnapshot(commitPlayerDurability(active, { hull: 0, shields: 0 }), 'surveyor', gameModule);
  store.getState().restoreSaveSnapshot(saved);
  return { gameModule, store, saved };
}

describe('terminal presentation capability', () => {
  it('copies frozen final geometry and cannot advance or persist presentation state', () => {
    const { gameModule, store } = session();
    const terminal = selectTerminalView(
      store.getState(),
      gameModule,
      100,
      createTestSpatial(gameModule.definition).projectPlayer
    )!;
    expect(TerminalViewSchema.safeParse(terminal).success).toBe(true);
    expect(Object.isFrozen(terminal)).toBe(true);
    expect(Object.isFrozen(terminal.playerSpatial)).toBe(true);
    expect(Object.keys(terminal)).toEqual([
      'status',
      'startId',
      'playerDefinitionId',
      'systemId',
      'playerSpatial',
      'headingDegrees',
      'startedAtMs',
    ]);
    const world = store.getState().world;
    store.getState().advanceWorld(IDLE_PLAYER_CONTROLS);
    expect(store.getState().world).toBe(world);
    expect(store.getState().captureSaveSnapshot()).not.toHaveProperty('terminal');
    expect(JSON.stringify(store.getState().captureSaveSnapshot())).not.toContain('startedAtMs');
    store.getState().restartGame();
    expect(selectTerminalView(store.getState(), gameModule, 200)).toBeNull();
    expect(TerminalViewSchema.safeParse({ ...terminal, startedAtMs: Infinity }).success).toBe(false);
  });

  it.each(['restart', 'restore', 'menu'] as const)('rejects stale terminal callbacks after %s', action => {
    const { store, saved } = session();
    const intents = createTerminalIntents(store, store.getState().world!, store.getState().sessionRevision);
    if (action === 'restart') store.getState().restartGame();
    if (action === 'restore') store.getState().restoreSaveSnapshot(saved);
    if (action === 'menu') store.getState().returnToMenu();
    const replacement = store.getState();
    intents.onRestart();
    intents.onReturnToMenu();
    expect(store.getState()).toBe(replacement);
  });

  it('keeps explicit restart and menu operations distinct and one-shot', () => {
    const { store } = session();
    const restart = createTerminalIntents(store, store.getState().world!, store.getState().sessionRevision);
    restart.onRestart();
    expect(store.getState().world).toMatchObject({ tick: 0, status: 'active' });
    restart.onReturnToMenu();
    expect(store.getState().screen).toBe('game');
    const second = session().store;
    const menu = createTerminalIntents(second, second.getState().world!, second.getState().sessionRevision);
    menu.onReturnToMenu();
    menu.onRestart();
    expect(second.getState()).toMatchObject({ screen: 'main-menu', world: null, activeStartId: null });
  });

  it('selects independent terminal content once and excludes the active viewport and gameplay frame', () => {
    const { gameModule, store } = session();
    let received!: TerminalPresentationProps;
    const Gameplay = vi.fn(() => <div>Unexpected gameplay</div>);
    function Terminal(props: TerminalPresentationProps) {
      received = props;
      return <DemoTerminal {...props} />;
    }
    const markup = renderToStaticMarkup(
      <AppStoreProvider store={{ ...store, getInitialState: store.getState }}>
        <App
          store={store}
          gameModule={gameModule}
          spatial={createTestSpatial(gameModule.definition)}
          entryPresentation={EntryPresentation}
          gameplayPresentation={Gameplay}
          terminalPresentation={Terminal}
        />
      </AppStoreProvider>
    );
    expect(markup).toContain('Survey ended');
    expect(markup).toContain('Survey Kite');
    expect(markup).toContain('Start another survey');
    expect(markup.match(/class="save-panel"/g)).toHaveLength(1);
    expect(markup).not.toContain('game-viewport');
    expect(Gameplay).not.toHaveBeenCalled();
    expect(Object.keys(received)).toEqual([
      'definition',
      'terminal',
      'backdrop',
      'onReturnToMenu',
      'onRestart',
      'saveTools',
    ]);
    expect(received.backdrop).toBeNull();
    received.onReturnToMenu();
    expect(store.getState().world).toBeNull();
  });

  it('captures only the dying session and treats extraction failure as cosmetic', () => {
    const { store } = session();
    const world = store.getState().world;
    const revision = store.getState().sessionRevision;
    const view = {
      render: vi.fn(),
      reset: vi.fn(),
      dispose: vi.fn(),
      setPlayerVisible: vi.fn(),
      captureBackdrop: vi.fn(() => 'data:image/png;base64,fixture'),
    };
    expect(captureTerminalBackdrop(store, revision - 1, view)).toBeNull();
    expect(view.captureBackdrop).not.toHaveBeenCalled();
    const backdrop = captureTerminalBackdrop(store, revision, view);
    expect(backdrop).toEqual({ world, sessionRevision: revision, image: 'data:image/png;base64,fixture' });
    expect(Object.isFrozen(backdrop)).toBe(true);
    expect(view.captureBackdrop).toHaveBeenCalledTimes(1);
    expect(store.getState().world).toBe(world);
    view.captureBackdrop.mockImplementation(() => {
      throw new Error('context lost');
    });
    expect(captureTerminalBackdrop(store, revision, view)).toBeNull();
    expect(store.getState().world).toBe(world);
    store.getState().restartGame();
    expect(captureTerminalBackdrop(store, revision, view)).toBeNull();
    expect(view.captureBackdrop).toHaveBeenCalledTimes(2);
  });
});
