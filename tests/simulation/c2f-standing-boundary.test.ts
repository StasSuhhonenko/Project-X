/** Independent content proves the policy receives an exact immutable projection;
 * restore retains authoritative remote values without implicit default repair. */
import { expect, it } from 'vitest';
import definition from '../../modules/demo/public/game/module.json';
import { rules } from '../../modules/demo/rules';
import { createAppStore } from '../../src/app/app-store';
import { createGameModule } from '../../src/content/game-module';
import { IDLE_PLAYER_CONTROLS } from '../../src/simulation/commands/player-controls';
import { prepareLifecycleHit } from '../../src/simulation/features/lifecycle-hit';
import { parseWorldState, selectPlayerEntity } from '../../src/simulation/model/world-state';

it('supplies frozen exact standing facts without world mutation capabilities', () => {
  let inspected = 0;
  const game = createGameModule(definition, {
    ...rules,
    resolveLifecycleHit: context => {
      expect(Object.isFrozen(context.systemStanding)).toBe(true);
      expect(context.systemStanding.every(Object.isFrozen)).toBe(true);
      expect(context.systemStanding.map(entry => entry.systemId)).toEqual([3, 41, 82]);
      expect(Reflect.set(context.systemStanding[0]!, 'value', 999)).toBe(false);
      expect(Reflect.set(context.systemStanding, 'length', 0)).toBe(false);
      expect('world' in context).toBe(false);
      expect('standing' in context).toBe(false);
      inspected += 1;
      return rules.resolveLifecycleHit!(context);
    },
  });
  const store = createAppStore(game);
  store.getState().startGame('lifecycle-survey');
  const station = store.getState().world!.entities.find(entity => entity.kind === 'station')!;
  store.getState().selectTarget(station.id);
  Array.from({ length: 20 }).some(() => {
    if (inspected > 0) return true;
    store.getState().advanceWorld({ ...IDLE_PLAYER_CONTROLS, firePrimary: true });
    return false;
  });
  expect(inspected).toBeGreaterThan(0);
  expect(store.getState().world!.lifecycle.systemStanding).toEqual([
    { systemId: 3, value: 5 },
    { systemId: 41, value: 12 },
    { systemId: 82, value: -4 },
  ]);
});

it('rejects malformed remote scopes without replacing the active world or resetting valid signed values', () => {
  const store = createAppStore(createGameModule(definition, rules));
  store.getState().startGame('lifecycle-survey');
  const valid = store.getState().captureSaveSnapshot();
  const values = valid.world.lifecycle.systemStanding;
  const corruptions = [
    values.slice(0, 2),
    [...values, { systemId: 99, value: 0 }],
    values.map(entry => (entry.systemId === 82 ? { systemId: 41, value: entry.value } : entry)),
    values.map(entry => (entry.systemId === 82 ? { ...entry, value: Infinity } : entry)),
  ];
  corruptions.forEach(systemStanding => {
    const before = store.getState().world;
    expect(() =>
      store.getState().restoreSaveSnapshot({
        ...valid,
        world: { ...valid.world, lifecycle: { ...valid.world.lifecycle, systemStanding } },
      })
    ).toThrow();
    expect(store.getState().world).toBe(before);
  });
  store.getState().restoreSaveSnapshot(valid);
  expect(store.getState().world!.lifecycle.systemStanding).toEqual(values);
});

it('rejects an incomplete or foreign internal scope before either module hit policy runs', () => {
  const game = createGameModule(definition, rules);
  const store = createAppStore(game);
  store.getState().startGame('lifecycle-survey');
  const target = store.getState().world!.entities.find(entity => entity.kind === 'station')!;
  store.getState().selectTarget(target.id);
  Array.from({ length: 20 }).some(() => {
    if (selectPlayerEntity(store.getState().world!).armament.shotSequence > 0) return true;
    store.getState().advanceWorld({ ...IDLE_PLAYER_CONTROLS, firePrimary: true });
    return false;
  });
  const world = store.getState().world!;
  const player = selectPlayerEntity(world);
  const pending = { ...player.armament, resolvedShotSequence: 0 };
  expect(pending.lastAcceptedShot?.sequence).toBe(1);
  let policies = 0;
  const guarded = {
    ...rules,
    resolveStationHit: () => {
      policies += 1;
      throw new Error('Must not reach damage policy');
    },
    resolveLifecycleHit: () => {
      policies += 1;
      throw new Error('Must not reach settlement policy');
    },
  };
  const scopes = world.lifecycle.systemStanding;
  [scopes.slice(0, 2), scopes.map(entry => (entry.systemId === 82 ? { ...entry, systemId: 99 } : entry))].forEach(
    systemStanding => {
      // Structurally valid runtime data can still violate selected content.
      // This unit boundary fixture is not a gameplay/save acceptance fixture.
      const invalid = parseWorldState({ ...world, lifecycle: { ...world.lifecycle, systemStanding } });
      expect(() =>
        prepareLifecycleHit(
          invalid,
          pending,
          game.catalog.getShipDefinition(player.definitionId)!,
          game.catalog.getWeaponDefinition(pending.weaponDefinitionId!)!,
          player.location.position,
          world.cameraZoom,
          guarded,
          game.catalog,
          game.definition.systems,
          game.definition.lifecycle
        )
      ).toThrow('declared consumed scope');
    }
  );
  expect(policies).toBe(0);
});
