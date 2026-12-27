/** Each faction start begins holding its empire's flag in technology slot 1,
 * as its original start handler assigns (`mytech[1]=N`). The neutral and the
 * three Shift starts begin with none: the original lets them inherit the last
 * faction clicked, which the port deliberately does not reproduce. */
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import { createSaveSnapshot } from '@engine/persistence/save-snapshot';
import { transport } from '@engine/simulation/features/transport';
import { parseWorldState, selectPlayerEntity } from '@engine/simulation/model/world-state';
import { selectEquipmentView } from '@engine/ui/equipment-view';
import { hasLocalEvidence } from '../../../tests/fixtures/local-evidence';
import pack from '../public/game/module.json';
import { rules } from '../rules';
import { hudContent } from '../shell/hud/hud-content';
import { TechnologySlots } from '../shell/hud/technology-slots';

/** Expected technology per start, with the original handler's script offset in
 * `analysis/bm1/scripts/Page-2-<offset>.as`. The acceptance start is test-only
 * and has no handler. */
const expected = [
  { startId: 'earth-officer', offset: 23310, technology: [46] },
  { startId: 'klingon-warrior', offset: 25043, technology: [47] },
  { startId: 'ferengi-merchant', offset: 26585, technology: [52] },
  { startId: 'romulan-soldier', offset: 27982, technology: [51] },
  { startId: 'vulcan-explorer', offset: 29457, technology: [50] },
  { startId: 'cardassian-minion', offset: 31255, technology: [48] },
  { startId: 'neutral-entry', offset: 35641, technology: [] },
  { startId: 'neutral-humanoid', offset: 21929, technology: [] },
  { startId: 'cardassian-gul', offset: 32492, technology: [] },
  { startId: 'dominion-soldier', offset: 33627, technology: [] },
  { startId: 'borg', offset: 34893, technology: [] },
  { startId: 'c2c-vulcan-acceptance', offset: null, technology: [] },
] as const;

const scriptPath = (offset: number) => `analysis/bm1/scripts/Page-2-${offset}.as`;
const hasSourceScripts = hasLocalEvidence(
  ...expected.flatMap(row => (row.offset === null ? [] : [scriptPath(row.offset)]))
);

function startGame(startId: string) {
  const game = createGameModule(pack, rules);
  const store = createAppStore(game);
  store.getState().startGame(startId);
  return { game, store };
}

describe('starting technology', () => {
  it('declares every start exactly once with the expected technology', () => {
    expect(pack.starts.map(start => start.id).sort()).toEqual(expected.map(row => row.startId).sort());
    expected.forEach(row => {
      const start = pack.starts.find(candidate => candidate.id === row.startId)!;
      const declared = 'startingTechnologyWeaponIds' in start ? start.startingTechnologyWeaponIds : [];
      expect(declared, row.startId).toEqual(row.technology);
    });
  });

  it.skipIf(!hasSourceScripts)('matches the numeric slot-1 assignment of each original start handler', () => {
    expected.forEach(row => {
      if (row.offset === null) return;
      const source = readFileSync(scriptPath(row.offset), 'utf8');
      const assigned = [...source.matchAll(/mytech\[1\]\s*=\s*(\d+)/g)].map(match => Number(match[1]));
      expect(assigned, row.startId).toEqual(row.technology);
    });
  });

  it.each(expected)('gives a new $startId game its technology in slot order', ({ startId, technology }) => {
    const { store } = startGame(startId);
    expect(selectPlayerEntity(store.getState().world!).equipment!.technologyWeaponIds).toEqual(technology);
  });

  it('plants the Earth Officer starting flag on Transport colonisation, then drops it', () => {
    const { game, store } = startGame('earth-officer');
    const initial = store.getState().world!;
    const player = selectPlayerEntity(initial);
    const planet = initial.entities.find(row => row.kind === 'planet')!;
    expect(player.equipment!.technologyWeaponIds).toEqual([46]);
    // The same eligible Earth as the flag colonisation tests: no population or
    // strength, a trained away team and the ship over the planet. Only the
    // technology is left as the start granted it.
    const eligible = parseWorldState({
      ...initial,
      randomState: 34,
      selectedTargetEntityId: null,
      production: { ...initial.production!, population: [{ systemId: 1, populationBillions: 0 }] },
      lifecycle: {
        ...initial.lifecycle,
        systemStrength: initial.lifecycle.systemStrength.map(row => (row.systemId === 1 ? { ...row, value: 0 } : row)),
      },
      progression: { ...initial.progression!, experience: { ...initial.progression!.experience, 'away-team': 100 } },
      entities: initial.entities.map(row =>
        row.id !== player.id
          ? row
          : {
              ...player,
              location: { ...player.location, position: planet.location.position },
              inventory: { ...player.inventory, resources: { ...player.inventory.resources, antimatter: 1000 } },
            }
      ),
    });
    const claimed = transport(eligible, game);
    const earthEmpire = game.definition.governments.find(row => row.id === 1)!.name;
    expect(selectPlayerEntity(claimed).feedback.notice?.message).toBe(
      `You have claimed this planet in the name of the ${earthEmpire}.`
    );
    // A planted flag runs the station draws and stays held, as in the original.
    expect(claimed.randomState).not.toBe(eligible.randomState);
    expect(selectPlayerEntity(claimed).equipment!.technologyWeaponIds).toEqual([46]);

    store.getState().restoreSaveSnapshot(createSaveSnapshot(claimed, 'earth-officer', game));
    const drop = selectEquipmentView(store.getState(), game)!.technologyDropIntents[0]!;
    expect(drop).toMatchObject({ operation: 'drop', weaponDefinitionId: 46, inventoryIndex: 0 });
    store.getState().equipmentCommand(drop);
    expect(selectPlayerEntity(store.getState().world!).equipment!.technologyWeaponIds).toEqual([]);
  });

  it('shows the Earth Officer starting flag in HUD technology slot 1 with its drop hint', () => {
    const { game, store } = startGame('earth-officer');
    const view = selectEquipmentView(store.getState(), game)!;
    const hints: string[] = [];
    const props = {
      slots: hudContent.planes.find(plane => plane.id === 'UI-12')!.itemSlots!,
      technologyWeaponIds: view.technologyWeaponIds,
      dropIntents: view.technologyDropIntents,
      names: view.technologyWeaponIds.map(id => game.catalog.getWeaponDefinition(id ?? 0)?.name ?? ''),
      onHint: (text: string) => hints.push(text),
    };
    const markup = renderToStaticMarkup(<TechnologySlots {...props} />);
    expect(markup.match(/data-technology-slot="\d"/g)).toEqual(['data-technology-slot="1"']);
    expect(markup).toContain('aria-label="Drop technology 1"');
    const slots = TechnologySlots(props).props.children as ({ props: { onPointerEnter(): void } } | null)[];
    slots[0]!.props.onPointerEnter();
    // The catalogue keeps the original item name, including its "FLag" typo.
    expect(hints).toEqual([`${game.catalog.getWeaponDefinition(46)!.name}...click to drop it.`]);
  });
});
