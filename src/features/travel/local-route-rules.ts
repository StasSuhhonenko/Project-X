import type { Position, UnsequencedNotice } from '../../simulation/model/entity-components';
import type { ProgressionState } from '../../simulation/model/progression-state';
import type { LocalRouteObjectState } from './local-route-state';

export interface LocalRouteObjectDefinition {
  readonly id: string;
  readonly systemId: number;
  readonly positionOffset: Position;
  readonly initialAperturePercent: number;
  readonly aperture: Readonly<{ minimumPercent: number; stepPercent: number }>;
}
export interface LocalRouteObjectFacts {
  readonly systemId: number;
  readonly object: LocalRouteObjectState;
  readonly ageTicks: number;
  readonly position: Position;
  readonly playerDefinitionId: number;
  readonly playerPosition: Position;
  readonly playerHeadingDegrees: number;
  readonly cameraZoom: number;
}
export type LocalRouteDecision =
  | Readonly<{ kind: 'unavailable' }>
  | Readonly<{ kind: 'refused'; notice: UnsequencedNotice }>
  | Readonly<{ kind: 'route'; destinationSystemId: number }>;
export interface LocalRouteRules {
  readonly objects: readonly LocalRouteObjectDefinition[];
  readonly stationStructureDefinitionIds: readonly number[];
  updateAperture(facts: LocalRouteObjectFacts): Readonly<{ aperturePercent: number; opened: boolean }>;
  resolveRelease(facts: LocalRouteObjectFacts & Readonly<{ progression: ProgressionState | null }>): LocalRouteDecision;
}
