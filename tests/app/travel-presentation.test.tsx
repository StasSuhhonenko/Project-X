/** Independent travel facts, timed holds and stale Continue contracts. */
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import demo from '../../modules/demo/public/game/module.json';
import { rules } from '../../modules/demo/rules';
import { createAppStore } from '../../src/app/app-store';
import { createDepartureHold } from '../../src/app/departure-hold';
import { createGameModule } from '../../src/content/game-module';
import { createTravelDismissIntent } from '../../src/features/travel/travel-intent';
import { createTravelPresentation } from '../../src/features/travel/travel-presentation-view';
import { TravelReadout } from '../../src/features/travel/travel-readout';
import { IDLE_PLAYER_CONTROLS } from '../../src/simulation/commands/player-controls';
import { TravelPresentationOptionsSchema } from '../../src/ui/module-client';
import { selectPlayerSpatialView } from '../../src/ui/player-spatial-view';
import { createTestSpatial } from '../fixtures/spatial-presentation';

afterEach(() => vi.useRealTimers());
function journey() {
  const gameModule = createGameModule(demo, rules);
  const store = createAppStore(gameModule);
  store.getState().startGame('surveyor');
  store.getState().selectDestination({ destinationSystemId: 2 });
  const source = store.getState().world!;
  const spatial = selectPlayerSpatialView(store.getState(), createTestSpatial(gameModule.definition).projectPlayer)!;
  const arrival = store.getState().travelToSelectedDestination()!;
  const travel = createTravelPresentation(source, arrival, gameModule, spatial, 1, 100);
  return { gameModule, store, source, arrival, travel };
}

describe('transient journey presentation', () => {
  it('copies immutable actual debit/date and quote duration without leaking worlds', () => {
    const { travel, gameModule } = journey();
    expect(travel).toMatchObject({
      originSystemId: 1,
      destinationSystemId: 2,
      advanceDays: 7,
      durationDays: 7,
      fuelResourceId: 'fuel',
      fuelUnits: 4,
      arrivalDate: { major: 1, minor: 8 },
    });
    expect(Object.isFrozen(travel)).toBe(true);
    expect(Object.isFrozen(travel.originSpatial)).toBe(true);
    expect(Object.isFrozen(travel.arrivalDate)).toBe(true);
    expect(travel).not.toHaveProperty('world');
    const render = (routePhase: 'loading' | 'arriving' | 'ready') =>
      renderToStaticMarkup(
        <TravelReadout
          definition={gameModule.definition}
          travel={travel}
          routePhase={routePhase}
          onDismissTravel={() => undefined}
        />
      );
    expect(render('loading')).not.toContain('Continue journey');
    expect(render('arriving')).not.toContain('days elapsed');
    expect(render('ready')).toContain('7 days elapsed');
    expect(render('ready')).toContain('Continue journey');
  });

  it('holds fast asset completion for the authored duration and cancellation releases timers', async () => {
    vi.useFakeTimers();
    const hold = createDepartureHold(120);
    const finish = vi.fn();
    void hold.done.then(finish);
    await vi.advanceTimersByTimeAsync(119);
    expect(finish).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(finish).toHaveBeenCalledTimes(1);
    const cancelled = createDepartureHold(120);
    const cancelledFinish = vi.fn();
    void cancelled.done.then(cancelledFinish);
    cancelled.cancel();
    await Promise.resolve();
    expect(cancelledFinish).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
    expect(TravelPresentationOptionsSchema.safeParse({ departureDurationMs: -1 }).success).toBe(false);
    expect(TravelPresentationOptionsSchema.safeParse({ departureDurationMs: Infinity }).success).toBe(false);
  });

  it('protects exact arrival rollback from ticks, commands and canvas picking before readiness', () => {
    const { store, source, arrival } = journey();
    const state = store.getState();
    state.advanceWorld(IDLE_PLAYER_CONTROLS);
    state.selectTarget(null);
    state.selectDestination({ destinationSystemId: 1 });
    state.beginRepair();
    state.cancelRepair();
    state.purchaseCargo(1);
    expect(state.travelToSelectedDestination()).toBeNull();
    expect(store.getState().world).toBe(arrival);
    expect(() => state.captureSaveSnapshot()).toThrow('Travel must finish');
    expect(() => state.startGame('unknown')).toThrow('Unknown start');
    expect(store.getState().world).toBe(arrival);
    expect(() => state.captureSaveSnapshot()).toThrow('Travel must finish');
    state.rollbackFailedTravel(arrival);
    expect(store.getState().world).toBe(source);
  });

  it('Continue cannot complete readiness, repeats once only, and rejects replaced/restored sessions', () => {
    const { store, arrival, travel } = journey();
    let current: typeof travel | null = travel;
    let blocked = true;
    const dismiss = vi.fn(() => {
      current = null;
    });
    const callback = createTravelDismissIntent(
      store,
      travel,
      store.getState().sessionRevision,
      () => current,
      () => blocked,
      dismiss
    );
    callback();
    expect(dismiss).not.toHaveBeenCalled();
    expect(() => store.getState().captureSaveSnapshot()).toThrow('Travel must finish');
    store.getState().finishTravel(arrival);
    blocked = false;
    const saved = store.getState().captureSaveSnapshot();
    expect(saved).not.toHaveProperty('travel');
    current = { ...travel, operationId: 2 };
    callback();
    expect(dismiss).not.toHaveBeenCalled();
    current = travel;
    callback();
    callback();
    expect(dismiss).toHaveBeenCalledTimes(1);
    current = travel;
    store.getState().restoreSaveSnapshot(saved);
    callback();
    expect(dismiss).toHaveBeenCalledTimes(1);
    store.getState().restartGame();
    callback();
    expect(dismiss).toHaveBeenCalledTimes(1);
  });
});
