/** Frozen facts for attaching management to a station and displaying roster rows. */
import type { AppStoreState } from '../app/app-store';
import type { GameModule } from '../content/game-module';
import { devFreeze } from '../simulation/dev-checks';
import { canSendFleetToSystem, selectFleetManagementStations } from '../simulation/features/fleet-management';
import type { FleetState } from '../simulation/model/fleet-state';
import type { SystemStanding } from '../simulation/model/lifecycle-state';
import { selectSystemStandingView } from './system-standing-view';

export interface FleetManagementView {
  /** Eligible live stations in actor slot order, independent of selection. */
  readonly stationEntityIds: readonly string[];
  readonly destinations: readonly { readonly systemId: number; readonly sendable: boolean }[];
  readonly rows: readonly {
    readonly definitionId: number;
    readonly name: string;
    readonly systemId: number | null;
    readonly ownedShipId: string;
    readonly entityId: string | null;
    readonly missionId: string | null;
    /** Standing in the row's system. Stored rows and missing scopes have no value. */
    readonly standing: number | null;
  }[];
}

interface ManagementViewCache {
  readonly stationKey: string;
  readonly rowKey: string;
  readonly fleet: FleetState;
  readonly standing: readonly SystemStanding[];
  readonly view: FleetManagementView;
}
const views = new WeakMap<GameModule, ManagementViewCache>();

/** Recheck live access on every selection. Reproject rows only when their
 * owning components change, and reuse the view if a full-world parse produced
 * new component references with identical display facts. */
export function selectFleetManagementView(state: AppStoreState, game: GameModule): FleetManagementView | null {
  const world = state.world;
  const fleet = world?.fleet;
  const management = game.rules.fleet?.management;
  if (!world || !fleet || !management) return null;
  const stationEntityIds = selectFleetManagementStations(world, game).map(station => station.id);
  if (stationEntityIds.length === 0) return null;
  const stationKey = stationEntityIds.join(',');
  const standing = world.lifecycle.systemStanding;
  const cached = views.get(game);
  if (cached?.stationKey === stationKey && cached.fleet === fleet && cached.standing === standing) return cached.view;

  const deploymentIds = new Map(fleet.deployments.map(link => [link.ownedShipId, link.entityId]));
  const rows = devFreeze(
    fleet.ships.map(ship =>
      devFreeze({
        definitionId: ship.definitionId,
        name: ship.name,
        systemId: ship.systemId,
        ownedShipId: ship.id,
        entityId: deploymentIds.get(ship.id) ?? null,
        missionId: ship.missionId ?? null,
        standing: ship.systemId === null ? null : (selectSystemStandingView(state, ship.systemId)?.value ?? null),
      })
    )
  );
  const rowKey = JSON.stringify(rows);
  const view =
    cached?.stationKey === stationKey && cached.rowKey === rowKey
      ? cached.view
      : devFreeze({
          stationEntityIds: devFreeze(stationEntityIds),
          destinations:
            cached?.view.destinations ??
            devFreeze(
              management.declarations.destinationSystemIds.map(systemId =>
                devFreeze({
                  systemId,
                  sendable: canSendFleetToSystem(game, systemId),
                })
              )
            ),
          rows,
        });
  views.set(game, { stationKey, rowKey, fleet, standing, view });
  return view;
}
