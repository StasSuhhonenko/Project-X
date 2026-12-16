/** Original map attachment, focus and marker intents. Payment stays host-owned. */
import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import type { GameModuleDefinition } from '@engine/content/schemas/game-module';
import type { RouteErrorKind, RoutePhase, RouteView } from '@engine/features/travel/route-view';
import { eventHasUiInputOwner } from '@engine/platform/keyboard/ui-input-ownership';
import type { FleetView } from '@engine/ui/fleet-view';
import { displayedStep } from '../../../../shell/frame-step';
import { usePresentationClock } from '../../../../shell/use-presentation-clock';
import { getTravelRestriction } from '../../travel-restrictions';
import { MapArtwork } from './map-artwork';
import { createMapController } from './map-controller';
import { MAP_LAYOUT as layout } from './map-layout';
import { createMapReadModel, isSourceMapFuelRefusal } from './map-read-model';

export type MapController = ReturnType<typeof createMapController>;
interface MapPresentationProps {
  readonly inputEnabled?: boolean;
  readonly fleet?: FleetView | null | undefined;
  readonly navigationExperience?: number;
  /** Presented government names; the player's entry carries the typed name. */
  readonly governments: GameModuleDefinition['governments'];
  readonly controller: MapController;
  readonly route: RouteView | null;
  readonly phase: RoutePhase;
  readonly error: string | null;
  readonly errorRevision: number;
  readonly errorKind: RouteErrorKind | null;
  readonly available: boolean;
  readonly overlay: HTMLElement | null;
  readonly framesPerSecond: number;
  readonly replacedByCommunication?: boolean;
  readonly onDepartTo: (id: number) => void;
  readonly onMarkerActivate?: () => void;
  readonly onOpenChange: (open: boolean) => void;
}

export function MapPresentation({
  inputEnabled = true,
  fleet,
  navigationExperience = 0,
  governments,
  controller,
  route,
  phase,
  error,
  errorRevision,
  errorKind,
  available,
  overlay,
  framesPerSecond,
  onDepartTo,
  onMarkerActivate,
  onOpenChange,
  replacedByCommunication = false,
}: MapPresentationProps) {
  const view = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
  const close = useRef<SVGGElement>(null);
  const previousOpen = useRef(false);
  const systemId = useRef(route?.systemId);
  const displayed = useMemo(() => {
    try {
      return {
        model: route ? createMapReadModel(route, view.hover, view.message, navigationExperience, governments) : null,
        error: null,
      };
    } catch (failure) {
      return { model: null, error: failure instanceof Error ? failure.message : 'Map unavailable' };
    }
  }, [route, view.hover, view.message, navigationExperience, governments]);
  const open = view.open && route !== null;

  // Repeated identical refusals must write again after a newer hover writer.
  useEffect(() => {
    if (!error || errorKind !== 'departure') return;
    if (
      route?.departureStatus === 'rule-refused' &&
      route.destinationSystemId !== null &&
      getTravelRestriction(route.destinationSystemId, navigationExperience)
    ) {
      controller.travelRestrictionRefusal();
      return;
    }
    if (isSourceMapFuelRefusal(errorKind, route?.departureStatus, route?.destinationSystemId, navigationExperience))
      controller.fuelRefusal();
  }, [
    controller,
    error,
    errorRevision,
    errorKind,
    route?.departureStatus,
    route?.destinationSystemId,
    navigationExperience,
  ]);
  useEffect(() => {
    onOpenChange(open);
    return () => onOpenChange(false);
  }, [open, onOpenChange]);
  useEffect(() => {
    if (systemId.current !== route?.systemId) controller.close();
    systemId.current = route?.systemId;
  }, [controller, route?.systemId]);
  useEffect(() => {
    if (open && available) close.current?.querySelector<SVGGElement>('[role="button"]')?.focus();
    if (!open && previousOpen.current && !replacedByCommunication)
      overlay?.closest<HTMLElement>('.bm1-game-stage')?.focus();
    previousOpen.current = open;
  }, [open, available, replacedByCommunication, overlay]);
  const clockEnabled = open && available;
  // Rotation and blinking still need authored frames after growth completes.
  const fraction = usePresentationClock(
    clockEnabled,
    framesPerSecond,
    controller.advance,
    view.revision,
    clockEnabled && view.scale < layout.maximumScale
  );
  useEffect(() => {
    if (!inputEnabled) return;
    if (!open || !available) return;
    const down = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey || event.key.toLowerCase() !== 'q')
        return;
      const ownControl =
        event.target instanceof Element && event.target.closest('[data-map-scale] [data-source-control]');
      if (eventHasUiInputOwner(event) && !ownControl) return;
      event.preventDefault();
      controller.close();
    };
    window.addEventListener('keydown', down);
    return () => window.removeEventListener('keydown', down);
  }, [inputEnabled, open, available, controller]);

  return (
    <>
      {open && error && <p role="alert">{error}</p>}
      {open && phase !== 'ready' && (
        <p role="status">{phase === 'loading' ? 'Loading destination artwork...' : 'Arriving...'}</p>
      )}
      {displayed.error && <p role="alert">Navigation map unavailable: {displayed.error}</p>}
      {overlay &&
        available &&
        open &&
        route &&
        displayed.model &&
        createPortal(
          <MapArtwork
            fleet={fleet}
            route={route}
            phase={phase}
            view={view}
            displayedScale={displayedStep(view.scale, layout.maximumScale, layout.growthPerFrame, fraction)}
            model={displayed.model}
            controller={controller}
            closeRef={close}
            onDepartTo={onDepartTo}
            {...(onMarkerActivate ? { onMarkerActivate } : {})}
          />,
          overlay
        )}
    </>
  );
}
