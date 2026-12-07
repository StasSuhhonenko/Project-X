/** Independent module policy, including exact boundaries and one actor draw. */
import { describe, expect, it } from 'vitest';
import { ShipDefinitionSchema } from '@engine/content/schemas/game-content';
import { nextRandomInteger } from '@engine/random/seeded-random';
import { BoardingContextSchema } from '@engine/simulation/contracts/boarding-rules';
import { boarding } from './boarding-rules';
import data from './public/game/module.json';

const assessment = {
  playerPosition: { x: 0, y: 0 },
  playerHeadingDegrees: 0,
  playerDefinitionId: 1,
  targetPosition: { x: 25, y: 0 },
  targetHeadingDegrees: 0,
  targetDefinitionId: 1,
  targetStrength: 9,
  targetMaximumStrength: 100,
  cameraZoom: 1,
  targetKind: 'npc-ship' as const,
};
describe('survey boarding policy', () => {
  it.each([
    [25, 9, true, true],
    [25.01, 9, true, false],
    [40, 9, true, false],
    [40.01, 9, false, false],
    [25, 10, true, false],
  ])('assesses radius %s and strength %s independently', (distance, strength, inBeamRange, eligible) => {
    expect(
      boarding.assessBoarding({ ...assessment, targetPosition: { x: distance, y: 0 }, targetStrength: strength })
    ).toEqual({ inBeamRange, eligible });
  });
  it('uses exactly one actor draw for an independent credit reward', () => {
    const vessel = ShipDefinitionSchema.parse(
      data.content.entityDefinitions.find(definition => definition.category === 'ship')
    );
    const context = BoardingContextSchema.parse({
      playerVessel: vessel,
      targetVessel: vessel,
      targetGovernmentId: 1,
      localGovernmentId: null,
      opposingGovernmentId: null,
      standing: null,
      progression: null,
      ownedWeaponIds: [],
      randomState: 37,
      alreadyOwned: false,
    });
    const draw = nextRandomInteger(37, 4);
    expect(boarding.resolveBoarding(context)).toEqual({
      randomState: draw.state,
      standingDelta: 0,
      message: 'Survey cache recovered; contact retired.',
      selfDestruct: true,
      outcome: { kind: 'pillage', resourceId: 'credits', amount: 3 + draw.value },
    });
  });
});
