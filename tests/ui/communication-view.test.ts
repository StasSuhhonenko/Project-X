/** Outcome projection observes semantic revisions and exposes no writable alias. */
import { describe, expect, it } from 'vitest';
import { shallow } from 'zustand/vanilla/shallow';
import demo from '../../modules/demo/public/game/module.json';
import { rules } from '../../modules/demo/rules';
import { createAppStore } from '../../src/app/app-store';
import { createGameModule } from '../../src/content/game-module';
import { IDLE_PLAYER_CONTROLS } from '../../src/simulation/commands/player-controls';
import { parseWorldState } from '../../src/simulation/model/world-state';
import { selectCommunicationView } from '../../src/ui/communication-selector';

describe('focused communication view', () => {
  it('ignores unrelated publications, observes repeated-message revision and cannot mutate feedback', () => {
    const store = createAppStore(createGameModule(demo, rules));
    store.getState().startGame('surveyor');
    const state = store.getState(),
      world = state.world!;
    const feedback = { sequence: 1, code: 'survey-report', message: 'New survey report.' };
    const observed = {
      ...state,
      world: parseWorldState({
        ...world,
        entities: world.entities.map(entity =>
          entity.kind === 'player-ship'
            ? { ...entity, feedback: { ...entity.feedback, communication: feedback } }
            : entity
        ),
      }),
    };
    const view = selectCommunicationView(observed)!;
    expect(view).toEqual(feedback);
    expect(Object.isFrozen(view)).toBe(true);
    expect(view).not.toBe(feedback);
    expect(() => Object.assign(view, { message: 'Changed' })).toThrow();
    expect(
      shallow(selectCommunicationView({ ...observed, world: { ...observed.world, tick: world.tick + 1 } }), view)
    ).toBe(true);
    const later = {
      ...observed,
      world: parseWorldState({
        ...observed.world,
        entities: observed.world.entities.map(entity =>
          entity.kind === 'player-ship'
            ? { ...entity, feedback: { ...entity.feedback, communication: { ...feedback, sequence: 2 } } }
            : entity
        ),
      }),
    };
    expect(shallow(selectCommunicationView(later), view)).toBe(false);
    store.getState().advanceWorld(IDLE_PLAYER_CONTROLS);
    expect(selectCommunicationView(store.getState())).toBeNull();
    expect(selectCommunicationView({ ...observed, world: null })).toBeNull();
    expect(
      selectCommunicationView({ ...observed, world: { ...observed.world, status: 'player-destroyed' } })
    ).toBeNull();
  });
});
