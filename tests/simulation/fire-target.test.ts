import { describe, expect, it, vi } from 'vitest';
import pack from '../../modules/demo/public/game/module.json';
import { createAppStore } from '../../src/app/app-store';
import { createGameModule } from '../../src/content/game-module';
import { IDLE_PLAYER_CONTROLS } from '../../src/simulation/commands/player-controls';
import { advanceWorld } from '../../src/simulation/features/advance-world';
import {
  isAssistedFireReady,
  prepareFireTarget,
  selectFireTargetContext,
} from '../../src/simulation/features/fire-target';
import { selectPlayerEntity, type WorldState } from '../../src/simulation/model/world-state';
import { rules } from '../fixtures/quiet-demo-rules';

const game = createGameModule(pack, rules);
function world(): WorldState {
  const store = createAppStore(game);
  store.getState().startGame('surveyor');
  return store.getState().world!;
}
describe('Optional fire targeting capability', () => {
  it.each(['disabled', 'released', 'cooldown', 'unarmed', 'repair', 'warp', 'ready'] as const)(
    'owns the %s readiness gate',
    condition => {
      const ready = isAssistedFireReady(
        condition !== 'disabled',
        condition !== 'released',
        { repairing: condition === 'repair', flightMode: condition === 'warp' ? 'warp' : 'impulse' },
        { cooldownRemainingFrames: condition === 'cooldown' ? 1 : 0 },
        condition === 'unarmed' ? null : game.definition.content.weaponDefinitions[0]
      );
      expect(ready).toBe(condition === 'ready');
    }
  );
  it('does no work without the policy or sampled request', () => {
    expect(() => createGameModule(pack, { ...rules, selectFireTarget: 'invalid' as never })).toThrow();
    const initial = world();
    const position = selectPlayerEntity(initial).location.position;
    expect(prepareFireTarget(initial, rules, game.definition.systems, position, 1, true)).toBe(initial);
    const hook = vi.fn(() => null);
    expect(
      prepareFireTarget(initial, { ...rules, selectFireTarget: hook }, game.definition.systems, position, 1, false)
    ).toBe(initial);
    expect(hook).not.toHaveBeenCalled();
  });
  it('preserves selection for null and rejects a foreign identity atomically', () => {
    const initial = world();
    const position = selectPlayerEntity(initial).location.position;
    expect(
      prepareFireTarget(initial, { ...rules, selectFireTarget: () => null }, game.definition.systems, position, 1, true)
    ).toBe(initial);
    expect(() =>
      prepareFireTarget(
        initial,
        { ...rules, selectFireTarget: () => 'entity-999999' },
        game.definition.systems,
        position,
        1,
        true
      )
    ).toThrow('ineligible');
    expect(initial.selectedTargetEntityId).toBeNull();
  });
  it('commits only selection, copies focused facts and preserves actor slot order', () => {
    const initial = world();
    const snapshot = selectFireTargetContext(initial, game.definition.systems);
    const candidates = snapshot.candidates;
    expect(Object.isFrozen(snapshot)).toBe(true);
    expect(Object.isFrozen(snapshot.playerPosition)).toBe(true);
    expect(() => Object.assign(snapshot.playerPosition, { x: 999 })).toThrow();
    expect(() => Object.assign(snapshot, { cameraZoom: 99 })).toThrow();
    expect(Object.isFrozen(candidates)).toBe(true);
    candidates.forEach(candidate => {
      expect(Object.isFrozen(candidate)).toBe(true);
      expect(Object.isFrozen(candidate.position)).toBe(true);
      expect(() => Object.assign(candidate.position, { x: 999 })).toThrow();
      expect(() => Object.assign(candidate, { governmentId: 99 })).toThrow();
    });
    expect(candidates.length).toBeGreaterThan(0);
    const ids = initial.specialActorSlots.filter(id => id !== null);
    expect(candidates.map(row => row.id)).toEqual(ids);
    const hook = vi.fn(context => {
      expect(Object.isFrozen(context)).toBe(true);
      expect(Object.isFrozen(context.playerPosition)).toBe(true);
      expect(Object.isFrozen(context.candidates[0])).toBe(true);
      expect(Object.isFrozen(context.candidates[0].position)).toBe(true);
      expect(context).not.toHaveProperty('world');
      return context.candidates.at(-1)!.id;
    });
    const next = prepareFireTarget(
      initial,
      { ...rules, selectFireTarget: hook },
      game.definition.systems,
      selectPlayerEntity(initial).location.position,
      1,
      true
    );
    expect(next.selectedTargetEntityId).toBe(candidates.at(-1)!.id);
    expect(next.entities).toBe(initial.entities);
    expect(next.randomState).toBe(initial.randomState);
    expect(candidates[0]!.position).not.toBe(
      initial.entities.find(actor => actor.id === candidates[0]!.id)!.location.position
    );
    const ticked = advanceWorld({
      world: {
        ...initial,
        entities: initial.entities.map(actor =>
          actor.kind === 'player-ship'
            ? {
                ...actor,
                armament: {
                  ...actor.armament,
                  weaponDefinitionId: game.definition.content.weaponDefinitions[0]!.id,
                  cooldownRemainingFrames: 0,
                },
              }
            : actor
        ),
      },
      controls: { ...IDLE_PLAYER_CONTROLS, firePrimary: true, assistedTargeting: true },
      zoomLevels: game.definition.gameplayZoomLevels,
      definitions: game.catalog,
      rules: { ...rules, selectFireTarget: () => candidates[0]!.id },
      systems: game.definition.systems,
    });
    expect(ticked.selectedTargetEntityId).toBe(candidates[0]!.id);
  });
  it('skips pending markers and cloak through the existing eligibility owner', () => {
    const initial = world();
    const pending = {
      kind: 'station',
      id: 'entity-999',
      stationId: 'pending',
      definitionId: 1,
      location: selectPlayerEntity(initial).location,
      construction: 'pending',
      combat: null,
      commodityMarket: null,
      equipmentMarket: null,
    } as const;
    const withPending = { ...initial, entities: [...initial.entities, pending] };
    expect(
      selectFireTargetContext(withPending, game.definition.systems).candidates.some(row => row.id === pending.id)
    ).toBe(false);
    const authored = structuredClone(pack);
    Object.assign(authored.starts[0]!, {
      npcSpawn: { shipDefinitionId: 1, governmentId: 1, encounterId: 'station-patrol', seed: 7 },
    });
    const store = createAppStore(createGameModule(authored, rules));
    store.getState().startGame('surveyor');
    const source = store.getState().world!;
    const actor = source.entities.find(actor => actor.kind === 'npc-ship')!;
    if (actor.kind !== 'npc-ship') throw Error('Missing fixture');
    const hidden = {
      ...source,
      entities: source.entities.map(row =>
        row.id === actor.id ? { ...actor, combat: { ...actor.combat, cloaked: true } } : row
      ),
    };
    expect(selectFireTargetContext(hidden, game.definition.systems).candidates.some(row => row.id === actor.id)).toBe(
      false
    );
    const departing = {
      ...source,
      entities: source.entities.map(row =>
        row.id === actor.id ? { ...actor, departure: { elapsedTicks: 0, durationTicks: 16, notice: null } } : row
      ),
    };
    // The actor is still present in the stale presentation sample but has
    // already lost ordinary selection eligibility in the live world.
    expect(departing.entities.some(row => row.id === actor.id)).toBe(true);
    expect(
      selectFireTargetContext(departing, game.definition.systems).candidates.some(row => row.id === actor.id)
    ).toBe(false);
  });
});
