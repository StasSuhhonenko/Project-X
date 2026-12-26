/** Independent example content proves that a start's technology is checked at
 * the module boundary, granted in slot order and kept by saves and refits. */
import { describe, expect, it } from 'vitest';
import demo from '../../modules/demo/public/game/module.json';
import { rules } from '../../modules/demo/rules';
import { createAppStore } from '../../src/app/app-store';
import { createGameModule } from '../../src/content/game-module';
import { GameModuleSchema } from '../../src/content/schemas/game-module';
import { replacePlayerVessel } from '../../src/simulation/features/vessel-replacement';
import { selectPlayerEntity } from '../../src/simulation/model/world-state';

/** Example content with the given technology catalogue (weapons 103 and 104 by
 * default) where the courier start may declare a list of starting technology. */
function exampleContent(startingTechnologyWeaponIds?: number[], technologyWeaponIds: number[] = [103, 104]) {
  const content = structuredClone(demo);
  const courier = content.starts.find(start => start.id === 'courier')!;
  if (startingTechnologyWeaponIds) Object.assign(courier, { startingTechnologyWeaponIds });
  return { ...content, equipment: { ...content.equipment, technologyWeaponIds } };
}

function startCourier(content: unknown) {
  const game = createGameModule(content, rules);
  const store = createAppStore(game);
  store.getState().startGame('courier');
  const player = () => selectPlayerEntity(store.getState().world!);
  return { game, store, player };
}

function startingTechnologyIssues(content: unknown) {
  const result = GameModuleSchema.safeParse(content);
  if (result.success) return [];
  return result.error.issues
    .filter(issue => issue.path.at(-1) === 'startingTechnologyWeaponIds')
    .map(issue => issue.message);
}

describe('starting technology', () => {
  it('grants the declared technology in slot order to a new world', () => {
    const { player } = startCourier(exampleContent([104, 103]));
    expect(player().equipment!.technologyWeaponIds).toEqual([104, 103]);
    expect(player().equipment!.ownedWeaponIds).not.toContain(103);
    expect(player().equipment!.ownedWeaponIds).not.toContain(104);
  });

  it('keeps the granted technology through save and reload', () => {
    const { store, player } = startCourier(exampleContent([104, 103]));
    const save = structuredClone(store.getState().captureSaveSnapshot());
    store.getState().returnToMenu();
    store.getState().restoreSaveSnapshot(save);
    expect(player().equipment!.technologyWeaponIds).toEqual([104, 103]);
  });

  it('grants it again when the same start is restarted', () => {
    const { store, player } = startCourier(exampleContent([103]));
    store.getState().restartGame();
    expect(player().equipment!.technologyWeaponIds).toEqual([103]);
  });

  it('leaves technology empty for a start without the field or with an empty list', () => {
    expect(startCourier(exampleContent()).player().equipment!.technologyWeaponIds).toEqual([]);
    expect(startCourier(exampleContent([])).player().equipment!.technologyWeaponIds).toEqual([]);
  });

  it('keeps the current technology when the vessel is replaced', () => {
    const { game, store, player } = startCourier(exampleContent([104, 103]));
    const before = player();
    const replaced = replacePlayerVessel(store.getState().world!, game, {
      vesselDefinitionId: before.definitionId,
      energy: before.condition.energy,
      motion: before.motion,
      rotationDegrees: before.location.rotationDegrees,
      resetCloak: false,
      refill: null,
    });
    expect(selectPlayerEntity(replaced).equipment!.technologyWeaponIds).toEqual([104, 103]);
  });

  it('accepts an empty list in a module without equipment', () => {
    const content: Record<string, unknown> = exampleContent([]);
    delete content.equipment;
    expect(startingTechnologyIssues(content)).toEqual([]);
  });

  it.each([
    {
      name: 'an undeclared technology',
      ids: [102],
      message: 'Starting technology must be declared equipment technology.',
    },
    { name: 'a duplicate', ids: [103, 103], message: 'Starting technology must be unique.' },
  ])('rejects $name at the module boundary', ({ ids, message }) => {
    const content = exampleContent(ids);
    expect(startingTechnologyIssues(content)).toEqual([message]);
    expect(() => createGameModule(content, rules)).toThrow();
  });

  it('rejects more technology than the inventory capacity', () => {
    const all = [101, 102, 103, 104];
    const content = exampleContent(all, all);
    content.equipment.inventoryCapacity = 3;
    expect(startingTechnologyIssues(content)).toEqual(['Starting technology exceeds the inventory capacity.']);
  });

  it('rejects a non-empty declaration in a module without equipment', () => {
    const content: Record<string, unknown> = exampleContent([103]);
    delete content.equipment;
    expect(startingTechnologyIssues(content)).toEqual(['Starting technology requires an equipment definition.']);
  });
});
