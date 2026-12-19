import { isValidElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import { selectRouteView } from '@engine/features/travel/route-view';
import type { FleetView } from '@engine/ui/fleet-view';
import data from '../../../../public/game/module.json';
import { rules } from '../../../../rules';
import { usePresentationClock } from '../../../../shell/use-presentation-clock';
import { MapArtwork } from './map-artwork';
import { asteroidMapAsset, mapContent } from './map-content';
import { createMapController } from './map-controller';
import { MapPresentation } from './map-presentation';
import { createMapReadModel } from './map-read-model';

vi.mock('react-dom', () => ({ createPortal: (element: unknown) => element }));
vi.mock('react', async importOriginal => ({
  ...(await importOriginal<typeof import('react')>()),
  useSyncExternalStore: (_subscribe: unknown, snapshot: () => unknown) => snapshot(),
  useId: () => 'map-test',
}));
vi.mock('../../../../shell/artwork/runtime-assets', () => ({ runtimeAssetUrl: (file: string) => '/game/' + file }));
vi.mock('../../../../shell/use-presentation-clock', () => ({ usePresentationClock: vi.fn() }));

it('confirms marker activation before both current-system refusal and a departure intent', () => {
  const game = createGameModule(data, rules);
  const store = createAppStore(game);
  store.getState().startGame('earth-officer');
  const route = selectRouteView(store.getState(), game)!;
  const controller = createMapController();
  controller.open();
  const events: string[] = [];
  const tree = MapArtwork({
    route,
    phase: 'ready',
    view: controller.getSnapshot(),
    controller,
    model: createMapReadModel(route, null, controller.getSnapshot().message, 0, game.definition.governments),
    closeRef: { current: null },
    onMarkerActivate: () => events.push('cue'),
    onDepartTo: () => events.push('depart'),
  });
  type Props = { children?: unknown; control?: { name: string }; onActivate?: () => void };
  const elements = (node: unknown): ReactElement<Props>[] => {
    if (Array.isArray(node)) return node.flatMap(elements);
    if (!isValidElement<Props>(node)) return [];
    return [node, ...elements(node.props.children)];
  };
  const markers = elements(tree).filter(element => element.props.control?.name.startsWith('planet'));
  markers.find(element => element.props.control?.name === `planet${route.systemId}`)!.props.onActivate!();
  expect(events).toEqual(['cue']);
  markers.find(element => element.props.control?.name !== `planet${route.systemId}`)!.props.onActivate!();
  expect(events).toEqual(['cue', 'cue', 'depart']);
});

it('blends map growth while rotation, fleet attachment and blinking follow authored frames', () => {
  const game = createGameModule(data, rules);
  const store = createAppStore(game);
  store.getState().startGame('earth-officer');
  const route = selectRouteView(store.getState(), game)!;
  const fleet: FleetView = {
    ordersAvailable: true,
    entrySlotCount: 0,
    slotCursor: 0,
    deployments: [],
    ships: [
      {
        ownedShipId: 'owned-1',
        definitionId: 7,
        name: 'Test Ship',
        systemId: route.systemId,
        entityId: null,
        orderId: null,
        missionId: null,
      },
    ],
    acquisitionOffers: [],
    releaseOffers: [],
  };
  const controller = createMapController();
  controller.open();
  Array.from({ length: 4 }, controller.advance);
  const draw = (fraction: number) => {
    vi.mocked(usePresentationClock).mockReturnValueOnce(fraction);
    return renderToStaticMarkup(
      <MapPresentation
        fleet={fleet}
        controller={controller}
        route={route}
        governments={game.definition.governments}
        phase="ready"
        error={null}
        errorRevision={0}
        errorKind={null}
        available
        overlay={{} as HTMLElement}
        framesPerSecond={13}
        onDepartTo={vi.fn()}
        onOpenChange={vi.fn()}
      />
    );
  };
  const midway = draw(0.5);
  expect(midway).toContain('scale(0.9)');
  expect(midway).toContain('data-map-scale="80"');
  expect(midway).toContain('rotate(80)');
  expect(usePresentationClock).toHaveBeenLastCalledWith(
    true,
    13,
    controller.advance,
    controller.getSnapshot().revision,
    true
  );
  const visuallyFull = draw(1);
  expect(visuallyFull).toContain(asteroidMapAsset);
  expect(visuallyFull.indexOf('data-map-asteroid-fields')).toBeLessThan(visuallyFull.indexOf('data-map-system'));
  expect(visuallyFull).toContain('scale(1)');
  expect(visuallyFull).toContain('data-map-scale="80"');
  expect(visuallyFull).not.toContain('data-map-fleet-system');
  expect(controller.getSnapshot()).toMatchObject({ scale: 80, rotation: 80, fleetFrame: 0 });

  controller.advance();
  const attached = draw(0);
  expect(attached).toContain('data-map-scale="100"');
  expect(attached).toContain(`data-map-fleet-system="${route.systemId}"`);
  expect(attached).toContain(mapContent.fleetBlips[0]);
  expect(usePresentationClock).toHaveBeenLastCalledWith(
    true,
    13,
    controller.advance,
    controller.getSnapshot().revision,
    false
  );
  controller.advance();
  expect(draw(0)).toContain(mapContent.fleetBlips[1]);
  expect(controller.getSnapshot()).toMatchObject({ scale: 100, rotation: 120, fleetFrame: 1, fleetAlpha: 90 });
  // Reopening restarts growth under a new clock attachment key.
  const revision = controller.getSnapshot().revision;
  controller.open();
  expect(controller.getSnapshot()).toMatchObject({ scale: 0, revision: revision + 1 });
});
