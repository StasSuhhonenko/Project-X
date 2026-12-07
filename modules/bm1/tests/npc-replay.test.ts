/** Seeded first-encounter replay; no browser frame timing enters simulation. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import { StarFieldDefinitionSchema } from '@engine/content/schemas/star-field';
import { createStarFieldHistory } from '@engine/rendering/pixi/star-field-history';
import { pickWorldTarget } from '@engine/rendering/pixi/world-hit-test';
import { worldToScreen } from '@engine/rendering/shared/world-camera';
import { WorldStateSchema } from '@engine/simulation/model/world-state';
import { withPixi } from '../../../tests/fixtures/pixi-definition';
import spatial from '../public/game/spatial.json';
import { rules } from '../rules';
import { isolatePlayerCombat } from './isolated-player-combat';
import { withoutVisitTraffic } from './isolated-traffic';
import { withSeededRunabout } from './seeded-runabout';

const staged = withSeededRunabout(JSON.parse(readFileSync('modules/bm1/public/game/module.json', 'utf8')));
const idle = { accelerate: false, decelerate: false, turnLeft: false, turnRight: false };

function replay(seed: number, withPresentationDraws = false) {
  const data = structuredClone(staged);
  data.starts[0].npcSpawn.seed = seed;
  // S9 pins this authored actor's replay; full-population interaction belongs
  // to the C10 integration suite. Preserve every600-tick assertion.
  const module = createGameModule(data, withoutVisitTraffic(isolatePlayerCombat(rules)));
  const store = createAppStore(module);
  store.getState().startGame('earth-officer');
  const initial = store.getState().world!;
  if (withPresentationDraws) {
    const star = spatial.starField.stars[0]!;
    const noisyField = StarFieldDefinitionSchema.parse({
      ...spatial.starField,
      stars: Array.from({ length: 8 }, (_, index) => ({
        ...star,
        position: { x: -1, y: index * 10 },
        parallax: 0,
      })),
    });
    const history = createStarFieldHistory(noisyField, module.definition.viewport, initial);
    store.subscribe(state => {
      if (state.world) history.advance(state.world);
    });
  }
  // C10b: departure precedes the offset draw. Early offsets for this stream
  // leave desired speed below the source's cancelling +3/-3 adjustments;
  // retain the translation assertion with a longer deterministic replay.
  const positions = Array.from({ length: 600 }, (_, tick) => {
    store.getState().advanceWorld({ ...idle, accelerate: tick < 20, turnRight: tick >= 20 && tick < 35 });
    const world = store.getState().world!;
    const npc = world.entities.find(entity => entity.kind === 'npc-ship')!;
    return {
      tick: world.tick,
      position: npc.location.position,
      rotation: npc.location.rotationDegrees,
      speed: npc.motion.speedPerFrame,
      offset: npc.navigation.targetOffset,
      randomState: world.randomState,
    };
  });
  return { initial, positions, world: store.getState().world! };
}

describe('S9 seeded Runabout', () => {
  it('clamps the source deceleration overshoot when a tractor releases a near-planet actor', () => {
    const result = rules.updateNpcMovement(
      {
        position: { x: 0, y: 0 },
        rotationDegrees: 0,
        motion: { speedPerFrame: 1, desiredSpeedPerFrame: 1 },
        targetOffset: { x: 0, y: 0 },
      },
      { maximumSpeedPerFrame: 15, turnDegreesPerFrame: 5 },
      { id: 'entity-2', kind: 'planet', position: { x: 0, y: -1 } },
      1,
      165,
      // C10b passes the saved alert into steering.
      'peaceful'
    );
    expect(result.movement.motion.speedPerFrame).toBe(0);
    expect(result.movement.position).toEqual({ x: 0, y: 0 });
  });
  it('spawns the reviewed ship from four bounded source-shape draws', () => {
    const { initial } = replay(165);
    const npc = initial.entities.find(entity => entity.kind === 'npc-ship')!;
    expect(npc.definitionId).toBe(7);
    expect(npc.navigation.targetEntityId).toBe('entity-2');
    expect(npc.location.position.x).toBeCloseTo(-21.6);
    expect(npc.location.position.y).toBeCloseTo(-91.5);
    expect(npc.condition).toEqual({ hull: 50, shields: 50 });
    expect(Object.isFrozen(npc)).toBe(true);
    expect(WorldStateSchema.parse(initial)).toBeDefined();
    const player = initial.entities.find(entity => entity.kind === 'player-ship')!;
    const point = worldToScreen(
      npc.location.position,
      player.location.position,
      withPixi(createGameModule(staged, rules).definition).viewport
    );
    expect(pickWorldTarget(point, initial, withPixi(createGameModule(staged, rules).definition))).toBe(npc.id);
  });

  it('replays the same commands and seed at identical positions; another seed differs', () => {
    const first = replay(165);
    const second = replay(165);
    const changed = replay(166);
    expect(first.positions).toEqual(second.positions);
    expect(first.positions[599]!.position).not.toEqual(
      first.initial.entities.find(entity => entity.kind === 'npc-ship')!.location.position
    );
    expect(changed.initial.entities.find(entity => entity.kind === 'npc-ship')!.location.position).not.toEqual(
      first.initial.entities.find(entity => entity.kind === 'npc-ship')!.location.position
    );
    expect(first.world.tick).toBe(600);
    expect(WorldStateSchema.parse(first.world)).toBeDefined();
  });

  it('keeps gameplay state independent from extra presentation-stream draws', () => {
    const gameplayOnly = replay(165);
    const withPresentation = replay(165, true);

    expect(withPresentation.positions).toEqual(gameplayOnly.positions);
    expect(withPresentation.world).toEqual(gameplayOnly.world);
  });

  it('rejects invalid encounter references before a session starts', () => {
    const data = structuredClone(staged);
    data.starts[0].npcSpawn.shipDefinitionId = 70;
    expect(() => createGameModule(data, rules)).toThrow('NPC spawn must reference a ship');
  });

  it('rejects an NPC identity replacement without publishing a partial tick', () => {
    const invalidRules = {
      ...rules,
      updateNpcMovement: (...parameters: Parameters<typeof rules.updateNpcMovement>) => {
        const result = rules.updateNpcMovement(...parameters);
        return { ...result, movement: { ...result.movement, id: 'entity-99' } };
      },
    };
    const store = createAppStore(createGameModule(staged, invalidRules));
    store.getState().startGame('earth-officer');
    const before = store.getState().world;

    expect(() => store.getState().advanceWorld(idle)).toThrow();
    expect(store.getState().world).toBe(before);
    expect(before?.tick).toBe(0);
  });
});
