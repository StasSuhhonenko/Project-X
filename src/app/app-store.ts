/**
 * Zustand application state with mutation encapsulated behind named actions.
 * The store owns session lifecycle and publication; pure simulation features
 * validate and calculate authoritative world transitions.
 */
import { z } from 'zod';
import { createStore, type StoreApi } from 'zustand/vanilla';
import type { GameModule } from '../content/game-module';
import { releaseAsteroid } from '../features/asteroids/asteroids';
import { discardCargo, type CargoDiscardIntent } from '../features/cargo/cargo-discard';
import type { ContractOfferRef } from '../features/missions/mission-state';
import { acceptContract, negotiateContract } from '../features/missions/missions';
import { setPowerAllocation } from '../features/power/power';
import type { PowerAllocationIntent } from '../features/power/power-state';
import { requestNpcStandDown, type StandDownOutcome } from '../features/stand-down/stand-down';
import {
  CargoTradeIntentSchema,
  resolveCargoTransferEnvironment,
  settleCargoTrade,
  type CargoTradeIntent,
  type CargoTradeRefusal,
} from '../features/trade/cargo-transactions';
import { purchaseResource } from '../features/trade/resource-purchase';
import { sellResource } from '../features/trade/resource-sale';
import { purchaseCargo } from '../features/trade/trade';
import type { ResourcePurchaseIntent, ResourcePurchaseResult, ResourceSaleIntent } from '../features/trade/trade-rules';
import { travelToSelectedDestination } from '../features/travel/travel';
import type { AcceptedLocalRoute } from '../features/travel/travel';
import { LocalRouteIntentSchema, type LocalRouteIntent } from '../features/travel/travel-request';
import { assertSaveable, createSaveSnapshot, parseSaveSnapshot, type SaveSnapshot } from '../persistence/save-snapshot';
import type { DestinationSelectionIntent } from '../simulation/commands/destination-selection';
import type { PlayerControls } from '../simulation/commands/player-controls';
import type { TextCommandIntent } from '../simulation/contracts/text-command';
import { advanceWorld as advanceWorldState } from '../simulation/features/advance-world';
import {
  deletePlan,
  purchasePlan,
  startConstruction,
  type DeletePlanIntent,
  type PlanPurchaseIntent,
  type StartConstructionIntent,
} from '../simulation/features/construction';
import { applyEquipmentIntent, initializeEquipment, type EquipmentIntent } from '../simulation/features/equipment';
import {
  acquireFleetShip,
  FleetAcquisitionIntentSchema,
  FleetReleaseIntentSchema,
  isFleetAcquisitionIntentCurrent,
  releaseFleetShip,
  type FleetAcquisitionIntent,
  type FleetReleaseIntent,
} from '../simulation/features/fleet';
import { applyFleetManagement, type FleetManagementIntent } from '../simulation/features/fleet-management';
import {
  issueFleetOrder,
  launchStowedFleet,
  publishFleetNotice,
  recallFleet,
  setFleetMission,
  type FleetLaunchIntent,
  type FleetMissionIntent,
  type FleetOrderIntent,
  type FleetRecallIntent,
} from '../simulation/features/fleet-orders';
import { beginPlayerRepair, cancelPlayerRepair } from '../simulation/features/repair';
import { initializeSystemVisit } from '../simulation/features/system-visit';
import { submitTextCommand } from '../simulation/features/text-command';
import { transport } from '../simulation/features/transport';
import {
  isVesselPurchaseIntentCurrent,
  purchaseVessel,
  VesselPurchaseIntentSchema,
  type VesselPurchaseIntent,
} from '../simulation/features/vessel-purchase';
import { replacedPlayerVessel } from '../simulation/features/vessel-replacement';
import { PlayerIdentityNamesSchema, type PlayerIdentityNames } from '../simulation/model/player-identity';
import { createStartingWorld } from '../simulation/model/world-construction';
import {
  selectPlayerEntity,
  selectWorldDestination,
  selectWorldTarget,
  type WorldState,
} from '../simulation/model/world-state';

export const AppScreenSchema = z.enum(['main-menu', 'game']);
export type AppScreen = z.infer<typeof AppScreenSchema>;

export interface AppState {
  readonly screen: AppScreen;
  readonly world: WorldState | null;
  /** Start identity retained only while a session can be retried. */
  readonly activeStartId: string | null;
  /** Remount presentation services after a restored world replaces a scene. */
  readonly sessionRevision: number;
}

export interface AppActions {
  discardCargo(intent: CargoDiscardIntent): { readonly effect: boolean } | null;
  purchasePlan(intent: PlanPurchaseIntent): boolean;
  deletePlan(intent: DeletePlanIntent): boolean;
  startConstruction(intent: StartConstructionIntent): boolean;
  issueFleetOrder(intent: FleetOrderIntent): boolean;
  setFleetMission(intent: FleetMissionIntent): boolean;
  manageFleet(intent: FleetManagementIntent): boolean;
  launchStowedFleet(intent?: FleetLaunchIntent): boolean;
  recallFleet(intent: FleetRecallIntent): boolean;
  publishFleetNotice(message: string): boolean;
  /** Prepared-art host uses the same acknowledgment/rollback lock as vessel replacement. */
  acquireFleetShip(intent: FleetAcquisitionIntent): WorldState | null;
  releaseFleetShip(intent: FleetReleaseIntent): boolean;
  acceptContract(ref: ContractOfferRef): boolean;
  negotiateContract(ref: ContractOfferRef): boolean;
  /** Combined Transport. Historical callback name retained for module clients. */
  transportToSurface(): boolean;
  /** Recompute Transport against the live world and lock an accepted preloaded refit. */
  transportToSurfaceWithRefit(expectedVesselDefinitionId: number): WorldState | null;
  startGame(startId: string, identity?: PlayerIdentityNames): void;
  restartGame(): void;
  returnToMenu(): void;
  advanceWorld(controls: Readonly<PlayerControls>): void;
  selectTarget(targetId: string | null): void;
  selectDestination(intent: DestinationSelectionIntent): void;
  travelToSelectedDestination(intent?: LocalRouteIntent, accepted?: AcceptedLocalRoute): WorldState | null;
  /** Revert only the exact arrival published by the last travel command. */
  rollbackFailedTravel(arrival: WorldState): void;
  finishTravel(arrival: WorldState): void;
  beginRepair(): void;
  cancelRepair(): void;
  equipmentCommand(intent: EquipmentIntent): void;
  purchaseCargo(quantityTons: number): void;
  tradeCargo(intent: CargoTradeIntent): CargoTradeRefusal | null;
  sellResource(intent: ResourceSaleIntent): boolean;
  purchaseResource(intent: ResourcePurchaseIntent): ResourcePurchaseResult | null;
  /** Ask a ship that targets the player to stop; the module decides. */
  requestNpcStandDown(entityId: string): StandDownOutcome;
  /** Apply optional text effects atomically; true only for changed values. */
  setPowerAllocation(intent: PowerAllocationIntent): boolean;
  releaseAsteroid(asteroidId: string): boolean;
  submitTextCommand(intent: TextCommandIntent): boolean;
  purchaseVessel(intent: VesselPurchaseIntent): WorldState | null;
  finishVesselPurchase(replacement: WorldState): void;
  rollbackVesselPurchase(replacement: WorldState): void;
  captureSaveSnapshot(): SaveSnapshot;
  restoreSaveSnapshot(input: unknown): void;
}

/** Complete read-only state shape observed by UI selectors and adapters. */
export type AppStoreState = AppState & AppActions;

/** Public store surface excludes Zustand's unrestricted `setState` mutation. */
export type AppStore = Pick<StoreApi<AppStoreState>, 'getState' | 'getInitialState' | 'subscribe'>;

/** Optional composition-root services for a store. */
export interface AppStoreOptions {
  /**
   * Fresh uint32 world-stream seed for each new or restarted session. The
   * browser supplies entropy (see `platform/browser/session-seed.ts`); omitted,
   * every start is reproducible, which tests and fixtures rely on.
   */
  readonly sessionSeed?: (() => number) | undefined;
}

/** The object is the private operation identity for one locked world swap. */
interface PendingWorldTransition {
  readonly kind: 'arrival' | 'vessel';
  readonly before: WorldState;
  readonly after: WorldState;
}

/** Create an isolated store, allowing deterministic tests and future save slots. */
export function createAppStore(gameModule: GameModule, options: AppStoreOptions = {}): AppStore {
  const { catalog, definition, rules } = gameModule;
  const zoomLevels = definition.gameplayZoomLevels;
  let pendingTransition: PendingWorldTransition | null = null;
  const transitionPending = () => pendingTransition !== null;
  const cargoEnvironment = resolveCargoTransferEnvironment(gameModule);
  // Gameplay commands cannot replace a terminal world or an exact transition
  // snapshot retained for renderer acknowledgment/rollback. Session recovery
  // and transition completion deliberately use their own identity guards.
  const activeWorld = (get: () => AppStoreState): WorldState | null => {
    if (transitionPending()) return null;
    const world = get().world;
    return world?.status === 'active' ? world : null;
  };
  /** A synchronous observer may acknowledge the transition, abandon its
   * session or start another operation. Only this lock and its exact live
   * world can be completed or undone. Clear the lock before notifying again. */
  const settleTransition = (
    transition: PendingWorldTransition,
    get: () => AppStoreState,
    rollback?: (state: { world: WorldState }) => void
  ): void => {
    if (pendingTransition !== transition || get().world !== transition.after) return;
    pendingTransition = null;
    rollback?.({ world: transition.before });
  };
  const completeTransition = (
    kind: PendingWorldTransition['kind'],
    after: WorldState,
    get: () => AppStoreState,
    rollback?: (state: { world: WorldState }) => void
  ): void => {
    const transition = pendingTransition;
    if (transition?.kind === kind && transition.after === after) settleTransition(transition, get, rollback);
  };
  /** Zustand publishes before notifying subscribers. If one throws, the view
   * lifecycle never receives a handle, so this call owns the initial recovery.
   * A rollback notification can fail too, after the original world is restored. */
  const publishTransition = (
    transition: PendingWorldTransition,
    get: () => AppStoreState,
    set: (state: { world: WorldState }) => void
  ): void => {
    pendingTransition = transition;
    try {
      set({ world: transition.after });
    } catch (error) {
      try {
        settleTransition(transition, get, set);
      } catch {
        // Preserve the original publication error for the lifecycle caller.
      }
      throw error;
    }
  };
  const requireActiveVessel = (world: WorldState, message: string) => {
    const vessel = catalog.getShipDefinition(selectPlayerEntity(world).definitionId);
    if (!vessel) throw new Error(message);
    return vessel;
  };
  /** Shared order transaction host: validate the whole candidate before the
   * only Zustand publication. All commands honor travel/refit rollback locks. */
  const fleetCommand = (
    get: () => AppStoreState,
    set: (state: { world: WorldState }) => void,
    operation: (world: WorldState) => WorldState | null
  ): boolean => {
    const world = activeWorld(get);
    if (!world || !get().activeStartId) return false;
    const next = operation(world);
    if (!next || next === world) return false;
    assertSaveable(next, get().activeStartId!, gameModule);
    set({ world: next });
    return true;
  };
  const computeTransport = (get: () => AppStoreState, expectedVesselDefinitionId?: number) => {
    const before = activeWorld(get);
    if (!before || !get().activeStartId) return null;
    const after = transport(before, gameModule);
    if (after === before) return null;
    // A refit commit must still replace the vessel with the previewed hull;
    // otherwise the caller reports that Transport has changed.
    if (
      expectedVesselDefinitionId !== undefined &&
      (!replacedPlayerVessel(before, after) || selectPlayerEntity(after).definitionId !== expectedVesselDefinitionId)
    )
      return null;
    assertSaveable(after, get().activeStartId!, gameModule);
    return { before, after };
  };
  const internalStore = createStore<AppStoreState>()((set, get) => ({
    screen: 'main-menu',
    world: null,
    activeStartId: null,
    sessionRevision: 0,
    issueFleetOrder: intent => fleetCommand(get, set, world => issueFleetOrder(world, gameModule, intent)),
    setFleetMission: intent => fleetCommand(get, set, world => setFleetMission(world, gameModule, intent)),
    manageFleet: intent => fleetCommand(get, set, world => applyFleetManagement(world, gameModule, intent)),
    launchStowedFleet: (intent = {}) => fleetCommand(get, set, world => launchStowedFleet(world, gameModule, intent)),
    recallFleet: intent => fleetCommand(get, set, world => recallFleet(world, gameModule, intent)),
    publishFleetNotice: message => fleetCommand(get, set, world => publishFleetNotice(world, gameModule, message)),
    startGame: (startId, identity) => {
      const start = definition.starts.find(candidate => candidate.id === startId);
      if (!start) throw new Error(`Unknown start ${startId} for module ${definition.id}.`);
      // Validate the complete edited identity before constructing or publishing
      // anything. All other initial facts remain the immutable start's values.
      const player =
        identity === undefined
          ? start.player
          : {
              ...start.player,
              identity: { ...PlayerIdentityNamesSchema.parse(identity), raceId: start.player.identity?.raceId ?? null },
            };
      // Clone and validate so each new session has independent state ownership.
      const system = definition.systems.find(candidate => candidate.id === start.player.systemId);
      if (!system) throw new Error(`Missing starting system ${start.player.systemId}.`);
      const vessel = catalog.getShipDefinition(start.player.entityDefinitionId);
      if (!vessel) throw new Error(`Missing starting vessel ${start.player.entityDefinitionId}.`);
      const weaponId = vessel.startingWeaponIds[0];
      const weapon = weaponId === null ? null : catalog.getWeaponDefinition(weaponId);
      if (weaponId !== null && !weapon) throw new Error(`Missing starting primary weapon ${weaponId}.`);
      const npcVessel = start.npcSpawn ? catalog.getShipDefinition(start.npcSpawn.shipDefinitionId) : undefined;
      if (start.npcSpawn && !npcVessel)
        throw new Error(`Missing starting NPC vessel ${start.npcSpawn.shipDefinitionId}.`);
      const world = createStartingWorld({
        fleet: rules.fleet,
        initialDate: definition.calendar.initialDate,
        player,
        system,
        npcSpawn: start.npcSpawn,
        initialPrimaryWeapon: weapon
          ? { weaponDefinitionId: weapon.id, initialCooldownFrames: weapon.cooldownFrames }
          : undefined,
        createStartingNpc: rules.createStartingNpc,
        npcDurability: npcVessel ? { hull: npcVessel.maximumHull, shields: npcVessel.maximumShields } : undefined,
        lifecycleDefinition: definition.lifecycle,
        standingDefaults: start.systemStandingDefaults,
        standingStartId: start.systemStandingDefaults?.length ? start.id : undefined,
        systems: definition.systems,
        progression: definition.progression,
        sessionSeed: options.sessionSeed?.(),
      });
      const initialized = initializeSystemVisit(
        initializeEquipment(world, gameModule, start.startingTechnologyWeaponIds),
        gameModule,
        startId
      );
      // A rejected start must retain an outstanding arrival and its rollback lock.
      pendingTransition = null;
      set({
        screen: 'game',
        activeStartId: startId,
        sessionRevision: get().sessionRevision + 1,
        world: initialized,
      });
    },
    restartGame: () => {
      const startId = get().activeStartId;
      if (!startId) throw new Error('No active start is available to restart.');
      get().startGame(startId);
    },
    returnToMenu: () => {
      pendingTransition = null;
      set({ screen: 'main-menu', world: null, activeStartId: null });
    },
    captureSaveSnapshot: () => {
      const { world, activeStartId } = get();
      if (!world || !activeStartId) throw new Error('No game session is available to save.');
      if (pendingTransition?.kind === 'arrival') throw new Error('Travel must finish before saving.');
      if (pendingTransition?.kind === 'vessel') throw new Error('Vessel replacement must finish before saving.');
      return createSaveSnapshot(world, activeStartId, gameModule);
    },
    restoreSaveSnapshot: input => {
      // All schema and selected-content checks finish before any live state changes.
      const snapshot = parseSaveSnapshot(input, gameModule);
      pendingTransition = null;
      set({
        screen: 'game',
        activeStartId: snapshot.startId,
        world: snapshot.world,
        sessionRevision: get().sessionRevision + 1,
      });
    },
    selectTarget: targetId => {
      const world = activeWorld(get);
      if (!world) return;
      set({ world: selectWorldTarget(world, targetId) });
    },
    selectDestination: intent => {
      const world = activeWorld(get);
      if (!world) return;
      const next = selectWorldDestination(
        world,
        intent,
        definition.systems.map(system => system.id)
      );
      if (next !== world) set({ world: next });
    },
    purchasePlan: intent => {
      const world = activeWorld(get);
      if (!world) return false;
      const next = purchasePlan(world, gameModule, get().sessionRevision, intent);
      if (next === world) return false;
      set({ world: next });
      return true;
    },
    deletePlan: intent => {
      const world = activeWorld(get);
      if (!world) return false;
      const next = deletePlan(world, gameModule, get().sessionRevision, intent);
      if (next === world) return false;
      set({ world: next });
      return true;
    },
    startConstruction: intent => {
      const world = activeWorld(get);
      if (!world) return false;
      const next = startConstruction(world, gameModule, get().sessionRevision, intent);
      if (next === world) return false;
      set({ world: next });
      return true;
    },
    travelToSelectedDestination: (intent, accepted) => {
      const world = activeWorld(get);
      if (!world) return null;
      if (intent) {
        const parsed = LocalRouteIntentSchema.safeParse(intent);
        if (!parsed.success || parsed.data.sessionRevision !== get().sessionRevision) return null;
        intent = parsed.data;
      }
      const vessel = requireActiveVessel(world, 'Active travel vessel definition is unavailable.');
      let next = travelToSelectedDestination(
        world,
        {
          content: definition.content,
          governments: definition.governments,
          systems: definition.systems,
          progression: definition.progression,
          vessel,
          rules,
          resourceIds: definition.resources.map(resource => resource.id),
          daysPerMajor: definition.calendar.daysPerMajor,
          lifecycle: definition.lifecycle,
        },
        intent ?? { kind: 'selected-map' },
        accepted
      );
      if (next === world) return null;
      if (intent && next.entities.find(entity => entity.kind === 'planet')?.id === intent.originPlanetEntityId) {
        set({ world: next });
        return null;
      }
      next = initializeSystemVisit(next, gameModule, get().activeStartId);
      if (rules.production) assertSaveable(next, get().activeStartId!, gameModule);
      publishTransition({ kind: 'arrival', before: world, after: next }, get, set);
      return next;
    },
    rollbackFailedTravel: arrival => completeTransition('arrival', arrival, get, set),
    finishTravel: arrival => completeTransition('arrival', arrival, get),
    beginRepair: () => {
      const world = activeWorld(get);
      if (!world) return;
      const player = selectPlayerEntity(world);
      const vessel = requireActiveVessel(world, 'Active repair definitions are unavailable.');
      const system = definition.systems.find(candidate => candidate.id === player.location.systemId);
      if (!system) throw new Error('Active repair definitions are unavailable.');
      const next = beginPlayerRepair(world, { vessel, system, rules, progression: definition.progression });
      if (next !== world) set({ world: next });
    },
    cancelRepair: () => {
      const world = activeWorld(get);
      if (!world) return;
      const next = cancelPlayerRepair(world);
      if (next !== world) set({ world: next });
    },
    equipmentCommand: intent => {
      if (transitionPending()) return;
      // Preserve equipment's parse-before-status contract: malformed intents
      // throw in an existing terminal session; valid ones are refused by the
      // feature. Missing sessions and pending transitions still short-circuit.
      const { world, sessionRevision, activeStartId } = get();
      if (!world || !activeStartId) return;
      const next = applyEquipmentIntent(world, gameModule, sessionRevision, intent);
      if (next === world) return;
      assertSaveable(next, activeStartId, gameModule);
      set({ world: next });
    },
    purchaseCargo: quantityTons => {
      const world = activeWorld(get);
      if (!world) return;
      const vessel = requireActiveVessel(world, 'Active trade vessel definition is unavailable.');
      const next = purchaseCargo(world, vessel, quantityTons, cargoEnvironment);
      if (next !== world) set({ world: next });
    },
    acceptContract: ref => {
      const world = activeWorld(get);
      if (!world) return false;
      const next = acceptContract(world, gameModule, ref);
      if (next === world) return false;
      assertSaveable(next, get().activeStartId!, gameModule);
      set({ world: next });
      return true;
    },
    negotiateContract: ref => {
      const world = activeWorld(get);
      if (!world) return false;
      const next = negotiateContract(world, gameModule, ref);
      if (next === world) return false;
      assertSaveable(next, get().activeStartId!, gameModule);
      set({ world: next });
      return true;
    },
    transportToSurface: () => {
      const candidate = computeTransport(get);
      if (!candidate) return false;
      set({ world: candidate.after });
      return true;
    },
    transportToSurfaceWithRefit: expectedVesselDefinitionId => {
      const candidate = computeTransport(get, expectedVesselDefinitionId);
      if (!candidate) return null;
      publishTransition({ kind: 'vessel', ...candidate }, get, set);
      return candidate.after;
    },
    requestNpcStandDown: entityId => {
      const world = activeWorld(get);
      if (!world || typeof entityId !== 'string') return 'unavailable';
      const result = requestNpcStandDown(world, entityId, rules);
      if (result.world !== world) set({ world: result.world });
      return result.outcome;
    },
    tradeCargo: input => {
      const world = activeWorld(get);
      if (!world) return 'unavailable';
      // Cargo controls use a refusal result for malformed or stale requests.
      const intent = CargoTradeIntentSchema.safeParse(input);
      if (!intent.success || !definition.commerce) return 'unavailable';
      const vessel = catalog.getShipDefinition(selectPlayerEntity(world).definitionId);
      if (!vessel) return 'unavailable';
      const result = settleCargoTrade(
        world,
        { cargoCapacityTons: vessel.cargoCapacity, ...cargoEnvironment },
        intent.data
      );
      if (result.world !== world) set({ world: result.world });
      return result.refusal;
    },
    discardCargo: input => {
      const world = activeWorld(get);
      if (!world || !definition.commerce) return null;
      const result = discardCargo(world, definition.commerce.slotCapacity, input);
      if (!result) return null;
      const effect = z.boolean().parse(
        rules.cargoDiscardEffect
          ? rules.cargoDiscardEffect({
              cargo: selectPlayerEntity(world).inventory.cargo,
              slots: input.slots,
            })
          : false
      );
      if (result.world !== world) set({ world: result.world });
      return { effect };
    },
    setPowerAllocation: intent => {
      const world = activeWorld(get);
      if (!world) return false;
      const next = setPowerAllocation(world, gameModule, intent);
      if (next === world) return false;
      set({ world: next });
      return true;
    },
    releaseAsteroid: asteroidId => {
      const world = activeWorld(get);
      if (!world) return false;
      const next = releaseAsteroid(world, gameModule, asteroidId);
      if (next === world) return false;
      set({ world: next });
      return true;
    },
    submitTextCommand: intent => {
      const world = activeWorld(get);
      if (!world) return false;
      const outcome = submitTextCommand(world, gameModule, intent);
      if (outcome.changed) set({ world: outcome.world });
      return outcome.changed;
    },
    purchaseResource: intent => {
      const world = activeWorld(get);
      if (!world) return null;
      const outcome = purchaseResource(world, gameModule, intent);
      if (outcome.world !== world) set({ world: outcome.world });
      return outcome.result;
    },
    sellResource: intent => {
      const world = activeWorld(get);
      if (!world) return false;
      const next = sellResource(world, gameModule, intent);
      if (next === world) return false;
      set({ world: next });
      return true;
    },
    acquireFleetShip: input => {
      const world = activeWorld(get);
      const intent = FleetAcquisitionIntentSchema.safeParse(input);
      const { sessionRevision, activeStartId } = get();
      if (
        !world ||
        !activeStartId ||
        !intent.success ||
        !isFleetAcquisitionIntentCurrent(world, sessionRevision, intent.data)
      )
        return null;
      const next = acquireFleetShip(world, gameModule, intent.data);
      if (!next) return null;
      assertSaveable(next, activeStartId, gameModule);
      publishTransition({ kind: 'vessel', before: world, after: next }, get, set);
      return next;
    },
    releaseFleetShip: input => {
      const world = activeWorld(get);
      const intent = FleetReleaseIntentSchema.safeParse(input);
      const { sessionRevision, activeStartId } = get();
      if (!world || !activeStartId || !intent.success || intent.data.sessionRevision !== sessionRevision) return false;
      const next = releaseFleetShip(world, gameModule, intent.data);
      if (!next) return false;
      assertSaveable(next, activeStartId, gameModule);
      set({ world: next });
      return true;
    },
    purchaseVessel: input => {
      if (transitionPending()) return null;
      // Match the vessel preflight lifecycle: malformed programmer input throws;
      // well-formed stale offers return null. Cargo controls instead consume a
      // refusal result, so their safeParse contract is deliberately different.
      const intent = VesselPurchaseIntentSchema.parse(input);
      const world = activeWorld(get);
      const { sessionRevision, activeStartId } = get();
      if (!world || !activeStartId || !isVesselPurchaseIntentCurrent(world, sessionRevision, intent)) return null;
      const replacement = purchaseVessel(world, gameModule, intent.vesselDefinitionId, intent.stationEntityId);
      if (replacement === world) return null;
      // Include selected-content/save validation before debit publication.
      assertSaveable(replacement, activeStartId, gameModule);
      publishTransition({ kind: 'vessel', before: world, after: replacement }, get, set);
      return replacement;
    },
    finishVesselPurchase: replacement => completeTransition('vessel', replacement, get),
    rollbackVesselPurchase: replacement => completeTransition('vessel', replacement, get, set),
    advanceWorld: controls => {
      // Readiness must retain the exact committed world for rollback. Commands,
      // canvas picking and a scheduler racing a view callback cannot replace it.
      const world = activeWorld(get);
      if (!world) return;
      set({
        world: advanceWorldState({
          world,
          controls,
          zoomLevels,
          combatGeometry: definition.combatGeometry,
          definitions: catalog,
          rules,
          systems: definition.systems,
          progression: definition.progression,
          lifecycle: definition.lifecycle,
        }),
      });
    },
  }));

  // Return a new facade instead of merely narrowing the TypeScript type. Raw
  // `setState` is therefore absent at runtime as well as inaccessible in types.
  return Object.freeze({
    getState: internalStore.getState,
    getInitialState: internalStore.getInitialState,
    subscribe: internalStore.subscribe,
  });
}
