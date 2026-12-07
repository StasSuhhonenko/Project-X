/** Destruction is one atomic, idempotent simulation transition. */
import { describe, expect, it, vi } from 'vitest';
import demo from '../../modules/demo/public/game/module.json';
import { rules } from '../../modules/demo/rules';
import { createAppStore } from '../../src/app/app-store';
import { createGameModule } from '../../src/content/game-module';
import { createTransformHistory } from '../../src/rendering/shared/transform-history';
import { advanceWorld } from '../../src/simulation/features/advance-world';
import { commitPlayerDurability, settleNpcDestruction } from '../../src/simulation/features/destruction';
import { selectPlayerEntity, WorldStateSchema, type WorldState } from '../../src/simulation/model/world-state';

function createNpcWorld() {
  const authored = structuredClone(demo) as typeof demo & {
    starts: Array<
      (typeof demo.starts)[number] & {
        npcSpawn?: { shipDefinitionId: number; encounterId: string; seed: number };
      }
    >;
  };
  authored.starts[0]!.npcSpawn = { shipDefinitionId: 1, governmentId: 1, encounterId: 'station-patrol', seed: 7 };
  const gameModule = createGameModule(authored, rules);
  const store = createAppStore(gameModule);
  store.getState().startGame('surveyor');
  return { gameModule, world: store.getState().world! };
}

describe('destruction flow', () => {
  it('removes every destroyed NPC and clears selection and surviving navigation references once', () => {
    const { world } = createNpcWorld();
    const destroyed = world.entities.find(entity => entity.kind === 'npc-ship')!;
    const survivor = {
      ...destroyed,
      id: `entity-${world.nextEntitySequence}`,
      condition: { hull: 5, shields: 0 },
      navigation: { ...destroyed.navigation, targetEntityId: destroyed.id },
    };
    const livePair = WorldStateSchema.parse({
      ...structuredClone(world),
      nextEntitySequence: world.nextEntitySequence + 1,
      selectedTargetEntityId: destroyed.id,
      entities: [...world.entities, survivor],
    });
    // A hit commit may contain this private transient until settlement finishes;
    // the complete snapshot schema deliberately rejects publishing it.
    const staged = {
      ...livePair,
      entities: livePair.entities.map(entity =>
        entity.id === destroyed.id ? { ...entity, condition: { hull: 0, shields: 0 } } : entity
      ),
    } as WorldState;

    expect(WorldStateSchema.safeParse(staged).success).toBe(false);

    const settled = settleNpcDestruction(staged);
    const history = createTransformHistory(staged);
    history.advance(settled);

    expect(settled.entities.some(entity => entity.id === destroyed.id)).toBe(false);
    expect(settled.entities.find(entity => entity.id === survivor.id)).toMatchObject({
      navigation: { targetEntityId: null },
    });
    expect(settled.selectedTargetEntityId).toBeNull();
    expect(history.sample(destroyed.id, 0)).toBeNull();
    expect(selectPlayerEntity(settled).feedback.notice).toMatchObject({
      sequence: 1,
      code: 'npc-destroyed',
      message: 'Sensors have detected a large explosion in this system...',
    });
    expect(settleNpcDestruction(settled)).toBe(settled);
  });

  it('publishes player destruction atomically and refuses to tick or damage the dead world', () => {
    const { gameModule, world } = createNpcWorld();
    const player = selectPlayerEntity(world);
    const dead = commitPlayerDurability(world, { hull: 0, shields: 0 });
    const movementRule = vi.fn(gameModule.rules.updatePlayerMovement);

    expect(dead.status).toBe('player-destroyed');
    expect(dead.selectedTargetEntityId).toBeNull();
    expect(selectPlayerEntity(dead)).toMatchObject({
      condition: { ...player.condition, hull: 0, shields: 0 },
      motion: { speedPerFrame: 0 },
    });
    expect(WorldStateSchema.parse(dead)).toBeDefined();
    expect(() =>
      advanceWorld({
        world: dead,
        controls: { accelerate: false, decelerate: false, turnLeft: false, turnRight: false },
        zoomLevels: gameModule.definition.gameplayZoomLevels,
        definitions: gameModule.catalog,
        rules: { ...gameModule.rules, updatePlayerMovement: movementRule },
      })
    ).toThrow('destroyed world cannot advance');
    expect(movementRule).not.toHaveBeenCalled();
    expect(() => commitPlayerDurability(dead, { hull: 0, shields: 0 })).toThrow('destroyed player');
  });

  it('rejects player healing and inconsistent lifecycle snapshots', () => {
    const { world } = createNpcWorld();
    const player = selectPlayerEntity(world);
    expect(() =>
      commitPlayerDurability(world, {
        hull: player.condition.hull + 1,
        shields: player.condition.shields,
      })
    ).toThrow('cannot increase durability');
    expect(WorldStateSchema.safeParse({ ...world, status: 'player-destroyed' }).success).toBe(false);
    expect(
      WorldStateSchema.safeParse({
        ...world,
        entities: world.entities.map(entity =>
          entity.kind === 'player-ship' ? { ...entity, condition: { ...entity.condition, hull: 0 } } : entity
        ),
      }).success
    ).toBe(false);
  });
});
