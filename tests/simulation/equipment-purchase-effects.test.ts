import { describe, expect, it } from 'vitest';
import demo from '../../modules/demo/public/game/module.json';
import { rules } from '../../modules/demo/rules';
import { createAppStore } from '../../src/app/app-store';
import { createGameModule } from '../../src/content/game-module';
import type { EquipmentPurchaseResult } from '../../src/simulation/contracts/equipment-rules';
import type { GameRules } from '../../src/simulation/contracts/game-rules';
import { selectPlayerEntity } from '../../src/simulation/model/world-state';
import { selectEquipmentView } from '../../src/ui/equipment-view';

function setup(effect?: EquipmentPurchaseResult, overrides: Partial<GameRules> = {}) {
  const content = {
    ...structuredClone(demo),
    equipment: { ...structuredClone(demo.equipment), technologyWeaponIds: effect?.kind === 'technology' ? [102] : [] },
  };
  const game = createGameModule(content, {
    ...rules,
    ...(effect
      ? { resolveEquipmentPurchase: ({ weaponDefinitionId }) => (weaponDefinitionId === 102 ? effect : null) }
      : {}),
    ...overrides,
  });
  const store = createAppStore(game);
  store.getState().startGame('surveyor');
  store.getState().selectTarget(store.getState().world!.entities.find(e => e.kind === 'station')!.id);
  const player = () => selectPlayerEntity(store.getState().world!);
  const buy = () => store.getState().equipmentCommand(selectEquipmentView(store.getState(), game)!.offers[0]!.intent!);
  return { store, player, buy, game };
}
const effect: EquipmentPurchaseResult = {
  kind: 'service',
  standing: [{ systemId: 3, value: 8 }],
  progression: { experience: { fieldcraft: 3 }, tallies: {} },
};
describe('independent equipment purchase effects', () => {
  it('settles repeatable survey lessons without allocating inventory or drawing randomness', () => {
    const { store, player, buy } = setup(effect);
    const before = store.getState().world!,
      balance = player().inventory.resources.credits!;
    const slots = player().equipment!.ownedWeaponIds;
    buy();
    buy();
    const after = store.getState().world!;
    expect(player().equipment!.ownedWeaponIds).toEqual(slots);
    expect(player().equipment!.technologyWeaponIds).toEqual([]);
    expect(player().inventory.resources.credits).toBeLessThan(balance);
    expect(after.progression!.experience.fieldcraft).toBe(6);
    expect(after.lifecycle.systemStanding.find(s => s.systemId === 3)!.value).toBe(8);
    expect(after.randomState).toBe(before.randomState);
    expect(after.progression!.randomState).toBe(before.progression!.randomState);
    const save = structuredClone(store.getState().captureSaveSnapshot());
    store.getState().restoreSaveSnapshot(save);
    expect(store.getState().world!.progression!.experience.fieldcraft).toBe(6);
  });
  it('retains a survey licence once and refuses a second purchase', () => {
    const { store, player, buy } = setup({ ...effect, kind: 'technology' });
    buy();
    expect(player().equipment!.technologyWeaponIds).toEqual([102]);
    expect(player().equipment!.ownedWeaponIds).not.toContain(102);
    const save = store.getState().captureSaveSnapshot();
    store.getState().restoreSaveSnapshot(structuredClone(save));
    expect(player().equipment!.technologyWeaponIds).toEqual([102]);
  });
  it.each([
    { ...effect, standing: [{ systemId: 999, value: 8 }] },
    { ...effect, progression: { experience: { foreign: 1 }, tallies: {} } },
    {
      ...effect,
      standing: [
        { systemId: 3, value: 8 },
        { systemId: 3, value: 9 },
      ],
    },
  ])('invalid effects cannot publish payment or experience', invalid => {
    const { store, buy } = setup(invalid);
    const before = store.getState().world;
    expect(buy).toThrow();
    expect(store.getState().world).toBe(before);
  });
  it('rejects undefined from an installed policy without publishing payment or ownership', () => {
    let broken = false;
    const policy = (() => (broken ? undefined : effect)) as unknown as NonNullable<
      GameRules['resolveEquipmentPurchase']
    >;
    const { store, game } = setup(undefined, { resolveEquipmentPurchase: policy });
    const command = selectEquipmentView(store.getState(), game)!.offers[0]!.intent!;
    const before = store.getState().world;
    broken = true;
    expect(() => store.getState().equipmentCommand(command)).toThrow();
    expect(store.getState().world).toBe(before);
  });
  it('absence keeps the shipped ordinary purchase path', () => {
    const { store, player, buy } = setup();
    const before = store.getState().world!;
    buy();
    expect(player().equipment!.ownedWeaponIds).toContain(102);
    expect(store.getState().world!.progression).toBe(before.progression);
  });
});
