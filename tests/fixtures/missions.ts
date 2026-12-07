/** Independent policy fixture. Test-only overrides always pass the real module
 * boundary; no unrestricted application-store setter is used. */
import demo from '../../modules/demo/public/game/module.json';
import { createAppStore } from '../../src/app/app-store';
import { createGameModule } from '../../src/content/game-module';
import type { CargoPods } from '../../src/features/cargo/cargo-state';
import type { MissionRules } from '../../src/features/missions/mission-rules';
import type { ContractOfferRef } from '../../src/features/missions/mission-state';
import type { GameRules } from '../../src/simulation/contracts/game-rules';
import { parseWorldState, selectPlayerEntity, type WorldState } from '../../src/simulation/model/world-state';
import { rules } from './quiet-demo-rules';

export function missionSession(
  policy: Partial<MissionRules> = {},
  extraRules: Partial<GameRules> = {},
  population = 0.03
) {
  const game = createGameModule(
    {
      ...demo,
      starts: demo.starts.map(start =>
        start.id === 'lifecycle-survey'
          ? { ...start, npcSpawn: { shipDefinitionId: 1, governmentId: 1, encounterId: 'station-patrol', seed: 7 } }
          : start
      ),
      commerce: { ...demo.commerce, slotCapacity: 10 },
      systems: demo.systems.map(system => ({ ...system, initialPopulationBillions: population })),
    },
    {
      ...rules,
      canDepart: ({ estimate, fuelBalance }) => fuelBalance >= estimate.fuelUnits,
      missions: {
        ...rules.missions!,
        createVisitMissions: context => {
          const generated = rules.missions!.createVisitMissions(context);
          const offer = { ...generated.planetOffer!, destinationSystemId: context.system.id };
          return {
            ...generated,
            planetOffer: offer,
            stationOffers: Object.fromEntries(context.stationIds.map(id => [id, offer])),
          };
        },
        ...policy,
      },
      ...extraRules,
    }
  );
  const store = createAppStore(game);
  store.getState().startGame('lifecycle-survey');
  const world = store.getState().world!;
  const ref = (kind: 'planet' | 'station' = 'planet'): ContractOfferRef => ({
    systemId: 3,
    seed: world.missions!.seed,
    visitEntityId: world.missions!.visitEntityId,
    kind,
    stationId: kind === 'planet' ? null : world.missions!.stationIds[0]!,
  });
  return { game, store, world, ref };
}
export function withCargo(world: WorldState, cargo: CargoPods): WorldState {
  const player = selectPlayerEntity(world);
  return parseWorldState({
    ...world,
    entities: world.entities.map(entity =>
      entity.id === player.id ? { ...player, inventory: { ...player.inventory, cargo } } : entity
    ),
  });
}
