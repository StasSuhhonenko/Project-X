/** Independent module fixtures verify absolute writes and complete refusal. */
import { describe, expect, it, vi } from 'vitest';
import content from '../../modules/demo/public/game/module.json';
import { createAppStore } from '../../src/app/app-store';
import { createGameModule } from '../../src/content/game-module';
import type { GameRules } from '../../src/simulation/contracts/game-rules';
import { TextCommandResultSchema, type TextCommandIntent } from '../../src/simulation/contracts/text-command';
import { submitTextCommand } from '../../src/simulation/features/text-command';
import { applyProgressionAssignment } from '../../src/simulation/model/progression-state';
import { parseWorldState, selectPlayerEntity } from '../../src/simulation/model/world-state';
import { rules } from '../fixtures/quiet-demo-rules';

function setup(result: unknown = {}) {
  // Deliberately permit malformed external policy outputs at this boundary.
  const policy = vi.fn(() => result) as unknown as NonNullable<GameRules['resolveTextCommand']>;
  const game = createGameModule(content, { ...rules, resolveTextCommand: policy });
  const store = createAppStore(game);
  store.getState().startGame('surveyor');
  return { game, store, world: store.getState().world!, policy };
}

describe('absolute experience assignment', () => {
  it('sets and lowers experience while preserving tallies, streams and empty identity', () => {
    const { game, world } = setup();
    const high = applyProgressionAssignment(world, { pathfinding: 2500 }, game.definition.progression);
    const low = applyProgressionAssignment(high, { pathfinding: 4.5 }, game.definition.progression);
    expect(low.progression!.experience.pathfinding).toBe(4.5);
    expect(low.progression!.tallies).toEqual(world.progression!.tallies);
    expect(low.progression!.randomState).toBe(world.progression!.randomState);
    expect(low.randomState).toBe(world.randomState);
    expect(applyProgressionAssignment(low, {}, game.definition.progression)).toBe(low);
    expect(world.progression!.experience.pathfinding).toBe(0);
  });
  it.each([NaN, Infinity, -Infinity, -1])('rejects invalid state value %s', value => {
    const { game, world } = setup();
    expect(() => applyProgressionAssignment(world, { pathfinding: value }, game.definition.progression)).toThrow();
  });
  it('rejects foreign IDs, absent content/state and mismatched exact scope', () => {
    const { game, world } = setup();
    expect(() => applyProgressionAssignment(world, { foreign: 1 }, game.definition.progression)).toThrow('Undeclared');
    expect(() => applyProgressionAssignment(world, { pathfinding: 1 })).toThrow();
    const missing = parseWorldState({ ...world, progression: null });
    expect(() => applyProgressionAssignment(missing, { pathfinding: 1 }, game.definition.progression)).toThrow();
    expect(() => applyProgressionAssignment(missing, { pathfinding: 1 })).toThrow();
    const definition = { ...game.definition.progression!, skills: [{ id: 'other', label: 'Other' }] };
    expect(() => applyProgressionAssignment(world, { pathfinding: 1 }, definition)).toThrow('exactly');
  });
});

describe('optional text policy transaction', () => {
  it('assigns resources, multiple standing scopes and lowered experience together without any draws', () => {
    const { game, world, policy } = setup({
      resources: { credits: 900, fuel: 3 },
      experience: { pathfinding: 2 },
      standing: [
        { systemId: 3, value: 110 },
        { systemId: 82, value: -120 },
      ],
    });
    const high = applyProgressionAssignment(world, { pathfinding: 3000 }, game.definition.progression);
    const next = submitTextCommand(high, game, { text: ' Exact\n' });
    expect(next.changed).toBe(true);
    expect(selectPlayerEntity(next.world).inventory.resources).toEqual({ credits: 900, fuel: 3 });
    expect(next.world.progression!.experience.pathfinding).toBe(2);
    expect(next.world.lifecycle.systemStanding).toEqual([
      { systemId: 3, value: 110 },
      { systemId: 41, value: 12 },
      { systemId: 82, value: -120 },
    ]);
    expect(next.world.randomState).toBe(high.randomState);
    expect(next.world.progression!.randomState).toBe(high.progression!.randomState);
    expect(next.world.entities.filter(entity => entity.kind === 'npc-ship' || entity.kind === 'station')).toEqual(
      high.entities.filter(entity => entity.kind === 'npc-ship' || entity.kind === 'station')
    );
    expect(vi.mocked(policy).mock.calls[0]![0]).toEqual({
      text: ' Exact\n',
      resources: selectPlayerEntity(high).inventory.resources,
      systemId: 1,
      standingSystemIds: [3, 41, 82],
    });
    const context = vi.mocked(policy).mock.calls[0]![0];
    expect(Object.isFrozen(context)).toBe(true);
    expect(Object.isFrozen(context.resources)).toBe(true);
    expect(Object.isFrozen(context.standingSystemIds)).toBe(true);
    expect(submitTextCommand(next.world, game, { text: '' })).toEqual({ world: next.world, changed: false });
  });
  it.each([null, {}, { text: 1 }, { text: 'x'.repeat(1025) }, { text: '', extra: true }])(
    'refuses invalid intent %j before calling policy',
    input => {
      const { game, world, policy } = setup({ resources: { credits: 900 } });
      expect(submitTextCommand(world, game, input as TextCommandIntent)).toEqual({ world, changed: false });
      expect(policy).not.toHaveBeenCalled();
    }
  );
  it('refuses inactive status and absent capability', () => {
    const { game, world, policy } = setup({ resources: { credits: 900 } });
    const inactive = parseWorldState({
      ...world,
      status: 'player-destroyed',
      entities: world.entities.map(entity =>
        entity.kind === 'player-ship' ? { ...entity, condition: { ...entity.condition, hull: 0 } } : entity
      ),
    });
    expect(submitTextCommand(inactive, game, { text: '' })).toEqual({ world: inactive, changed: false });
    expect(policy).not.toHaveBeenCalled();
    expect(submitTextCommand(world, createGameModule(content, rules), { text: '' })).toEqual({ world, changed: false });
  });
  it.each([
    null,
    { unknown: true },
    { resources: { foreign: 1 } },
    { experience: { foreign: 1 } },
    { experience: { pathfinding: -1 } },
    { experience: { pathfinding: Infinity } },
    { experience: { pathfinding: NaN } },
    { standing: [{ systemId: 1, value: 5 }] },
    {
      standing: [
        { systemId: 3, value: 5 },
        { systemId: 3, value: 6 },
      ],
    },
    { standing: [{ systemId: 3, value: Infinity }] },
    { resources: { fuel: Number.MAX_SAFE_INTEGER + 1 } },
    { resources: { fuel: 1.5 } },
    { resources: { fuel: -1 } },
  ])('refuses the whole result %j without a publication', result => {
    const combined = result === null ? null : { resources: { credits: 900 }, ...result };
    const { game, store, world } = setup(combined);
    const listener = vi.fn();
    const stop = store.subscribe(listener);
    expect(submitTextCommand(world, game, { text: '' })).toEqual({ world, changed: false });
    expect(store.getState().submitTextCommand({ text: '' })).toBe(false);
    expect(store.getState().world).toBe(world);
    expect(listener).not.toHaveBeenCalled();
    stop();
  });
  it('allows repair, publishes once, and preserves assigned values through JSON save/restore', () => {
    const { game, store, world } = setup({
      resources: { credits: 700 },
      experience: { fieldcraft: 8 },
      standing: [{ systemId: 41, value: -25 }],
    });
    const snapshot = store.getState().captureSaveSnapshot();
    store.getState().restoreSaveSnapshot({
      ...snapshot,
      world: parseWorldState({
        ...world,
        entities: world.entities.map(entity =>
          entity.kind === 'player-ship'
            ? { ...entity, condition: { ...entity.condition, repairing: true, hull: 70 } }
            : entity
        ),
      }),
    });
    const listener = vi.fn();
    const stop = store.subscribe(listener);
    expect(store.getState().submitTextCommand({ text: '' })).toBe(true);
    expect(store.getState().submitTextCommand({ text: '' })).toBe(false);
    expect(listener).toHaveBeenCalledOnce();
    stop();
    expect(selectPlayerEntity(store.getState().world!).condition.repairing).toBe(true);
    const saved = JSON.parse(JSON.stringify(store.getState().captureSaveSnapshot()));
    expect(Object.keys(saved.world)).toEqual(Object.keys(snapshot.world));
    const restored = createAppStore(game);
    restored.getState().restoreSaveSnapshot(saved);
    expect(restored.getState().world).toEqual(store.getState().world);
  });
  it('keeps default result collections independent', () => {
    const empty = setup({});
    expect(submitTextCommand(empty.world, empty.game, { text: '' })).toEqual({ world: empty.world, changed: false });
    const first = TextCommandResultSchema.parse({});
    const second = TextCommandResultSchema.parse({});
    expect(first).toEqual({ resources: {}, experience: {}, standing: [], governments: [] });
    expect(first.resources).not.toBe(second.resources);
    expect(first.governments).not.toBe(second.governments);
  });
});
