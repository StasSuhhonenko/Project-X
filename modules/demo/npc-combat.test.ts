/** The independent warning patrol exercises the engine's optional decision seam. */
import { describe, expect, it } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import { IDLE_PLAYER_CONTROLS } from '@engine/simulation/commands/player-controls';
import { selectPlayerEntity } from '@engine/simulation/model/world-state';
import definition from './public/game/module.json';
import { rules } from './rules';

it('marks survey traffic from a platform, then lets a damaged courier emit its final marker and depart', () => {
  const game = createGameModule(definition, {
    ...rules,
    createVisitEncounter: context => ({
      randomState: context.randomState,
      ships: [
        {
          definitionId: 4,
          governmentId: 1,
          name: 'Last Marker',
          position: context.playerPosition,
          initialTarget: { kind: 'planet' },
        },
      ],
    }),
  });
  const store = createAppStore(game);
  store.getState().startGame('lifecycle-survey');
  const saved = store.getState().captureSaveSnapshot();
  const courier = saved.world.entities.find(actor => actor.kind === 'npc-ship')!;
  const platform = saved.world.entities.find(actor => actor.kind === 'station')!;
  store.getState().restoreSaveSnapshot({
    ...saved,
    world: {
      ...saved.world,
      entities: saved.world.entities.map(actor => {
        if (actor.kind === 'npc-ship')
          return {
            ...actor,
            condition: { hull: 10, shields: 0 },
            combat: { ...actor.combat, alert: 'combat' },
            navigation: { ...actor.navigation, targetEntityId: saved.world.playerEntityId },
          };
        if (actor.id === platform.id && actor.kind === 'station')
          return {
            ...actor,
            combat: {
              ...actor.combat!,
              state: { ...actor.combat!.state, alert: 'combat' },
              navigation: { ...actor.combat!.navigation, targetEntityId: courier.id },
            },
          };
        return actor;
      }),
    },
  });
  const before = store.getState().world!;
  store.getState().advanceWorld(IDLE_PLAYER_CONTROLS);
  const next = store.getState().world!;
  expect(next.projectiles.map(shot => shot.emitterEntityId)).toEqual([platform.id, courier.id]);
  expect(next.projectiles.every(shot => shot.ageTicks === 0)).toBe(true);
  expect(next.entities.some(actor => actor.id === courier.id)).toBe(false);
  expect(next.lifecycle).toEqual(before.lifecycle);
  expect(next.progression).toEqual(before.progression);
  expect(selectPlayerEntity(next).feedback.notice?.code).toBe('survey-departure');
  const continuation = store.getState().captureSaveSnapshot();
  store.getState().restoreSaveSnapshot(JSON.parse(JSON.stringify(continuation)));
  expect(store.getState().world).toEqual(next);
});

function setup(standing: number, cloaked = false) {
  const game = createGameModule(
    {
      ...definition,
      starts: definition.starts.map(start => ({
        ...start,
        player: start.id === 'surveyor' ? { ...start.player, systemId: 3 } : start.player,
      })),
    },
    {
      ...rules,
      createVisitEncounter: context => ({
        randomState: context.randomState,
        ships: [
          {
            definitionId: 1,
            governmentId: context.system.governmentId === 1 ? 2 : 1,
            name: 'Warning Finch',
            position: { x: context.playerPosition.x + 10, y: context.playerPosition.y },
            initialTarget: { kind: 'planet' },
          },
        ],
      }),
    }
  );
  const store = createAppStore(game);
  store.getState().startGame('surveyor');
  const saved = store.getState().captureSaveSnapshot();
  const systemId = selectPlayerEntity(saved.world).location.systemId;
  store.getState().restoreSaveSnapshot({
    ...saved,
    world: {
      ...saved.world,
      lifecycle: {
        ...saved.world.lifecycle,
        systemStanding: saved.world.lifecycle.systemStanding.map(entry =>
          entry.systemId === systemId ? { ...entry, value: standing } : entry
        ),
      },
      entities: saved.world.entities.map(actor =>
        actor.kind === 'player-ship'
          ? {
              ...actor,
              specialStatus: { ...actor.specialStatus, cloaked },
            }
          : actor
      ),
    },
  });
  return { store, game };
}

describe('independent warning patrol', () => {
  it('acquires a player with negative district standing, warns once and fires shield-only pulses on its own cadence', () => {
    const { store } = setup(-1);
    const before = store.getState().world!;
    const old = before.entities.find(actor => actor.kind === 'npc-ship')!;
    store.getState().advanceWorld(IDLE_PLAYER_CONTROLS);
    const next = store.getState().world!;
    const actor = next.entities.find(actor => actor.kind === 'npc-ship')!;
    expect(actor.combat.alert).toBe('combat');
    expect(actor.navigation.targetEntityId).toBe(next.playerEntityId);
    expect(actor.randomState).not.toBe(old.randomState);
    expect(next.randomState).toBe(before.randomState);
    expect(selectPlayerEntity(next).condition).toMatchObject({ hull: 80, shields: 20 });
    expect(selectPlayerEntity(next).feedback.notice?.code).toBe('patrol-warning');
    expect(next.npcBeamEvents).toHaveLength(1);
    Array.from({ length: 7 }).forEach(() => store.getState().advanceWorld(IDLE_PLAYER_CONTROLS));
    expect(selectPlayerEntity(store.getState().world!).condition.shields).toBe(20);
    store.getState().advanceWorld(IDLE_PLAYER_CONTROLS);
    expect(selectPlayerEntity(store.getState().world!).condition.shields).toBe(15);
    expect(selectPlayerEntity(store.getState().world!).feedback.notice?.sequence).toBe(1);
  });

  it.each([
    [1, false],
    [-1, true],
  ])('keeps peaceful traffic for standing=%s, cloak=%s', (standing, cloak) => {
    const { store } = setup(Number(standing), Boolean(cloak));
    store.getState().advanceWorld(IDLE_PLAYER_CONTROLS);
    expect(store.getState().world!.npcBeamEvents).toEqual([]);
    expect(store.getState().world!.entities.find(actor => actor.kind === 'npc-ship')!.combat.alert).toBe('peaceful');
  });

  it('reloads an active warning timer without repeating the notice or first beam', () => {
    const { store, game } = setup(-1);
    store.getState().advanceWorld(IDLE_PLAYER_CONTROLS);
    const resumed = createAppStore(game);
    resumed.getState().restoreSaveSnapshot(JSON.parse(JSON.stringify(store.getState().captureSaveSnapshot())));
    [store, resumed].forEach(candidate => candidate.getState().advanceWorld(IDLE_PLAYER_CONTROLS));
    expect(resumed.getState().world).toEqual(store.getState().world);
    expect(resumed.getState().world!.npcBeamEvents).toEqual([]);
  });
  it('preserves a restored inert channel without firing it', () => {
    const { store } = setup(-1);
    const saved = store.getState().captureSaveSnapshot();
    store.getState().restoreSaveSnapshot({
      ...saved,
      world: {
        ...saved.world,
        entities: saved.world.entities.map(actor =>
          actor.kind === 'npc-ship' ? { ...actor, combat: { ...actor.combat, primaryWeaponTimer: 'inert' } } : actor
        ),
      },
    });
    Array.from({ length: 3 }).forEach(() => {
      store.getState().advanceWorld(IDLE_PLAYER_CONTROLS);
      expect(store.getState().world!.npcBeamEvents).toEqual([]);
      expect(store.getState().world!.entities.find(actor => actor.kind === 'npc-ship')).toMatchObject({
        combat: { primaryWeaponTimer: 'inert' },
      });
    });
  });
});

it('archives an opposing traffic journey after a larger craft wins a beam exchange', () => {
  const game = createGameModule(
    {
      ...definition,
      content: {
        ...definition.content,
        entityDefinitions: definition.content.entityDefinitions.map(ship =>
          ship.id === 1 ? { ...ship, sizeClass: 2 } : ship
        ),
      },
    },
    {
      ...rules,
      createVisitEncounter: context => ({
        randomState: context.randomState,
        ships: [1, 2].map(governmentId => ({
          definitionId: 1,
          governmentId,
          name: `Traffic ${governmentId}`,
          position: context.playerPosition,
          initialTarget: { kind: 'planet' as const },
        })),
      }),
    }
  );
  const store = createAppStore(game);
  store.getState().startGame('lifecycle-survey');
  const saved = store.getState().captureSaveSnapshot();
  const victims = saved.world.entities.filter(actor => actor.kind === 'npc-ship');
  // The first craft wins before the later slot can answer its challenge.
  store.getState().restoreSaveSnapshot({
    ...saved,
    world: {
      ...saved.world,
      entities: saved.world.entities.map(actor =>
        actor.id === victims[1]!.id && actor.kind === 'npc-ship'
          ? { ...actor, condition: { hull: 4, shields: 0 } }
          : actor
      ),
    },
  });
  store.getState().advanceWorld(IDLE_PLAYER_CONTROLS);
  const next = store.getState().world!;
  expect(next.entities.some(actor => actor.id === victims[1]!.id)).toBe(false);
  expect(next.npcBeamEvents).toHaveLength(1);
  expect(next.progression!.tallies.journeys).toBe(saved.world.progression!.tallies.journeys! + 1);
  expect(next.progression!.randomState).toBe(saved.world.progression!.randomState);
  expect(selectPlayerEntity(next).feedback.notice?.code).toBe('traffic-retired');
  store.getState().advanceWorld(IDLE_PLAYER_CONTROLS);
  expect(store.getState().world!.progression!.tallies.journeys).toBe(next.progression!.tallies.journeys);
});
