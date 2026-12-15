/** Page-1-25841.as:966–985: access follows identity/geometry checks.
 * Selected actors follow their existing branch without a planet standing gate.
 * A held planet pass bypasses standing alone. */
import type { GameModuleDefinition } from '@engine/content/schemas/game-module';
import type { PlanetContactView, SelectedContactView } from '@engine/ui/contact-view';
import type { FleetView } from '@engine/ui/fleet-view';
import type { PlayerSpatialView } from '@engine/ui/player-spatial-view';
import type { SystemStandingView } from '@engine/ui/system-standing-view';
import { governmentLabel } from '../../../world/government-names';
import { isWormholeGenerator } from '../../construction/construction-rules';
import { hasPlanetPass } from '../../equipment/purchase-rules';
import { canHailPlanet } from './contact-eligibility';

/** Fleet orders require a live deployment; shared allegiance alone grants no control. */
export function fleetHailDeployment(
  entityId: string,
  fleet: Pick<FleetView, 'ordersAvailable' | 'deployments'> | null | undefined
): FleetView['deployments'][number] | null {
  if (!fleet?.ordersAvailable) return null;
  return fleet.deployments.find(link => link.entityId === entityId) ?? null;
}

/** Shared dispatch for planet clicks, H and selected-ship repeat clicks. Identity
 * is checked by the caller; geometry precedes access and refusal feedback. */
export function requestContactHail(
  contact: PlanetContactView | SelectedContactView,
  standing: SystemStandingView | null,
  player: PlayerSpatialView,
  definition: GameModuleDefinition,
  open: (route: 'planet' | 'selected', id: string) => void,
  refuse: (message: string) => void,
  heldTechnology: readonly (number | null)[] = []
): void {
  if (contact.kind === 'planet' && !canHailPlanet(contact, player, definition)) return;
  if (!canAccessHail(contact, standing, heldTechnology)) {
    if (contact.kind === 'planet') refuse(planetHailRefusal(contact, definition));
    return;
  }
  open(contact.kind === 'planet' ? 'planet' : 'selected', contact.id);
}

export function canAccessHail(
  contact: PlanetContactView | SelectedContactView,
  standing: SystemStandingView | null,
  heldTechnology: readonly (number | null)[] = []
): boolean {
  // Type 85 is intercepted by the route hail before ordinary contact access.
  if (contact.kind === 'station') return !isWormholeGenerator(contact.definitionId);
  if (contact.kind !== 'planet') return true;
  if (hasPlanetPass(heldTechnology)) return true;
  return standing?.systemId === contact.systemId && standing.value > 0;
}

/** Recovered type-13 event writer; population and strength are current-world facts. */
export function planetHailRefusal(contact: PlanetContactView, definition: GameModuleDefinition): string {
  const system = definition.systems.find(system => system.id === contact.systemId);
  if (!system) throw new Error('Missing hailed planet content.');
  const government = governmentLabel(definition.governments, system.governmentId);
  if (government === undefined || contact.strength === null || contact.populationBillions === null)
    throw new Error('Missing hailed planet scan facts.');
  return `This planet refuses to answer hails. A scan has revealed the following data...\nPlanet Name: ${system.name}\nGovernment: ${government}\nPopulation: ${contact.populationBillions} billion\nStrength: ${contact.strength}`;
}
