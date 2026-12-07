import type { GameModule } from '../../content/game-module';
import type { ShipDefinition } from '../../content/schemas/game-content';
import { replacePlayerVessel } from '../../simulation/features/vessel-replacement';
import { publishPlayerNotice } from '../../simulation/model/player-feedback';
import { selectPlayerEntity, type WorldState } from '../../simulation/model/world-state';
import { totalCargoTons } from '../cargo/cargo-quantities';
import { selectGovernmentScanFacts } from './crowning';
import { VictoryDecisionSchema } from './governments-rules';

/** A refusal must reach Transport without publishing any intermediate effects. */
export type VictorySettlement = { readonly world: WorldState; readonly refusal: string | null };

export function settleVictory(world: WorldState, game: GameModule): VictorySettlement {
  const policy = game.rules.governments?.victory;
  if (!policy || world.governmentVictory) return { world, refusal: null };
  const player = selectPlayerEntity(world);
  const planet = world.entities.find(
    entity => entity.kind === 'planet' && entity.location.systemId === player.location.systemId
  );
  if (!planet) throw Error('Victory requires the active planet.');
  const decision = policy(
    Object.freeze({
      ...selectGovernmentScanFacts(world, game),
      player: Object.freeze({
        definitionId: player.definitionId,
        position: Object.freeze({ ...player.location.position }),
        rotationDegrees: player.location.rotationDegrees,
        motion: Object.freeze({ ...player.motion }),
        cargoTons: totalCargoTons(player.inventory.cargo),
      }),
      planetPosition: Object.freeze({ ...planet.location.position }),
      cameraZoom: world.cameraZoom,
      vessels: Object.freeze(
        game.catalog.getEntityDefinitions().filter((row): row is ShipDefinition => row.category === 'ship')
      ),
    })
  );
  if (decision === null) return { world, refusal: null };
  const result = VictoryDecisionSchema.parse(decision);
  if (result.kind === 'refuse') return { world, refusal: result.notice };
  if (!game.definition.governments.some(row => row.id === result.governmentId))
    throw Error('Victory references an unknown government.');
  const marked = { ...world, governmentVictory: { governmentId: result.governmentId } };
  const next = result.refit ? replacePlayerVessel(marked, game, result.refit) : marked;
  return { world: publishPlayerNotice(next, { code: 'surface-mission', message: result.notice }), refusal: null };
}
