import type { GovernmentRules } from '@engine/features/governments/governments-rules';
import { createVesselReplacement } from '../shipyard/vessel-replacement';

/** Reports preserve the original checkforwin wording, including its ship names and typos. */
const awards = [
  {
    governmentId: 1,
    vesselDefinitionId: 60,
    notice:
      'The Earth Empire has dominated the galaxy, thanks to your efforts. Congradulations. As reward, you have been promoted to Fleet Commander and have been given command of the new Dreadnaught Class Warship.',
  },
  {
    governmentId: 2,
    vesselDefinitionId: 61,
    notice:
      "The Klingon Empire has dominated the galaxy, thanks to your efforts. Qa'Pla! As reward, you are promoted to Supreme Commander, and given command of the fleet flagship, a Fek'Lhr Class Warship.",
  },
  {
    governmentId: 3,
    vesselDefinitionId: 62,
    notice:
      'The Cardassian Union has dominated the galaxy, thanks to your efforts. Well done! As reward, you are promoted to Imperial Gul, and given command of the newest Keplar Class Warship.',
  },
  {
    governmentId: 5,
    vesselDefinitionId: 63,
    notice:
      'The Vulcan Command has taken control of the galaxy, spreading logic and peace throughout the land. As thanks for your valiant efforts, the Vulcans have genetically re-engineered your body into a space-dwelling lifeform.',
  },
  {
    governmentId: 6,
    vesselDefinitionId: 64,
    notice:
      'The Romulan Empire has conquered the galaxy and driven out the barbarian races. You are promoted to Imperial Commander and given command of the new BLANK Warbird.',
  },
  {
    governmentId: 7,
    vesselDefinitionId: null,
    notice:
      'The Ferengi Alliance now controls the greater part of the galaxy. Although you were mostly responsible for this effort, the Grand Nagus takes all of the credit and greedily shows you to the door. You should never have trusted the Ferengi.',
  },
  {
    governmentId: 13,
    vesselDefinitionId: 65,
    notice:
      'After years of struggle the Dominion have claimed ownership of the galaxy. The humans are crushed, and all fall to the power of the Dominion. A new grand battleship is constructed, and you are assigned to command it.',
  },
  {
    governmentId: 16,
    vesselDefinitionId: 66,
    notice:
      'After years of stuggle you finally seat yourself on the imperial throne of your home planet. You are emperor of the galaxy. With you vast wealth and resources you construct a warship more powerful than anything the galaxy has seen.',
  },
] as const;

export const victory: NonNullable<GovernmentRules['victory']> = facts => {
  const systems = facts.systems.filter(row => row.systemId >= 1 && row.systemId <= 50);
  const result = awards.reduce<{
    governmentId: number;
    notice: string;
    vesselDefinitionId: number | null;
  } | null>((previous, award) => {
    if (systems.filter(row => (row.governmentId ?? 0) === award.governmentId).length <= 45) return previous;
    // Independent source checks overwrite text in order; Ferengi never clears an earlier hull.
    return { ...award, vesselDefinitionId: award.vesselDefinitionId ?? previous?.vesselDefinitionId ?? null };
  }, null);
  if (!result) return null;
  const { governmentId, notice, vesselDefinitionId } = result;
  if (vesselDefinitionId === null) return { kind: 'award', governmentId, notice, refit: null };
  const nextVessel = facts.vessels.find(row => row.id === vesselDefinitionId);
  if (!nextVessel) throw Error('Victory reward vessel must be declared.');
  if (nextVessel.cargoCapacity < facts.player.cargoTons)
    return {
      kind: 'refuse',
      notice: 'Your cargo hold is too full for the reward vessel. Unload some cargo and try again.',
    };
  return {
    kind: 'award',
    governmentId,
    notice,
    refit: createVesselReplacement({
      nextVessel,
      playerPosition: facts.player.position,
      planetPosition: facts.planetPosition,
      cameraZoom: facts.cameraZoom,
      motion: facts.player.motion,
    }),
  };
};
