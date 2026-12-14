import { describe, expect, it } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import { nextRandomInteger } from '@engine/random/seeded-random';
import {
  applyLifecycleHit,
  createLifecycleDefinitions,
  prepareActorHit,
} from '@engine/simulation/features/lifecycle-hit';
import { advanceNpcCombat } from '@engine/simulation/features/npc-combat';
import { actorCombat, actorNavigation, isDecisionActor } from '@engine/simulation/model/decision-actor';
import { parseWorldState, type WorldState } from '@engine/simulation/model/world-state';
import { createConstructionFixture } from '../../../tests/fixtures/construction-module';
import pack from '../public/game/module.json';
import { rules } from '../rules';
import { withSeededRunabout } from './seeded-runabout';

const game = createGameModule(withSeededRunabout(pack), {
  ...rules,
  decideNpcCombat: context => ({
    combat: context.self.combat,
    targetEntityId: context.self.targetEntityId,
    targetOffset: context.self.targetOffset,
    randomState: context.self.randomState,
    actorWrites: [],
    projectileShots: [],
    beamShots: [],
    departure: null,
    notice: null,
  }),
});
function fixture(kind: 'npc-ship' | 'station', targetsPlayer: boolean, seed: number, peaceful = false, sticky = false) {
  const store = createAppStore(game);
  store.getState().startGame('earth-officer');
  const original = store.getState().world!;
  const actor = original.entities.find(entity => entity.kind === kind && isDecisionActor(entity))!;
  const world = parseWorldState({
    ...original,
    randomState: seed,
    entities: original.entities.map(entity => {
      if (entity.id !== actor.id || !isDecisionActor(entity)) return entity;
      const combat = { ...actorCombat(entity), alert: peaceful ? 'peaceful' : 'combat', blameDeath: sticky };
      const navigation = {
        ...actorNavigation(entity),
        targetEntityId: targetsPlayer ? original.playerEntityId : original.entities.find(e => e.kind === 'planet')!.id,
      };
      if (entity.kind === 'station')
        return { ...entity, combat: { ...entity.combat, state: combat, navigation, hitFlag: 100 } };
      return { ...entity, combat, navigation, specialStatus: { ...entity.specialStatus, hitFlag: 100 } };
    }),
  });
  const phase = (state: WorldState) =>
    advanceNpcCombat(
      state,
      {
        rules: game.rules,
        definitions: game.catalog,
        systems: game.definition.systems,
        lifecycle: game.definition.lifecycle,
        progression: game.definition.progression,
      },
      new Set([actor.id])
    );
  return { store, world, id: actor.id, phase };
}
const flag = (world: WorldState, id: string) => {
  const actor = world.entities.find(entity => entity.id === id)!;
  if (actor.kind === 'npc-ship') return actor.specialStatus.hitFlag;
  if (actor.kind === 'station') return actor.combat!.hitFlag;
  throw Error('Expected actor');
};

describe('Harmless pending combat hits', () => {
  it.each(['no pulse policy', 'read-only station'] as const)('requires zero station hit flags with %s', capability => {
    const selectedRules =
      capability === 'no pulse policy'
        ? {
            ...game.rules,
            getSpecialWeapon: (id: number) => {
              const weapon = game.rules.getSpecialWeapon?.(id) ?? null;
              return weapon?.kind === 'pulse' ? null : weapon;
            },
          }
        : game.rules;
    const store = createAppStore(
      capability === 'read-only station'
        ? createConstructionFixture({}, true)
        : createGameModule(game.definition, selectedRules)
    );
    store.getState().startGame(capability === 'read-only station' ? 'surveyor' : 'earth-officer');
    const save = store.getState().captureSaveSnapshot();
    store.getState().restoreSaveSnapshot(save);
    const current = store.getState();
    expect(() =>
      store.getState().restoreSaveSnapshot({
        ...save,
        world: {
          ...save.world,
          entities: save.world.entities.map(entity =>
            entity.kind === 'station' && entity.combat
              ? { ...entity, combat: { ...entity.combat, hitFlag: 100 } }
              : entity
          ),
        },
      })
    ).toThrow(/capabilit/);
    expect(store.getState()).toBe(current);
  });
  it.each(['retarget', 'beam'] as const)('settles A before B can %s it', action => {
    const test = fixture('station', true, 6);
    const later = test.world.entities.find(entity => entity.kind === 'npc-ship')!;
    const after = advanceNpcCombat(
      test.world,
      {
        definitions: game.catalog,
        systems: game.definition.systems,
        lifecycle: game.definition.lifecycle,
        progression: game.definition.progression,
        rules: {
          ...game.rules,
          decideNpcCombat: context => ({
            combat: context.self.combat,
            targetEntityId: context.self.targetEntityId,
            targetOffset: context.self.targetOffset,
            randomState: context.self.randomState,
            actorWrites:
              context.self.id === later.id && action === 'retarget'
                ? [{ actorId: test.id, alert: 'combat', targetEntityId: later.id }]
                : [],
            beamShots:
              context.self.id === later.id && action === 'beam'
                ? [{ weaponDefinitionId: 1, targetEntityId: test.id }]
                : [],
            projectileShots: [],
            departure: null,
            notice: null,
          }),
        },
      },
      new Set([test.id, later.id])
    );
    const actor = after.entities.find(entity => entity.id === test.id)!;
    expect(isDecisionActor(actor) && actorCombat(actor).blameDeath).toBe(true);
    expect(flag(after, test.id)).toBe(0);
    const first = nextRandomInteger(6, 5);
    expect(first.value).toBe(1);
    expect(after.randomState).toBe(action === 'beam' ? nextRandomInteger(first.state, 5).state : first.state);
  });
  it('rejects station hit flags above the pulse capability without replacing the live session', () => {
    const test = fixture('station', true, 6, true);
    const save = test.store.getState().captureSaveSnapshot();
    const current = test.store.getState();
    const world = {
      ...test.world,
      entities: test.world.entities.map(entity =>
        entity.id === test.id && entity.kind === 'station'
          ? { ...entity, combat: { ...entity.combat!, hitFlag: 101 } }
          : entity
      ),
    };
    expect(() => test.store.getState().restoreSaveSnapshot({ ...save, world })).toThrow(/capabilit/);
    expect(test.store.getState()).toBe(current);
  });
  it.each(['npc-ship', 'station'] as const)(
    '%s consumes exactly one world draw, with sticky player-only blame',
    kind => {
      [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].forEach(seed =>
        [false, true].forEach(targetsPlayer =>
          [false, true].forEach(sticky => {
            const test = fixture(kind, targetsPlayer, seed, false, sticky);
            const before = test.world.entities.find(e => e.id === test.id)!;
            const next = test.phase(test.world);
            const after = next.entities.find(e => e.id === test.id)!;
            const draw = nextRandomInteger(seed, 5);
            expect(next.randomState).toBe(draw.state);
            expect(isDecisionActor(after) && actorCombat(after).blameDeath).toBe(
              sticky || (targetsPlayer && draw.value === 1)
            );
            expect(flag(next, test.id)).toBe(0);
            expect(next.lifecycle).toEqual(test.world.lifecycle);
            expect(next.progression).toEqual(test.world.progression);
            expect(next.actorDeathEvents).toEqual(test.world.actorDeathEvents);
            if (before.kind === 'npc-ship' && after.kind === 'npc-ship')
              expect(after.condition).toEqual(before.condition);
            if (before.kind === 'station' && after.kind === 'station')
              expect(after.combat!.strength).toBe(before.combat!.strength);
            expect(test.phase(next).randomState).toBe(draw.state);
          })
        )
      );
    }
  );

  it.each(['npc-ship', 'station'] as const)(
    '%s retains peaceful flags across save/restore, then consumes on combat',
    kind => {
      const test = fixture(kind, true, 6, true);
      const peaceful = test.phase(test.world);
      expect(flag(peaceful, test.id)).toBe(100);
      expect(peaceful.randomState).toBe(6);
      test.store.getState().restoreSaveSnapshot({ ...test.store.getState().captureSaveSnapshot(), world: peaceful });
      const restored = test.store.getState().world!;
      expect(flag(restored, test.id)).toBe(100);
      const combat = parseWorldState({
        ...restored,
        entities: restored.entities.map(entity => {
          if (entity.id !== test.id || !isDecisionActor(entity)) return entity;
          if (entity.kind === 'station')
            return { ...entity, combat: { ...entity.combat, state: { ...entity.combat.state, alert: 'combat' } } };
          return { ...entity, combat: { ...entity.combat, alert: 'combat' } };
        }),
      });
      const consumed = test.phase(combat);
      expect(flag(consumed, test.id)).toBe(0);
      test.store.getState().restoreSaveSnapshot({ ...test.store.getState().captureSaveSnapshot(), world: consumed });
      expect(test.phase(test.store.getState().world!).randomState).toBe(consumed.randomState);
    }
  );

  it.each(['npc-ship', 'station'] as const)(
    '%s real hit consumes the pending flag without a second attribution roll',
    kind => {
      const test = fixture(kind, true, 6);
      const catalog = createLifecycleDefinitions(game.catalog);
      const hit = prepareActorHit(
        test.world,
        test.id,
        { kind: 'player' },
        1,
        game.catalog.getWeaponDefinition(1)!,
        { x: 0, y: 0 },
        test.world.cameraZoom,
        game.rules,
        catalog,
        game.definition.systems,
        game.definition.lifecycle
      );
      const damaged = applyLifecycleHit(test.world, hit, catalog, game.definition.progression);
      expect(flag(damaged, test.id)).toBe(0);
      expect(test.phase(damaged).randomState).toBe(nextRandomInteger(6, 5).state);
    }
  );

  it.each(['npc-ship', 'station'] as const)('%s uses the turn that ran, even when its decision changes alert', kind => {
    [false, true].forEach(peaceful => {
      const test = fixture(kind, true, 6, peaceful);
      const next = advanceNpcCombat(
        test.world,
        {
          definitions: game.catalog,
          systems: game.definition.systems,
          lifecycle: game.definition.lifecycle,
          rules: {
            ...game.rules,
            decideNpcCombat: context => ({
              combat: { ...context.self.combat, alert: peaceful ? 'combat' : 'peaceful' },
              targetEntityId: context.self.targetEntityId,
              targetOffset: context.self.targetOffset,
              randomState: context.self.randomState,
              actorWrites: [],
              projectileShots: [],
              beamShots: [],
              departure: null,
              notice: null,
            }),
          },
        },
        new Set([test.id])
      );
      expect(flag(next, test.id)).toBe(peaceful ? 100 : 0);
      expect(next.randomState).toBe(peaceful ? 6 : nextRandomInteger(6, 5).state);
      if (peaceful) expect(flag(test.phase(next), test.id)).toBe(0);
    });
  });
});
