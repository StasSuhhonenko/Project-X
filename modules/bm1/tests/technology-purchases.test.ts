import { describe, expect, it, vi } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import { createPixiSceneDefinition } from '@engine/rendering/pixi/configuration';
import type { GameRules } from '@engine/simulation/contracts/game-rules';
import { assessEquipment } from '@engine/simulation/features/equipment';
import { selectPlayerEntity } from '@engine/simulation/model/world-state';
import type { PlanetContactView } from '@engine/ui/contact-view';
import { selectEquipmentView } from '@engine/ui/equipment-view';
import type { PlayerSpatialView } from '@engine/ui/player-spatial-view';
import { canAccessHail, requestContactHail } from '../features/contact/ui/hail-access';
import { hasAsteroidPass, hasPlanetPass, resolveEquipmentPurchase } from '../features/equipment/purchase-rules';
import pack from '../public/game/module.json';
import spatial from '../public/game/spatial.json';
import { rules } from '../rules';

function setup(id: number, overrides: Partial<GameRules> = {}) {
  const content = structuredClone(pack);
  const station = content.systems.find(s => s.id === 12)!.stations[0]!;
  station.equipmentOffers = [id, null, null, null, null, null];
  station.shipOffers = [null, null, null, null, null, null];
  station.planOffers = [null, null, null, null, null, null];
  station.commodityMarketSlots = [];
  content.starts.find(s => s.id === 'vulcan-explorer')!.player.resources.latinum = 2000000;
  const game = createGameModule(content, { ...rules, ...overrides });
  const store = createAppStore(game);
  store.getState().startGame('vulcan-explorer');
  store
    .getState()
    .selectTarget(store.getState().world!.entities.find(e => e.kind === 'station' && e.stationId === station.id)!.id);
  const player = () => selectPlayerEntity(store.getState().world!);
  const view = () => selectEquipmentView(store.getState(), game)!;
  const buy = () => store.getState().equipmentCommand(view().offers[0]!.intent!);
  const patch = (fn: (snapshot: any) => void) => {
    const save = structuredClone(store.getState().captureSaveSnapshot());
    fn(save);
    store.getState().restoreSaveSnapshot(save);
  };
  return { game, store, player, view, buy, patch };
}
const retained = [31, 32, 33, 34, 35, 36, 37];
/** The Vulcan start already holds its flag in slot 1, so a purchase takes slot 2. */
const vulcanFlag = 50;

describe('holodiscs, passes and training', () => {
  it.each(retained)('buys item %i once, retains it and refuses repeats without effects', id => {
    const { store, player, view, buy } = setup(id);
    const before = store.getState().world!;
    const balance = player().inventory.resources.latinum!;
    const debit = view().offers[0]!.price!;
    buy();
    expect(player().inventory.resources.latinum).toBe(Math.floor(balance - debit));
    expect(player().equipment!.technologyWeaponIds).toEqual([vulcanFlag, id]);
    expect(player().equipment!.ownedWeaponIds).not.toContain(id);
    expect(view().offers[0]!.refusal).toBe('duplicate');
    const after = store.getState().world!;
    expect(after.randomState).toBe(before.randomState);
    expect(after.progression!.randomState).toBe(before.progression!.randomState);
    const save = structuredClone(store.getState().captureSaveSnapshot());
    store.getState().restoreSaveSnapshot(save);
    expect(player().equipment!.technologyWeaponIds).toEqual([vulcanFlag, id]);
    expect(store.getState().world!.progression).toEqual(after.progression);
  });
  it.each([
    [32, 'negotiation', 50],
    [40, 'away-team', 10],
    [41, 'engineering', 10],
    [42, 'navigation', 10],
    [43, 'tactical', 20],
  ] as const)('awards item %i through progression', (id, skill, gain) => {
    const { store, buy } = setup(id);
    const before = store.getState().world!.progression!.experience[skill]!;
    buy();
    expect(store.getState().world!.progression!.experience[skill]).toBe(before + gain);
  });
  it.each([40, 41, 42, 43])('training %i repeats with both inventories full', id => {
    const { store, player, buy, patch, view } = setup(id);
    patch(save => {
      const p = save.world.entities.find((e: any) => e.kind === 'player-ship');
      p.equipment.technologyWeaponIds = [20, 21, ...retained];
      p.equipment.ownedWeaponIds = Array(9).fill(p.equipment.ownedWeaponIds[0]);
    });
    const technologies = player().equipment!.technologyWeaponIds;
    buy();
    buy();
    expect(player().equipment!.technologyWeaponIds).toEqual(technologies);
    expect(view().offers[0]!.refusal).toBeNull();
    expect(
      store.getState().world!.progression!.experience[
        id === 40 ? 'away-team' : id === 41 ? 'engineering' : id === 42 ? 'navigation' : 'tactical'
      ]
    ).toBe(id === 43 ? 40 : 20);
  });
  it('refuses full technology atomically, fills the first hole, and invalidates stale commands', () => {
    const { store, player, patch, view, buy } = setup(37);
    patch(save => {
      save.world.entities.find((e: any) => e.kind === 'player-ship').equipment.technologyWeaponIds = [
        20, 21, 31, 32, 33, 34, 35, 36, 46,
      ];
    });
    expect(view().offers[0]!.refusal).toBe('inventory-full');
    patch(save => {
      save.world.entities.find((e: any) => e.kind === 'player-ship').equipment.technologyWeaponIds[1] = null;
    });
    const command = view().offers[0]!.intent!;
    buy();
    expect(player().equipment!.technologyWeaponIds[1]).toBe(37);
    const after = store.getState().world;
    store.getState().equipmentCommand(command);
    expect(store.getState().world).toBe(after);
  });
  it('checks size then funds then duplicates before capacity', () => {
    const { store, game, patch, view } = setup(37);
    patch(save => {
      const p = save.world.entities.find((e: any) => e.kind === 'player-ship');
      p.equipment.technologyWeaponIds = [20, 21, ...retained];
      p.inventory.resources.latinum = 0;
    });
    expect(view().offers[0]!.refusal).toBe('funds');
    const modified = {
      ...game,
      catalog: {
        ...game.catalog,
        getWeaponDefinition: (id: number) => ({ ...game.catalog.getWeaponDefinition(id)!, minimumSizeClass: 999 }),
      },
    };
    expect(assessEquipment(store.getState().world!, modified, 37, 'purchase').refusal).toBe('ship-too-small');
    patch(save => {
      save.world.entities.find((e: any) => e.kind === 'player-ship').inventory.resources.latinum = 2000000;
    });
    expect(view().offers[0]!.refusal).toBe('duplicate');
  });
  it.each([
    [31, 1],
    [34, 2],
    [35, 12],
  ])('item %i uses current government and absolute prestige, including Dyson', (id, governmentId) => {
    const { store, buy, patch } = setup(id);
    patch(save => {
      save.world.governments = [
        { systemId: 1, governmentId },
        { systemId: 51, governmentId },
      ].filter(row => row.governmentId !== pack.systems.find(s => s.id === row.systemId)!.governmentId);
      save.world.lifecycle.systemStanding.forEach((row: any) => {
        row.value = 150;
      });
    });
    buy();
    const standing = store.getState().world!.lifecycle.systemStanding;
    expect(standing.find(s => s.systemId === 1)!.value).toBe(100);
    expect(standing.find(s => s.systemId === 51)!.value).toBe(100);
    expect(standing.find(s => s.systemId === 12)!.value).toBe(150);
  });
  it('skips undeclared scopes and systems outside the source range', () => {
    const rows = [1, 51, 52, 55, 56].map(systemId => ({
      systemId,
      governmentId: 1,
      opposingGovernmentId: null,
      classificationId: null,
      standing: 0,
    }));
    expect(
      resolveEquipmentPurchase({
        weaponDefinitionId: 31,
        systems: rows,
        standingSystemIds: [1, 51, 55, 56],
      })!.standing.map(s => s.systemId)
    ).toEqual([1, 51, 55]);
  });
  it('keeps the weapon facility effect-free and derives saved passes', () => {
    const { store, buy } = setup(36);
    const before = store.getState().world!;
    buy();
    expect(store.getState().world!.progression).toBe(before.progression);
    expect(store.getState().world!.lifecycle.systemStanding).toEqual(before.lifecycle.systemStanding);
    expect(hasAsteroidPass([null, 33])).toBe(true);
    expect(hasPlanetPass([37])).toBe(true);
    expect(hasPlanetPass([36])).toBe(false);
  });
  it('refuses malformed effects without publishing payment or ownership', () => {
    const { store, buy } = setup(37, {
      resolveEquipmentPurchase: () => ({
        kind: 'technology',
        standing: [{ systemId: 999, value: 100 }],
        progression: { experience: {}, tallies: {} },
      }),
    });
    const before = store.getState().world;
    expect(buy).toThrow();
    expect(store.getState().world).toBe(before);
  });
});

describe('pass access and save boundaries', () => {
  const planet: PlanetContactView = {
    kind: 'planet',
    id: 'entity-2',
    systemId: 1,
    relativeX: 0,
    relativeY: 0,
    strength: 100,
    populationBillions: 7,
  };
  const player: PlayerSpatialView = {
    x: 298.6,
    y: 195.5,
    width: 20,
    height: 20,
    boundsWidth: 20,
    boundsHeight: 20,
    headingDegrees: 0,
    zoom: 1,
  };
  it.each([0, -100])('planet pass bypasses standing %i while geometry still applies', value => {
    const scene = createPixiSceneDefinition(createGameModule(pack, rules).definition, spatial);
    const open = vi.fn(),
      refuse = vi.fn();
    expect(canAccessHail(planet, { systemId: 1, value }, [])).toBe(false);
    requestContactHail(planet, { systemId: 1, value }, player, scene, open, refuse, [37]);
    expect(open).toHaveBeenCalledOnce();
    requestContactHail({ ...planet, relativeX: 100000 }, { systemId: 1, value }, player, scene, open, refuse, [37]);
    expect(open).toHaveBeenCalledOnce();
    expect(refuse).not.toHaveBeenCalled();
  });
  it('rejects a service forged into saved weapon ownership', () => {
    const { store, patch } = setup(40);
    const before = store.getState().world;
    expect(() =>
      patch(save => {
        save.world.entities.find((e: any) => e.kind === 'player-ship').equipment.ownedWeaponIds[8] = 40;
      })
    ).toThrow();
    expect(store.getState().world).toBe(before);
  });
  it.each([-100, 100])('keeps the original market arithmetic at adjustment %i', marketAdjustment => {
    const { game, store } = setup(37, { validateEquipmentMarket: () => true });
    const player = selectPlayerEntity(store.getState().world!);
    const world = {
      ...store.getState().world!,
      entities: store
        .getState()
        .world!.entities.map(e =>
          e.id === player.id ? { ...player, equipment: { ...player.equipment!, marketAdjustment } } : e
        ),
    };
    const price = assessEquipment(world, game, 37, 'purchase').price!;
    expect(price.amount).toBe(10000 - marketAdjustment / 2);
    expect(price.minimumBalance).toBe(10000 + marketAdjustment / 2);
  });
});
