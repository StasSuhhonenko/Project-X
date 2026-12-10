import type { GameContent } from '../../world/content-schema';
import { currentSystem, selectableObjects, type SelectableObject } from '../../world/content-view';
import type { GameState } from '../../world/game-state';
import type { Position } from '../../world/geometry';

/**
 * Map coordinates are SVG view-box units. World +x points right and +y down,
 * as in the main view, so a heading in degrees is also the clockwise rotation
 * of the ship marker.
 */
const MAP_WIDTH = 300;
const MAX_MAP_HEIGHT = 200;
const MIN_MAP_HEIGHT = 96;
const PADDING = 16;
/** A ship beyond the mapped area is pinned this far inside the frame. */
const EDGE = 6;

type MapPoint = Readonly<{ x: number; y: number }>;
export type MinimapMarker = Readonly<
  MapPoint & {
    id: string;
    name: string;
    kind: SelectableObject['kind'];
    selected: boolean;
    /** Rail stations stay unlabelled; other labels lean inward at the map's ends. */
    labelAnchor: 'start' | 'middle' | 'end' | null;
  }
>;
export type MinimapView = Readonly<{
  width: number;
  height: number;
  systemName: string;
  star: Readonly<MapPoint & { radius: number }>;
  planet: Readonly<MapPoint & { radius: number }>;
  rails: readonly Readonly<{ id: string; from: MapPoint; to: MapPoint }>[];
  markers: readonly MinimapMarker[];
  ship: Readonly<MapPoint & { heading: number; offMap: boolean }>;
  /** Selection follows the same rule as the main view: none while docked. */
  interactive: boolean;
}>;

const clamp = (value: number, low: number, high: number): number => Math.max(low, Math.min(high, value));

const labelAnchor = (x: number): 'start' | 'middle' | 'end' => {
  if (x < MAP_WIDTH / 3) return 'start';
  if (x > (MAP_WIDTH * 2) / 3) return 'end';
  return 'middle';
};

/** Whole-system overview, fitted to the system's content rather than the ship. */
export function minimapView(game: GameState, selectedId: string | null, content: GameContent): MinimapView {
  const system = currentSystem(game, content);
  const objects = selectableObjects(system);
  const extents = [
    ...objects.map(item => item.position),
    ...system.rails.flatMap(rail => [rail.start, rail.end]),
    ...[system.star, system.planet].flatMap(body => [
      { x: body.position.x - body.radius, y: body.position.y - body.radius },
      { x: body.position.x + body.radius, y: body.position.y + body.radius },
    ]),
  ];
  const xs = extents.map(point => point.x);
  const ys = extents.map(point => point.y);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  const spanX = Math.max(Math.max(...xs) - minX, 1);
  const spanY = Math.max(Math.max(...ys) - minY, 1);
  const scale = Math.min((MAP_WIDTH - 2 * PADDING) / spanX, (MAX_MAP_HEIGHT - 2 * PADDING) / spanY);
  const height = Math.max(MIN_MAP_HEIGHT, spanY * scale + 2 * PADDING);
  const project = (point: Position): MapPoint => ({
    x: (MAP_WIDTH - spanX * scale) / 2 + (point.x - minX) * scale,
    y: (height - spanY * scale) / 2 + (point.y - minY) * scale,
  });
  const ship = project(game.ship.position);
  const pinned = { x: clamp(ship.x, EDGE, MAP_WIDTH - EDGE), y: clamp(ship.y, EDGE, height - EDGE) };
  return {
    width: MAP_WIDTH,
    height,
    systemName: system.name,
    star: { ...project(system.star.position), radius: Math.max(4, system.star.radius * scale) },
    planet: { ...project(system.planet.position), radius: Math.max(2.5, system.planet.radius * scale) },
    rails: system.rails.map(rail => ({ id: rail.id, from: project(rail.start), to: project(rail.end) })),
    markers: objects.map(item => {
      const point = project(item.position);
      return {
        ...point,
        id: item.id,
        name: item.name,
        kind: item.kind,
        selected: item.id === selectedId,
        labelAnchor: item.kind === 'rail-station' ? null : labelAnchor(point.x),
      };
    }),
    ship: { ...pinned, heading: game.ship.heading, offMap: pinned.x !== ship.x || pinned.y !== ship.y },
    interactive: game.travel.mode !== 'docked',
  };
}

/** Map units around a marker that still select it. */
const MARKER_REACH = 9;

/** The nearest marker within reach of a map point. Markers crowd near the
 * central station, so distance rather than drawing order decides. */
export function minimapMarkerAt(view: MinimapView, x: number, y: number): string | null {
  return view.markers.reduce<{ id: string | null; distance: number }>(
    (best, marker) => {
      const distance = Math.hypot(marker.x - x, marker.y - y);
      return distance <= MARKER_REACH && distance < best.distance ? { id: marker.id, distance } : best;
    },
    { id: null, distance: Infinity }
  ).id;
}
