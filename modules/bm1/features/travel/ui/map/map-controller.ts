/** UI-only attachment and source 20 percent/frame growth; world routes remain host-owned. */
import { createStore } from 'zustand/vanilla';
import { devFreeze } from '@engine/simulation/dev-checks';
import { stepToward } from '../../../../shell/frame-step';
import { MAP_LAYOUT as layout } from './map-layout';

interface MapView {
  readonly open: boolean;
  readonly scale: number;
  readonly hover: number | null;
  readonly message: 'current' | 'navigation-error' | 'fuel-refusal' | 'travel-restriction';
  readonly rotation: number;
  readonly alpha: number;
  readonly fade: boolean;
  readonly fleetFrame: 0 | 1;
  readonly fleetAlpha: number;
  readonly fleetFade: boolean;
  /** Counts opens so the growth clock restarts when the map reopens. */
  readonly revision: number;
}

export function createMapController() {
  const initial: MapView = {
    open: false,
    scale: layout.initialScale,
    hover: null,
    message: 'current',
    rotation: 0,
    alpha: 100,
    fade: true,
    fleetFrame: 0,
    fleetAlpha: 100,
    fleetFade: true,
    revision: 0,
  };
  const store = createStore<MapView>(() => devFreeze(initial));
  const commit = (view: MapView) => store.setState(devFreeze(view), true);
  return Object.freeze({
    getSnapshot: store.getState,
    subscribe: (listener: () => void) => store.subscribe(listener),
    open: () => commit({ ...initial, open: true, revision: store.getState().revision + 1 }),
    close: () => commit({ ...initial, revision: store.getState().revision }),
    hover: (id: number | null) => {
      if (id !== null && (!Number.isInteger(id) || id < 1 || id > 50)) throw new Error('Invalid map marker ID.');
      commit({ ...store.getState(), hover: id, message: 'current' });
    },
    currentError: () => commit({ ...store.getState(), message: 'navigation-error' }),
    fuelRefusal: () => commit({ ...store.getState(), message: 'fuel-refusal' }),
    travelRestrictionRefusal: () => commit({ ...store.getState(), message: 'travel-restriction' }),
    advance: () => {
      const v = store.getState();
      if (!v.open) return;
      let alpha = v.alpha;
      let fade = v.fade;
      // Symbol3:44353 has independent if branches; the lower reversal adds
      // ten in the same frame and the upper reversal may reach alpha110.
      if (fade) {
        alpha -= 10;
        if (alpha < 50) fade = false;
      }
      if (!fade) {
        alpha += 10;
        if (alpha > 100) fade = true;
      }
      let fleetAlpha = v.fleetAlpha;
      let fleetFade = v.fleetFade;
      // Symbol-3-96376.as:6-8 attaches only at full scale. Symbol-311-1559.as:4-18
      // and Symbol-311-2869.as:2-15 pulse 100..10 with independent guards (lower reversal adds
      // ten immediately); its two authored graphics frames alternate.
      if (v.scale === layout.maximumScale) {
        if (fleetFade) {
          fleetAlpha -= 10;
          if (fleetAlpha < 10) fleetFade = false;
        }
        if (!fleetFade) {
          fleetAlpha += 10;
          if (fleetAlpha > 90) fleetFade = true;
        }
      }
      commit({
        ...v,
        scale: stepToward(v.scale, layout.maximumScale, layout.growthPerFrame),
        rotation: (v.rotation + 20) % 360,
        alpha,
        fade,
        fleetAlpha,
        fleetFade,
        fleetFrame: v.scale === layout.maximumScale && v.fleetFrame === 0 ? 1 : 0,
      });
    },
  });
}
