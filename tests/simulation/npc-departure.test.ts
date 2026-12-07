/** Independent engine probes for the timed, outcome-free warp-out of a mobile
 * actor: the actor stays slotted but inert for the module's duration, then is
 * removed with the module's notice. Policy is test-owned demo content. */
import { describe, expect, it } from 'vitest';
import demo from '../../modules/demo/public/game/module.json';
import { rules } from '../../modules/demo/rules';
import { createAppStore } from '../../src/app/app-store';
import { createGameModule, type GameModule } from '../../src/content/game-module';
import { IDLE_PLAYER_CONTROLS } from '../../src/simulation/commands/player-controls';
import type { GameRules } from '../../src/simulation/contracts/game-rules';
import type { NpcDecision, NpcDecisionContext } from '../../src/simulation/contracts/npc-decision-rules';
import { beginActorDeparture } from '../../src/simulation/features/departure';
import { createLifecycleDefinitions, prepareActorHit } from '../../src/simulation/features/lifecycle-hit';
import { advanceNpcCombat } from '../../src/simulation/features/npc-combat';
import {
  parseWorldState,
  selectPlayerEntity,
  selectWorldTarget,
  type NpcShipEntity,
  type WorldState,
} from '../../src/simulation/model/world-state';

const DURATION = 3;
const notice = { code: 'probe-departed', message: 'Probe departed.' };

function unchanged(context: NpcDecisionContext): NpcDecision {
  return {
    combat: context.self.combat,
    targetEntityId: context.self.targetEntityId,
    targetOffset: context.self.targetOffset,
    randomState: context.self.randomState,
    actorWrites: [],
    projectileShots: [],
    departure: null,
    beamShots: [],
    notice: null,
  };
}

/** Two encounter probes; the first one decided leaves with `DURATION` ticks. */
function setup(decided: string[] = [], overrides: Partial<GameRules> = {}) {
  let leaver: string | null = null;
  const game = createGameModule(demo, {
    ...rules,
    respondToPlayerShot: undefined,
    createVisitEncounter: context => ({
      randomState: context.randomState,
      ships: [0, 1].map(index => ({
        definitionId: 1,
        governmentId: index + 1,
        name: `Probe ${index}`,
        position: { x: context.playerPosition.x + 40 * (index + 1), y: context.playerPosition.y },
        initialTarget: { kind: 'planet' },
      })),
    }),
    decideNpcCombat: context => {
      if (context.self.kind === 'station') return null;
      decided.push(context.self.id);
      leaver ??= context.self.id;
      if (context.self.id !== leaver) return unchanged(context);
      return { ...unchanged(context), departure: { ...notice, durationTicks: DURATION } };
    },
    ...overrides,
  });
  const store = createAppStore(game);
  store.getState().startGame('surveyor');
  return { game, store, world: store.getState().world! };
}
const ships = (world: WorldState) =>
  world.entities.filter((actor): actor is NpcShipEntity => actor.kind === 'npc-ship');
const phase = (world: WorldState, game: GameModule) =>
  advanceNpcCombat(
    parseWorldState({ ...world, tick: world.tick + 1 }),
    { rules: game.rules, definitions: game.catalog, systems: game.definition.systems },
    new Set(world.entities.map(actor => actor.id))
  );

describe('timed NPC departure', () => {
  it('keeps a departing actor slotted but inert until its duration, then removes it with its notice', () => {
    const decided: string[] = [];
    const { world, game } = setup(decided);
    const [leaver] = ships(world);
    const selected = selectWorldTarget(world, leaver!.id);
    const before = selectPlayerEntity(selected).feedback.notice;
    const slot = selected.specialActorSlots.indexOf(leaver!.id);

    const leaving = phase(selected, game);
    const warping = ships(leaving).find(actor => actor.id === leaver!.id)!;
    expect(warping.departure).toEqual({ elapsedTicks: 0, durationTicks: DURATION, notice });
    expect(leaving.specialActorSlots[slot]).toBe(leaver!.id);
    // Selection ends at once; the actor is no longer a contact.
    expect(leaving.selectedTargetEntityId).toBeNull();
    expect(() => selectWorldTarget(leaving, leaver!.id)).toThrow('not a selectable target');
    expect(selectPlayerEntity(leaving).feedback.notice).toEqual(before);

    decided.length = 0;
    const almost = phase(phase(leaving, game), game);
    const held = ships(almost).find(actor => actor.id === leaver!.id)!;
    expect(held.departure?.elapsedTicks).toBe(DURATION - 1);
    // Neither decisions nor movement run for it; the other probe still does.
    expect(decided).not.toContain(leaver!.id);
    expect(decided.length).toBeGreaterThan(0);
    expect(held.location).toEqual(warping.location);
    expect(held.motion).toEqual(warping.motion);
    expect(held.randomState).toBe(warping.randomState);

    const departed = phase(almost, game);
    expect(ships(departed).some(actor => actor.id === leaver!.id)).toBe(false);
    expect(departed.specialActorSlots[slot]).toBeNull();
    expect(selectPlayerEntity(departed).feedback.notice).toEqual({
      ...notice,
      sequence: (before?.sequence ?? 0) + 1,
    });
  });

  it('consumes hits on a departing actor without damage or outcome', () => {
    const { world, game } = setup();
    const target = ships(world)[0]!;
    const leaving = beginActorDeparture(world, target.id, { ...notice, durationTicks: DURATION });
    const weapon = game.definition.content.weaponDefinitions[0]!;
    const hit = (state: WorldState) =>
      prepareActorHit(
        state,
        target.id,
        { kind: 'player' },
        1,
        weapon,
        selectPlayerEntity(state).location.position,
        state.cameraZoom,
        game.rules,
        createLifecycleDefinitions(game.catalog),
        game.definition.systems,
        game.definition.lifecycle
      );
    expect(hit(world)).not.toBeNull();
    expect(hit(leaving)).toBeNull();
  });

  it('removes a zero-duration departure at once and refuses a second departure', () => {
    const { world } = setup();
    const target = ships(world)[0]!;
    const gone = beginActorDeparture(world, target.id, { ...notice, durationTicks: 0 });
    expect(ships(gone).some(actor => actor.id === target.id)).toBe(false);
    const leaving = beginActorDeparture(world, target.id, { ...notice, durationTicks: DURATION });
    expect(() => beginActorDeparture(leaving, target.id, { ...notice, durationTicks: DURATION })).toThrow(
      'cannot depart twice'
    );
  });

  it('saves a warp-out in progress and continues it identically after restore', () => {
    const { store } = setup();
    store.getState().advanceWorld(IDLE_PLAYER_CONTROLS);
    const leaver = ships(store.getState().world!).find(actor => actor.departure !== null)!;
    expect(leaver.departure?.elapsedTicks).toBe(0);
    const saved = store.getState().captureSaveSnapshot();
    const run = () =>
      Array.from({ length: DURATION }).map(() => {
        store.getState().advanceWorld(IDLE_PLAYER_CONTROLS);
        return store.getState().world!;
      });
    const uninterrupted = run();
    store.getState().restoreSaveSnapshot(JSON.parse(JSON.stringify(saved)));
    expect(run()).toEqual(uninterrupted);
    expect(ships(uninterrupted.at(-1)!).some(actor => actor.id === leaver.id)).toBe(false);
  });

  it('rejects a saved departure that should already have removed its actor', () => {
    const { world } = setup();
    const target = ships(world)[0]!;
    expect(() =>
      parseWorldState({
        ...world,
        entities: world.entities.map(actor =>
          actor.id === target.id
            ? { ...actor, departure: { elapsedTicks: DURATION, durationTicks: DURATION, notice } }
            : actor
        ),
      })
    ).toThrow('already have removed');
  });
});
