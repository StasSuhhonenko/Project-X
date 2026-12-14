import { describe, expect, it } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import {
  assignSystemGovernments,
  selectSystemClassification,
  selectSystemGovernments,
} from '@engine/features/governments/governments';
import { createSaveSnapshot, parseSaveSnapshot } from '@engine/persistence/save-snapshot';
import { submitTextCommand } from '@engine/simulation/features/text-command';
import { parseWorldState, selectPlayerEntity } from '@engine/simulation/model/world-state';
import pack from '../public/game/module.json';
import { rules } from '../rules';

function setup() {
  const game = createGameModule(pack, rules);
  const store = createAppStore(game);
  store.getState().startGame('earth-officer');
  // Since C16 every source slot 1–50, including Kardon and Bajora, is a spatial system.
  expect(game.rules.governments!.additionalSystems).toBeUndefined();
  const slots = [...game.definition.systems]
    .filter(row => row.id <= 50)
    .sort((a, b) => a.id - b.id);
  expect(slots.map(row => row.id)).toEqual(Array.from({ length: 50 }, (_, index) => index + 1));
  const world = assignSystemGovernments(store.getState().world!, game, [
    { systemId: 1, governmentId: 2, opposingGovernmentId: 3, classificationId: 3 },
    { systemId: 33, governmentId: 2, classificationId: 4 },
    { systemId: 47, governmentId: 2, classificationId: 1 },
  ]);
  return { game, world, slots };
}

function standing(world: ReturnType<typeof setup>['world'], systemId: number) {
  return world.lifecycle.systemStanding.find(row => row.systemId === systemId)!.value;
}

describe('government console commands', () => {
  it('sets only governments across all fifty slots and can publish government-only effects', () => {
    const { game, world, slots } = setup();
    const result = submitTextCommand(world, game, { text: 'getinthebooth' });
    expect(result.changed).toBe(true);
    slots.forEach(slot => {
      expect(selectSystemGovernments(result.world, slot)).toEqual({
        governmentId: 1,
        opposingGovernmentId: selectSystemGovernments(world, slot).opposingGovernmentId,
      });
      expect(selectSystemClassification(result.world, slot.id)).toBe(selectSystemClassification(world, slot.id));
    });
    expect(result.world.lifecycle).toEqual(world.lifecycle);
    expect(result.world.entities).toEqual(world.entities);
    expect(result.world).not.toHaveProperty('governmentVictory');
    expect(submitTextCommand(result.world, game, { text: 'getinthebooth' }).world).toBe(result.world);
  });

  it('sets only the current government and leaves the saved classification stale', () => {
    const { game, world, slots } = setup();
    const currentId = selectPlayerEntity(world).location.systemId;
    const next = submitTextCommand(world, game, { text: 'urmine' }).world;
    slots.forEach(slot => {
      expect(selectSystemGovernments(next, slot)).toEqual({
        ...selectSystemGovernments(world, slot),
        ...(slot.id === currentId ? { governmentId: 16 } : {}),
      });
      expect(selectSystemClassification(next, slot.id)).toBe(selectSystemClassification(world, slot.id));
    });
    expect(next.lifecycle).toEqual(world.lifecycle);
  });

  it('clears only current government two with its colour and standing, preserving opponents', () => {
    const { game, world, slots } = setup();
    const next = submitTextCommand(world, game, { text: 'byebyeklingons' }).world;
    slots.forEach(slot => {
      const before = selectSystemGovernments(world, slot);
      const targeted = before.governmentId === 2;
      expect(selectSystemGovernments(next, slot)).toEqual({
        ...before,
        governmentId: targeted ? null : before.governmentId,
      });
      expect(selectSystemClassification(next, slot.id)).toBe(targeted ? 6 : selectSystemClassification(world, slot.id));
      expect(standing(next, slot.id)).toBe(targeted ? 0 : standing(world, slot.id));
    });
  });

  it('coalesces the trailing system seventeen exception and retains standing110 after save/reload', () => {
    const { game, world, slots } = setup();
    const next = submitTextCommand(world, game, { text: 'earthownsall' }).world;
    slots.forEach(slot => {
      expect(selectSystemGovernments(next, slot)).toEqual({
        governmentId: slot.id === 17 ? null : 1,
        opposingGovernmentId: selectSystemGovernments(world, slot).opposingGovernmentId,
      });
      expect(selectSystemClassification(next, slot.id)).toBe(slot.id === 17 ? 6 : 2);
      expect(standing(next, slot.id)).toBe(110);
    });
    expect(standing(next, 51)).toBe(standing(world, 51));
    expect(new Set(next.governments?.map(row => row.systemId)).size).toBe(next.governments?.length);
    expect(
      parseSaveSnapshot(JSON.parse(JSON.stringify(createSaveSnapshot(next, 'earth-officer', game))), game).world
    ).toEqual(next);
    expect(next).not.toHaveProperty('governmentVictory');
    expect(next.randomState).toBe(world.randomState);
    expect(next.progression).toEqual(world.progression);
    expect(next.entities).toEqual(world.entities);
    expect(next.production).toEqual(world.production);
    expect(next.construction).toEqual(world.construction);
  });

  it.each(['getinthebooth', 'urmine', 'byebyeklingons', 'earthownsall'])(
    'keeps exact matching and permits repair for %s',
    text => {
      const { game, world } = setup();
      [text.toUpperCase(), ` ${text}`, `${text} `, `${text}\n`].forEach(wrong =>
        expect(submitTextCommand(world, game, { text: wrong }).world).toBe(world)
      );
      const repairing = parseWorldState({
        ...world,
        entities: world.entities.map(row =>
          row.kind !== 'player-ship' ? row : { ...row, condition: { ...row.condition, repairing: true } }
        ),
      });
      expect(submitTextCommand(repairing, game, { text }).changed).toBe(true);
    }
  );
});
