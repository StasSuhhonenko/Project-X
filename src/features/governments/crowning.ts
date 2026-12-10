import type { GameModule } from '../../content/game-module';
import { devFreeze } from '../../simulation/dev-checks';
import { applyStandingUpdates } from '../../simulation/model/lifecycle-state';
import { publishPlayerNotice } from '../../simulation/model/player-feedback';
import { applyProgressionDelta } from '../../simulation/model/progression-state';
import { selectPlayerEntity, type WorldState } from '../../simulation/model/world-state';
import { assignSystemGovernments, selectGovernmentCensus } from './governments';
import { CrowningDecisionSchema, type GovernmentScanFacts } from './governments-rules';

/** Both surface policies inspect the same current government and standing owners. */
export function selectGovernmentScanFacts(world: WorldState, game: GameModule): GovernmentScanFacts {
  const player = selectPlayerEntity(world);
  return devFreeze({
    systemId: player.location.systemId,
    playerGovernmentName: player.identity?.governmentName ?? null,
    systems: selectGovernmentCensus(world, game),
    standing: devFreeze(world.lifecycle.systemStanding.map(row => devFreeze({ ...row }))),
    governments: devFreeze(game.definition.governments.map(({ id, name }) => devFreeze({ id, name }))),
  });
}

/** The away mission has already settled its standing and experience. */
export function crownAtSurface(world: WorldState, game: GameModule): WorldState {
  const policy = game.rules.governments?.crown;
  if (!policy) return world;
  const facts = selectGovernmentScanFacts(world, game);
  const decision = policy(facts);
  if (decision === null) return world;
  const result = CrowningDecisionSchema.parse(decision);
  if (result.assignment.systemId !== facts.systemId || result.standing.systemId !== facts.systemId)
    throw Error('Crowning may only assign the active system.');
  const assigned = assignSystemGovernments(world, game, [result.assignment]);
  const standing = {
    ...assigned,
    lifecycle: {
      ...assigned.lifecycle,
      systemStanding: applyStandingUpdates(assigned.lifecycle.systemStanding, [result.standing]),
    },
  };
  const next = applyProgressionDelta(standing, result.progression, game.definition.progression);
  return publishPlayerNotice(next, { code: 'surface-mission', message: result.notice });
}
