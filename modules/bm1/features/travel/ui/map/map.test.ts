import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import { selectRouteView } from '@engine/features/travel/route-view';
import { readLocalJson } from '../../../../../../tests/fixtures/local-evidence';
import demo from '../../../../../demo/public/game/module.json';
import { rules as demoRules } from '../../../../../demo/rules';
import data from '../../../../public/game/module.json';
import { rules } from '../../../../rules';
import { hasRecoveryEvidence } from '../../../../tests/recovery-evidence';
import { getTravelRestriction } from '../../travel-restrictions';
import { mapContent, MapContentSchema } from './map-content';
import { createMapController } from './map-controller';
import raw from './map-data.json';
import { createMapReadModel, isSourceMapFuelRefusal } from './map-read-model';

const provenance = readLocalJson('modules/bm1/recovery/ui/map-provenance.json');

const gameModule = createGameModule(data, rules);
const create = () => {
  const store = createAppStore(gameModule);
  store.getState().startGame('earth-officer');
  return store;
};

describe('bounded original map presentation', () => {
  it('renders the actual nebula-entry refusal without replacing it with a fuel message', () => {
    const store = createAppStore(gameModule);
    store.getState().startGame('borg');
    store.getState().selectDestination({ destinationSystemId: 12 });
    const arrival = store.getState().travelToSelectedDestination()!;
    store.getState().finishTravel(arrival);
    store.getState().selectDestination({ destinationSystemId: 34 });
    const route = selectRouteView(store.getState(), gameModule)!;
    expect(route.departureStatus).toBe('rule-refused');
    expect(isSourceMapFuelRefusal('departure', route.departureStatus, route.destinationSystemId)).toBe(false);
    const controller = createMapController();
    controller.travelRestrictionRefusal();
    expect(createMapReadModel(route, null, controller.getSnapshot().message).text).toBe(
      getTravelRestriction(34)!.message
    );
    controller.hover(34);
    expect(controller.getSnapshot().message).toBe('current');
    controller.travelRestrictionRefusal();
    expect(
      createMapReadModel(route, 34, controller.getSnapshot().message, 0, gameModule.definition.governments).text
    ).toContain('100+ experience needed.');
    expect(isSourceMapFuelRefusal('assets', route.departureStatus, route.destinationSystemId)).toBe(false);
  });
  it('maps only host departure fuel categories to the source refusal writer', () => {
    expect(isSourceMapFuelRefusal('departure', 'rule-refused')).toBe(true);
    expect(isSourceMapFuelRefusal('departure', 'insufficient-fuel')).toBe(true);
    expect(isSourceMapFuelRefusal('assets', 'rule-refused')).toBe(false);
    expect(isSourceMapFuelRefusal('view', 'insufficient-fuel')).toBe(false);
    expect(isSourceMapFuelRefusal('departure', 'repairing')).toBe(false);
    expect(isSourceMapFuelRefusal(null, 'ready')).toBe(false);
  });
  it('renders supported names and host hover quotes without publishing selection', () => {
    const store = create();
    const before = store.getState().world;
    const route = selectRouteView(store.getState(), gameModule)!;
    const hover = createMapReadModel(route, 12, 'current');
    expect(hover.text).toBe(
      'It will take you 31.9 days to reach this destination. You have not visited this system, no data is on file.'
    );
    expect(hover.texts.planet1).toBe('Earth');
    expect(hover.texts.planet12).toBe('Vulcan');
    expect(hover.texts.planet37).toBe('Worf');
    // Bajora has been a spatial system since C16, so its marker is named.
    expect(hover.texts.planet47).toBe('Bajora');
    expect(createMapReadModel(route, null, 'current').text).toBe('You are currently in the Earth system.');
    expect(createMapReadModel(route, 1, 'current', 0, gameModule.definition.governments).text).toContain(
      'You are currently in this system. Government:'
    );
    expect(store.getState().world).toBe(before);
  });

  it('preserves ordered refusal/navigation/hover writers and source indicator branch order', () => {
    const controller = createMapController();
    const route = selectRouteView(create().getState(), gameModule)!;
    controller.open();
    controller.fuelRefusal();
    expect(createMapReadModel(route, null, controller.getSnapshot().message).text).toBe(
      'You have insufficient antimatter resources to travel to this system...'
    );
    controller.currentError();
    expect(createMapReadModel(route, null, controller.getSnapshot().message).text).toMatch(/^NAVIGATIONAL ERROR/);
    controller.hover(12);
    expect(controller.getSnapshot().message).toBe('current');
    controller.fuelRefusal();
    expect(controller.getSnapshot().message).toBe('fuel-refusal');
    Array.from({ length: 6 }).forEach(() => controller.advance());
    expect(controller.getSnapshot()).toMatchObject({ scale: 100, rotation: 120, alpha: 50, fade: false });
    Array.from({ length: 6 }).forEach(() => controller.advance());
    expect(controller.getSnapshot()).toMatchObject({ alpha: 110, fade: true });
    expect(Object.isFrozen(controller.getSnapshot())).toBe(true);
    const before = controller.getSnapshot();
    expect(() => controller.hover(999)).toThrow();
    expect(controller.getSnapshot()).toBe(before);
    controller.close();
    expect(controller.getSnapshot()).toMatchObject({ open: false, scale: 0, hover: null });
    expect(createMapController().getSnapshot().open).toBe(false);
  });

  it('rejects unsupported glyphs and malformed source ownership before rendering', () => {
    const route = selectRouteView(create().getState(), gameModule)!;
    expect(() => createMapReadModel({ ...route, currentSystemName: 'Unsupported 🛰' }, null, 'current')).toThrow(
      /glyph unavailable/
    );
    const bad = structuredClone(raw);
    bad.markers[0]!.systemId = 999;
    expect(() => MapContentSchema.parse(bad)).toThrow();
    expect(() => MapContentSchema.parse({ ...raw, maskPath: 'M0,0 Z' })).toThrow();
    expect(() => MapContentSchema.parse({ ...raw, selected: raw.frame })).toThrow();
    expect(Object.isFrozen(mapContent.fields[0]!.field)).toBe(true);
  });

  it.skipIf(!hasRecoveryEvidence)('authenticates passive maintained ink, real mask ownership and fifty markers', () => {
    for (const record of provenance.files) {
      const svg = readFileSync(`modules/bm1/recovery/ui/map-assets/${record.file}`, 'utf8');
      expect(createHash('sha256').update(svg).digest('hex')).toBe(record.sha256);
      expect(svg).not.toMatch(/<(?:script|foreignObject|iframe)\b|\bon\w+\s*=/i);
    }
    const frame = readFileSync('modules/bm1/recovery/ui/map-assets/map-frame.svg', 'utf8');
    expect(frame).toContain('<clipPath id="map-mask" transform="translate(303 110)"><path');
    expect(frame).toContain('clip-path="url(#map-mask)"');
    expect(mapContent.markers).toHaveLength(50);
    expect(mapContent.markers.find(m => m.systemId === 1)).toMatchObject({ x: 235.6, y: 189.85 });
    expect(mapContent.markers.find(m => m.systemId === 12)).toMatchObject({ x: 134.85, y: 248.6 });
  });
});

it.each([
  [3, 0, '. You currently own this system.'],
  [4, 100, '. You have an Allied Treaty with this system.'],
  [4, 0, '. You have an Declaration of War against this system.'],
  [4, 1, '. This system considers you a neutral party.'],
])(
  'preserves the source hover ownership comparison for colour %s standing %s',
  (classificationId, standing, suffix) => {
    const route = selectRouteView(create().getState(), gameModule)!;
    const observed = {
      ...route,
      governments: route.governments!.map(row =>
        row.systemId === 1
          ? { ...row, classificationId: classificationId as number, standing: standing as number }
          : row
      ),
    };
    expect(createMapReadModel(observed, 1, 'current', 0, gameModule.definition.governments).text).toBe(
      'You are currently in this system. Government: ' +
        gameModule.definition.governments.find(row => row.id === observed.governments[0]!.governmentId)!.name +
        ', Population: ' +
        observed.governments[0]!.populationBillions +
        ' billion, Strength: ' +
        observed.governments[0]!.strength +
        suffix
    );
  }
);
it('labels a visited unowned system with the source government None', () => {
  const route = selectRouteView(create().getState(), gameModule)!;
  const observed = {
    ...route,
    governments: route.governments!.map(row => (row.systemId === 1 ? { ...row, governmentId: null } : row)),
  };
  expect(createMapReadModel(observed, 1, 'current', 0, gameModule.definition.governments).text).toContain(
    'Government: None, Population:'
  );
});
it('keeps travel-only hover and no new markers without government capability', () => {
  const game = createGameModule(demo, demoRules);
  const store = createAppStore(game);
  store.getState().startGame('surveyor');
  const route = selectRouteView(store.getState(), game)!;
  const target = route.destinations.find(row => row.systemId !== route.systemId)!;
  const model = createMapReadModel(route, target.systemId, 'current');
  expect(model.text).toBe(
    'It will take you ' +
      (target.quote?.status === 'estimated' ? target.quote.durationDays : '') +
      ' days to reach this destination.'
  );
  expect(model.markers).toEqual([]);
});
