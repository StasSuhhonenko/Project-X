import { describe, expect, it } from 'vitest';
import published from '../public/game/module.json';
import { formatDistance, formatSpeed, hudView } from '../shell/hud/hud-view';
import { GameContentSchema } from '../world/content-schema';
import { createNewGame, type GameState } from '../world/game-state';
import { distance } from '../world/geometry';

const content = GameContentSchema.parse(published);
const initial = createNewGame(content);
const flags = { mouseSteering: false, refusal: null };

describe('HUD true-unit projection', () => {
  it('formats speed and distance at unit boundaries', () => {
    expect(formatSpeed(999)).toBe('999 m/s');
    expect(formatSpeed(1000)).toBe('1.0 km/s');
    expect(formatSpeed(299_792_458 * 0.01)).toBe('0.010 c');
    expect(formatSpeed(299_792_458 * 0.2)).toBe('0.200 c');
    expect(formatDistance(999)).toBe('999 m');
    expect(formatDistance(1000)).toBe('1.0 km');
    expect(formatDistance(149_597_870_700)).toBe('1.000 AU');
  });

  it('shows UTC, content cargo units, credits, indicators and docking context', () => {
    const view = hudView(initial, null, flags, content);
    expect(view.dateTime).toBe(`${content.start.date.slice(0, 19).replace('T', ' ')} UTC`);
    expect(view.cargo).toBe(`0 / ${content.ship.cargoCapacity} t ${content.commodity.name}`);
    expect(view.credits).toBe(`${initial.credits.toLocaleString('en-US')} cr`);
    expect(view.interactionHint).toBe('E: undock');
    expect(view.selectedName).toBe('No selection');
    expect(view.selectedDistance).toBeNull();
    expect(view.mouseSteering).toBe('Mouse steering OFF');
    expect(view.cruise).toBe('Cruise OFF');
  });

  it('converts distance with both scale and clock rate and speed with scale only', () => {
    const station = content.systems[0]!.stations[1]!;
    const game: GameState = { ...initial, travel: { mode: 'cruise' }, ship: { ...initial.ship, speed: 2000 } };
    const view = hudView(game, station.id, { mouseSteering: true, refusal: 'Too far.' }, content);
    const scale = content.travelModes.cruise;
    expect(view.speed).toBe(formatSpeed(game.ship.speed * scale.speedScale));
    expect(view.selectedDistance).toBe(
      formatDistance(distance(game.ship.position, station.position) * scale.speedScale * scale.clockRate)
    );
    expect(view.selectedName).toBe(station.name);
    expect(view.interactionHint).toBe('E: dock');
    expect(view.mouseSteering).toBe('Mouse steering ON');
    expect(view.cruise).toBe('Cruise ON');
    expect(view.refusal).toBe('Too far.');
  });

  it('names rail stations, hints ports, ignores foreign ids and hides action hints during transit', () => {
    const system = content.systems[0]!;
    const game: GameState = { ...initial, travel: { mode: 'manoeuvre' } };
    expect(hudView(game, system.rails[0]!.stationIds[2]!, flags, content)).toMatchObject({
      selectedName: `${system.rails[0]!.name} · station 3`,
      interactionHint: 'E: engage rail',
    });
    expect(hudView(game, system.port.id, flags, content).interactionHint).toBe('E: use chord port');
    expect(hudView(game, content.systems[1]!.port.id, flags, content).selectedName).toBe('No selection');
    expect(
      hudView(
        { ...game, travel: { mode: 'port-transit', portId: system.port.id, elapsedSeconds: 0 } },
        system.port.id,
        flags,
        content
      ).interactionHint
    ).toBeNull();
  });
});
