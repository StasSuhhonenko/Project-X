/** Independent research-platform builder: reusable nine-position inventory,
 * credit payment, fractional progress and one placement rotation draw. */
import data from '../../modules/demo/public/game/module.json';
import { createGameModule } from '../../src/content/game-module';
import { nextRandomInteger } from '../../src/random/seeded-random';
import type { ConstructionRules } from '../../src/simulation/contracts/construction-rules';
import { rules } from './quiet-demo-rules';

export const platformRules: ConstructionRules = {
  planCapacity: 9,
  evaluatePlanPurchase: context => ({
    price: { resourceId: 'credits', amount: 2 },
    accepted: context.resources.credits! >= 2,
  }),
  evaluateStart: context => {
    if (context.localGovernmentId === null)
      return { kind: 'refused', notice: { code: 'construction-unclaimed', message: 'Claim a district first.' } };
    if (context.resources.credits! < 10)
      return { kind: 'refused', notice: { code: 'construction-insufficient', message: 'Ten credits required.' } };
    return {
      kind: 'accepted',
      cost: { resourceId: 'credits', amount: 10 },
      initialProgress: -2.5,
      standingDelta: 2,
      notice: { code: 'construction-started', message: 'Research platform begun.' },
    };
  },
  placeStation: context => {
    const rotation = nextRandomInteger(context.randomState, 360);
    return {
      positionOffset: {
        x: context.playerPosition.x - context.planetPosition.x,
        y: context.playerPosition.y - context.planetPosition.y,
      },
      rotationDegrees: rotation.value,
      randomState: rotation.state,
    };
  },
  travelProgress: context => context.durationDays,
  completionNotice: context => ({
    code: 'construction-complete',
    message: context.name + ' completed in ' + context.system.name + '.',
  }),
  stationServices: () => ({
    shipOffers: [null, null, null, null, null, null],
    equipmentOffers: [null, null, null, null, null, null],
    planOffers: [2, null, null, null, null, null],
    commodityMarketSlots: [],
  }),
};

export function createConstructionFixture(
  overrides: Partial<ConstructionRules> = {},
  authoredLifecycle = false,
  amendContent?: (content: typeof data) => void
) {
  const content = structuredClone(data);
  content.content.entityDefinitions.find(entity => entity.id === 1)!.startingWeaponIds[0] = 101;
  const station = content.systems[0]!.stations[0]!;
  if (authoredLifecycle)
    content.lifecycle.stationRecords.push({
      id: 'home-platform-record',
      homeSystemId: 1,
      stationPlacementId: station.id,
      structureDefinitionId: station.structureDefinitionId,
      initialPresence: true,
      initialStrength: 13,
      maximumStrength: 13,
    });
  Object.assign(station, {
    planOffers: [2, null, null, null, null, null],
    shipOffers: [null, null, null, null, null, null],
    equipmentOffers: [null, null, null, null, null, null],
    commodityMarketSlots: [],
  });
  content.lifecycle.standingSystemIds.push(1, 2);
  content.starts.forEach(start =>
    start.systemStandingDefaults.push({ systemId: 1, value: 0 }, { systemId: 2, value: 0 })
  );
  amendContent?.(content);
  return createGameModule(content, {
    ...rules,
    ...(authoredLifecycle
      ? {
          validateStationMembership: (overrides, records) =>
            rules.validateStationMembership!(
              overrides,
              records.filter(record => record.id !== 'home-platform-record')
            ),
        }
      : {}),
    construction: { ...platformRules, ...overrides },
    resolveLifecycleHit: context => {
      if (context.actor.stationIdentity?.kind !== 'constructed') return rules.resolveLifecycleHit!(context);
      return {
        playerAttributed: context.actor.targetsPlayer,
        blameDeath: context.actor.blameDeath,
        randomState: context.randomState,
        stationMembershipUpdates: [],
        standingUpdates: context.actor.remainingStrength === 0 ? [{ systemId: context.system.id, value: -3 }] : [],
        strengthUpdates: [],
        communication: null,
        spawns: [],
        notice: null,
        tallyDelta: context.actor.remainingStrength === 0 ? { journeys: 1 } : {},
      };
    },
    estimateTravel: () => ({ durationDays: 1.25, advanceDays: 1, fuelResourceId: 'fuel', fuelUnits: 1 }),
  });
}
