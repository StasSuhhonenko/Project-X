/** Contact attachment lifecycle with the real transient controller. */
import type { ComponentProps, ReactElement } from 'react';
import { isValidElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import { GameModuleSchema } from '@engine/content/schemas/game-module';
import { createPixiSceneDefinition } from '@engine/rendering/pixi/configuration';
import { effectivePresentationDefinition } from '@engine/simulation/features/effective-stations';
import { ConstructionStateSchema } from '@engine/simulation/model/construction-state';
import { selectEquipmentView } from '@engine/ui/equipment-view';
import type { FleetView } from '@engine/ui/fleet-view';
import type { GameplayPresentationProps } from '@engine/ui/gameplay-presentation';
import type { VesselOfferView } from '@engine/ui/vessel-purchase-view';
import { createGameplayClient } from '../../../gameplay-client';
import pack from '../../../public/game/module.json';
import spatial from '../../../public/game/spatial.json';
import { rules } from '../../../rules';
import { DeferredPanel } from '../../../shell/deferred-panel';
import { createHudController } from '../../../shell/hud/hud-controller';
import { createOptionsController } from '../../../shell/options/options-controller';
import type { GameplayPresentationProps as Bm1PresentationProps } from '../../../shell/presentation-contract';
import { usePresentationClock } from '../../../shell/use-presentation-clock';
import { createFleetSelection } from '../../fleet/ui/fleet-selection';
import { createFleetManagementController } from '../../fleet/ui/management/fleet-management-controller';
import { MissionPanel } from '../../missions/ui/mission-panel';
import { MerchantPanel } from '../../trade/ui/merchant-panel';
import { ContactArtwork } from './contact-artwork';
import type { createContactController } from './contact-controller';
import { ContactPresentation } from './contact-presentation';

const hooks = vi.hoisted(() => ({
  values: [] as unknown[],
  cursor: 0,
  effects: [] as (() => unknown)[],
  dependencies: new Map<number, readonly unknown[]>(),
}));
vi.mock('react', async original => ({
  ...(await original<typeof import('react')>()),
  useState: (initial: unknown) => {
    const index = hooks.cursor++;
    if (!(index in hooks.values)) hooks.values[index] = initial;
    return [
      hooks.values[index],
      (next: unknown) => {
        hooks.values[index] = typeof next === 'function' ? next(hooks.values[index]) : next;
      },
    ];
  },
  useRef: (initial: unknown) => {
    const index = hooks.cursor++;
    return (hooks.values[index] ??= { current: initial });
  },
  useMemo: (compute: () => unknown, dependencies: readonly unknown[]) => {
    const index = hooks.cursor++;
    const prior = hooks.values[index] as { value: unknown; dependencies: readonly unknown[] } | undefined;
    if (prior && dependencies.every((value, i) => value === prior.dependencies[i])) return prior.value;
    const value = compute();
    hooks.values[index] = { value, dependencies };
    return value;
  },
  useCallback: (callback: unknown) => callback,
  useEffect: (effect: () => unknown, dependencies: readonly unknown[]) => {
    const index = hooks.cursor++;
    const prior = hooks.dependencies.get(index);
    if (!prior || dependencies.some((value, i) => value !== prior[i])) {
      hooks.effects.push(effect);
      hooks.dependencies.set(index, dependencies);
    }
  },
  useSyncExternalStore: (_subscribe: unknown, snapshot: () => unknown) => snapshot(),
}));
vi.mock('react-dom', () => ({ createPortal: (element: unknown) => element }));
vi.mock('../../../shell/use-presentation-clock', async importOriginal => ({
  usePresentationClock: vi.fn(
    (await importOriginal<typeof import('../../../shell/use-presentation-clock')>()).usePresentationClock
  ),
}));
afterEach(() => {
  hooks.values = [];
  hooks.cursor = 0;
  hooks.effects = [];
  hooks.dependencies.clear();
  vi.unstubAllGlobals();
});
type Props = Record<string, unknown> & { children?: unknown };
function elements(node: unknown): ReactElement<Props>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!isValidElement<Props>(node)) return [];
  return [node, ...elements(node.props.children)];
}
const definition = createPixiSceneDefinition(GameModuleSchema.parse(pack), spatial);
const offer: VesselOfferView = {
  intent: { sessionRevision: 1, playerDefinitionId: 1, systemId: 1, planetEntityId: 'entity-2', vesselDefinitionId: 7 },
  approval: null,
};
const fleet: FleetView = {
  ordersAvailable: true,
  entrySlotCount: 2,
  slotCursor: 3,
  deployments: [],
  ships: [],
  releaseOffers: [],
  acquisitionOffers: [
    {
      intent: { sessionRevision: 1, rosterRevision: 1, systemId: 1, planetEntityId: 'entity-2', vesselDefinitionId: 7 },
      decision: { price: { resourceId: 'latinum', amount: 3000 }, refusal: null },
    },
  ],
};
type Mutable<T> = { -readonly [K in keyof T]: T[K] };
function setup() {
  vi.stubGlobal('window', {
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    setInterval: vi.fn(),
    clearInterval: vi.fn(),
  });
  const props: Mutable<ComponentProps<typeof ContactPresentation>> = {
    definition,
    fleet,
    onAcquireFleetShip: vi.fn(),
    fleetMessage: null,
    planetContact: {
      id: 'entity-2',
      kind: 'planet',
      systemId: 1,
      relativeX: 0,
      relativeY: 0,
      strength: 100,
      populationBillions: 7,
    },
    selectedContact: null,
    available: true,
    overlay: {} as HTMLElement,
    onOpenChange: vi.fn(),
    playerSpatial: {
      x: 298,
      y: 195,
      headingDegrees: 0,
      width: 10,
      height: 10,
      boundsWidth: 10,
      boundsHeight: 10,
      zoom: 1,
    },
    commerce: { purchase: null, onPurchaseCargo: vi.fn() },
    shipyard: {
      vesselOffers: [offer],
      vesselPurchaseBusy: false,
      vesselPurchaseError: null,
      onPurchaseVessel: vi.fn(),
    },
    repairs: {
      repair: { repairing: false, hull: 100, shields: 100, cost: null, resourceId: null },
      onBeginRepair: vi.fn(),
    },
  };
  const render = () => {
    hooks.cursor = 0;
    hooks.effects = [];
    const tree = ContactPresentation(props);
    hooks.effects.forEach(effect => effect());
    return tree;
  };
  render();
  const controller = (hooks.values[0] as { value: ReturnType<typeof createContactController> }).value;
  controller.open('planet', 'entity-2');
  const listing = elements(render()).find(node => node.type === ContactArtwork)!;
  (listing.props.onPreviewShip as (id: number) => void)(7);
  const panel = () =>
    elements(render()).find(node => node.type === DeferredPanel && node.props.id === 'shipyard')!.props.panelProps as {
      onAcquireFleetShip: (intent: FleetView['acquisitionOffers'][number]['intent']) => void;
      onExit: () => void;
      fleetMessage: string | null;
    };
  return { props, render, controller, panel };
}

describe('Fleet acquisition contact lifecycle', () => {
  it.each([0, 2])('uses current planet population %s for the equipment-sale control', populationBillions => {
    const harness = setup();
    const game = createGameModule(pack, rules);
    const store = createAppStore(game);
    store.getState().startGame('earth-officer');
    harness.props.equipmentControls = { equipment: selectEquipmentView(store.getState(), game) };
    harness.props.planetContact = { ...harness.props.planetContact!, populationBillions };
    harness.panel().onExit();
    harness.render();
    harness.controller.open('planet', 'entity-2');
    const listing = elements(harness.render()).find(node => node.type === ContactArtwork)!;
    expect(typeof listing.props.onOpenEquipmentSale === 'function').toBe(populationBillions > 0);
  });
  it.each(['merchant', 'mission'] as const)('blends contact and its %s panel from the same authored frame', panel => {
    const harness = setup();
    const station = definition.systems
      .find(system => system.id === 1)!
      .stations.find(row => row.structureDefinitionId === 70)!;
    const selected = {
      kind: 'station',
      id: 'entity-150',
      stationId: station.id,
      definitionId: station.structureDefinitionId,
      systemId: 1,
      relativeX: 0,
      relativeY: 0,
    } as const;
    harness.props.selectedContact = selected;
    harness.props.onAcceptContract = vi.fn(() => true);
    harness.props.onNegotiateContract = vi.fn(() => true);
    harness.props.commerce = {
      ...harness.props.commerce,
      commodityMarket: {
        merchantEntityId: selected.id,
        merchantDefinitionId: selected.definitionId,
        stationId: station.id,
        kind: 'station',
        systemId: 1,
        rows: [],
      },
      onCargoTrade: vi.fn(() => null),
    };
    harness.render();
    harness.controller.open('selected', selected.id);
    harness.controller.advance();

    vi.mocked(usePresentationClock).mockReturnValueOnce(0.5);
    const artwork = elements(harness.render()).find(node => node.type === ContactArtwork)!;
    const svg = elements(ContactArtwork((artwork as ReactElement<ComponentProps<typeof ContactArtwork>>).props));
    const transform = 'translate(303 110) scale(0.3) translate(-303 -110)';
    expect(usePresentationClock).toHaveBeenLastCalledWith(
      true,
      13,
      harness.controller.advance,
      harness.controller.getSnapshot().revision,
      true
    );
    expect(svg[0]!.props['data-contact-scale']).toBe(20);
    expect(svg[1]!.props.transform).toBe(transform);

    const open = panel === 'merchant' ? artwork.props.onOpenMerchant : artwork.props.onOpenMission;
    (open as () => void)();
    vi.mocked(usePresentationClock).mockReturnValueOnce(0.5);
    const nodes = elements(harness.render());
    const subpanel =
      panel === 'merchant'
        ? MerchantPanel(
            nodes.find(node => node.type === DeferredPanel && node.props.id === 'merchant')!.props
              .panelProps as ComponentProps<typeof MerchantPanel>
          )
        : MissionPanel(
            (nodes.find(node => node.type === MissionPanel) as ReactElement<ComponentProps<typeof MissionPanel>>).props
          );
    expect(elements(subpanel)[1]!.props.transform).toBe(transform);
    expect(harness.controller.getSnapshot().scale).toBe(20);
  });

  it('routes a second pointer click and H from a successful station hail to type 25, consuming each activation once', () => {
    const harness = setup();
    const manager = createFleetManagementController();
    const alpha = definition.systems
      .find(system => system.id === 1)!
      .stations.find(station => station.name === 'Alpha Array')!;
    const selected = {
      kind: 'station',
      id: 'entity-150',
      stationId: alpha.id,
      definitionId: alpha.structureDefinitionId,
      systemId: 1,
      relativeX: 0,
      relativeY: 0,
    } as const;
    const accepted = vi.fn((station: typeof selected) =>
      manager.open(station.id, { stationEntityIds: [selected.id], rows: [], destinations: [] })
    );
    harness.props.overlay = { closest: () => null } as unknown as HTMLElement;
    harness.props.selectedContact = selected;
    harness.props.onHailStation = station => accepted(station as typeof selected);
    // The click that selects a station does not hail it (source release order).
    harness.props.worldActivation = { id: selected.id, kind: 'station', selectedBefore: false, sequence: 1 };
    harness.render();
    expect(accepted).not.toHaveBeenCalled();
    expect(manager.getSnapshot().attachment).toBeNull();
    harness.props.worldActivation = { id: selected.id, kind: 'station', selectedBefore: true, sequence: 2 };
    harness.render();
    expect(accepted).toHaveBeenCalledExactlyOnceWith(selected);
    expect(harness.controller.getSnapshot().route).toBeNull();
    expect(manager.getSnapshot().attachment?.stationEntityId).toBe(selected.id);
    manager.close();
    harness.render();
    expect(accepted).toHaveBeenCalledOnce();
    harness.props.hailRequest = 1;
    harness.render();
    expect(accepted).toHaveBeenCalledTimes(2);
  });

  it('keeps type 9 as the station fallback and routes type 85 after excluding pending scans', () => {
    const harness = setup();
    const ordinary = definition.systems
      .find(system => system.id === 1)!
      .stations.find(station => station.structureDefinitionId === 70)!;
    const selected = {
      kind: 'station',
      id: 'entity-150',
      stationId: ordinary.id,
      definitionId: ordinary.structureDefinitionId,
      systemId: 1,
      relativeX: 0,
      relativeY: 0,
    } as const;
    const accept = vi.fn(() => false);
    harness.props.overlay = { closest: () => null } as unknown as HTMLElement;
    harness.props.onHailStation = accept;
    harness.props.selectedContact = selected;
    harness.props.worldActivation = { id: selected.id, kind: 'station', selectedBefore: true, sequence: 1 };
    harness.render();
    expect(accept).toHaveBeenCalledOnce();
    const artwork = elements(harness.render()).find(node => node.type === ContactArtwork);
    expect(artwork?.props.model).toMatchObject({ plane: { id: 'UI-19' } });
    harness.controller.close();
    harness.props.worldActivation = { ...harness.props.worldActivation, sequence: 2, construction: 'pending' };
    harness.render();
    expect(harness.controller.getSnapshot().route).toBeNull();
    expect(accept).toHaveBeenCalledOnce();
    harness.props.selectedContact = { ...selected, definitionId: 85 };
    harness.props.hailRequest = 1;
    harness.render();
    expect(accept).toHaveBeenCalledTimes(2);
    expect(accept).toHaveBeenLastCalledWith(harness.props.selectedContact);
    expect(harness.controller.getSnapshot().route).toBeNull();
    harness.props.worldActivation = { id: selected.id, kind: 'station', selectedBefore: true, sequence: 3 };
    harness.render();
    expect(accept).toHaveBeenCalledTimes(3);
    expect(harness.controller.getSnapshot().route).toBeNull();
  });

  it('keeps the host placement through the Pixi binding and opens the constructed station ship listing', async () => {
    const harness = setup();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json(spatial))
    );
    const game = createGameModule(pack, rules);
    const client = await createGameplayClient(game, createOptionsController());
    const construction = ConstructionStateSchema.parse({
      revision: 1,
      nextStationSequence: 2,
      plans: Array(9).fill(null),
      stations: [
        {
          id: 'constructed-1',
          structureDefinitionId: 71,
          systemId: 1,
          name: 'Survey Annex',
          positionOffset: { x: 0, y: 0 },
          rotationDegrees: 0,
          destinationSystemId: null,
          phase: { kind: 'complete' },
        },
      ],
      deployments: [],
    });
    // Call only the binding layer. The contact harness below runs its real
    // activation effects and consumes the bound definition.
    const hostProps = { definition: effectivePresentationDefinition(construction, game) };
    const bind = client.GameplayPresentation as (
      props: GameplayPresentationProps
    ) => ReactElement<Bm1PresentationProps>;
    const bound = bind(hostProps as GameplayPresentationProps);
    expect(bound.props.definition.visuals).toEqual(definition.visuals);
    harness.props.definition = bound.props.definition;
    harness.props.overlay = { closest: () => null } as unknown as HTMLElement;
    const selected = {
      kind: 'station',
      id: 'entity-120',
      stationId: 'constructed-1',
      definitionId: 71,
      systemId: 1,
      relativeX: 0,
      relativeY: 0,
    } as const;
    const offeredShip: VesselOfferView = {
      ...offer,
      intent: { ...offer.intent, stationEntityId: selected.id, vesselDefinitionId: 6 },
    };
    harness.props.shipyard = { ...harness.props.shipyard, vesselOffers: [offeredShip] };
    harness.props.selectedContact = selected;
    harness.props.worldActivation = { id: selected.id, kind: 'station', selectedBefore: true, sequence: 1 };
    harness.render();
    const artwork = elements(harness.render()).find(node => node.type === ContactArtwork)!;
    expect(artwork.props.model).toMatchObject({
      texts: { stationname: 'Survey Annex - Earth Research' },
      asset: 'contact-station-71.svg',
    });
    expect(artwork.props.shipOffers).toEqual([null, offeredShip, null, null, null, null]);
  });

  it('hails an owned live ship into the fleet selection/panel instead of the provisional communication panel', () => {
    const harness = setup(),
      selection = createFleetSelection(),
      hud = createHudController();
    harness.props.overlay = { closest: () => null } as unknown as HTMLElement;
    harness.props.selectedContact = {
      kind: 'npc-ship',
      id: 'entity-3',
      definitionId: 7,
      raceId: null,
      displayName: 'Owned',
      alert: 'peaceful',
      targetsPlayer: false,
      systemId: 1,
      relativeX: 0,
      relativeY: 0,
    };
    harness.props.fleet = {
      ...fleet,
      deployments: [{ ownedShipId: 'owned-1', entityId: 'entity-3', orderId: null, slot: 2 }],
      ships: [
        {
          ownedShipId: 'owned-1',
          entityId: 'entity-3',
          definitionId: 7,
          name: 'Owned',
          systemId: 1,
          orderId: null,
          missionId: null,
        },
      ],
    };
    harness.props.onHailOwnedShip = id => {
      selection.add(id);
      hud.activate('fleet');
    };
    harness.props.hailRequest = 1;
    harness.render();
    expect(selection.getSnapshot().slots[0]).toBe('entity-3');
    expect(hud.getSnapshot()).toMatchObject({ section: 'fleet', menu: 2 });
    expect(harness.controller.getSnapshot().route).toBeNull();
    harness.props.hailRequest = 2;
    harness.render();
    expect(selection.getSnapshot().slots.filter(Boolean)).toEqual(['entity-3']);
  });
  it('fixes a hostile ship hail at the moment it opens and passes the apology request through', () => {
    const harness = setup();
    harness.props.overlay = { closest: () => null } as unknown as HTMLElement;
    const hostile = {
      kind: 'npc-ship',
      id: 'entity-3',
      definitionId: 7,
      raceId: null,
      displayName: 'Raider',
      alert: 'combat',
      targetsPlayer: true,
      systemId: 1,
      relativeX: 0,
      relativeY: 0,
    } as const;
    const onRequestStandDown = vi.fn(() => 'accepted' as const);
    harness.props.onRequestStandDown = onRequestStandDown;
    harness.props.selectedContact = hostile;
    harness.render();
    harness.props.hailRequest = 1;
    harness.render();
    expect(harness.controller.getSnapshot()).toMatchObject({ route: 'selected', hostility: 'apology' });
    // The ship calming down later does not rewrite the open panel.
    harness.props.selectedContact = { ...hostile, alert: 'peaceful', targetsPlayer: false };
    const artwork = elements(harness.render()).find(node => node.type === ContactArtwork)!;
    expect(artwork.props.model).toMatchObject({ hostility: 'apology', texts: { sell: 'Apologize' } });
    expect(artwork.props.onRequestStandDown).toBe(onRequestStandDown);
  });
  it('keeps refusal open, forwards its text and removes the communication clip only after roster publication', () => {
    const harness = setup();
    harness.panel().onAcquireFleetShip(fleet.acquisitionOffers[0]!.intent);
    expect(harness.props.onAcquireFleetShip).toHaveBeenCalledWith(fleet.acquisitionOffers[0]!.intent);
    harness.props.fleetMessage = 'You do not have enough latinum to buy this ship.';
    expect(harness.panel().fleetMessage).toBe(harness.props.fleetMessage);
    expect(harness.controller.getSnapshot().route).toBe('planet');
    harness.props.fleet = {
      ...fleet,
      ships: [
        {
          ownedShipId: 'owned-1',
          orderId: null,
          missionId: null,
          definitionId: 7,
          name: 'New ship',
          systemId: 1,
          entityId: 'entity-3',
        },
      ],
    };
    harness.render();
    expect(harness.controller.getSnapshot().route).toBeNull();
  });
  it('discards the attempt when Exit returns to the listing', () => {
    const harness = setup();
    harness.panel().onAcquireFleetShip(fleet.acquisitionOffers[0]!.intent);
    harness.panel().onExit();
    harness.props.fleet = {
      ...fleet,
      ships: [
        {
          ownedShipId: 'owned-1',
          orderId: null,
          missionId: null,
          definitionId: 7,
          name: 'New ship',
          systemId: 1,
          entityId: 'entity-3',
        },
      ],
    };
    harness.render();
    expect(harness.controller.getSnapshot().route).toBe('planet');
  });
});
