import type { AppStoreState } from '../../app/app-store';
import type { GameModule } from '../../content/game-module';
import { devFreeze } from '../../simulation/dev-checks';
import { selectPlayerEntity } from '../../simulation/model/world-state';
import type { CargoPod } from '../cargo/cargo-state';
import type { ContractAcceptanceResult } from './mission-rules';
import type { ContractOffer, ContractOfferRef } from './mission-state';
import { quoteContractAcceptance } from './missions';

export interface MissionView {
  readonly visitEntityId: ContractOfferRef['visitEntityId'];
  readonly systemId: ContractOfferRef['systemId'];
  readonly seed: ContractOfferRef['seed'];
  readonly surfaceMissionIndex: number;
  readonly offers: readonly Readonly<{
    ref: ContractOfferRef;
    offer: ContractOffer;
    acceptance: ContractAcceptanceResult | null;
  }>[];
  readonly contracts: readonly CargoPod[];
}

/** Keep the shallow subscription stable when a tick leaves mission inputs unchanged. */
export function selectMissionInputs(state: AppStoreState) {
  const world = state.world;
  if (!world?.missions) return null;
  const player = selectPlayerEntity(world);
  return {
    missions: world.missions,
    cargo: player.inventory.cargo,
    vesselId: player.definitionId,
    repairing: player.condition.repairing,
    status: world.status,
    stations: world.entities
      .filter(entity => entity.kind === 'station')
      .map(entity => entity.stationId)
      .join(','),
  };
}

/** Give presentation its own frozen copies and preserve module refusal text. */
export function selectMissionView(state: AppStoreState, game: GameModule): MissionView | null {
  const world = state.world,
    missions = world?.missions;
  if (!world || !missions || !game.rules.missions) return null;
  const offers = [
    ...(missions.planetOffer ? [{ kind: 'planet' as const, stationId: null, offer: missions.planetOffer }] : []),
    ...Object.entries(missions.stationOffers).flatMap(([stationId, offer]) =>
      offer && world.entities.some(entity => entity.kind === 'station' && entity.stationId === stationId)
        ? [{ kind: 'station' as const, stationId, offer }]
        : []
    ),
  ].map(({ kind, stationId, offer }) => {
    const ref: ContractOfferRef = devFreeze({
      visitEntityId: missions.visitEntityId,
      systemId: missions.systemId,
      seed: missions.seed,
      kind,
      stationId,
    });
    const acceptance = quoteContractAcceptance(world, game, ref);
    return devFreeze({
      ref,
      offer: devFreeze({ ...offer }),
      acceptance: acceptance && devFreeze({ ...acceptance }),
    });
  });
  const contracts = selectPlayerEntity(world).inventory.cargo.flatMap(pod =>
    pod.contract ? [devFreeze({ ...pod, contract: devFreeze({ ...pod.contract }) })] : []
  );
  return devFreeze({
    visitEntityId: missions.visitEntityId,
    systemId: missions.systemId,
    seed: missions.seed,
    surfaceMissionIndex: missions.surfaceMissionIndex,
    offers: devFreeze(offers),
    contracts: devFreeze(contracts),
  });
}
