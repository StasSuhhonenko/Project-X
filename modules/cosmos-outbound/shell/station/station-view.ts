import type { GameContent } from '../../world/content-schema';
import { currentSystem, stationById } from '../../world/content-view';
import type { GameState } from '../../world/game-state';

export type StationView = Readonly<{
  name: string;
  buyPrice: number;
  sellPrice: number;
  credits: number;
  cargo: number;
  capacity: number;
  commodity: string;
}>;

export function stationView(game: GameState, content: GameContent): StationView | null {
  if (game.travel.mode !== 'docked') return null;
  const station = stationById(currentSystem(game, content), game.travel.stationId)!;
  return {
    name: station.name,
    buyPrice: station.buyPrice,
    sellPrice: station.sellPrice,
    credits: game.credits,
    cargo: game.cargo,
    capacity: content.ship.cargoCapacity,
    commodity: content.commodity.name,
  };
}
