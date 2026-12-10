/** Glyph preflight is shared with the authenticated HUD font. No route arithmetic. */
import type { GameModuleDefinition } from '@engine/content/schemas/game-module';
import type { RouteErrorKind, RouteView } from '@engine/features/travel/route-view';
import { devFreeze } from '@engine/simulation/dev-checks';
import { layoutHudText } from '../../../../shell/hud/hud-glyphs';
import { sourceNumberText } from '../../../../shell/source-number-text';
import { governmentLabel } from '../../../../world/government-names';
import { sourceMapLabel } from '../../../../world/unowned-world-content';
import { getTravelRestriction } from '../../travel-restrictions';
import { mapContent } from './map-content';

/** Select the BM1 source writer from host-owned failure facts. Geometry,
 * payment and strict reserve policy remain entirely in the simulation. */
export function isSourceMapFuelRefusal(
  kind: RouteErrorKind | null,
  status: RouteView['departureStatus'] | undefined,
  destinationSystemId: number | null = null,
  navigationExperience = 0
) {
  return (
    kind === 'departure' &&
    (status === 'rule-refused' || status === 'insufficient-fuel') &&
    !(
      status === 'rule-refused' &&
      destinationSystemId !== null &&
      getTravelRestriction(destinationSystemId, navigationExperience)
    )
  );
}

export function createMapReadModel(
  route: RouteView,
  hover: number | null,
  message: 'current' | 'navigation-error' | 'fuel-refusal' | 'travel-restriction',
  navigationExperience = 0,
  /** The presented name table, where the player's government carries its typed name. */
  governments: GameModuleDefinition['governments'] = []
) {
  const destination = route.destinations.find(d => d.systemId === hover);
  const current = hover === route.systemId;
  const quote = destination?.quote;
  let text = `You are currently in the ${route.currentSystemName} system.`;
  if (current) text = 'You are currently in this system.';
  if (!current && destination && quote?.status === 'estimated') {
    // `Symbol-3-96376.as:21` concatenates the raw distance in days.
    text = `It will take you ${sourceNumberText(quote.durationDays)} days to reach this destination.`;
  }
  const observation = route.governments?.find(row => row.systemId === hover);
  if (destination && route.governments) {
    if (!observation || observation.strength === null) text += ' You have not visited this system, no data is on file.';
    if (observation && observation.strength !== null) {
      const governmentName = governmentLabel(governments, observation.governmentId);
      if (governmentName === undefined) throw new Error('Map government name is unavailable.');
      text += ` Government: ${governmentName}, Population: ${observation.populationBillions} billion, Strength: ${observation.strength}`;
      if (observation.classificationId === 3) text += '. You currently own this system.';
      if (observation.classificationId !== 3) {
        if (observation.standing !== null && observation.standing >= 100)
          text += '. You have an Allied Treaty with this system.';
        // Hover uses <= 0, although entry colour uses < 0 in the source.
        if (observation.standing !== null && observation.standing <= 0)
          text += '. You have an Declaration of War against this system.';
        if (observation.standing === null || (observation.standing > 0 && observation.standing < 100))
          text += '. This system considers you a neutral party.';
      }
    }
  }
  if (message === 'navigation-error') text = 'NAVIGATIONAL ERROR: You are already in this system...';
  if (message === 'fuel-refusal') text = 'You have insufficient antimatter resources to travel to this system...';
  if (message === 'travel-restriction' && route.destinationSystemId !== null) {
    text = getTravelRestriction(route.destinationSystemId, navigationExperience)?.message ?? text;
  }
  const labels = new Map(
    route.destinations.map(destination => [
      `planet${destination.systemId}`,
      sourceMapLabel(destination.systemId, destination.name),
    ])
  );
  const texts: Readonly<Record<string, string>> = devFreeze(
    Object.fromEntries(
      mapContent.fields.map(({ field }) => [
        field.variable,
        field.variable === 'maptext' ? text : (labels.get(field.variable) ?? ''),
      ])
    )
  );
  mapContent.fields.forEach(({ field }) => layoutHudText(field, texts[field.variable] ?? ''));
  const markers = route.governments
    ? devFreeze(
        mapContent.markers.map(marker =>
          devFreeze({
            systemId: marker.systemId,
            classificationId: route.governments!.find(row => row.systemId === marker.systemId)?.classificationId ?? 7,
          })
        )
      )
    : devFreeze([]);
  return devFreeze({ texts, text, markers });
}
