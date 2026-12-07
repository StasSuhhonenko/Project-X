/** Interpolation tests cover geometry and discontinuity boundaries. */
import { describe, expect, it } from 'vitest';
import { createTransformHistory } from '../../src/rendering/shared/transform-history';
import { createStartingWorld } from '../../src/simulation/model/world-construction';
import {
  commitWorldTick,
  removeWorldEntity,
  selectPlayerEntity,
  selectPlayerMovementState,
  selectWorldTarget,
} from '../../src/simulation/model/world-state';
import { demoRenderingSource as demo } from '../fixtures/rendering-module';

describe('presentation transform history', () => {
  it('uses the shortest rotation arc and never changes the authoritative world', () => {
    const start = createStartingWorld({
      initialDate: demo.calendar.initialDate,
      player: { ...demo.starts[0]!.player, rotationDegrees: 359 },
      system: demo.systems[0],
    });
    const history = createTransformHistory(start);
    const next = commitWorldTick(start, {
      playerMovement: { ...selectPlayerMovementState(start), position: { x: 10, y: -4 }, rotationDegrees: 1 },
    });
    history.advance(next);
    expect(history.sample('entity-1', 0.5)).toEqual({ x: 5, y: -2, rotationDegrees: 360 });
    expect(selectPlayerMovementState(next).position).toEqual({ x: 10, y: -4 });
    history.reset(next);
    expect(history.sample('entity-1', 0)).toEqual({ x: 10, y: -4, rotationDegrees: 1 });
  });

  it('rebases on restart and removes disappeared entities immediately', () => {
    const start = createStartingWorld({
      initialDate: demo.calendar.initialDate,
      player: demo.starts[0]!.player,
      system: demo.systems[0],
    });
    const history = createTransformHistory(start);
    const moved = commitWorldTick(start, {
      playerMovement: { ...selectPlayerMovementState(start), position: { x: 12, y: 0 } },
    });
    history.advance(moved);
    history.advance(removeWorldEntity(moved, 'entity-3'));
    expect(history.sample('entity-3', 0.5)).toBeNull();
    history.advance(start);
    expect(history.sample('entity-1', 0)).toMatchObject({ x: 0, y: 0 });
    expect(history.sample('entity-2', 0)).not.toBeNull();
    expect(history.sample('entity-3', 0)).not.toBeNull();
  });

  it('uses the last two completed ticks and clamps display fractions', () => {
    const start = createStartingWorld({
      initialDate: demo.calendar.initialDate,
      player: demo.starts[0]!.player,
      system: demo.systems[0],
    });
    const history = createTransformHistory(start);
    const first = commitWorldTick(start, {
      playerMovement: { ...selectPlayerMovementState(start), position: { x: 10, y: 0 } },
    });
    const second = commitWorldTick(first, {
      playerMovement: { ...selectPlayerMovementState(first), position: { x: 30, y: 0 } },
    });
    history.advance(first);
    history.advance(second);
    expect(history.sample('entity-1', 0.5)?.x).toBe(20);
    history.advance(selectWorldTarget(second, 'entity-3'));
    expect(history.sample('entity-1', 0.5)?.x).toBe(20);
    expect(history.sample('entity-1', -1)?.x).toBe(10);
    expect(history.sample('entity-1', 2)?.x).toBe(30);
  });

  it('starts new IDs at their spawn position and rebases on world replacement', () => {
    const start = createStartingWorld({ initialDate: demo.calendar.initialDate, player: demo.starts[0]!.player });
    const history = createTransformHistory(start);
    const moved = commitWorldTick(start, {
      playerMovement: { ...selectPlayerMovementState(start), position: { x: 20, y: 0 } },
    });
    history.advance(moved);
    // A station or NPC spawned after a tick must not interpolate from the
    // origin or inherit history belonging to a previous runtime entity ID.
    const spawned = {
      ...moved,
      entities: [
        ...moved.entities,
        {
          id: 'entity-2',
          kind: 'planet' as const,
          location: {
            systemId: selectPlayerEntity(start).location.systemId,
            position: { x: 80, y: 25 },
            rotationDegrees: 0,
          },
        },
      ],
      nextEntitySequence: 3,
    };
    history.advance(spawned);
    expect(history.sample('entity-2', 0)).toMatchObject({ x: 80, y: 25 });
    expect(history.sample('entity-1', 0.5)?.x).toBe(20);

    // Restore/restart can replace a world at the same tick and reuse its IDs.
    const replacement = {
      ...spawned,
      entities: spawned.entities.map(entity => ({
        ...entity,
        location: { ...entity.location, position: { x: -50, y: 5 } },
      })),
    };
    history.advance(replacement);
    expect(history.sample('entity-1', 0)).toMatchObject({ x: -50, y: 5 });
    expect(history.sample('entity-2', 0)).toMatchObject({ x: -50, y: 5 });

    // An actual system transition can advance the tick while reusing the
    // player ID; interpolation must never fly across the map between systems.
    const arrival = {
      ...replacement,
      tick: replacement.tick + 1,
      entities: replacement.entities.map(entity => ({
        ...entity,
        location: { ...entity.location, systemId: demo.systems[1]!.id, position: { x: 5, y: 10 } },
      })),
    };
    history.advance(arrival);
    expect(history.sample('entity-1', 0)).toMatchObject({ x: 5, y: 10 });
  });
});
