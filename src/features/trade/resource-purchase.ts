/** Validate a module quote against live balances, then publish payment, gain and
 * HUD feedback together. Contact descriptions remain transient UI feedback. */
import type { GameModule } from '../../content/game-module';
import { devFreeze } from '../../simulation/dev-checks';
import { canPublishNotice, nextNoticeSequence } from '../../simulation/model/player-feedback';
import { commitWorld } from '../../simulation/model/world-schema';
import { selectPlayerEntity, type WorldState } from '../../simulation/model/world-state';
import { selectPopulation } from '../production/production';
import { ResourcePurchaseIntentSchema, ResourcePurchaseResultSchema, type ResourcePurchaseIntent } from './trade-rules';

export function purchaseResource(world: WorldState, game: GameModule, input: ResourcePurchaseIntent) {
  const unchanged = { world, result: null };
  const intent = ResourcePurchaseIntentSchema.safeParse(input);
  const player = selectPlayerEntity(world);
  if (!intent.success || world.status !== 'active' || player.condition.repairing || !game.rules.quoteResourcePurchase)
    return unchanged;
  const system = game.definition.systems.find(system => system.id === player.location.systemId);
  const vessel = game.catalog.getShipDefinition(player.definitionId);
  if (!system || !vessel) return unchanged;
  const parsed = ResourcePurchaseResultSchema.safeParse(
    game.rules.quoteResourcePurchase(
      devFreeze({
        ...intent.data,
        resources: player.inventory.resources,
        system,
        populationBillions: selectPopulation(world, system),
        vessel,
        playerPosition: player.location.position,
        cameraZoom: world.cameraZoom,
      })
    )
  );
  if (!parsed.success) return unchanged;
  const result = parsed.data;
  const balance = player.inventory.resources[result.resourceId];
  const currency = player.inventory.resources[result.currencyId];
  if (
    result.resourceId !== intent.data.resourceId ||
    result.resourceId === result.currencyId ||
    balance === undefined ||
    currency === undefined ||
    result.amount > currency ||
    balance + result.quantityUnits > Number.MAX_SAFE_INTEGER ||
    (result.quantityUnits === 0) !== (result.amount === 0) ||
    (result.notice && !canPublishNotice(player.feedback.notice))
  )
    return unchanged;
  if (result.quantityUnits === 0 && !result.notice) return { world, result };
  return {
    result,
    world: commitWorld({
      ...world,
      entities: world.entities.map(entity =>
        entity.id !== player.id
          ? entity
          : {
              ...player,
              inventory: {
                ...player.inventory,
                resources: {
                  ...player.inventory.resources,
                  [result.resourceId]: balance + result.quantityUnits,
                  [result.currencyId]: currency - result.amount,
                },
              },
              feedback: result.notice
                ? {
                    ...player.feedback,
                    notice: {
                      sequence: nextNoticeSequence(player.feedback.notice),
                      code: 'resource-purchase',
                      message: result.notice,
                    },
                  }
                : player.feedback,
            }
      ),
    }),
  };
}
