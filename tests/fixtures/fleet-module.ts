/** Independent tender operator: two position draws, fixed credit price and
 * duplicate display names deliberately contrast with any concrete game's policy. */
import data from '../../modules/demo/public/game/module.json';
import { rules as demoRules } from '../../modules/demo/rules';
import { createGameModule } from '../../src/content/game-module';
import { nextRandomInteger } from '../../src/random/seeded-random';
import type { FleetRules, FleetShipPlacementContext } from '../../src/simulation/contracts/fleet-rules';
import type { GameRules } from '../../src/simulation/contracts/game-rules';

export function tenderPlacement(context: Pick<FleetShipPlacementContext, 'randomState' | 'playerPosition'>) {
  const x = nextRandomInteger(context.randomState, 40);
  const y = nextRandomInteger(x.state, 30);
  return {
    position: { x: context.playerPosition.x + x.value, y: context.playerPosition.y + y.value },
    rotationDegrees: 15,
    randomState: y.state,
  };
}
export const tenderFleetRules: FleetRules = {
  ownedGovernmentId: 2,
  evaluateAcquisition: () => ({ price: { resourceId: 'credits', amount: 20 }, refusal: null }),
  createOwnedShip: context => {
    const name = nextRandomInteger(context.randomState, 7);
    return { name: 'Tender', raceId: null, ...tenderPlacement({ ...context, randomState: name.state }) };
  },
  placeOwnedShip: tenderPlacement,
  quoteRelease: () => ({ resourceId: 'credits', credit: 7, releasedGovernmentId: 1 }),
};
export function createFleetFixture(
  fleet: Partial<FleetRules> = {},
  rules: Partial<GameRules> = {},
  content: unknown = data
) {
  return createGameModule(content, {
    ...demoRules,
    createVisitEncounter: undefined,
    fleet: { ...tenderFleetRules, ...fleet },
    ...rules,
  });
}
