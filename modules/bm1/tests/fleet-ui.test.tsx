/** UI command dispatch and source writers, exercised through actual component
 * callbacks. Browser raster/focus acceptance remains in the C11 handoff. */
import type { ComponentProps, ReactElement } from 'react';
import { isValidElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GameModuleSchema } from '@engine/content/schemas/game-module';
import type { FleetView } from '@engine/ui/fleet-view';
import type { VesselOfferView } from '@engine/ui/vessel-purchase-view';
import { equipmentAsset, equipmentContent } from '../features/equipment/ui/equipment-content';
import { EquipmentSale, equipmentSaleAssets } from '../features/equipment/ui/equipment-sale';
import { ShipyardPreview } from '../features/shipyard/ui/shipyard-preview';
import { MapArtwork } from '../features/travel/ui/map/map-artwork';
import { mapContent } from '../features/travel/ui/map/map-content';
import { createMapController } from '../features/travel/ui/map/map-controller';
import pack from '../public/game/module.json';
import { HudGlyphField } from '../shell/hud/hud-glyphs';
import { createStatusReadModel, fleetStatisticsCount } from '../shell/hud/status-read-model';
import { SourceControl } from '../shell/source-control';

const hooks = vi.hoisted(() => ({ values: [] as unknown[], cursor: 0 }));
vi.mock('react', async original => ({
  ...(await original<typeof import('react')>()),
  useId: () => 'fleet-ui',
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
}));
afterEach(() => {
  hooks.values = [];
  hooks.cursor = 0;
});
type Mutable<T> = { -readonly [K in keyof T]: T[K] };
type Props = Record<string, unknown> & { children?: unknown };
function elements(node: unknown): ReactElement<Props>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!isValidElement<Props>(node)) return [];
  return [node, ...elements(node.props.children)];
}
const control = (tree: unknown, label: string) =>
  elements(tree).find(node => node.type === SourceControl && node.props.label === label)!;
const activate = (node: ReactElement<Props>) => (node.props.onActivate as () => void)();
const field = (tree: unknown, variable: string) =>
  elements(tree).find(
    node => node.type === HudGlyphField && (node.props.field as { variable: string }).variable === variable
  )!.props.text;
const definition = GameModuleSchema.parse(pack);
const selfOffer: VesselOfferView = {
  intent: { sessionRevision: 1, playerDefinitionId: 1, systemId: 1, planetEntityId: 'entity-2', vesselDefinitionId: 7 },
  approval: {
    resetCloak: false,
    resourceId: 'latinum',
    cost: 1100,
    minimumBalance: 1100,
    energy: 100,
    rotationDegrees: 0,
    motion: { speedPerFrame: 0, flightMode: 'impulse' },
    refill: null,
    notice: null,
  },
};
function fleetView(): FleetView {
  return {
    ordersAvailable: true,
    entrySlotCount: 2,
    slotCursor: 3,
    deployments: [],
    ships: Array.from({ length: 12 }, (_, index) => ({
      ownedShipId: `owned-${index + 1}`,
      orderId: null,
      missionId: null,
      definitionId: 7,
      name: `Ship ${index + 1}`,
      systemId: index < 2 ? 1 : 12,
      entityId: `entity-${index + 3}`,
    })),
    acquisitionOffers: [
      {
        intent: {
          sessionRevision: 1,
          rosterRevision: 13,
          systemId: 1,
          planetEntityId: 'entity-2',
          vesselDefinitionId: 7,
        },
        decision: { price: { resourceId: 'latinum', amount: 3200 }, refusal: null },
      },
    ],
    releaseOffers: Array.from({ length: 12 }, (_, index) => ({
      definitionId: 7,
      name: `Ship ${index + 1}`,
      intent: {
        sessionRevision: 1,
        rosterRevision: 13,
        ownedShipId: `owned-${index + 1}`,
        entityId: `entity-${index + 3}`,
      },
      quote: { resourceId: 'latinum', credit: 3000, releasedGovernmentId: 12 },
    })),
  };
}
function preview(fleet: FleetView | null = fleetView(), offer = selfOffer) {
  const props: Mutable<ComponentProps<typeof ShipyardPreview>> = {
    offer,
    definition,
    fleet,
    busy: false,
    error: null,
    onExit: vi.fn(),
    onPurchase: vi.fn(),
    onAcquireFleetShip: vi.fn(),
  };
  const render = () => {
    hooks.cursor = 0;
    return ShipyardPreview(props);
  };
  return { props, render };
}

describe('C11 source Fleet preview', () => {
  it.each([undefined, 'entity-20'])('keeps Fleet and Self commands distinct at source %s', stationEntityId => {
    const fleet = fleetView();
    const offer = { ...selfOffer, intent: { ...selfOffer.intent, ...(stationEntityId ? { stationEntityId } : {}) } };

    const matched = {
      ...fleet,
      acquisitionOffers: fleet.acquisitionOffers.map(row => ({
        ...row,
        intent: { ...row.intent, ...(stationEntityId ? { stationEntityId } : {}) },
      })),
    };
    const harness = preview(matched, offer);
    const tree = harness.render();
    activate(control(tree, 'Buy ship for fleet'));
    expect(harness.props.onAcquireFleetShip).toHaveBeenCalledExactlyOnceWith(matched.acquisitionOffers[0]!.intent);
    expect(harness.props.onPurchase).not.toHaveBeenCalled();
    activate(control(harness.render(), 'Buy ship for self'));
    expect(harness.props.onPurchase).toHaveBeenCalledExactlyOnceWith(offer.intent);
    expect(harness.props.onExit).not.toHaveBeenCalled();
  });
  it.each([
    ['latinum', 3200],
    ['deuranium', 750],
  ] as const)('shows the %s Fleet quote on hover, then the Self quote on focus', (resourceId, amount) => {
    const fleet = fleetView();
    const harness = preview({
      ...fleet,
      acquisitionOffers: fleet.acquisitionOffers.map(row => ({
        ...row,
        decision: { price: { resourceId, amount }, refusal: null },
      })),
    });
    const hover = elements(harness.render()).find(node => node.key === '83385')!;
    (hover.props.onPointerEnter as () => void)();
    expect(field(harness.render(), 'price')).toBe(String(amount));
    const self = elements(harness.render()).find(node => node.key === '85723')!;
    (self.props.onFocus as () => void)();
    expect(field(harness.render(), 'price')).toBe('1100');
  });
  it.each([
    'You do not have enough latinum to buy this ship.',
    'You do not have a sufficient population in your empire to staff another ship.',
  ])('writes refusal verbatim after release: %s', refusal => {
    const fleet = fleetView();
    const harness = preview({
      ...fleet,
      acquisitionOffers: fleet.acquisitionOffers.map(row => ({ ...row, decision: { ...row.decision!, refusal } })),
    });
    expect(field(harness.render(), 'itemdesc')).not.toContain(refusal);
    activate(control(harness.render(), 'Buy ship for fleet'));
    expect(field(harness.render(), 'itemdesc')).toBe(refusal);
    harness.props.fleetMessage = 'Vessel artwork could not be prepared.';
    expect(field(harness.render(), 'itemdesc')).toBe(harness.props.fleetMessage);
  });
  it('disables absent capability, wrong source and missing decisions without disabling Self', () => {
    const harness = preview(null);
    expect(control(harness.render(), 'Buy ship for fleet').props.disabled).toBe(true);
    expect(control(harness.render(), 'Buy ship for self').props.disabled).toBe(false);
    harness.props.fleet = {
      ...fleetView(),
      acquisitionOffers: fleetView().acquisitionOffers.map(row => ({
        ...row,
        intent: { ...row.intent, stationEntityId: 'entity-99' },
      })),
    };
    expect(control(harness.render(), 'Buy ship for fleet').props.disabled).toBe(true);
    harness.props.fleet = {
      ...fleetView(),
      acquisitionOffers: fleetView().acquisitionOffers.map(row => ({ ...row, decision: null })),
    };
    expect(control(harness.render(), 'Buy ship for fleet').props.disabled).toBe(true);
    harness.props.fleet = fleetView();
    harness.props.fleetBusy = true;
    expect(control(harness.render(), 'Buy ship for self').props.disabled).toBe(true);
  });
});

describe('C11 source Ships sale selectors', () => {
  function sale() {
    const props: Mutable<ComponentProps<typeof EquipmentSale>> = {
      definition,
      fleet: fleetView(),
      onReleaseFleetShip: vi.fn(() => true),
      onExit: vi.fn(),
      onCommand: vi.fn(),
      view: {
        revision: 0,
        systemId: 1,
        marketAdjustment: 0,
        owned: [],
        technologyWeaponIds: [],
        technologyDropIntents: [],
        channels: [],
        stationEntityId: null,
        offers: [],
      },
    };
    const render = () => {
      hooks.cursor = 0;
      return EquipmentSale(props);
    };
    return { props, render };
  }
  it('fills ten source selectors in offer order; uses hull art/name/basePrice; preserves holes on success and retains refusals', () => {
    const harness = sale();
    expect(elements(harness.render()).filter(node => node.props['data-fleet-sale-slot'] !== undefined)).toHaveLength(0);
    activate(control(harness.render(), 'List ships for sale'));
    const rows = elements(harness.render()).filter(node => node.props['data-fleet-sale-slot'] !== undefined);
    expect(rows).toHaveLength(10);
    expect(
      [...rows]
        .sort((a, b) => Number(a.props['data-fleet-sale-slot']) - Number(b.props['data-fleet-sale-slot']))
        .map(row => elements(row).find(node => node.type === SourceControl)!.props.label)
    ).toEqual(Array.from({ length: 10 }, (_, i) => `Sell fleet ship Ship ${i + 1}`));
    const hull = definition.content.entityDefinitions.find(entity => entity.id === 7)!;
    if (hull.category !== 'ship') throw Error('fixture hull');
    (rows[0]!.props.onPointerEnter as () => void)();
    expect(field(harness.render(), 'itemname')).toBe(`${hull.name} - ${hull.basePrice} bars`);
    const icon = equipmentContent.shipIcons.find(icon => icon.id === 7)!;
    expect(equipmentSaleAssets(harness.props)).toContain(equipmentAsset(icon.file));
    expect(elements(rows[0]).find(node => node.type === 'image')!.props.href).toBe(equipmentAsset(icon.file));
    activate(control(harness.render(), 'Sell fleet ship Ship 1'));
    expect(harness.props.onReleaseFleetShip).toHaveBeenCalledWith(harness.props.fleet!.releaseOffers[0]!.intent);
    expect(control(harness.render(), 'Sell fleet ship Ship 1')).toBeUndefined();
    expect(elements(harness.render()).find(node => node.props['data-fleet-sale-slot'] === 1)).toBeDefined();
    harness.props.onReleaseFleetShip = vi.fn(() => false);
    activate(control(harness.render(), 'Sell fleet ship Ship 2'));
    expect(control(harness.render(), 'Sell fleet ship Ship 2')).toBeDefined();
  });
  it('disables absent capability and removes selectors when fleet disappears', () => {
    const harness = sale();
    activate(control(harness.render(), 'List ships for sale'));
    harness.props.fleet = null;
    expect(control(harness.render(), 'List ships for sale').props.disabled).toBe(true);
    expect(control(harness.render(), 'Sell fleet ship Ship 1')).toBeUndefined();
  });
});

describe('C11 map and statistics', () => {
  it('draws one source blip at each owned system marker after attachment growth and none without capability', () => {
    const controller = createMapController();
    controller.open();
    const render = (fleet: FleetView | null) =>
      MapArtwork({
        fleet,
        controller,
        view: controller.getSnapshot(),
        route: {
          systemId: 1,
          currentSystemName: 'Earth',
          destinationSystemId: null,
          destinationName: null,
          destinations: [],
          quote: null,
          fuelBalance: null,
          fuelLabel: null,
          departureStatus: 'ready',
        },
        phase: 'ready',
        model: { text: '', texts: {}, markers: [] },
        closeRef: { current: null },
        onDepartTo: vi.fn(),
      });
    expect(renderToStaticMarkup(render(fleetView()))).not.toContain('data-map-fleet-system');
    Array.from({ length: 5 }).forEach(() => controller.advance());
    const blips = elements(render(fleetView())).filter(node => node.props['data-map-fleet-system']);
    expect(blips.map(node => node.props['data-map-fleet-system'])).toEqual([1, 12]);
    const stowed = {
      ...fleetView(),
      ships: fleetView().ships.map(ship => ({ ...ship, systemId: null, entityId: null })),
    };
    expect(elements(render(stowed)).filter(node => node.props['data-map-fleet-system'])).toHaveLength(0);
    expect(fleetStatisticsCount(stowed)).toBe(12);
    blips.forEach(node => {
      const marker = mapContent.markers.find(marker => marker.systemId === node.props['data-map-fleet-system'])!;
      expect(node.props.transform).toBe(`translate(${marker.x} ${marker.y})`);
    });
    controller.advance();
    expect(controller.getSnapshot()).toMatchObject({ fleetAlpha: 90, fleetFrame: 1 });
    Array.from({ length: 9 }).forEach(() => controller.advance());
    expect(controller.getSnapshot()).toMatchObject({ fleetAlpha: 10, fleetFade: false });
    expect(renderToStaticMarkup(render(null))).not.toContain('data-map-fleet-system');
  });
  it('writes the entire roster count as the fourth plain numeric exp2 line with a trailing newline', () => {
    expect(fleetStatisticsCount(null)).toBe(0);
    expect(fleetStatisticsCount(undefined)).toBe(0);
    expect(fleetStatisticsCount(fleetView())).toBe(12);
    const result = createStatusReadModel(definition.progression, null, [], 0, fleetStatisticsCount(fleetView()), 0);
    expect(result.exp2).toBe('0%\nInsignificant\n0\n12\n0 billion\n');
  });
});
