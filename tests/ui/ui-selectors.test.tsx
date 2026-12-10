/** Render probes verify focused selectors against real store publications. */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { shallow } from 'zustand/vanilla/shallow';
import demo from '../../modules/demo/public/game/module.json';
import { rules } from '../../modules/demo/rules';
import { createAppStore, type AppStore, type AppStoreState } from '../../src/app/app-store';
import { AppStoreProvider } from '../../src/app/app-store-context';
import { createGameModule } from '../../src/content/game-module';
import { IDLE_PLAYER_CONTROLS } from '../../src/simulation/commands/player-controls';
import { selectPlayerEntity, selectSelectedWorldTarget } from '../../src/simulation/model/world-state';
import { GameHudReadout } from '../../src/ui/game-hud-readout';
import { selectGameHudView } from '../../src/ui/game-hud-view';
import { selectTargetPanelView, TargetPanel } from '../../src/ui/target-panel';

function observeSelectorRenders<T>(
  store: AppStore,
  selector: (state: AppStoreState) => T,
  equal: (previous: T, next: T) => boolean
) {
  let selected = selector(store.getState());
  const render = vi.fn();
  render(selected);
  const unsubscribe = store.subscribe(state => {
    const next = selector(state);
    if (equal(selected, next)) return;
    selected = next;
    render(selected);
  });
  return { render, unsubscribe };
}

function renderWithCurrentState(store: AppStore, child: ReturnType<typeof createElement>): string {
  const serverStore = { ...store, getInitialState: store.getState };
  return renderToStaticMarkup(createElement(AppStoreProvider, { store: serverStore }, child));
}

describe('focused UI selector renders', () => {
  it('keeps the HUD stable for idle and selection-only worlds but updates displayed movement and zoom', () => {
    const gameModule = createGameModule(demo, rules);
    const store = createAppStore(gameModule);
    store.getState().startGame('surveyor');
    const broad = observeSelectorRenders(
      store,
      state => (state.world ? selectPlayerEntity(state.world) : null),
      Object.is
    );
    const focused = observeSelectorRenders(store, selectGameHudView, shallow);

    store.getState().advanceWorld(IDLE_PLAYER_CONTROLS);
    expect(broad.render).toHaveBeenCalledTimes(2);
    expect(focused.render).toHaveBeenCalledTimes(1);

    store.getState().selectTarget('entity-3');
    expect(broad.render).toHaveBeenCalledTimes(2);
    expect(focused.render).toHaveBeenCalledTimes(1);

    store.getState().advanceWorld({ ...IDLE_PLAYER_CONTROLS, zoomOut: true });
    store.getState().advanceWorld({ ...IDLE_PLAYER_CONTROLS, accelerate: true });
    expect(broad.render).toHaveBeenCalledTimes(4);
    expect(focused.render).toHaveBeenCalledTimes(3);

    const state = store.getState();
    const markup = renderToStaticMarkup(
      <GameHudReadout
        definition={gameModule.definition}
        view={selectGameHudView(state)!}
        onReturnToMenu={state.returnToMenu}
      />
    );
    expect(markup).toContain('<span>Zoom</span><strong>1.5× out</strong>');
    expect(markup).toContain('<span>Speed/frame</span><strong>0.5</strong>');
    expect(markup).toContain('<span>Position</span><strong>0, -1</strong>');
    broad.unsubscribe();
    focused.unsubscribe();
  });

  it('keeps stable NPC identity details from rerendering when only its transform changes', () => {
    const authored = structuredClone(demo) as typeof demo & {
      starts: Array<
        (typeof demo.starts)[number] & {
          npcSpawn?: { shipDefinitionId: number; encounterId: string; seed: number };
        }
      >;
    };
    authored.starts[0]!.npcSpawn = { shipDefinitionId: 1, governmentId: 1, encounterId: 'station-patrol', seed: 7 };
    const gameModule = createGameModule(authored, rules);
    const store = createAppStore(gameModule);
    store.getState().startGame('surveyor');
    const npc = store.getState().world!.entities.find(entity => entity.kind === 'npc-ship')!;
    store.getState().selectTarget(npc.id);
    const broad = observeSelectorRenders(
      store,
      state => (state.world ? selectSelectedWorldTarget(state.world) : null),
      Object.is
    );
    const focused = observeSelectorRenders(store, selectTargetPanelView, shallow);

    store.getState().advanceWorld(IDLE_PLAYER_CONTROLS);
    expect(broad.render).toHaveBeenCalledTimes(2);
    expect(focused.render).toHaveBeenCalledTimes(1);

    const markup = renderWithCurrentState(store, createElement(TargetPanel, { game: gameModule }));
    expect(markup).toContain('Survey Kite');
    expect(markup).toContain(npc.id);
    expect(markup).toContain('<span>Hull</span><strong>80</strong>');
    expect(markup).toContain('<span>Shields</span><strong>25</strong>');

    store.getState().selectTarget('entity-3');
    store.getState().selectTarget(null);
    expect(broad.render).toHaveBeenCalledTimes(4);
    expect(focused.render).toHaveBeenCalledTimes(3);
    broad.unsubscribe();
    focused.unsubscribe();
  });
});
