/** Contact capabilities expose facts without creating hail or dialogue mechanics. */
import { describe, expect, it } from 'vitest';
import { shallow } from 'zustand/vanilla/shallow';
import demo from '../../modules/demo/public/game/module.json';
import { rules } from '../../modules/demo/rules';
import { createAppStore } from '../../src/app/app-store';
import { createGameModule } from '../../src/content/game-module';
import { IDLE_PLAYER_CONTROLS } from '../../src/simulation/commands/player-controls';
import { commitPlayerDurability, settleNpcDestruction } from '../../src/simulation/features/destruction';
import type { WorldState } from '../../src/simulation/model/world-state';
import { selectPlanetContactView, selectSelectedContactView } from '../../src/ui/contact-selector';
import { PlanetContactViewSchema, SelectedContactViewSchema } from '../../src/ui/contact-view';

const gameModule = createGameModule(demo, rules);

function createContacts() {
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
  return store;
}

describe('bounded contact views', () => {
  it('projects the current planet and selected station as frozen scalar facts', () => {
    const store = createContacts();
    store.getState().selectTarget('entity-3');
    const world = store.getState().world;
    const planet = selectPlanetContactView(store.getState(), gameModule.definition)!;
    const station = selectSelectedContactView(store.getState())!;
    expect(planet).toEqual({
      id: 'entity-2',
      kind: 'planet',
      populationBillions: 0.02,
      systemId: 1,
      relativeX: 160,
      relativeY: -90,
      strength: gameModule.definition.systems.find(system => system.id === 1)!.initialStrength,
    });
    expect(station).toEqual({
      id: 'entity-3',
      kind: 'station',
      systemId: 1,
      definitionId: 2,
      stationId: 'quiet-observatory',
      relativeX: 400,
      relativeY: -210,
    });
    expect(PlanetContactViewSchema.safeParse(planet).success).toBe(true);
    expect(SelectedContactViewSchema.safeParse(station).success).toBe(true);
    expect(Object.isFrozen(planet)).toBe(true);
    expect(Object.isFrozen(station)).toBe(true);
    expect(() => Object.assign(planet, { relativeX: 5 })).toThrow();
    expect(() => Object.assign(station, { definitionId: 99 })).toThrow();
    expect(store.getState().world).toBe(world);
    expect(station).not.toHaveProperty('hull');
    expect(station).not.toHaveProperty('inventory');
    expect(planet).not.toHaveProperty('population');
  });

  it('ignores unrelated ticks and conditions but observes actual relative movement', () => {
    const store = createContacts();
    store.getState().selectTarget('entity-3');
    const planet = selectPlanetContactView(store.getState(), gameModule.definition);
    const station = selectSelectedContactView(store.getState());
    store.getState().advanceWorld(IDLE_PLAYER_CONTROLS);
    expect(shallow(selectPlanetContactView(store.getState(), gameModule.definition), planet)).toBe(true);
    expect(shallow(selectSelectedContactView(store.getState()), station)).toBe(true);
    store.getState().advanceWorld({ ...IDLE_PLAYER_CONTROLS, accelerate: true });
    expect(shallow(selectPlanetContactView(store.getState(), gameModule.definition), planet)).toBe(false);
    expect(shallow(selectSelectedContactView(store.getState()), station)).toBe(false);
    expect(planet?.relativeY).toBe(-90);
  });

  it('keeps NPC identity distinct from unavailable captain, race and contact text', () => {
    const store = createContacts();
    const npc = store.getState().world!.entities.find(entity => entity.kind === 'npc-ship')!;
    store.getState().selectTarget(npc.id);
    const view = selectSelectedContactView(store.getState())!;
    expect(view).toMatchObject({ kind: 'npc-ship', id: npc.id, definitionId: 1 });
    expect(SelectedContactViewSchema.safeParse(view).success).toBe(true);
    expect(Object.keys(view).sort()).toEqual([
      'definitionId',
      'displayName',
      'id',
      'kind',
      'relativeX',
      'relativeY',
      'systemId',
    ]);
    const state = store.getState();
    const world = state.world!;
    // Destruction settlement owns removal and selection invalidation; projection
    // merely reflects its validated result and never performs that cleanup.
    const staged = {
      ...world,
      entities: world.entities.map(entity =>
        entity.id === npc.id ? { ...entity, condition: { hull: 0, shields: 0 } } : entity
      ),
    } as WorldState;
    expect(selectSelectedContactView({ ...state, world: settleNpcDestruction(staged) })).toBeNull();
  });

  it('follows validated selection, restore, travel, terminal and session lifecycle', () => {
    const store = createContacts();
    store.getState().selectTarget('entity-3');
    const view = selectSelectedContactView(store.getState());
    const snapshot = store.getState().captureSaveSnapshot();
    const world = store.getState().world;
    expect(() => store.getState().selectTarget('entity-999')).toThrow();
    expect(store.getState().world).toBe(world);
    store.getState().selectTarget(null);
    expect(selectSelectedContactView(store.getState())).toBeNull();
    store.getState().restoreSaveSnapshot(snapshot);
    expect(selectSelectedContactView(store.getState())).toEqual(view);
    store.getState().selectDestination({ destinationSystemId: 2 });
    store.getState().travelToSelectedDestination();
    expect(selectSelectedContactView(store.getState())).toBeNull();
    expect(selectPlanetContactView(store.getState(), gameModule.definition)).toMatchObject({
      systemId: 2,
      relativeX: -72,
      relativeY: 36,
    });
    const state = store.getState();
    const dead = { ...state, world: commitPlayerDurability(state.world!, { hull: 0, shields: 0 }) };
    expect(selectPlanetContactView(dead, gameModule.definition)).toBeNull();
    expect(selectSelectedContactView(dead)).toBeNull();
    store.getState().returnToMenu();
    expect(selectPlanetContactView(store.getState(), gameModule.definition)).toBeNull();
    expect(selectSelectedContactView(store.getState())).toBeNull();
    store.getState().startGame('surveyor');
    expect(selectPlanetContactView(store.getState(), gameModule.definition)).toMatchObject({
      id: 'entity-2',
      systemId: 1,
    });
    expect(selectSelectedContactView(store.getState())).toBeNull();
  });

  it('rejects invalid geometry, unsupported fields and mismatched contact kinds', () => {
    const planet = { kind: 'planet', id: 'entity-2', systemId: 1, relativeX: 0, relativeY: 0 };
    expect(PlanetContactViewSchema.safeParse({ ...planet, relativeY: Infinity }).success).toBe(false);
    expect(PlanetContactViewSchema.safeParse({ ...planet, population: 8 }).success).toBe(false);
    expect(SelectedContactViewSchema.safeParse(planet).success).toBe(false);
    const station = { ...planet, kind: 'station', definitionId: 2, stationId: 'quiet-observatory' };
    expect(SelectedContactViewSchema.safeParse({ ...station, hull: 60 }).success).toBe(false);
    expect(SelectedContactViewSchema.safeParse({ ...station, stationId: undefined }).success).toBe(false);
    expect(SelectedContactViewSchema.safeParse({ ...station, kind: 'npc-ship' }).success).toBe(false);
  });
});
