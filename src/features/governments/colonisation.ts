import { isBuildableStructure } from '../../content/construction-eligibility';
import type { GameModule } from '../../content/game-module';
import { devFreeze } from '../../simulation/dev-checks';
import { appendGeneratedStation } from '../../simulation/features/construction';
import { applyStandingUpdates, applyStrengthUpdate } from '../../simulation/model/lifecycle-state';
import { publishPlayerNotice } from '../../simulation/model/player-feedback';
import { applyProgressionDelta } from '../../simulation/model/progression-state';
import { commitWorld } from '../../simulation/model/world-schema';
import { selectPlayerEntity, type WorldState } from '../../simulation/model/world-state';
import { selectPopulation } from '../production/production';
import { applyPopulationUpdate } from '../production/production-state';
import { assignSystemGovernments, selectSystemClassification, selectSystemGovernments } from './governments';
import { ColonisationDecisionSchema, type ColonisationFacts } from './governments-rules';
import { settleVictory, type VictorySettlement } from './victory';

/** All effects stay detached until Transport has also completed boarding. */
export function coloniseSystem(
  world: WorldState,
  game: GameModule,
  overlapsPlanet: boolean,
  deliveryDisposition: ColonisationFacts['deliveryDisposition']
): VictorySettlement {
  const policy = game.rules.governments?.colonise;
  const player = selectPlayerEntity(world);
  if (!policy || world.status !== 'active' || player.condition.repairing) return { world, refusal: null };
  const system = game.definition.systems.find(row => row.id === player.location.systemId);
  if (!system) return { world, refusal: null };
  const decision = policy(
    devFreeze({
      systemId: system.id,
      randomState: world.randomState,
      governments: devFreeze(game.definition.governments.map(({ id, name }) => devFreeze({ id, name }))),
      structures: devFreeze(
        game.definition.content.entityDefinitions
          .filter(isBuildableStructure)
          .map(({ id, constructionScale }) => devFreeze({ id, constructionScale }))
      ),
      overlapsPlanet,
      deliveryDisposition,
      ...selectSystemGovernments(world, system),
      classificationId: selectSystemClassification(world, system.id),
      populationBillions: selectPopulation(world, system),
      strength: world.lifecycle.systemStrength.find(row => row.systemId === system.id)?.value ?? system.initialStrength,
      standing: world.lifecycle.systemStanding.find(row => row.systemId === system.id)?.value ?? null,
      experience: devFreeze({ ...world.progression?.experience }),
      technologyWeaponIds: devFreeze(
        (player.equipment?.technologyWeaponIds ?? []).filter((id): id is number => id !== null)
      ),
    })
  );
  if (decision === null) return { world, refusal: null };
  const result = ColonisationDecisionSchema.parse(decision);
  let next = world;
  // Effects are sequential: a later flag claim will observe earlier assignments.
  for (const effect of result.effects) {
    switch (effect.kind) {
      case 'assignGovernment':
        if (effect.assignment.systemId !== system.id) throw Error('Colonisation may only assign the active system.');
        next = assignSystemGovernments(next, game, [effect.assignment]);
        break;
      case 'setPopulation':
        next = { ...next, production: applyPopulationUpdate(next.production, system.id, 'set', effect.value) };
        break;
      case 'setStrength':
        next = { ...next, lifecycle: applyStrengthUpdate(next.lifecycle, system.id, 'set', effect.value) };
        break;
      case 'setStanding':
        next = {
          ...next,
          lifecycle: {
            ...next.lifecycle,
            systemStanding: applyStandingUpdates(next.lifecycle.systemStanding, [
              { systemId: system.id, value: effect.value },
            ]),
          },
        };
        break;
      case 'progression':
        next = applyProgressionDelta(next, effect.delta, game.definition.progression);
        break;
      case 'generateStation': {
        const { kind: _kind, ...request } = effect;
        next = appendGeneratedStation(next, game, system.id, request);
        break;
      }
    }
  }
  const candidate = publishPlayerNotice(commitWorld({ ...next, randomState: result.randomState }), {
    code: 'surface-mission',
    message: result.notice,
  });
  if (result.outcome === 'claimed') return settleVictory(candidate, game);
  return { world: candidate, refusal: null };
}
