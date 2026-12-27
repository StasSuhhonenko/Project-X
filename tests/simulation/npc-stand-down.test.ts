/** Independent engine probes for the stand-down request: the host decides
 * whether the request applies, the injected policy answers, and only an
 * accepted answer changes the asked ship. */
import { describe, expect, it, vi } from 'vitest';
import demo from '../../modules/demo/public/game/module.json';
import { rules } from '../../modules/demo/rules';
import { createAppStore } from '../../src/app/app-store';
import { createGameModule } from '../../src/content/game-module';
import { requestNpcStandDown } from '../../src/features/stand-down/stand-down';
import { createStandDownIntent } from '../../src/features/stand-down/stand-down-intent';
import type { GameRules } from '../../src/simulation/contracts/game-rules';
import { parseWorldState, type NpcShipEntity, type WorldState } from '../../src/simulation/model/world-state';

type Respond = NonNullable<GameRules['respondToStandDownRequest']>;

function setup(respond?: Respond) {
  const game = createGameModule(demo, {
    ...rules,
    decideNpcCombat: undefined,
    respondToStandDownRequest: respond,
    createVisitEncounter: context => ({
      randomState: context.randomState,
      ships: [0, 1].map(index => ({
        definitionId: 1,
        governmentId: index + 1,
        name: `Probe ${index}`,
        position: { x: context.playerPosition.x + index + 1, y: context.playerPosition.y },
        initialTarget: { kind: 'planet' },
      })),
    }),
  });
  const store = createAppStore(game);
  store.getState().startGame('surveyor');
  return { game, store, world: store.getState().world! };
}
const ships = (world: WorldState) =>
  world.entities.filter((entity): entity is NpcShipEntity => entity.kind === 'npc-ship');
const planetId = (world: WorldState) => world.entities.find(entity => entity.kind === 'planet')!.id;
/** Make the first probe attack the player, optionally with other changes. */
function hostile(world: WorldState, change: (ship: NpcShipEntity) => Partial<NpcShipEntity> = () => ({})) {
  const id = ships(world)[0]!.id;
  return parseWorldState({
    ...world,
    entities: world.entities.map(entity =>
      entity.id === id && entity.kind === 'npc-ship'
        ? {
            ...entity,
            combat: { ...entity.combat, alert: 'combat', blameDeath: false },
            navigation: { ...entity.navigation, targetEntityId: world.playerEntityId },
            ...change(entity),
          }
        : entity
    ),
  });
}

describe('stand-down request', () => {
  it('passes the ship posture to the policy and applies only its accepted intent', () => {
    const respond = vi.fn<Respond>(context => ({ targetEntityId: context.planetEntityId, alert: 'peaceful' }));
    const { world, game } = setup(respond);
    const prepared = hostile(world);
    const [asked, other] = ships(prepared);
    const result = requestNpcStandDown(prepared, asked!.id, game.rules);
    expect(result.outcome).toBe('accepted');
    expect(respond).toHaveBeenCalledWith({
      actor: {
        id: asked!.id,
        governmentId: asked!.governmentId,
        combat: asked!.combat,
        targetEntityId: prepared.playerEntityId,
      },
      playerEntityId: prepared.playerEntityId,
      planetEntityId: planetId(prepared),
    });
    const [after, untouched] = ships(result.world);
    expect(after!.combat).toEqual({ ...asked!.combat, alert: 'peaceful' });
    expect(after!.navigation).toEqual({ ...asked!.navigation, targetEntityId: planetId(prepared) });
    expect(untouched).toBe(other);
    expect(Object.isFrozen(result.world)).toBe(true);
  });

  it('returns the same world for a refusal', () => {
    const { world, game } = setup(() => null);
    const prepared = hostile(world);
    expect(requestNpcStandDown(prepared, ships(prepared)[0]!.id, game.rules)).toEqual({
      world: prepared,
      outcome: 'refused',
    });
  });

  it('never asks about a ship that is not attacking the player, is gone, is leaving or is unknown', () => {
    const respond = vi.fn<Respond>(() => null);
    const { world, game } = setup(respond);
    const calm = ships(world)[0]!.id;
    const unavailable = (candidate: WorldState, id = calm) =>
      expect(requestNpcStandDown(candidate, id, game.rules)).toEqual({ world: candidate, outcome: 'unavailable' });
    unavailable(world);
    unavailable(hostile(world), 'entity-999');
    unavailable(hostile(world), planetId(world));
    // Settlement removes destroyed ships; a hull-zero ship is never asked meanwhile.
    const attacking = hostile(world);
    unavailable({
      ...attacking,
      entities: attacking.entities.map(entity =>
        entity.id === calm && entity.kind === 'npc-ship' ? { ...entity, condition: { hull: 0, shields: 0 } } : entity
      ),
    } as WorldState);
    unavailable(hostile(world, () => ({ departure: { elapsedTicks: 0, durationTicks: 3, notice: null } })));
    expect(respond).not.toHaveBeenCalled();
    // A module without the policy accepts no requests.
    const plain = setup();
    const asked = hostile(plain.world);
    expect(requestNpcStandDown(asked, ships(asked)[0]!.id, plain.game.rules).outcome).toBe('unavailable');
  });

  it('rejects a policy answer that names an absent target', () => {
    const { world, game } = setup(() => ({ targetEntityId: 'entity-999', alert: 'peaceful' }));
    const prepared = hostile(world);
    expect(() => requestNpcStandDown(prepared, ships(prepared)[0]!.id, game.rules)).toThrow(/absent/);
  });

  it('runs through the store only for the selected ship of the current session', () => {
    const { store, world } = setup(context => ({ targetEntityId: context.planetEntityId, alert: 'combat' }));
    const prepared = hostile(world);
    store.getState().restoreSaveSnapshot({ ...store.getState().captureSaveSnapshot(), world: prepared });
    const id = ships(store.getState().world!)[0]!.id;
    const intent = createStandDownIntent(store, store.getState().sessionRevision);
    expect(intent(id)).toBe('unavailable');
    store.getState().selectTarget(id);
    expect(createStandDownIntent(store, store.getState().sessionRevision + 1)(id)).toBe('unavailable');
    expect(createStandDownIntent(store, store.getState().sessionRevision)(id)).toBe('accepted');
    expect(ships(store.getState().world!)[0]!.navigation.targetEntityId).toBe(planetId(prepared));
    // The ship no longer targets the player, so a second request does not apply.
    expect(store.getState().requestNpcStandDown(id)).toBe('unavailable');
  });
});
