import { travelScale } from '../../features/clock/clock';
import type { GameContent } from '../../world/content-schema';
import { currentSystem, stationById } from '../../world/content-view';
import type { GameState } from '../../world/game-state';
import { distance, railStationPosition } from '../../world/geometry';

const LIGHT_SPEED = 299_792_458;
const ASTRONOMICAL_UNIT = 149_597_870_700;
const number = (value: number, digits = 0): string =>
  value.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });

export function formatSpeed(metresPerSecond: number): string {
  if (metresPerSecond < 1000) return `${number(metresPerSecond)} m/s`;
  if (metresPerSecond < LIGHT_SPEED * 0.01) return `${number(metresPerSecond / 1000, 1)} km/s`;
  return `${number(metresPerSecond / LIGHT_SPEED, 3)} c`;
}

export function formatDistance(metres: number): string {
  if (metres < 1000) return `${number(metres)} m`;
  if (metres < ASTRONOMICAL_UNIT * 0.01) return `${number(metres / 1000, 1)} km`;
  return `${number(metres / ASTRONOMICAL_UNIT, 3)} AU`;
}

export type HudFlags = Readonly<{ mouseSteering: boolean; refusal: string | null }>;
export type HudView = Readonly<{
  speed: string;
  mode: string;
  dateTime: string;
  credits: string;
  cargo: string;
  throttle: string;
  system: string;
  selectedName: string;
  selectedDistance: string | null;
  interactionHint: string | null;
  mouseSteering: string;
  cruise: string;
  refusal: string | null;
}>;
const MODE_LABELS: Record<GameState['travel']['mode'], string> = {
  docked: 'Docked',
  manoeuvre: 'Manoeuvring',
  cruise: 'Fusion cruise',
  'rail-approach': 'Rail approach',
  rail: 'Warp rail',
  'port-transit': 'Chord transit',
};

export function hudView(game: GameState, selectedId: string | null, flags: HudFlags, content: GameContent): HudView {
  const system = currentSystem(game, content);
  const station = stationById(system, selectedId);
  const rail = system.rails.find(item => selectedId !== null && item.stationIds.includes(selectedId));
  const port = system.port.id === selectedId ? system.port : null;
  const railIndex = rail && selectedId ? rail.stationIds.indexOf(selectedId) : -1;
  const selectedPosition = station?.position ?? port?.position ?? (rail ? railStationPosition(rail, railIndex) : null);
  const scale = travelScale(game, content);
  const selectedName =
    station?.name ?? port?.name ?? (rail ? `${rail.name} · station ${railIndex + 1}` : 'No selection');
  const freeFlight = game.travel.mode === 'manoeuvre' || game.travel.mode === 'cruise';
  const interactionHint =
    game.travel.mode === 'docked'
      ? 'E: undock'
      : !freeFlight
        ? null
        : station
          ? 'E: dock'
          : rail
            ? 'E: engage rail'
            : port
              ? 'E: use chord port'
              : null;
  const date = new Date(game.gameTimeSeconds * 1000);
  const dateTime = Number.isFinite(date.getTime())
    ? `${date.toISOString().slice(0, 19).replace('T', ' ')} UTC`
    : 'Date unavailable';
  return {
    speed: formatSpeed(game.ship.speed * scale.speedScale),
    mode: MODE_LABELS[game.travel.mode],
    dateTime,
    credits: `${number(game.credits)} cr`,
    cargo: `${number(game.cargo)} / ${number(content.ship.cargoCapacity)} t ${content.commodity.name}`,
    throttle: `${number(game.ship.throttle * 100)}%`,
    system: system.name,
    selectedName,
    selectedDistance: selectedPosition
      ? formatDistance(distance(game.ship.position, selectedPosition) * scale.speedScale * scale.clockRate)
      : null,
    interactionHint,
    mouseSteering: flags.mouseSteering ? 'Mouse steering ON' : 'Mouse steering OFF',
    cruise: game.travel.mode === 'cruise' ? 'Cruise ON' : 'Cruise OFF',
    refusal: flags.refusal,
  };
}
