import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import {
  assignSystemGovernments,
  selectSystemClassification,
  selectSystemGovernments,
} from '@engine/features/governments/governments';
import { enterGovernmentSystem } from '@engine/features/governments/governments-entry';
import { selectPopulation } from '@engine/features/production/production';
import { selectRouteView } from '@engine/features/travel/route-view';
import { createSaveSnapshot, parseSaveSnapshot } from '@engine/persistence/save-snapshot';
import { startConstruction } from '@engine/simulation/features/construction';
import { assessEquipment } from '@engine/simulation/features/equipment';
import { quoteFleetAcquisition } from '@engine/simulation/features/fleet';
import { transport } from '@engine/simulation/features/transport';
import { parseWorldState, selectPlayerEntity, type WorldState } from '@engine/simulation/model/world-state';
import { selectConstructionView } from '@engine/ui/construction-view';
import pack from '../public/game/module.json';
import { rules } from '../rules';
import { MapArtwork } from '../features/travel/ui/map/map-artwork';
import { mapAssets, mapContent } from '../features/travel/ui/map/map-content';
import { createMapController } from '../features/travel/ui/map/map-controller';
import { createMapReadModel } from '../features/travel/ui/map/map-read-model';
import { governments } from '../features/governments/government-rules';

const game = createGameModule(pack, rules);
function setup(population = 0, strength = 0, experience = 100, overlap = true) {
  const store = createAppStore(game);
  store.getState().startGame('earth-officer');
  const initial = store.getState().world!;
  const player = selectPlayerEntity(initial);
  const planet = initial.entities.find(row => row.kind === 'planet')!;
  const world = parseWorldState({
    ...initial,
    selectedTargetEntityId: null,
    production: { ...initial.production!, population: [{ systemId: 1, populationBillions: population }] },
    lifecycle: {
      ...initial.lifecycle,
      systemStrength: initial.lifecycle.systemStrength.map(row =>
        row.systemId === 1 ? { ...row, value: strength } : row
      ),
    },
    progression: {
      ...initial.progression!,
      experience: { ...initial.progression!.experience, 'away-team': experience },
    },
    entities: initial.entities.map(row =>
      row.id !== player.id
        ? row
        : {
            ...player,
            location: {
              ...player.location,
              position: overlap
                ? planet.location.position
                : { x: planet.location.position.x + 100000, y: planet.location.position.y + 100000 },
            },
            equipment: { ...player.equipment!, technologyWeaponIds: [] },
          }
    ),
  });
  return { world, store };
}
const notice = (world: WorldState) => selectPlayerEntity(world).feedback.notice?.message;
function delivery(world: WorldState) {
  const player = selectPlayerEntity(world);
  return parseWorldState({
    ...world,
    entities: world.entities.map(row =>
      row.id !== player.id
        ? row
        : {
            ...player,
            inventory: {
              ...player.inventory,
              cargo: [
                {
                  slot: 0,
                  goodsId: game.definition.commerce!.goods[0]!.id,
                  tons: 1,
                  contract: { destinationSystemId: 1, payout: 12 },
                },
              ],
            },
          }
    ),
  });
}
describe('BM1 entry colour memory', () => {
  it.each([
    [16, -1, 0, 0, 3],
    [1, -1, 1, 1, 1],
    [1, 100, 1, 1, 2],
    [1, 0, 1, 1, 4],
    [1, null, 1, 1, 4],
    [1, -1, 0, 0, 6],
    [1, 100, -1, -1, 6],
    [16, 100, 0, 0, 3],
  ])('classifies %j %j %j %j as %j', (governmentId, standing, populationBillions, strength, expected) => {
    expect(
      governments.classifyEntry({
        systemId: 1,
        governmentId,
        opposingGovernmentId: 3,
        standing,
        populationBillions: populationBillions!,
        strength: strength!,
      })
    ).toBe(expected);
  });
  it.each([29, 32, 33, 34])('preserves the comparison-only barren quirk for %s', systemId => {
    expect(
      governments.classifyEntry({
        systemId,
        governmentId: 1,
        opposingGovernmentId: null,
        standing: 100,
        populationBillions: 0,
        strength: 0,
      })
    ).toBe(6);
  });
  it('keeps stale colours across standing writes and save restore, then refreshes on entry', () => {
    const { world } = setup(2, 2);
    const entered = enterGovernmentSystem(world, game);
    const changed = parseWorldState({
      ...entered,
      lifecycle: {
        ...entered.lifecycle,
        systemStanding: entered.lifecycle.systemStanding.map(row => (row.systemId === 1 ? { ...row, value: -1 } : row)),
      },
    });
    expect(selectSystemClassification(changed, 1)).toBe(selectSystemClassification(entered, 1));
    const restored = parseSaveSnapshot(
      JSON.parse(JSON.stringify(createSaveSnapshot(changed, 'earth-officer', game))),
      game
    ).world;
    expect(selectSystemClassification(restored, 1)).toBe(selectSystemClassification(entered, 1));
    expect(selectSystemClassification(enterGovernmentSystem(restored, game), 1)).toBe(1);
  });
});
describe('BM1 Transport colonisation', () => {
  it.each([
    [0, 0, false],
    [0, 1, true],
    [-1, 1, true],
    [1, 0, true],
    [1, -1, true],
  ])('refuses population %s strength %s overlap %s without notice', (population, strength, overlap) => {
    const { world } = setup(population as number, strength as number, 100, overlap as boolean);
    const local = { ...game, rules: { ...game.rules, missions: undefined } };
    expect(transport(world, local)).toBe(world);
  });
  it.each([
    [0, 0],
    [0, -1],
    [-1, 0],
    [-1, -1],
  ])('claims population %s strength %s at threshold', (population, strength) => {
    const { world } = setup(population, strength);
    const next = transport(world, game);
    expect(selectSystemGovernments(next, game.definition.systems[0]!)).toEqual({
      governmentId: 16,
      opposingGovernmentId: game.definition.systems[0]!.opposingGovernmentId,
    });
    expect(selectSystemClassification(next, 1)).toBe(3);
    expect(selectPopulation(next, game.definition.systems[0]!)).toBe(3);
    expect(next.lifecycle.systemStrength.find(row => row.systemId === 1)?.value).toBe(500);
    expect(next.lifecycle.systemStanding.find(row => row.systemId === 1)?.value).toBe(100);
    expect(next.progression!.tallies.pioneer).toBe(world.progression!.tallies.pioneer! + 20);
    expect(next.progression!.experience).toEqual(world.progression!.experience);
    expect(next.randomState).toBe(world.randomState);
    expect(notice(next)).toContain('congradulations');
    expect(transport(next, game).governments).toEqual(next.governments);
    expect(transport(next, game).progression!.tallies.pioneer).toBe(next.progression!.tallies.pioneer);
  });
  it('leaves the team and owners intact at 99.5 and checks colour five first', () => {
    const { world } = setup(0, 0, 99.5);
    const failed = transport(world, game);
    expect(notice(failed)).toContain('lack of away team experience');
    expect(failed.progression).toEqual(world.progression);
    expect(failed.production).toEqual(world.production);
    const barren = transport(assignSystemGovernments(world, game, [{ systemId: 1, classificationId: 5 }]), game);
    expect(notice(barren)).toContain('lack of atmosphere');
    expect(barren.progression).toEqual(world.progression);
  });
  it.each([-1, 0])('pays delivery at population %s, suppressing only orbital colonisation', population => {
    const { world } = setup(population);
    const loaded = delivery(world);
    const next = transport(loaded, game);
    expect(selectPlayerEntity(next).inventory.resources.latinum).toBe(
      selectPlayerEntity(loaded).inventory.resources.latinum! + 12
    );
    expect(selectPlayerEntity(next).inventory.cargo).toEqual([]);
    expect(selectSystemGovernments(next, game.definition.systems[0]!).governmentId).toBe(population < 0 ? 1 : 16);
    expect(notice(next)).toContain(population < 0 ? 'orbit' : 'congradulations');
  });
  it('works without mission state or policy and shares exactly one reach decision', () => {
    const { world } = setup();
    const reach = vi.fn(rules.transport!.canReachSurface);
    const local = { ...game, rules: { ...rules, missions: undefined, transport: { canReachSurface: reach } } };
    const next = transport(parseWorldState({ ...world, missions: null }), local);
    expect(selectSystemClassification(next, 1)).toBe(3);
    expect(reach).toHaveBeenCalledTimes(1);
  });
  it('rolls back delivery and claim if a later effect is malformed', () => {
    const { world } = setup();
    const loaded = delivery(world);
    const before = JSON.stringify(loaded);
    const local = {
      ...game,
      rules: {
        ...rules,
        governments: {
          ...governments,
          colonise: () => ({
            outcome: 'claimed' as const,
            notice: 'bad',
            randomState: world.randomState,
            effects: [
              { kind: 'setPopulation' as const, value: 3 },
              { kind: 'setStanding' as const, value: Infinity },
            ],
          }),
        },
      },
    };
    expect(() => transport(loaded, local)).toThrow();
    expect(JSON.stringify(loaded)).toBe(before);
  });
  it('rolls back a valid claim when later boarding fails; later boarding text wins otherwise', () => {
    const { world } = setup();
    const target = world.entities.find(row => row.kind === 'npc-ship')!;
    const selected = parseWorldState({ ...world, selectedTargetEntityId: target.id });
    const before = JSON.stringify(selected);
    const local = {
      ...game,
      rules: {
        ...rules,
        boarding: {
          ...rules.boarding!,
          assessBoarding: () => ({ eligible: true, inBeamRange: true }),
          resolveBoarding: () => {
            throw Error('later failure');
          },
        },
      },
    };
    expect(() => transport(selected, local)).toThrow('later failure');
    expect(JSON.stringify(selected)).toBe(before);
    const beamOnly = {
      ...game,
      rules: {
        ...rules,
        boarding: { ...rules.boarding!, assessBoarding: () => ({ eligible: false, inBeamRange: true }) },
      },
    };
    const next = transport(selected, beamOnly);
    expect(selectSystemClassification(next, 1)).toBe(3);
    expect(notice(next)).toBe(rules.boarding!.beamOverMessage);
  });
  it('updates current equipment, construction and fleet facts after a claim', () => {
    const { world, store } = setup();
    const next = transport(world, game);
    const station = next.entities.find(row => row.kind === 'station' && row.stationId === 'earth-7')!;
    const selected = parseWorldState({ ...next, selectedTargetEntityId: station.id });
    expect(assessEquipment(selected, game, 1, 'purchase').refusal).toBe('unavailable');
    expect(selectConstructionView({ ...store.getState(), world: next }, game)?.governmentId).toBe(16);
    const player = selectPlayerEntity(next);
    const planned = parseWorldState({
      ...next,
      construction: { ...next.construction!, plans: [70, ...next.construction!.plans.slice(1)] },
      entities: next.entities.map(row =>
        row.id !== player.id
          ? row
          : {
              ...player,
              inventory: { ...player.inventory, resources: { ...player.inventory.resources, deuranium: 100000 } },
            }
      ),
    });
    const built = startConstruction(planned, game, store.getState().sessionRevision, {
      sessionRevision: store.getState().sessionRevision,
      revision: planned.construction!.revision,
      structureDefinitionId: 70,
      planIndex: 0,
      name: 'Colony defence',
      destinationSystemId: null,
    });
    expect(notice(built)).toBe('Construction of your station has begun.');
    const acquisition = vi.fn(rules.fleet!.evaluateAcquisition);
    quoteFleetAcquisition(
      next,
      { ...game, rules: { ...rules, fleet: { ...rules.fleet!, evaluateAcquisition: acquisition } } },
      7
    );
    expect(acquisition.mock.calls.at(-1)?.[0].empire.find(row => row.systemId === 1)?.governmentId).toBe(16);
  });
});
describe('map observations', () => {
  it.each([1, 2, 3, 4, 5, 6, 7])('projects classification %s without recomputing it', classificationId => {
    const { world, store } = setup();
    const observed = assignSystemGovernments(world, game, [{ systemId: 1, classificationId }]);
    const route = selectRouteView({ ...store.getState(), world: observed }, game)!;
    const model = createMapReadModel(route, 1, 'current', 0, game.definition.governments);
    expect(model.markers.find(row => row.systemId === 1)?.classificationId).toBe(classificationId);
    expect(model.markers).toHaveLength(50);
    expect(model.markers.find(row => row.systemId === 2)?.classificationId).toBe(7);
  });
  it.each([
    [3, 0, 'currently own'],
    [4, 100, 'Allied Treaty'],
    [4, 0, 'Declaration of War'],
    [4, 1, 'neutral party'],
  ])('uses owned/treaty/war/neutral hover wording', (classificationId, standing, text) => {
    const { world, store } = setup();
    const observed = assignSystemGovernments(world, game, [
      { systemId: 1, classificationId: classificationId as number },
    ]);
    const changed = parseWorldState({
      ...observed,
      lifecycle: {
        ...observed.lifecycle,
        systemStanding: observed.lifecycle.systemStanding.map(row =>
          row.systemId === 1 ? { ...row, value: standing } : row
        ),
      },
    });
    const route = selectRouteView({ ...store.getState(), world: changed }, game)!;
    expect(createMapReadModel(route, 1, 'current', 0, game.definition.governments).text).toContain(text);
  });
});

it('paints all markers at their authored registrations, below the current indicator and labels', () => {
  const { world, store } = setup();
  const route = selectRouteView(
    { ...store.getState(), world: assignSystemGovernments(world, game, [{ systemId: 1, classificationId: 3 }]) },
    game
  )!;
  const controller = createMapController();
  const markup = renderToStaticMarkup(
    createElement(MapArtwork, {
      route,
      controller,
      view: controller.getSnapshot(),
      phase: 'ready',
      model: createMapReadModel(route, null, 'current'),
      closeRef: { current: null },
      onDepartTo: () => {},
    })
  );
  expect(markup.match(/data-map-classification=/g)).toHaveLength(50);
  const earth = mapContent.markers.find(row => row.systemId === 1)!;
  const frame = mapContent.markerFrames.find(row => row.code === 3)!;
  expect(markup).toContain(
    `x="${earth.x + frame.offsetX}" y="${earth.y + frame.offsetY}" width="${frame.width}" height="${frame.height}" data-map-classification="3" data-map-system="1"`
  );
  expect(markup.indexOf('data-map-classification')).toBeLessThan(markup.indexOf('data-map-current-indicator'));
  mapContent.markerFrames.forEach(row => expect(mapAssets).toContain(row.file));
});

it('passes held flags in position order without empty positions and leaves them intact', () => {
  const { world } = setup();
  const player = selectPlayerEntity(world);
  const held = parseWorldState({
    ...world,
    entities: world.entities.map(row =>
      row.id !== player.id
        ? row
        : { ...player, equipment: { ...player.equipment!, technologyWeaponIds: [null, 46, null, 47] } }
    ),
  });
  const colonise = vi.fn<NonNullable<typeof governments.colonise>>(() => null);
  const local = { ...game, rules: { ...rules, governments: { ...governments, colonise } } };
  expect(transport(held, local)).toBe(held);
  expect(colonise.mock.calls[0]?.[0].technologyWeaponIds).toEqual([46, 47]);
  expect(selectPlayerEntity(held).equipment!.technologyWeaponIds).toEqual([null, 46, null, 47]);
});
it('round-trips the completed claim without recomputation or a repeated Pioneer award', () => {
  const { world } = setup();
  const next = transport(world, game);
  const restored = parseSaveSnapshot(
    JSON.parse(JSON.stringify(createSaveSnapshot(next, 'earth-officer', game))),
    game
  ).world;
  expect(restored).toEqual({ ...next, actorDeathEvents: [] });
  expect(transport(restored, game).progression!.tallies.pioneer).toBe(next.progression!.tallies.pioneer);
  expect(selectSystemClassification(restored, 1)).toBe(3);
});
