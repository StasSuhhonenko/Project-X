import { describe, expect, it } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import { assignSystemGovernments } from '@engine/features/governments/governments';
import { selectRouteView } from '@engine/features/travel/route-view';
import { planetHailRefusal } from '../features/contact/ui/hail-access';
import { createMapReadModel } from '../features/travel/ui/map/map-read-model';
import pack from '../public/game/module.json';
import { rules } from '../rules';
import { governmentLabel, PLAYER_GOVERNMENT_ID, withPlayerGovernmentName } from '../world/government-names';

const game = createGameModule(pack, rules);
const identity = (governmentName: string) => ({ captainName: 'Kell', shipName: 'Aster', governmentName });

describe('the player government name table', () => {
  it('replaces only entry 16 with the typed name, as the original name table does', () => {
    const shown = withPlayerGovernmentName(game.definition, identity('Terran Hegemony'));
    expect(governmentLabel(shown.governments, PLAYER_GOVERNMENT_ID)).toBe('Terran Hegemony');
    expect(governmentLabel(shown.governments, 1)).toBe(governmentLabel(game.definition.governments, 1));
    expect(shown.systems).toBe(game.definition.systems);
  });

  it('shows an empty typed name as empty rather than the content placeholder', () => {
    const shown = withPlayerGovernmentName(game.definition, identity(''));
    expect(governmentLabel(shown.governments, PLAYER_GOVERNMENT_ID)).toBe('');
  });

  it('keeps the same definition without an identity so memoised readers stay stable', () => {
    expect(withPlayerGovernmentName(game.definition, null)).toBe(game.definition);
  });

  it('labels unowned systems None and leaves unknown ids for callers to reject', () => {
    expect(governmentLabel(game.definition.governments, null)).toBe('None');
    expect(governmentLabel(game.definition.governments, 9999)).toBeUndefined();
  });
});

describe('player-owned system labels', () => {
  const store = createAppStore(game);
  store.getState().startGame('earth-officer');
  const world = assignSystemGovernments(store.getState().world!, game, [
    { systemId: 1, governmentId: PLAYER_GOVERNMENT_ID, classificationId: 3 },
  ]);
  const shown = withPlayerGovernmentName(game.definition, identity('Terran Hegemony'));

  it('map hover names the typed government for a system the player owns', () => {
    const route = selectRouteView({ ...store.getState(), world }, game)!;
    expect(createMapReadModel(route, 1, 'current', 0, shown.governments).text).toContain(
      'Government: Terran Hegemony, Population:'
    );
  });

  it('map hover rejects a government missing from the name table', () => {
    const route = selectRouteView({ ...store.getState(), world }, game)!;
    expect(() => createMapReadModel(route, 1, 'current', 0, [])).toThrow('Map government name is unavailable.');
  });

  it('refused-hail scan uses the same label for an empty typed name', () => {
    const empty = withPlayerGovernmentName(game.definition, identity(''));
    const effective = {
      ...empty,
      systems: empty.systems.map(row => (row.id === 1 ? { ...row, governmentId: PLAYER_GOVERNMENT_ID } : row)),
    };
    const contact = { kind: 'planet', systemId: 1, populationBillions: 3, strength: 500 } as never;
    expect(planetHailRefusal(contact, effective)).toContain('\nGovernment: \nPopulation: 3 billion');
  });
});
