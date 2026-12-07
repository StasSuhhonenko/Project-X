/** Target presentation consumes real validated selection and immutable snapshots. */
import { describe, expect, it } from 'vitest';
import { shallow } from 'zustand/vanilla/shallow';
import demo from '../../modules/demo/public/game/module.json';
import { rules } from '../../modules/demo/rules';
import { createAppStore } from '../../src/app/app-store';
import { createGameModule } from '../../src/content/game-module';
import { IDLE_PLAYER_CONTROLS } from '../../src/simulation/commands/player-controls';
import { selectPlayerEntity, selectSelectedWorldTarget } from '../../src/simulation/model/world-state';
import { selectSelectedTargetView } from '../../src/ui/selected-target-selector';
import { SelectedTargetViewSchema } from '../../src/ui/selected-target-view';

function createSelectedNpc() {
  const authored = structuredClone(demo) as typeof demo & {
    starts: Array<
      (typeof demo.starts)[number] & {
        npcSpawn?: { shipDefinitionId: number; encounterId: string; seed: number };
      }
    >;
  };
  authored.starts[0]!.npcSpawn = { shipDefinitionId: 1, governmentId: 1, encounterId: 'station-patrol', seed: 7 };
  const store = createAppStore(createGameModule(authored, rules));
  store.getState().startGame('surveyor');
  const npc = store.getState().world!.entities.find(entity => entity.kind === 'npc-ship')!;
  store.getState().selectTarget(npc.id);
  return store;
}

describe('selected target capability', () => {
  it('projects live relative geometry and durability without world aliases', () => {
    const store = createSelectedNpc();
    const view = selectSelectedTargetView(store.getState())!;
    const world = store.getState().world!;
    const target = selectSelectedWorldTarget(world)!;
    const player = selectPlayerEntity(world);
    expect(view).toMatchObject({
      kind: 'npc-ship',
      hull: 80,
      shields: 25,
      relativeX: target.location.position.x - player.location.position.x,
      relativeY: target.location.position.y - player.location.position.y,
    });
    expect(SelectedTargetViewSchema.safeParse(view).success).toBe(true);
    expect(Object.isFrozen(view)).toBe(true);
    expect(() => Object.assign(view, { relativeX: 99 })).toThrow();
    expect(view).not.toHaveProperty('location');
    expect(view).not.toHaveProperty('navigation');
    store.getState().advanceWorld(IDLE_PLAYER_CONTROLS);
    expect(shallow(selectSelectedTargetView(store.getState()), view)).toBe(false);
    expect(view.relativeX).toBe(target.location.position.x - player.location.position.x);
  });

  it('omits unimplemented station durability and stays shallow-equal for unrelated publications', () => {
    const store = createSelectedNpc();
    store.getState().selectTarget('entity-3');
    const view = selectSelectedTargetView(store.getState())!;
    expect(view.kind).toBe('station');
    expect(view).not.toHaveProperty('hull');
    expect(view).not.toHaveProperty('shields');
    store.getState().advanceWorld(IDLE_PLAYER_CONTROLS);
    expect(shallow(selectSelectedTargetView(store.getState()), view)).toBe(true);
    expect(SelectedTargetViewSchema.safeParse({ ...view, hull: 100 }).success).toBe(false);
    expect(SelectedTargetViewSchema.safeParse({ ...view, relativeX: Infinity }).success).toBe(false);
  });

  it('rejects an invalid selection atomically and follows deselection, restore and session lifecycle', () => {
    const store = createSelectedNpc();
    const view = selectSelectedTargetView(store.getState())!;
    const snapshot = store.getState().captureSaveSnapshot();
    const world = store.getState().world;
    expect(() => store.getState().selectTarget('entity-999')).toThrow();
    expect(store.getState().world).toBe(world);
    store.getState().selectTarget(null);
    expect(selectSelectedTargetView(store.getState())).toBeNull();
    store.getState().restoreSaveSnapshot(snapshot);
    expect(selectSelectedTargetView(store.getState())).toEqual(view);
    store.getState().returnToMenu();
    expect(selectSelectedTargetView(store.getState())).toBeNull();
    store.getState().startGame('surveyor');
    expect(selectSelectedTargetView(store.getState())).toBeNull();
  });
});
