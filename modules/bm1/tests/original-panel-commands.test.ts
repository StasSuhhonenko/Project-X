import { describe, expect, it, vi } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import { selectCommodityMarketView } from '@engine/features/trade/cargo-trade-view';
import { selectRouteView } from '@engine/features/travel/route-view';
import { createSaveSnapshot } from '@engine/persistence/save-snapshot';
import { IDLE_PLAYER_CONTROLS as idle } from '@engine/simulation/commands/player-controls';
import { advanceWorld } from '@engine/simulation/features/advance-world';
import { selectFireTargetContext } from '@engine/simulation/features/fire-target';
import { acquireFleetShip } from '@engine/simulation/features/fleet';
import { selectPlayerEntity, selectWorldTarget } from '@engine/simulation/model/world-state';
import { selectFleetView } from '@engine/ui/fleet-view';
import { selectSelectedTargetView } from '@engine/ui/selected-target-view';
import { selectSpatialOverview } from '@engine/ui/spatial-overview-view';
import { autoTarget } from '../features/combat/auto-target';
import { createAutoTargetSession } from '../features/combat/auto-target-session';
import { selectScanReport } from '../features/combat/scan-report-view';
import { createCommunicationController } from '../features/communication/ui/communication-controller';
import { incompleteStationReport } from '../features/construction/ui/construction-controller';
import { selectDiplomaticReport } from '../features/governments/diplomatic-report-view';
import pack from '../public/game/module.json';
import { rules } from '../rules';
import { withPlayerGovernmentName } from '../world/government-names';
import { sourceStageToWorld } from '../world/source-geometry';

const game = createGameModule(pack, rules);
function setup() {
  const store = createAppStore(game);
  store.getState().startGame('earth-officer');
  return store;
}
function scan(store: ReturnType<typeof setup>) {
  return selectScanReport({
    definition: game.definition,
    target: selectSelectedTargetView(store.getState()),
    commodityMarket: selectCommodityMarketView(store.getState(), game),
    spatialOverview: selectSpatialOverview(store.getState(), game.definition),
  });
}

describe('Original scan and diplomatic reports', () => {
  it('scans an actual newly acquired fleet ship without inventing a missing merchant offer or drawing randomness', () => {
    const store = setup();
    const initial = store.getState().world!;
    const funded = {
      ...initial,
      entities: initial.entities.map(entity =>
        entity.kind === 'player-ship'
          ? {
              ...entity,
              inventory: { ...entity.inventory, resources: { ...entity.inventory.resources, latinum: 1000000000 } },
            }
          : entity
      ),
    };
    const offer = selectFleetView({ ...store.getState(), world: funded }, game)!.acquisitionOffers.find(
      row => row.decision?.refusal === null
    )!;
    expect(offer).toBeDefined();
    const purchased = acquireFleetShip(funded, game, offer.intent)!;
    expect(purchased).not.toBeNull();
    const ship = purchased.entities.find(entity => entity.id === `entity-${funded.nextEntitySequence}`)!;
    expect(ship).toMatchObject({ kind: 'npc-ship', governmentId: 16, tradeOffer: null });
    const selected = selectWorldTarget(purchased, ship.id);
    const state = { ...store.getState(), world: selected };
    const report = () =>
      selectScanReport({
        definition: game.definition,
        target: selectSelectedTargetView(state),
        commodityMarket: selectCommodityMarketView(state, game),
        spatialOverview: selectSpatialOverview(state, game.definition),
      });
    const randomState = selected.randomState;
    expect(report()).toContain('Cargo Aboard:  tons of \n');
    expect(report()).toBe(report());
    expect(selected.randomState).toBe(randomState);
  });
  it('keeps every no-target field blank and preserves the final newline', () => {
    expect(scan(setup())).toBe(
      '...Scan complete...\nPrimary weapon: \nSecondary weapon: \nSpecial: \nCargo Aboard:  tons of \nGovernment: \nCombat Rating: \n'
    );
  });
  it('reads generated supply and authored weapons/maximum strength rather than damage or demand', () => {
    const store = setup();
    const npc = store.getState().world!.entities.find(entity => entity.kind === 'npc-ship')!;
    if (npc.kind !== 'npc-ship') throw Error('fixture');
    store.getState().selectTarget(npc.id);
    const definition = game.catalog.getShipDefinition(npc.definitionId)!;
    const report = scan(store);
    expect(report).toContain(`Cargo Aboard: ${npc.tradeOffer!.stockTons} tons of ${npc.tradeOffer!.label}\n`);
    expect(report).toContain(
      `Primary weapon: ${game.catalog.getWeaponDefinition(definition.startingWeaponIds[0]!)?.name ?? ''}\n`
    );
    const target = selectSelectedTargetView(store.getState())!;
    const damaged = selectScanReport({
      definition: game.definition,
      target: { ...target, hull: 1, shields: 0 } as typeof target,
      commodityMarket: selectCommodityMarketView(store.getState(), game),
      spatialOverview: selectSpatialOverview(store.getState(), game.definition),
    });
    expect(damaged).toBe(report);
  });
  it('prints station cargo blanks and only type 85 has a destination', () => {
    const store = setup();
    const station = store.getState().world!.entities.find(entity => entity.kind === 'station')!;
    store.getState().selectTarget(station.id);
    expect(scan(store)).toContain('Cargo Aboard:  tons of \n');
    expect(scan(store)).not.toContain('Destination:');
    const source = game.definition.systems
      .flatMap(system => system.stations.map(station => ({ system, station })))
      .find(row => row.station.structureDefinitionId === 85);
    expect(source).toBeDefined();
    const target = {
      kind: 'station',
      id: 'entity-900',
      stationId: source!.station.id,
      definitionId: 85,
      systemId: source!.system.id,
      relativeX: 0,
      relativeY: 0,
      combat: null,
    } as const;
    const report = selectScanReport({
      definition: game.definition,
      target,
      commodityMarket: null,
      spatialOverview: [],
    });
    expect(report).toContain('Destination: ');
    const hidden = {
      ...game.definition,
      systems: game.definition.systems.map(system =>
        system.id === target.systemId
          ? {
              ...system,
              stations: system.stations.map(station =>
                station.id === target.stationId ? { ...station, destinationSystemId: 52 } : station
              ),
            }
          : system
      ),
    };
    expect(selectScanReport({ definition: hidden, target, commodityMarket: null, spatialOverview: [] })).toMatch(
      /Destination: $/
    );
  });
  it.each([
    [0, 'none'],
    [61, 'none'],
    [62, 'Harmless'],
    [433, 'Above Average'],
    [434, 'Deadly'],
    [1000, 'Deadly'],
  ] as const)('rates authored total %s as %s', (maximumHull, rating) => {
    const target = {
      kind: 'npc-ship',
      id: 'entity-900',
      definitionId: 7,
      systemId: 1,
      relativeX: 0,
      relativeY: 0,
      displayName: null,
      hull: 1,
      shields: 0,
    } as const;
    const definition = {
      ...game.definition,
      content: {
        ...game.definition.content,
        entityDefinitions: game.definition.content.entityDefinitions.map(row =>
          row.id === 7 ? { ...row, maximumHull, maximumShields: 0 } : row
        ),
      },
    };
    expect(selectScanReport({ definition, target, commodityMarket: null, spatialOverview: [] })).toContain(
      `Combat Rating: ${rating}\n`
    );
  });
  it('reflects depleted finite stock without replacing the goods label with a blank', () => {
    const store = setup();
    const npc = store.getState().world!.entities.find(entity => entity.kind === 'npc-ship')!;
    store.getState().selectTarget(npc.id);
    const market = selectCommodityMarketView(store.getState(), game)!;
    const supply = market.rows.find(row => row.key === 'ship-supply')!;
    expect(
      selectScanReport({
        definition: game.definition,
        target: selectSelectedTargetView(store.getState()),
        commodityMarket: {
          ...market,
          rows: market.rows.map(row => (row.key === 'ship-supply' ? { ...row, stockTons: 0 } : row)),
        },
        spatialOverview: [],
      })
    ).toContain(`Cargo Aboard: 0 tons of ${supply.label}\n`);
  });
  it('uses the player government name for fleet actors and offers stay distinct from capacity', () => {
    const definition = withPlayerGovernmentName(game.definition, { governmentName: 'Our Government' });
    const target = {
      kind: 'npc-ship',
      id: 'entity-900',
      definitionId: 7,
      systemId: 1,
      relativeX: 0,
      relativeY: 0,
      displayName: 'Fleet',
      hull: 1,
      shields: 0,
    } as const;
    const report = selectScanReport({
      definition,
      target,
      commodityMarket: null,
      spatialOverview: [{ ...target, governmentId: 16, selected: true }],
    });
    expect(report).toContain('Government: Our Government\n');
    expect(report).toContain('Cargo Aboard:  tons of \n');
  });
  it('retains the independent incomplete-site report and accepts an empty local report only', () => {
    const controller = createCommunicationController(null);
    controller.showScan(incompleteStationReport('Starbase', 3));
    expect(controller.getSnapshot().report?.message).toContain('construction will be complete in 3 days.');
    controller.showScan('');
    expect(controller.getSnapshot().report?.message).toBe('');
    expect(() => controller.showScan(null as unknown as string)).toThrow();
    controller.close();
    expect(controller.getSnapshot().report).toBeNull();
  });
  it('floors averages, orders government lines and ignores systems above fifty and absent governments', () => {
    const store = setup();
    const route = selectRouteView(store.getState(), game)!;
    const row = route.governments![0]!;
    const governments = [
      { ...row, systemId: 1, governmentId: 2, standing: -0.01 },
      { ...row, systemId: 2, governmentId: 1, standing: 74 },
      { ...row, systemId: 3, governmentId: 1, standing: 76 },
      { ...row, systemId: 4, governmentId: 3, standing: 74.99 },
      { ...row, systemId: 51, governmentId: 3, standing: 10000 },
    ];
    expect(selectDiplomaticReport({ definition: game.definition, route: { ...route, governments } })).toBe(
      `${game.definition.governments.find(row => row.id === 1)!.name}: Allied Treaty\n${game.definition.governments.find(row => row.id === 2)!.name}: War Declared\n`
    );
    expect(selectDiplomaticReport({ definition: game.definition, route: { ...route, governments: [] } })).toBe('');
  });
});

describe('Source targeting arithmetic and session preference', () => {
  const playerPosition = { x: 0, y: 0 };
  const context = (points: readonly [number, number, number][]) => ({
    playerPosition,
    cameraZoom: 1,
    candidates: points.map(([x, y, governmentId], index) => ({
      id: `entity-${index + 1}`,
      position: sourceStageToWorld({ x, y }, playerPosition, 1),
      governmentId,
    })),
  });
  it('retains the asymmetric comparison, so a farther later candidate can win', () => {
    expect(
      autoTarget(
        context([
          [308, 195, 1],
          [350, 195, 1],
        ]),
        false
      )
    ).toBe('entity-2');
  });
  it('uses strict comparison, skips x zero and bootstraps the first valid candidate', () => {
    expect(
      autoTarget(
        context([
          [0, 195, 1],
          [1000, 195, 1],
        ]),
        false
      )
    ).toBe('entity-2');
    expect(
      autoTarget(
        context([
          [308, 195, 1],
          [411, 195, 1],
        ]),
        false
      )
    ).toBe('entity-1');
    expect(autoTarget(context([]), false)).toBeNull();
  });
  it('excludes government sixteen for both manual and firing scans only while enabled', () => {
    expect(autoTarget(context([[308, 195, 16]]), false)).toBe('entity-1');
    expect(autoTarget(context([[308, 195, 16]]), true)).toBeNull();
  });
  it('preserves preference within a session and resets on restore or fresh vessel revisions', () => {
    const session = createAutoTargetSession();
    session.observe(1, 0);
    expect(session.toggle()).toBe('Auto Target On...');
    session.observe(1, 0);
    expect(session.isEnabled()).toBe(true);
    expect(session.toggle()).toBe('Auto Target Off...');
    session.toggle();
    session.observe(1, 1);
    expect(session.isEnabled()).toBe(false);
    session.toggle();
    // Recreating the host lifecycle in the same session starts its local
    // revision at zero; that alone does not initialize a different vessel.
    session.observe(1, 0);
    expect(session.isEnabled()).toBe(true);
    session.observe(2, 1);
    expect(session.isEnabled()).toBe(false);
  });
  it('selects independently before all three ready firing channels and never saves the flag', () => {
    const content = structuredClone(pack);
    content.content.entityDefinitions.find(row => row.id === 6)!.startingWeaponIds = [1, 1, 1];
    let targetId = '';
    const choose = vi.fn(
      (context: Parameters<NonNullable<typeof rules.selectFireTarget>>[0]) =>
        context.candidates.find(row => row.id === targetId)!.id
    );
    const selected = createGameModule(content, { ...rules, selectFireTarget: choose, decideNpcCombat: undefined });
    const store = createAppStore(selected);
    store.getState().startGame('earth-officer');
    const initial = store.getState().world!;
    const player = selectPlayerEntity(initial);
    targetId = initial.entities.find(entity => entity.kind === 'npc-ship' && entity.governmentId !== 16)!.id;
    const additional = player.equipment!.additionalArmaments;
    const world = {
      ...initial,
      entities: initial.entities.map(entity =>
        entity.id === player.id
          ? {
              ...player,
              armament: { ...player.armament, cooldownRemainingFrames: 0 },
              equipment: {
                ...player.equipment!,
                additionalArmaments: [
                  { ...additional[0], cooldownRemainingFrames: 0 },
                  { ...additional[1], cooldownRemainingFrames: 0 },
                ] as const,
              },
            }
          : entity.id === targetId
            ? {
                ...entity,
                location: {
                  ...entity.location,
                  position: { x: player.location.position.x + 10, y: player.location.position.y },
                },
              }
            : entity
      ),
    };
    const next = advanceWorld({
      world,
      controls: { ...idle, firePrimary: true, fireSecondary: true, fireTertiary: true, assistedTargeting: true },
      zoomLevels: selected.definition.gameplayZoomLevels,
      definitions: selected.catalog,
      rules: selected.rules,
      systems: selected.definition.systems,
      lifecycle: selected.definition.lifecycle,
      combatGeometry: selected.definition.combatGeometry,
      progression: selected.definition.progression,
    });
    expect(choose).toHaveBeenCalledTimes(3);
    expect(next.selectedTargetEntityId).toBe(targetId);
    const fired = selectPlayerEntity(next);
    [fired.armament, ...fired.equipment!.additionalArmaments].forEach(armament => {
      expect(armament.shotSequence).toBe(1);
      expect(armament.lastAcceptedShot?.targetEntityId).toBe(targetId);
    });
    expect(JSON.stringify(createSaveSnapshot(next, 'earth-officer', selected))).not.toContain('assistedTargeting');
    expect(
      selectFireTargetContext(next, selected.definition.systems).candidates.some(
        row => row.id === next.selectedTargetEntityId
      )
    ).toBe(true);
  });
});
