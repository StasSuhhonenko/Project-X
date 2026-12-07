import { describe, expect, it, vi } from 'vitest';
import { createAppStore } from '../../src/app/app-store';
import { createGameModule } from '../../src/content/game-module';
import { createSaveSnapshot, parseSaveSnapshot } from '../../src/persistence/save-snapshot';
import { parseWorldState } from '../../src/simulation/model/world-state';
import { createGovernmentFixture } from '../fixtures/governments-module';

function setup() {
  const game = createGovernmentFixture();
  const store = createAppStore(game);
  store.getState().startGame('surveyor');
  return { game, world: store.getState().world! };
}

describe('saved first government victory', () => {
  it('omits the marker on new games and round-trips an award without replaying the policy', () => {
    const { game: base, world } = setup();
    expect(world).not.toHaveProperty('governmentVictory');
    const victory = vi.fn(base.rules.governments!.victory!);
    const game = createGameModule(base.definition, {
      ...base.rules,
      governments: { ...base.rules.governments!, victory },
    });
    const awarded = parseWorldState({ ...world, governmentVictory: { governmentId: 71 } });
    const saved = createSaveSnapshot(awarded, 'surveyor', game);
    expect(parseSaveSnapshot(JSON.parse(JSON.stringify(saved)), game).world).toEqual(awarded);
    expect(victory).not.toHaveBeenCalled();
  });

  it.each([
    null,
    {},
    { governmentId: 0 },
    { governmentId: -1 },
    { governmentId: 999 },
    { governmentId: 71, extra: true },
    { governmentId: NaN },
  ])('rejects invalid marker %j', governmentVictory => {
    const { game, world } = setup();
    const saved = createSaveSnapshot(world, 'surveyor', game);
    expect(() => parseSaveSnapshot({ ...saved, world: { ...saved.world, governmentVictory } }, game)).toThrow();
  });

  it('requires the victory hook even when government assignments are supported', () => {
    const { game: base, world } = setup();
    const { victory: _victory, ...governments } = base.rules.governments!;
    const game = createGameModule(base.definition, {
      ...base.rules,
      governments,
    });
    const saved = createSaveSnapshot(world, 'surveyor', game);
    expect(() =>
      parseSaveSnapshot({ ...saved, world: { ...saved.world, governmentVictory: { governmentId: 71 } } }, game)
    ).toThrow('victory policy');
  });

  it('rejects the marker in the absence of the government capability', () => {
    const { game: base } = setup();
    const game = createGameModule(base.definition, { ...base.rules, governments: undefined });
    const store = createAppStore(game);
    store.getState().startGame('surveyor');
    const saved = createSaveSnapshot(store.getState().world!, 'surveyor', game);
    expect(saved.world).not.toHaveProperty('governmentVictory');
    expect(() =>
      parseSaveSnapshot({ ...saved, world: { ...saved.world, governmentVictory: { governmentId: 71 } } }, game)
    ).toThrow('victory policy');
  });
});
