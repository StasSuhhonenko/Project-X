/** Docked trades settle whole tons and credits together, enforcing capacity and cargo ownership. */
import type { GameContent } from '../../world/content-schema';
import { currentSystem, stationById } from '../../world/content-view';
import type { CommandResult, GameState } from '../../world/game-state';

export function trade(state: GameState, side: 'buy' | 'sell', quantity: number, content: GameContent): CommandResult {
  if (state.travel.mode !== 'docked') return { ok: false, message: 'Dock at a trading station to trade.' };
  if (!Number.isSafeInteger(quantity) || quantity <= 0)
    return { ok: false, message: 'Choose a positive whole number of tons.' };
  const stationId = state.travel.stationId;
  const station = stationById(currentSystem(state, content), stationId)!;
  const cost = quantity * (side === 'buy' ? station.buyPrice : station.sellPrice);
  if (!Number.isSafeInteger(cost)) return { ok: false, message: 'That trade is too large.' };
  if (side === 'buy') {
    if (quantity > content.ship.cargoCapacity - state.cargo)
      return { ok: false, message: 'There is not enough cargo capacity.' };
    if (cost > state.credits) return { ok: false, message: 'There are not enough credits.' };
    return { ok: true, state: { ...state, credits: state.credits - cost, cargo: state.cargo + quantity } };
  }
  if (quantity > state.cargo) return { ok: false, message: 'There is not enough cargo to sell.' };
  if (!Number.isSafeInteger(state.credits + cost)) return { ok: false, message: 'That trade is too large.' };
  return { ok: true, state: { ...state, credits: state.credits + cost, cargo: state.cargo - quantity } };
}

export function buyMax(state: GameState, content: GameContent): CommandResult {
  if (state.travel.mode !== 'docked') return trade(state, 'buy', 1, content);
  const capacity = content.ship.cargoCapacity - state.cargo;
  if (capacity === 0) return { ok: false, message: 'There is not enough cargo capacity.' };
  const station = stationById(currentSystem(state, content), state.travel.stationId)!;
  const affordable = station.buyPrice === 0 ? capacity : Math.floor(state.credits / station.buyPrice);
  if (affordable === 0) return { ok: false, message: 'There are not enough credits.' };
  return trade(state, 'buy', Math.min(affordable, capacity), content);
}

export function sellAll(state: GameState, content: GameContent): CommandResult {
  if (state.travel.mode !== 'docked') return trade(state, 'sell', 1, content);
  if (state.cargo === 0) return { ok: false, message: 'There is no cargo to sell.' };
  return trade(state, 'sell', state.cargo, content);
}
