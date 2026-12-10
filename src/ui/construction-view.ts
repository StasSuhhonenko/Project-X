/** Frozen construction presentation facts and revision-bound command factories.
 * Plan holes retain their inventory indices; no policy or mutable world escapes. */
import type { AppStoreState } from '../app/app-store';
import type { GameModule } from '../content/game-module';
import type { StructureDefinition } from '../content/schemas/game-content';
import type { SystemDefinition } from '../content/schemas/game-module';
import {
  PlanPurchaseContextSchema,
  PlanPurchaseDecisionSchema,
  type PlanPurchaseDecision,
} from '../simulation/contracts/construction-rules';
import { devFreeze } from '../simulation/dev-checks';
import {
  StartConstructionIntentSchema,
  type DeletePlanIntent,
  type PlanPurchaseIntent,
} from '../simulation/features/construction';
import { effectiveStations, effectiveSystem } from '../simulation/features/effective-stations';
import { selectPlayerEntity } from '../simulation/model/world-state';

interface ConstructionPlan {
  readonly structureDefinitionId: number;
  readonly name: string;
  readonly basePrice: number;
  readonly constructionScale: number;
}

export interface ConstructionView {
  readonly revision: number;
  readonly sessionRevision: number;
  readonly systemId: number;
  readonly governmentId: SystemDefinition['governmentId'];
  readonly plans: readonly ((ConstructionPlan & { readonly deleteIntent: DeletePlanIntent }) | null)[];
  readonly sites: readonly {
    readonly entityId: string;
    readonly stationId: string;
    readonly structureDefinitionId: number;
    readonly name: string;
    readonly remainingDays: number;
  }[];
  readonly stationEntityId: string | null;
  readonly offers: readonly (
    | (ConstructionPlan & {
        readonly offerIndex: number;
        readonly description: StructureDefinition['description'];
        readonly price: PlanPurchaseDecision['price'];
        readonly purchaseIntent: PlanPurchaseIntent;
      })
    | null
  )[];
}

/** Offer prices are policy quotes over the current resource/equipment snapshot,
 * not UI arithmetic or permission to purchase. The command independently checks
 * its captured binding and re-evaluates the policy before any resource debit. */
export function selectConstructionView(state: AppStoreState, game: GameModule): ConstructionView | null {
  const world = state.world,
    rules = game.rules.construction;
  if (!world || world.status !== 'active' || !world.construction || !rules) return null;
  const construction = world.construction,
    player = selectPlayerEntity(world);
  const declaredSystem = game.definition.systems.find(system => system.id === player.location.systemId)!;
  const system = effectiveSystem(world, game, declaredSystem);
  const binding = { sessionRevision: state.sessionRevision, revision: construction.revision };
  const getStructure = (id: number) => {
    const definition = game.catalog.getStructureDefinition(id);
    if (!definition) throw Error('Construction plan definition is unavailable.');
    return definition;
  };
  const plan = (structure: StructureDefinition) => ({
    structureDefinitionId: structure.id,
    name: structure.name,
    basePrice: structure.basePrice,
    constructionScale: structure.constructionScale,
  });
  const actor = world.entities.find(entity => entity.id === world.selectedTargetEntityId);
  const station = actor?.kind === 'station' && !actor.construction ? actor : null;
  const offers = station
    ? (effectiveStations(system, construction, rules).find(placement => placement.id === station.stationId)
        ?.planOffers ?? [])
    : [];
  return devFreeze({
    ...binding,
    systemId: system.id,
    governmentId: system.governmentId,
    stationEntityId: station?.id ?? null,
    plans: devFreeze(
      construction.plans.map((id, planIndex) =>
        id === null
          ? null
          : devFreeze({
              ...plan(getStructure(id)),
              deleteIntent: devFreeze({ ...binding, planIndex, structureDefinitionId: id }),
            })
      )
    ),
    offers: devFreeze(
      offers.map((id, offerIndex) => {
        if (id === null) return null;
        const structure = getStructure(id);
        return devFreeze({
          ...plan(structure),
          offerIndex,
          description: structure.description,
          price: PlanPurchaseDecisionSchema.parse(
            rules.evaluatePlanPurchase(
              PlanPurchaseContextSchema.parse({
                structure,
                system,
                marketAdjustment: player.equipment?.marketAdjustment ?? null,
                resources: player.inventory.resources,
              })
            )
          ).price,
          purchaseIntent: devFreeze({
            ...binding,
            stationEntityId: station!.id,
            offerIndex,
            structureDefinitionId: id,
          }),
        });
      })
    ),
    sites: devFreeze(
      construction.deployments.flatMap(link => {
        const site = construction.stations.find(station => station.id === link.stationId);
        if (!site || site.phase.kind !== 'pending') return [];
        return [
          devFreeze({
            entityId: link.entityId,
            stationId: site.id,
            structureDefinitionId: site.structureDefinitionId,
            name: site.name,
            remainingDays: -site.phase.progress,
          }),
        ];
      })
    ),
  });
}

/** Builder choices are presentation-owned, but the binding always comes from
 * its displayed inventory revision. Reusing it after any change is refused. */
export function createStartConstructionIntent(
  view: ConstructionView,
  planIndex: number,
  name: string,
  destinationSystemId: number | null
) {
  const plan = view.plans[planIndex];
  if (!plan) return null;
  return StartConstructionIntentSchema.parse({
    sessionRevision: view.sessionRevision,
    revision: view.revision,
    planIndex,
    structureDefinitionId: plan.structureDefinitionId,
    name,
    destinationSystemId,
  });
}
