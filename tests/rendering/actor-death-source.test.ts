/** Publication latch must survive React batching and ignore restoration. */
import { expect, it, vi } from 'vitest';
import { observeActorDeaths, type ActorDeathPublication, type ActorDeathSource } from '../../src/ui/actor-death-source';

it('delivers simultaneous and consecutive deaths once, with no notice/selection inputs, and seeds restore', () => {
  let state: ActorDeathPublication = { tick: 0, sessionRevision: 1, events: [] };
  let listener!: (next: ActorDeathPublication) => void;
  const dispose = vi.fn();
  const source: ActorDeathSource = {
    getSnapshot: () => state,
    subscribe: receive => {
      listener = receive;
      return dispose;
    },
  };
  const receive = vi.fn();
  const stop = observeActorDeaths(source, receive);
  const event = (id: number, tick: number) => ({
    actorEntityId: `entity-${id}`,
    kind: 'npc-ship' as const,
    definitionId: 1,
    position: { x: 10, y: 20 },
    rotationDegrees: 0,
    tick,
  });
  const publish = (next: ActorDeathPublication) => {
    state = next;
    listener(next);
  };
  publish({ tick: 1, sessionRevision: 1, events: [event(2, 1), event(3, 1)] });
  publish(state); // another same-tick UI command
  publish({ tick: 2, sessionRevision: 1, events: [event(4, 2)] });
  publish({ tick: 3, sessionRevision: 1, events: [] }); // event clear without a display frame
  expect(receive.mock.calls.map(call => call[0].length)).toEqual([2, 1]);
  publish({ tick: 1, sessionRevision: 2, events: [event(2, 1)] }); // restored world
  publish(state);
  expect(receive).toHaveBeenCalledTimes(2);
  publish({ tick: 2, sessionRevision: 2, events: [event(5, 2)] });
  expect(receive).toHaveBeenCalledTimes(3);
  stop();
  expect(dispose).toHaveBeenCalledOnce();
});

it('delivers a death committed between ticks once, then only later same-tick additions', () => {
  let state: ActorDeathPublication = { tick: 5, sessionRevision: 1, events: [] };
  let listener!: (next: ActorDeathPublication) => void;
  const source: ActorDeathSource = {
    getSnapshot: () => state,
    subscribe: receive => {
      listener = receive;
      return () => {};
    },
  };
  const receive = vi.fn();
  observeActorDeaths(source, receive);
  const event = (id: number, tick: number) => ({
    actorEntityId: `entity-${id}`,
    kind: 'npc-ship' as const,
    definitionId: 1,
    position: { x: 0, y: 0 },
    rotationDegrees: 0,
    tick,
  });
  const publish = (next: ActorDeathPublication) => {
    state = next;
    listener(next);
  };
  publish({ tick: 5, sessionRevision: 1, events: [event(7, 5)] }); // boarding self-destruct, no step
  publish({ tick: 5, sessionRevision: 1, events: [event(7, 5)] }); // unrelated same-tick command
  publish({ tick: 5, sessionRevision: 1, events: [event(7, 5), event(8, 5)] });
  publish({ tick: 6, sessionRevision: 1, events: [] }); // the step clears them unreplayed
  expect(receive.mock.calls.map(call => call[0].map((e: { actorEntityId: string }) => e.actorEntityId))).toEqual([
    ['entity-7'],
    ['entity-8'],
  ]);
});
