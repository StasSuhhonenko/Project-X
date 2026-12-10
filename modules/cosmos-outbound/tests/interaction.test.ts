import { describe, expect, it } from 'vitest';
import { undock } from '../features/docking/docking';
import { interact } from '../features/interaction/interaction';
import published from '../public/game/module.json';
import { GameContentSchema } from '../world/content-schema';
import { createNewGame, type GameState } from '../world/game-state';
import { headingTowards, railStationPosition } from '../world/geometry';

const content = GameContentSchema.parse(published);
const system = content.systems[0]!;
const initial = createNewGame(content);
const flying = (): GameState => {
  const result = undock(initial, content);
  if (!result.ok) throw new Error(result.message);
  return result.state;
};

describe('context interaction', () => {
  it('undocks without a selection and routes a trading station to docking', () => {
    const result = interact(initial, null, content);
    expect(result.ok && result.state.travel.mode).toBe('manoeuvre');
    const station = system.stations[0]!;
    const state = { ...flying(), ship: { ...initial.ship, position: station.position } };
    expect(interact(state, station.id, content)).toMatchObject({
      ok: true,
      state: { travel: { mode: 'docked', stationId: station.id } },
    });
    expect(interact(flying(), system.stations[1]!.id, content)).toMatchObject({
      ok: false,
      message: expect.stringContaining('range'),
    });
  });

  it('routes a selected rail station through range and heading rules', () => {
    const rail = system.rails[0]!;
    const position = railStationPosition(rail, 0);
    const state = { ...flying(), ship: { ...initial.ship, position, heading: headingTowards(rail.start, rail.end) } };
    expect(interact(state, rail.stationIds[0]!, content)).toMatchObject({
      ok: true,
      state: { travel: { mode: 'rail-approach' } },
    });
    expect(interact(flying(), rail.stationIds[0]!, content)).toMatchObject({ ok: false });
  });

  it('routes the local port and refuses missing, unknown or foreign ids', () => {
    const state = { ...flying(), ship: { ...initial.ship, position: system.port.position } };
    expect(interact(state, system.port.id, content)).toMatchObject({
      ok: true,
      state: { travel: { mode: 'port-transit' } },
    });
    expect(interact(state, null, content)).toEqual({ ok: false, message: 'Select a station or port first.' });
    [
      'unknown',
      content.systems[1]!.stations[0]!.id,
      content.systems[1]!.rails[0]!.stationIds[0]!,
      content.systems[1]!.port.id,
    ].forEach(id => {
      expect(interact(state, id, content)).toEqual({ ok: false, message: 'Select a station or port in this system.' });
    });
  });
});
