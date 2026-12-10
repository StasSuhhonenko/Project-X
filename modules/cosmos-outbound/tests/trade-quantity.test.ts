import { describe, expect, it } from 'vitest';
import { undock } from '../features/docking/docking';
import { buyMax, sellAll } from '../features/trade/trade';
import published from '../public/game/module.json';
import { GameContentSchema } from '../world/content-schema';
import { createNewGame } from '../world/game-state';

const content = GameContentSchema.parse(published);
const initial = createNewGame(content);
const station = content.systems[0]!.stations[0]!;

describe('trade quantity commands', () => {
  it('refuses a full hold or insufficient credits with the relevant reason', () => {
    expect(buyMax({ ...initial, cargo: content.ship.cargoCapacity }, content)).toEqual({
      ok: false,
      message: 'There is not enough cargo capacity.',
    });
    expect(buyMax({ ...initial, credits: 0 }, content)).toEqual({
      ok: false,
      message: 'There are not enough credits.',
    });
  });

  it('caps a maximum buy to the free hold and to affordable whole tons', () => {
    expect(buyMax({ ...initial, cargo: content.ship.cargoCapacity - 2 }, content)).toMatchObject({
      ok: true,
      state: { cargo: content.ship.cargoCapacity, credits: initial.credits - 2 * station.buyPrice },
    });
    expect(buyMax({ ...initial, credits: station.buyPrice * 2 + 1 }, content)).toMatchObject({
      ok: true,
      state: { cargo: 2, credits: 1 },
    });
  });

  it('sells the whole hold and refuses an empty hold', () => {
    expect(sellAll(initial, content)).toEqual({ ok: false, message: 'There is no cargo to sell.' });
    expect(sellAll({ ...initial, cargo: 3 }, content)).toMatchObject({
      ok: true,
      state: { cargo: 0, credits: initial.credits + station.sellPrice * 3 },
    });
  });

  it('keeps docking eligibility in the authoritative trade operation', () => {
    const result = undock(initial, content);
    if (!result.ok) throw new Error(result.message);
    expect(buyMax(result.state, content)).toEqual({ ok: false, message: 'Dock at a trading station to trade.' });
    expect(sellAll(result.state, content)).toEqual({ ok: false, message: 'Dock at a trading station to trade.' });
  });
});
