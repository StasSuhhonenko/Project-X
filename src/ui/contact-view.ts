/** Frozen contact projections for narrow host subscriptions and module inspection. */
import type { AppStoreState } from '../app/app-store';
import type { GameModuleDefinition } from '../content/schemas/game-module';
import { selectPopulation } from '../features/production/production';
import { devFreeze } from '../simulation/dev-checks';
import { canSelectNpc, selectPlayerEntity, selectSelectedWorldTarget } from '../simulation/model/world-state';

interface ContactIdentity {
  readonly id: string;
  readonly systemId: number;
  /** Contact minus player position in world units. Positive Y points down. */
  readonly relativeX: number;
  readonly relativeY: number;
}

export interface PlanetContactView extends ContactIdentity {
  readonly kind: 'planet';
  /** Current system strength and population in billions, when available. */
  readonly strength: number | null;
  readonly populationBillions: number | null;
}

/** Resolve static class and placement labels from the immutable module definition. */
export type SelectedContactView = ContactIdentity &
  (
    | { readonly kind: 'station'; readonly definitionId: number; readonly stationId: string }
    | {
        readonly kind: 'npc-ship';
        readonly definitionId: number;
        readonly displayName: string | null;
        readonly raceId: number | null;
        /** Current combat posture. A module may show a hostile ship's hail
         * differently or offer the player a way to ask it to stop. */
        readonly alert: 'peaceful' | 'combat';
        readonly targetsPlayer: boolean;
      }
  );

/** Project the live current-system planet, without retaining entity aliases. */
export function selectPlanetContactView(
  state: AppStoreState,
  definition: GameModuleDefinition
): PlanetContactView | null {
  const world = state.world;
  if (!world || world.status !== 'active') return null;
  const player = selectPlayerEntity(world);
  const planet = world.entities.find(
    entity => entity.kind === 'planet' && entity.location.systemId === player.location.systemId
  );
  if (!planet) return null;
  const system = definition.systems.find(system => system.id === planet.location.systemId);
  const strength =
    world.lifecycle.systemStrength.find(entry => entry.systemId === planet.location.systemId)?.value ??
    system?.initialStrength ??
    null;
  return devFreeze({
    kind: 'planet',
    id: planet.id,
    systemId: planet.location.systemId,
    strength,
    populationBillions: system ? selectPopulation(world, system) : null,
    relativeX: planet.location.position.x - player.location.position.x,
    relativeY: planet.location.position.y - player.location.position.y,
  });
}

/**
 * Selection owns contact identity. Condition/stock changes are intentionally
 * irrelevant to this bounded inspection capability, unlike the tactical view.
 * Destruction, deselection, travel and restoration use the authoritative lifecycle.
 */
export function selectSelectedContactView(state: AppStoreState): SelectedContactView | null {
  const world = state.world;
  if (!world || world.status !== 'active') return null;
  const contact = selectSelectedWorldTarget(world);
  if (!contact || !canSelectNpc(world, contact)) return null;
  const player = selectPlayerEntity(world);
  const identity = {
    id: contact.id,
    systemId: contact.location.systemId,
    definitionId: contact.definitionId,
    relativeX: contact.location.position.x - player.location.position.x,
    relativeY: contact.location.position.y - player.location.position.y,
  };
  if (contact.kind === 'station') {
    return devFreeze({ ...identity, kind: contact.kind, stationId: contact.stationId });
  }
  const shipIdentity = contact.encounter ?? contact.generation;
  return devFreeze({
    ...identity,
    kind: contact.kind,
    displayName: shipIdentity?.name ?? null,
    raceId: shipIdentity?.raceId ?? null,
    alert: contact.combat.alert,
    targetsPlayer: contact.navigation.targetEntityId === player.id,
  });
}
