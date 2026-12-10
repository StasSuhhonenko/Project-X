/** Headings are degrees on the flight plane: zero points along negative Y and
 * increases clockwise. This matches the engine's Three.js camera mapping to negative Z. */
import type { RailContent } from './content-schema';

export type Position = Readonly<{ x: number; y: number }>;
export const normalizeHeading = (degrees: number): number => ((degrees % 360) + 360) % 360;
export const headingDifference = (from: number, to: number): number => normalizeHeading(to - from + 180) - 180;
export const distance = (from: Position, to: Position): number => Math.hypot(to.x - from.x, to.y - from.y);
export const headingTowards = (from: Position, to: Position): number =>
  normalizeHeading((Math.atan2(to.x - from.x, from.y - to.y) * 180) / Math.PI);
/** Within 90 degrees either side of the nose; true at zero distance. */
export const inFront = (from: Position, heading: number, to: Position): boolean =>
  distance(from, to) === 0 || Math.abs(headingDifference(heading, headingTowards(from, to))) <= 90;
export const interpolatePosition = (from: Position, to: Position, fraction: number): Position => ({
  x: from.x + (to.x - from.x) * fraction,
  y: from.y + (to.y - from.y) * fraction,
});
export const railStationPosition = (rail: RailContent, index: number): Position =>
  interpolatePosition(rail.start, rail.end, index / (rail.stationIds.length - 1));
export const moveAlongHeading = (position: Position, heading: number, metres: number): Position => ({
  x: position.x + Math.sin((heading * Math.PI) / 180) * metres,
  y: position.y - Math.cos((heading * Math.PI) / 180) * metres,
});
