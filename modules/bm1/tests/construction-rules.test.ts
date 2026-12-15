/** BM1 station construction policy tests. Shared engine tests own authentication, publication,
 * travel transitions, inventory capacity/holes and save/reload behavior. */
import { describe, expect, it } from 'vitest';
import { StructureDefinitionSchema } from '@engine/content/schemas/game-content';
import { SystemDefinitionSchema } from '@engine/content/schemas/game-module';
import { nextRandomInteger } from '@engine/random/seeded-random';
import {
  ConstructedStationPlacementSchema,
  ConstructedStationServicesSchema,
  ConstructionStartDecisionSchema,
  PlanPurchaseDecisionSchema,
  type ConstructedStationServices,
  type ConstructionStartContext,
  type PlanPurchaseContext,
} from '@engine/simulation/contracts/construction-rules';
import { requireLocal } from '../../../tests/fixtures/local-evidence';
import data from '../features/construction/construction-data.json';
import {
  construction,
  constructionDestinationNames,
  initialConstructionDestination,
  isConstructionDestinationHidden,
  proposeStationName,
  stepConstructionDestination,
} from '../features/construction/construction-rules';
import pack from '../public/game/module.json';
import { rules } from '../rules';
import { hasRecoveryEvidence } from './recovery-evidence';

const { convertStationOffers } = (requireLocal('modules/bm1/recovery/stage-equipment.cjs') ?? {}) as {
  convertStationOffers: (offers: readonly number[]) => ConstructedStationServices;
};
const structure = StructureDefinitionSchema.parse(pack.content.entityDefinitions.find(entry => entry.id === 70));
const system = SystemDefinitionSchema.parse(pack.systems.find(entry => entry.id === 1));
function purchase(overrides: Partial<PlanPurchaseContext> = {}): PlanPurchaseContext {
  return { structure, system, marketAdjustment: null, resources: { latinum: structure.basePrice }, ...overrides };
}
function start(overrides: Partial<ConstructionStartContext> = {}): ConstructionStartContext {
  return { structure, system, localGovernmentId: 1, resources: { deuranium: structure.basePrice / 10 }, ...overrides };
}
const sourceDefaults = [
  [70, 71, 73, 74, 86, 87],
  [71, 6, 106, 114, 127, 116],
  [71, 145, 146, 147, 148, 100],
  [73, 37, 38, 35, 33, 4],
  [34, 36, 7, 6, 7, 5],
  [104, 105, 100, 100, 100, 100],
  [51, 105, 100, 100, 100, 100],
  [52, 100, 100, 100, 100, 100],
  [78, 100, 100, 100, 100, 100],
  [79, 80, 81, 86, 87, 100],
  [39, 41, 40, 100, 100, 100],
  [43, 42, 100, 100, 100, 100],
  [82, 70, 80, 88, 84, 100],
  [100, 100, 100, 100, 100, 100],
  [100, 100, 100, 100, 100, 100],
  [131, 129, 123, 119, 118, 122],
  [100, 100, 100, 100, 100, 100],
  [100, 100, 100, 100, 100, 100],
  [88, 31, 32, 108, 120, 16],
  [89, 100, 100, 100, 100, 100],
  [90, 27, 28, 29, 109, 122],
];

describe('BM1 station construction rules', () => {
  it('exposes the optional capability with nine reusable plan positions', () => {
    expect(rules.construction).toBe(construction);
    expect(construction.planCapacity).toBe(9);
    expect(Object.isFrozen(construction)).toBe(true);
  });
  it.each([null, 75, -50])('uses the existing full market adjustment %s for latinum', marketAdjustment => {
    const amount = structure.basePrice + (marketAdjustment ?? 0);
    const decision = construction.evaluatePlanPurchase(purchase({ marketAdjustment, resources: { latinum: amount } }));
    expect(decision).toEqual({ price: { resourceId: 'latinum', amount }, accepted: true });
    expect(PlanPurchaseDecisionSchema.parse(decision)).toEqual(decision);
    expect(
      construction.evaluatePlanPurchase(purchase({ marketAdjustment, resources: { latinum: amount - 0.01 } }))
    ).toEqual({ price: { resourceId: 'latinum', amount }, accepted: false });
    expect(construction.evaluatePlanPurchase(purchase({ marketAdjustment, resources: { deuranium: 1e9 } }))).toEqual({
      price: { resourceId: 'latinum', amount },
      accepted: false,
    });
  });
  it('still requires latinum in a government-16 system despite the deuranium rollover', () => {
    const amount = structure.basePrice + 23;
    const quote = (resources: PlanPurchaseContext['resources']) =>
      construction.evaluatePlanPurchase(
        purchase({ system: { ...system, governmentId: 16 }, marketAdjustment: 23, resources })
      );
    expect(quote({ deuranium: structure.basePrice / 4 })).toEqual({
      price: { resourceId: 'latinum', amount },
      accepted: false,
    });
    expect(quote({ latinum: amount })).toEqual({ price: { resourceId: 'latinum', amount }, accepted: true });
  });
  it('refuses unclaimed before deuranium and emits only the exact event', () => {
    [0, structure.basePrice].forEach(deuranium => {
      const decision = construction.evaluateStart(start({ localGovernmentId: null, resources: { deuranium } }));
      expect(decision).toEqual({
        kind: 'refused',
        notice: {
          code: 'construction-unclaimed',
          message: 'You cannot build a station in a system that is not claimed by a government.',
        },
      });
      expect(ConstructionStartDecisionSchema.parse(decision)).toEqual(decision);
    });
  });
  it.each([1, 16])('keeps the builder open with the exact insufficient hint for government%s', localGovernmentId => {
    [{}, { deuranium: structure.basePrice / 10 - 0.01 }].forEach(resources => {
      const decision = construction.evaluateStart(start({ localGovernmentId, resources }));
      expect(decision).toEqual({
        kind: 'refused',
        notice: { code: 'construction-insufficient', message: 'You do not have sufficient deuranium to build this...' },
      });
      expect(ConstructionStartDecisionSchema.parse(decision)).toEqual(decision);
    });
  });
  it.each([1, 12, 16])(
    'accepts exact balance and returns source standing/progress for government%s',
    localGovernmentId => {
      const context = start({ localGovernmentId });
      const before = JSON.stringify(context);
      const standingDelta = localGovernmentId === 16 ? 0 : 10;
      const expected = {
        kind: 'accepted',
        cost: { resourceId: 'deuranium', amount: 50000 },
        initialProgress: -500,
        standingDelta,
        notice: {
          code: 'construction-started',
          message:
            localGovernmentId === 16
              ? 'Construction of your station has begun.'
              : 'You build a station in this system for this government and they are extremely thankful. Prestige increases by 10%.',
        },
      };
      expect(construction.evaluateStart(context)).toEqual(expected);
      expect(ConstructionStartDecisionSchema.parse(construction.evaluateStart(context))).toEqual(expected);
      expect(construction.evaluateStart(context)).toEqual(expected);
      expect(JSON.stringify(context)).toBe(before);
    }
  );
  it('uses supplied structure balance without rounding, standing caps or production effects', () => {
    const custom = { ...structure, basePrice: 123.45, constructionScale: 2.75 };
    const decision = construction.evaluateStart(start({ structure: custom, resources: { deuranium: 12.345 } }));
    expect(decision).toEqual({
      kind: 'accepted',
      cost: { resourceId: 'deuranium', amount: 12.345 },
      initialProgress: -275,
      standingDelta: 5.5,
      notice: {
        code: 'construction-started',
        message:
          'You build a station in this system for this government and they are extremely thankful. Prestige increases by 5.5%.',
      },
    });
  });
  it('places player-minus-planet with one world draw and stable continuation', () => {
    const context = {
      structure,
      system,
      randomState: 123,
      playerPosition: { x: 1000, y: -500 },
      planetPosition: { x: -200, y: 125 },
    };
    const placement = construction.placeStation(context);
    expect(placement).toEqual({ positionOffset: { x: 1200, y: -625 }, rotationDegrees: 102, randomState: 1218640798 });
    expect(ConstructedStationPlacementSchema.parse(placement)).toEqual(placement);
    const second = nextRandomInteger(placement.randomState, 360);
    expect(construction.placeStation({ ...context, randomState: placement.randomState })).toMatchObject({
      rotationDegrees: second.value,
      randomState: second.state,
    });
    expect(context.randomState).toBe(123);
  });
  it.each([0, 0.125, 1, 99.999, 500, 500.25])('returns raw fractional travel days%s', durationDays => {
    expect(construction.travelProgress({ durationDays })).toBe(durationDays);
  });
  it('returns the exact completion line using the structure class and source system name', () => {
    expect(construction.completionNotice({ structure, system, name: 'Delta-0' })).toEqual({
      code: 'construction-complete',
      message: 'Station Delta-0, a Human Starbase in the Earth system has completed construction.',
    });
  });
  it.skipIf(!hasRecoveryEvidence).each(sourceDefaults.map((offers, index) => ({ structureId: index + 70, offers })))(
    'projects all six source slots for type$structureId with authored conversion parity',
    ({ structureId, offers }) => {
      const services = construction.stationServices(structureId);
      expect(data.stations.find(row => row.structureId === structureId)?.sourceOffers).toEqual(offers);
      expect(services).toEqual({
        shipOffers: offers.map(id => (id < 70 ? id : null)),
        equipmentOffers: offers.map(id =>
          id >= 106 && pack.equipment.supportedWeaponIds.includes(id - 105) ? id - 105 : null
        ),
        planOffers: offers.map(id => (id >= 70 && id < 100 ? id : null)),
        commodityMarketSlots: offers.flatMap((id, index) => (id === 105 ? [index] : [])),
      });
      expect(services).toEqual(convertStationOffers(offers));
      expect(ConstructedStationServicesSchema.parse(services)).toEqual(services);
      expect(Object.isFrozen(services)).toBe(true);
      expect(Object.values(services).every(Object.isFrozen)).toBe(true);
      expect(() => (services.planOffers as (number | null)[]).push(70)).toThrow();
    }
  );
  it.each([0, 69, 91, 99, 70.5, NaN])(
    'rejects an unsupported structure%s instead of inventing services',
    structureId => {
      expect(() => construction.stationServices(structureId)).toThrow('Unsupported construction structure');
    }
  );
  it('preserves duplicate ships, mission non-market, and type85 equipment defaults', () => {
    expect(construction.stationServices(74).shipOffers).toEqual([34, 36, 7, 6, 7, 5]);
    expect(construction.stationServices(75).commodityMarketSlots).toEqual([1]);
    expect(construction.stationServices(85).equipmentOffers).toEqual([26, 24, 18, 14, 13, 17]);
    expect(construction.stationServices(72).equipmentOffers).toEqual([null, 40, 41, 42, 43, null]);
  });
});

describe('Station builder presentation helpers', () => {
  it('uses exactly two seeded draws with original twenty names and suffix0-49', () => {
    expect(proposeStationName(123)).toBe('Zeta-21');
    expect(data.stationNames).toEqual([
      'Alpha',
      'Beta',
      'Gamma',
      'Omega',
      'Delta',
      'Zeta',
      'Pypa',
      'PS',
      'T',
      'G',
      'X',
      'RL',
      'STL',
      'FBM',
      'SYS',
      'POL',
      'SB',
      'Station',
      'KF',
      'CF',
    ]);
    Array.from({ length: 128 }, (_, seed) => seed * 30000000).forEach(seed => {
      const prefix = nextRandomInteger(seed, 20);
      const suffix = nextRandomInteger(prefix.state, 50);
      expect(proposeStationName(seed)).toBe(data.stationNames[prefix.value] + '-' + suffix.value);
      expect(proposeStationName(seed)).toBe(proposeStationName(seed));
    });
    expect(() => proposeStationName(-1)).toThrow('uint32');
    expect(() => proposeStationName(NaN)).toThrow('uint32');
  });
  it('does not consume placement RNG while suggesting presentation names', () => {
    const context = {
      structure,
      system,
      randomState: 123,
      playerPosition: { x: 0, y: 0 },
      planetPosition: { x: 0, y: 0 },
    };
    const before = construction.placeStation(context);
    proposeStationName(999);
    expect(construction.placeStation(context)).toEqual(before);
  });
  it('initializes1, hides only85, and keeps literal labels without fabricating52-55', () => {
    expect(initialConstructionDestination).toBe(1);
    expect(constructionDestinationNames[1]).toBe('Earth');
    expect(constructionDestinationNames[49]).toBe('Erasariel');
    expect(constructionDestinationNames[50]).toBe('Cardassia');
    expect(constructionDestinationNames[51]).toBe('Dyson');
    [0, 52, 53, 54, 55].forEach(id => expect(constructionDestinationNames[id]).toBeUndefined());
    expect(Object.isFrozen(constructionDestinationNames)).toBe(true);
    Array.from({ length: 21 }, (_, index) => index + 70).forEach(id => {
      expect(isConstructionDestinationHidden(id)).toBe(id === 85);
    });
  });
  it.each(Array.from({ length: 55 }, (_, index) => index + 1))('steps source destination%s with wrap/reset', id => {
    [-1, 1].forEach(direction => {
      const candidate = id + direction;
      const wrapped = candidate < 1 ? 55 : candidate > 55 ? 1 : candidate;
      const expected = wrapped > 51 ? 1 : wrapped;
      expect(stepConstructionDestination(id, direction as -1 | 1)).toBe(expected);
    });
  });
  it.each([0, 56, 1.5, NaN])('rejects malformed destination%s at the helper boundary', id => {
    expect(() => stepConstructionDestination(id, 1)).toThrow('destination');
  });
  it('rejects invalid arrow directions at the helper boundary', () => {
    expect(() => stepConstructionDestination(1, 0 as 1)).toThrow('direction');
  });
});
