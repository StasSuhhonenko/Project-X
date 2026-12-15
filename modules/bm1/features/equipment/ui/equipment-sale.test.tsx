import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import { selectEquipmentView } from '@engine/ui/equipment-view';
import pack from '../../../public/game/module.json';
import { rules } from '../../../rules';
import { EquipmentSale } from './equipment-sale';

vi.mock('react', async importOriginal => ({
  ...(await importOriginal<typeof import('react')>()),
  useState: (initial: unknown) => [initial === null ? 'devices' : initial, vi.fn()],
}));

describe('device sale rows', () => {
  it.each([{ passives: [] }, { passives: [20, 21] }])(
    'retained purchases cannot hide owned devices in the ten-row panel (passives $passives)',
    ({ passives }) => {
      const game = createGameModule(pack, rules),
        store = createAppStore(game);
      store.getState().startGame('vulcan-explorer');
      const view = selectEquipmentView(store.getState(), game)!;
      const devices = [22, 23, 24, 25];
      const projected = {
        ...view,
        technologyWeaponIds: [31, 32, 33, 34, 35, 36, 37, ...passives],
        owned: view.owned.map((item, index) => ({ ...item, weaponDefinitionId: devices[index] ?? null })),
      };
      const markup = renderToStaticMarkup(
        <EquipmentSale view={projected} definition={game.definition} onCommand={vi.fn()} onExit={vi.fn()} />
      );
      devices.forEach((id, index) => expect(markup).toContain('Sell equipment ' + (index + 1)));
      expect(markup.match(/aria-label="Sell equipment /g)).toHaveLength(4 + passives.length);
      expect(markup).not.toContain('planetary-access.svg');
      expect(markup).not.toContain('human-holodisc.svg');
      expect(markup).not.toContain('thaleron-test-facility.svg');
    }
  );
});
