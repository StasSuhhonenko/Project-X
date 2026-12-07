/** Restore validates realized actors, never calls an encounter generator. */
import { describe, expect, it, vi } from 'vitest';
import demo from '../../modules/demo/public/game/module.json';
import { rules } from '../../modules/demo/rules';
import { createAppStore } from '../../src/app/app-store';
import { createGameModule } from '../../src/content/game-module';
import { IDLE_PLAYER_CONTROLS } from '../../src/simulation/commands/player-controls';
import type { NpcShipEntity } from '../../src/simulation/model/world-state';

describe('saved visit encounter entities', () => {
  it('roundtrips exact realized ships without rerolling, including two governments', () => {
    const createVisitEncounter = vi.fn(rules.createVisitEncounter!);
    const store = createAppStore(createGameModule(demo, { ...rules, createVisitEncounter }));
    store.getState().startGame('surveyor');
    const saved = store.getState().captureSaveSnapshot();
    store.getState().restoreSaveSnapshot(JSON.parse(JSON.stringify(saved)));
    expect(store.getState().world).toEqual(saved.world);
    expect(createVisitEncounter).toHaveBeenCalledTimes(1);
    const context = createVisitEncounter.mock.calls[0]![0];
    const one = rules.createVisitEncounter!({ ...context, randomState: 0 });
    const two = rules.createVisitEncounter!({ ...context, randomState: 1000 });
    expect(one.ships).toHaveLength(1);
    expect(two.ships.map(ship => ship.governmentId)).toEqual([1, 2]);
  });

  it.each([
    { governmentId: undefined },
    { governmentId: 999 },
    { definitionId: 999 },
    { randomState: undefined },
    { randomState: -1 },
    { encounter: { name: 'Bad\nname', raceId: null } },
  ])('rejects forged NPC fields atomically: %j', change => {
    const store = createAppStore(createGameModule(demo, rules));
    store.getState().startGame('surveyor');
    const saved = store.getState().captureSaveSnapshot();
    const before = store.getState();
    const observer = vi.fn();
    store.subscribe(observer);
    const forged = {
      ...saved,
      world: {
        ...saved.world,
        entities: saved.world.entities.map(entity => (entity.kind === 'npc-ship' ? { ...entity, ...change } : entity)),
      },
    };
    expect(() => store.getState().restoreSaveSnapshot(forged)).toThrow();
    expect(store.getState()).toBe(before);
    expect(observer).not.toHaveBeenCalled();
  });

  it('rejects save12, duplicate runtime identities and undeclared encounter capability', () => {
    const game = createGameModule(demo, rules);
    const store = createAppStore(game);
    store.getState().startGame('surveyor');
    const saved = store.getState().captureSaveSnapshot();
    const npc = saved.world.entities.find(entity => entity.kind === 'npc-ship')!;
    expect(() => store.getState().restoreSaveSnapshot({ ...saved, saveSchemaVersion: 12 })).toThrow();
    expect(() =>
      store
        .getState()
        .restoreSaveSnapshot({ ...saved, world: { ...saved.world, entities: [...saved.world.entities, npc] } })
    ).toThrow();
    const without = createAppStore(createGameModule(demo, { ...rules, createVisitEncounter: undefined }));
    expect(() => without.getState().restoreSaveSnapshot(saved)).toThrow('capability');
  });

  it('copies generation government to every defender and rejects inconsistent provenance', () => {
    const store = createAppStore(createGameModule(demo, rules));
    store.getState().startGame('lifecycle-survey');
    const station = store.getState().world!.entities.find(entity => entity.kind === 'station' && entity.combat)!;
    store.getState().selectTarget(station.id);
    Array.from({ length: 60 }).some(() => {
      if (!store.getState().world!.entities.some(entity => entity.id === station.id)) return true;
      store.getState().advanceWorld({ ...IDLE_PLAYER_CONTROLS, firePrimary: true });
      return false;
    });
    const saved = store.getState().captureSaveSnapshot();
    const defenders = saved.world.entities.filter(
      (entity): entity is NpcShipEntity => entity.kind === 'npc-ship' && entity.generation !== null
    );
    expect(defenders).toHaveLength(2);
    defenders.forEach(actor => expect(actor.governmentId).toBe(actor.generation!.governmentId));
    const actors = saved.world.entities.filter(entity => entity.kind === 'npc-ship');
    expect(new Set(actors.map(actor => actor.randomState)).size).toBe(actors.length);
    expect(() =>
      store.getState().restoreSaveSnapshot({
        ...saved,
        world: {
          ...saved.world,
          entities: saved.world.entities.map(entity =>
            // Birth identity still validates against the generation policy;
            // current allegiance is independent after capture/fleet release.
            entity.id === defenders[0]!.id && entity.kind === 'npc-ship'
              ? { ...entity, generation: { ...entity.generation!, governmentId: 2 } }
              : entity
          ),
        },
      })
    ).toThrow();
  });
});
