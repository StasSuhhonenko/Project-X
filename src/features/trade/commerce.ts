/** Active-visit market ownership. Generate once at entry, persist realized
 * offers, discard with actors on departure, and never reroll quotes/restores. */
import type { GameModule } from '../../content/game-module';
import { devFreeze } from '../../simulation/dev-checks';
import { effectiveStations, effectiveSystem } from '../../simulation/features/effective-stations';
import { commitWorld } from '../../simulation/model/world-schema';
import { selectPlayerEntity, type WorldEntity, type WorldState } from '../../simulation/model/world-state';
import { CargoMarketResultSchema, type CargoMarketContext, type CargoMarketResult } from './trade-rules';

function authoredSupply(game: GameModule, startId: string | null, actor: WorldEntity) {
  const start = game.definition.starts.find(start => start.id === startId);
  if (
    actor.kind !== 'npc-ship' ||
    actor.encounter !== null ||
    !start?.npcSpawn ||
    actor.definitionId !== start.npcSpawn.shipDefinitionId ||
    actor.location.systemId !== start.player.systemId
  )
    return null;
  return start.npcSpawn.tradeOffer ?? null;
}
function marketContext(
  game: GameModule,
  startId: string | null,
  actor: WorldEntity,
  seed: number,
  world: WorldState
): CargoMarketContext {
  if (actor.kind !== 'npc-ship' && actor.kind !== 'station') throw Error('A market requires a merchant actor.');
  const system = game.definition.systems.find(system => system.id === actor.location.systemId);
  if (!system) throw Error('Merchant system is unavailable.');
  return devFreeze({
    kind: actor.kind,
    definitionId: actor.definitionId,
    system: effectiveSystem(world, game, system),
    seed,
    authoredSupply: authoredSupply(game, startId, actor),
  });
}
function createMarket(
  game: GameModule,
  startId: string | null,
  actor: WorldEntity,
  seed: number,
  world: WorldState
): CargoMarketResult {
  const result = CargoMarketResultSchema.parse(
    game.rules.createCargoMarket!(marketContext(game, startId, actor, seed, world))
  );
  const terms = [...(result.supply ? [result.supply] : []), ...(result.demand ? [result.demand] : []), ...result.rows];
  if (
    terms.some(
      offer =>
        !game.definition.commerce?.goods.some(goods => goods.id === offer.goodsId && goods.label === offer.label) ||
        !game.definition.resources.some(resource => resource.id === offer.currencyId)
    )
  )
    throw Error('Market contains unknown goods or currency.');
  if (actor.kind === 'station' && (result.rows.length === 0 || result.supply || result.demand))
    throw Error('Station market policy returned ship terms.');
  if (actor.kind === 'npc-ship' && (!result.supply || !result.demand || result.rows.length))
    throw Error('Ship market policy returned station terms.');
  return result;
}
function supportsStationMarket(game: GameModule, actor: WorldEntity, world: WorldState): boolean {
  return (
    actor.kind === 'station' &&
    Boolean(
      effectiveStations(
        game.definition.systems.find(system => system.id === actor.location.systemId)!,
        world.construction,
        game.rules.construction
      ).find(station => station.id === actor.stationId)?.commodityMarketSlots?.length
    )
  );
}

export function initializeCommerce(world: WorldState, game: GameModule, startId: string | null): WorldState {
  if (!game.definition.commerce) return world;
  let randomState = world.randomState,
    changed = false;
  // Actor order is the authored construction order, so initialization consumes
  // the deterministic stream sequentially. Quotes never call this operation.
  const entities = world.entities.map(actor => {
    if (actor.kind === 'station' && supportsStationMarket(game, actor, world) && actor.commodityMarket === null) {
      const seed = randomState,
        result = createMarket(game, startId, actor, seed, world);
      randomState = result.randomState;
      changed = true;
      return { ...actor, commodityMarket: { seed, rows: result.rows } };
    }
    if (
      actor.kind === 'npc-ship' &&
      actor.generation === null &&
      actor.tradeSeed === null &&
      !world.fleet?.deployments.some(link => link.entityId === actor.id)
    ) {
      const seed = randomState,
        result = createMarket(game, startId, actor, seed, world);
      randomState = result.randomState;
      changed = true;
      return { ...actor, tradeSeed: seed, tradeOffer: result.supply, tradeDemand: result.demand };
    }
    return actor;
  });
  return changed ? commitWorld({ ...world, entities, randomState }) : world;
}

/** Validate realized terms against their captured creation seed and immutable
 * authoring context. This proves content consistency, not authenticated history. */
export function validateSavedCommerce(world: WorldState, game: GameModule, startId: string): void {
  const config = game.definition.commerce,
    player = selectPlayerEntity(world);
  if (
    player.inventory.cargo.some(
      pod => !config || pod.slot >= config.slotCapacity || !config.goods.some(goods => goods.id === pod.goodsId)
    )
  )
    throw Error('Saved cargo contains an unavailable position or commodity.');
  world.entities.forEach(actor => {
    if (actor.kind === 'station') {
      const expected = Boolean(config) && supportsStationMarket(game, actor, world);
      if (!expected) {
        if (actor.commodityMarket !== null) throw Error('Saved station has an undeclared commodity market.');
        return;
      }
      if (!actor.commodityMarket) throw Error('Saved station commodity market is missing.');
      const result = createMarket(game, startId, actor, actor.commodityMarket.seed, world);
      if (JSON.stringify(result.rows) !== JSON.stringify(actor.commodityMarket.rows))
        throw Error('Saved station commodity prices differ from their creation seed.');
      return;
    }
    if (actor.kind !== 'npc-ship') return;
    if (!config || actor.generation !== null) {
      if (actor.tradeSeed !== null || actor.tradeDemand !== null)
        throw Error('Saved generated actor has an unsupported commerce capability.');
      if (actor.generation !== null && actor.tradeOffer !== null)
        throw Error('Saved generated actor has an unsupported supply offer.');
      return;
    }
    // Fleet purchase creates a non-merchant without extra market draws. Release
    // keeps that actor alive after its ownership link is removed. Named actors
    // with an entirely absent market are therefore valid in fleet-capable modules;
    // partial market evidence still rejects, and realized markets still replay.
    if (
      game.rules.fleet &&
      actor.encounter !== null &&
      actor.tradeSeed === null &&
      actor.tradeOffer === null &&
      actor.tradeDemand === null
    )
      return;
    if (actor.tradeSeed === null || !actor.tradeOffer || !actor.tradeDemand)
      throw Error('Saved merchant offer is missing.');
    const expected = createMarket(game, startId, actor, actor.tradeSeed, world);
    if (
      !expected.supply ||
      actor.tradeOffer.stockTons > expected.supply.stockTons ||
      JSON.stringify({ ...actor.tradeOffer, stockTons: expected.supply.stockTons }) !==
        JSON.stringify(expected.supply) ||
      JSON.stringify(actor.tradeDemand) !== JSON.stringify(expected.demand)
    )
      throw Error('Saved merchant offer differs from its creation identity or stock limit.');
  });
}
