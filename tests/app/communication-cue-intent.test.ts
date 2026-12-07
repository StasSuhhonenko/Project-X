/** Cosmetic intents cannot replay historical outcomes or cross scene ownership. */
import { describe, expect, it, vi } from 'vitest';
import demo from '../../modules/demo/public/game/module.json';
import { rules } from '../../modules/demo/rules';
import { createAppStore, type AppStore, type AppStoreState } from '../../src/app/app-store';
import { createCommunicationCueLifetime, createCommunicationCueOwner } from '../../src/app/communication-cue-intent';
import { createGameModule } from '../../src/content/game-module';
import { parseWorldState, selectPlayerEntity } from '../../src/simulation/model/world-state';

function harness(initialSequence: number | null = null) {
  const real = createAppStore(createGameModule(demo, rules));
  real.getState().startGame('surveyor');
  let state = real.getState();
  const publish = (sequence: number | null) => {
    const world = state.world!;
    state = {
      ...state,
      world: parseWorldState({
        ...world,
        entities: world.entities.map(entity =>
          entity.kind === 'player-ship'
            ? {
                ...entity,
                feedback: {
                  ...entity.feedback,
                  communication:
                    sequence === null ? null : { sequence, code: 'survey-report', message: 'New survey report.' },
                },
              }
            : entity
        ),
      }),
    };
  };
  publish(initialSequence);
  const store: AppStore = { getState: () => state, getInitialState: () => state, subscribe: () => () => {} };
  const cue = { play: vi.fn(), stop: vi.fn() };
  let blocked = false;
  const owner = createCommunicationCueOwner(store, state.sessionRevision, 1, cue, () => blocked);
  return {
    store,
    cue,
    owner,
    publish,
    block: (value: boolean) => {
      blocked = value;
    },
    replace: (next: AppStoreState) => {
      state = next;
    },
  };
}

describe('live communication audio ownership', () => {
  it('suppresses the mounted historical sequence, including after restored saves', () => {
    const h = harness(4);
    h.owner.intent(4)(4);
    expect(h.cue.play).not.toHaveBeenCalled();
    h.publish(5);
    h.owner.intent(5)(5);
    expect(h.cue.play).toHaveBeenCalledOnce();
    h.owner.intent(5)(5);
    expect(h.cue.play).toHaveBeenCalledOnce();
  });

  it('requires the displayed and actual outcome, and does not consume a blocked request', () => {
    const h = harness();
    h.publish(1);
    const before = h.store.getState().world;
    h.owner.intent(null)(1);
    h.owner.intent(1)(2);
    h.owner.intent(2)(2);
    h.block(true);
    h.owner.intent(1)(1);
    expect(h.cue.play).not.toHaveBeenCalled();
    h.block(false);
    h.owner.intent(1)(1);
    expect(h.cue.play).toHaveBeenCalledOnce();
    expect(h.store.getState().world).toBe(before);
  });

  it.each(['session', 'system', 'menu', 'terminal'] as const)(
    'rejects a retained intent after %s replacement',
    replacement => {
      const h = harness();
      h.publish(1);
      const intent = h.owner.intent(1),
        state = h.store.getState();
      if (replacement === 'session') h.replace({ ...state, sessionRevision: state.sessionRevision + 1 });
      if (replacement === 'menu') h.replace({ ...state, screen: 'main-menu', world: null });
      if (replacement === 'system')
        h.replace({
          ...state,
          world: {
            ...state.world!,
            entities: state.world!.entities.map(entity =>
              entity.kind === 'player-ship' ? { ...entity, location: { ...entity.location, systemId: 2 } } : entity
            ),
          },
        });
      if (replacement === 'terminal') h.replace({ ...state, world: { ...state.world!, status: 'player-destroyed' } });
      intent(1);
      expect(h.cue.play).not.toHaveBeenCalled();
    }
  );

  it('disposal releases audio once and invalidates handles even on a same-system revisit', () => {
    const h = harness();
    h.publish(1);
    const intent = h.owner.intent(1);
    h.owner.dispose();
    h.owner.dispose();
    intent(1);
    expect(h.cue.stop).toHaveBeenCalledOnce();
    expect(h.cue.play).not.toHaveBeenCalled();
    expect(selectPlayerEntity(h.store.getState().world!).feedback.communication?.sequence).toBe(1);
  });

  it('effect setup/cleanup/setup recreates an owner while retaining already-played history', () => {
    const h = harness(),
      second = { play: vi.fn(), stop: vi.fn() },
      cues = [h.cue, second];
    const lifetime = createCommunicationCueLifetime(
      h.store,
      h.store.getState().sessionRevision,
      1,
      () => cues.shift()!,
      () => false
    );
    lifetime.activate();
    h.publish(1);
    lifetime.intent(1)(1);
    expect(h.cue.play).toHaveBeenCalledOnce();
    lifetime.deactivate();
    lifetime.activate();
    // A replayed child effect cannot replay the already attempted revision.
    expect(cues).toHaveLength(0);
    lifetime.intent(1)(1);
    expect(h.cue.play).toHaveBeenCalledOnce();
    expect(second.play).not.toHaveBeenCalled();
    h.publish(2);
    const next = lifetime.intent(2);
    next(2);
    expect(second.play).toHaveBeenCalledOnce();
    lifetime.deactivate();
    next(2);
    expect(h.cue.stop).toHaveBeenCalledOnce();
    expect(second.stop).toHaveBeenCalledOnce();
    expect(second.play).toHaveBeenCalledOnce();
  });
});
