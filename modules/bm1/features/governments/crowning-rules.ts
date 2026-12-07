import type { GovernmentRules } from '@engine/features/governments/governments-rules';
import { governmentLabel, withPlayerGovernmentName } from '../../world/government-names';

/** The surface mission has already adjusted standing before this conquest scan. */
export const crown: NonNullable<GovernmentRules['crown']> = facts => {
  const active = facts.systems.find(row => row.systemId === facts.systemId);
  if (!active) throw Error('Crowning requires the active system government.');
  const standing = facts.standing.find(row => row.systemId === facts.systemId);
  if (!standing) throw Error('Crowning requires declared system standing.');
  if (standing.value <= 100) return null;
  const systems = facts.systems.filter(row => row.systemId >= 1 && row.systemId <= 50);
  if (
    systems.some(row => {
      if ((row.governmentId ?? 0) !== (active.governmentId ?? 0)) return false;
      const peerStanding = facts.standing.find(entry => entry.systemId === row.systemId);
      if (!peerStanding) throw Error('Crowning requires declared system standing.');
      return peerStanding.value < 100;
    })
  )
    return null;
  if (systems.some(row => (row.governmentId ?? 0) === (active.opposingGovernmentId ?? 0))) return null;
  const names = withPlayerGovernmentName(
    { governments: facts.governments },
    facts.playerGovernmentName === null ? null : { governmentName: facts.playerGovernmentName }
  ).governments;
  const opponentName = governmentLabel(names, active.opposingGovernmentId);
  if (opponentName === undefined) throw Error('Crowning opponent government must be declared.');
  return {
    assignment: { systemId: facts.systemId, governmentId: 16, classificationId: 3 },
    standing: { systemId: facts.systemId, value: 100 },
    progression: { experience: {}, tallies: { pioneer: 20 } },
    notice: `As you beam down you are unexpectedly greeted by a mob of people. They exhault your triumphs for having destroyed the ${opponentName} and aided their government so. In a grand ceremony the people crown you emperor of their world. As you depart you smile as a statue of you is erected in the world capitol.`,
  };
};
