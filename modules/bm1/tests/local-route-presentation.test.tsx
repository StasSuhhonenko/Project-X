/** Composition callbacks with actual BM1 controllers and world projections.
 * This harness runs hook effects and keyboard listeners, without claiming DOM
 * rasterization or browser scheduling parity. Deferred panels are inspected at
 * their real boundary; existing contact tests own their internal teardown. */
import { isValidElement, type ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createGameModule } from '@engine/content/game-module';
import { selectLocalRouteObjects } from '@engine/features/travel/local-routes';
import { createPixiSceneDefinition } from '@engine/rendering/pixi/configuration';
import { selectFleetView } from '@engine/ui/fleet-view';
import { selectGameHudView } from '@engine/ui/game-hud-view';
import { selectRepairView } from '@engine/ui/repair-view';
import type { ContactPresentationProps } from '../features/contact/ui/contact-presentation';
import { WORMHOLE_NAVIGATION_MESSAGE, WORMHOLE_TRANSPORT_MESSAGE } from '../features/travel/local-travel';
import { getTravelRestriction } from '../features/travel/travel-restrictions';
import pack from '../public/game/module.json';
import spatial from '../public/game/spatial.json';
import { rules } from '../rules';
import { GameplayPresentation } from '../shell/gameplay-presentation';
import { HudArtwork } from '../shell/hud/hud-artwork';
import { HudFrameClock } from '../shell/hud/hud-frame-clock';
import type { GameplayPresentationProps } from '../shell/presentation-contract';
import { createFakeSoundPlayer } from './fake-sound-player';

vi.mock('../shell/cursor/original-cursor', () => ({ attachOriginalCursor: vi.fn() }));

const hooks = vi.hoisted(() => ({
  values: [] as unknown[],
  cursor: 0,
  dependencies: new Map<number, readonly unknown[]>(),
  effects: [] as (() => unknown)[],
  cleanups: new Map<number, () => void>(),
  tick: () => {},
  /** HUD clock display fraction returned to the composition, and its last smoothing request. */
  fraction: 0,
  animating: false,
}));
vi.mock('react', async original => ({
  ...(await original<typeof import('react')>()),
  useState: (initial: unknown) => {
    const index = hooks.cursor++;
    if (!(index in hooks.values)) hooks.values[index] = typeof initial === 'function' ? initial() : initial;
    return [
      hooks.values[index],
      (next: unknown) => {
        hooks.values[index] = typeof next === 'function' ? next(hooks.values[index]) : next;
      },
    ];
  },
  useRef: (initial: unknown) => (hooks.values[hooks.cursor++] ??= { current: initial }),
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
    if (prior && dependencies.every((value, i) => value === prior[i])) return;
    hooks.dependencies.set(index, dependencies);
    hooks.effects.push(() => {
      hooks.cleanups.get(index)?.();
      const cleanup = effect();
      if (typeof cleanup === 'function') hooks.cleanups.set(index, cleanup as () => void);
      else hooks.cleanups.delete(index);
    });
  },
  useSyncExternalStore: (_subscribe: unknown, snapshot: () => unknown) => snapshot(),
}));
vi.mock('../shell/use-presentation-clock', () => ({
  usePresentationClock: (_enabled: boolean, _fps: number, advance: () => void, _key: unknown, animating = false) => {
    hooks.tick = advance;
    hooks.animating = animating;
    return animating ? hooks.fraction : 0;
  },
}));
vi.mock('../shell/artwork/use-gameplay-artwork', () => ({
  useHudArtwork: () => ({ ready: 'ready', retry: () => {} }),
  useLocalPreparation: () => ({ ready: 'ready', retry: () => {} }),
  combinedReadiness: () => 'ready',
  tacticalModelAssets: () => [],
}));
vi.mock('../shell/artwork/use-artwork', () => ({ useArtwork: () => ({ ready: 'ready' }) }));
vi.mock('../shell/viewport/use-fullscreen', () => ({
  useFullscreen: () => ({ fullscreen: false, fullscreenError: null, toggleFullscreen: () => {} }),
}));

afterEach(() => {
  hooks.cleanups.forEach(cleanup => cleanup());
  hooks.values = [];
  hooks.cursor = 0;
  hooks.effects = [];
  hooks.dependencies.clear();
  hooks.cleanups.clear();
  hooks.fraction = 0;
  hooks.animating = false;
  vi.unstubAllGlobals();
});
type Props = Record<string, unknown> & { children?: unknown };
function elements(node: unknown): ReactElement<Props>[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (!isValidElement<Props>(node)) return [];
  return [node, ...elements(node.props.children)];
}
function setup(capability = true, systemId = 1, restoredHud?: GameplayPresentationProps['hud'], revealed = true) {
  const keyboard = new EventTarget();
  const document = Object.assign(new EventTarget(), { visibilityState: 'visible' });
  vi.stubGlobal('window', keyboard);
  vi.stubGlobal('document', document);
  class OwnedField {
    constructor(readonly location: 'input' | 'management') {}
    closest = (selector: string) =>
      selector === '[data-fleet-management-type]' ? (this.location === 'management' ? this : null) : this;
  }
  vi.stubGlobal('Element', OwnedField);
  const data = structuredClone(pack);
  data.starts.find(start => start.id === 'earth-officer')!.player.systemId = systemId;
  const game = createGameModule(data, rules),
    store = createAppStore(game);
  store.getState().startGame('earth-officer');
  const transport = vi.fn(() => true);
  const audio = createFakeSoundPlayer();
  const props = {
    sound: audio.sound,
    definition: createPixiSceneDefinition(game.definition, spatial),
    hud: restoredHud ?? selectGameHudView(store.getState())!,
    identity: null,
    standing: null,
    target: null,
    planetContact: null,
    selectedContact: null,
    communication: null,
    onPlayCommunicationCue: vi.fn(),
    repair: selectRepairView(store.getState(), game)!,
    playerSpatial: {
      x: 298.6,
      y: 195.5,
      width: 30,
      height: 30,
      boundsWidth: 30,
      boundsHeight: 30,
      headingDegrees: 0,
      zoom: 1,
    },
    route: null,
    routePhase: 'ready',
    routeError: null,
    routeErrorRevision: 0,
    routeErrorKind: null,
    travel: null,
    onInputAvailabilityChange: vi.fn(),
    revealed,
    onPresentationReadyChange: vi.fn(),
    onTransportToSurface: transport,
    onClearTarget: vi.fn(),
    fleet: selectFleetView(store.getState(), game),
    onIssueFleetOrder: vi.fn(() => true),
    ...(capability ? { onSubmitTextCommand: vi.fn(() => true) } : {}),
  } as unknown as { -readonly [K in keyof GameplayPresentationProps]: GameplayPresentationProps[K] };
  let tree: unknown;
  const render = () => {
    hooks.cursor = 0;
    hooks.effects = [];
    const composition = GameplayPresentation(props);
    // The HUD clock is a child component: run its hooks after the parent's, in
    // render order, and splice the plane it paints into the inspected tree.
    const clock = elements(composition).find(node => node.type === HudFrameClock);
    tree = [composition, clock ? HudFrameClock(clock.props as unknown as Parameters<typeof HudFrameClock>[0]) : null];
    hooks.effects.forEach(effect => effect());
  };
  const panel = (id: string) => elements(tree).find(node => node.props.id === id)!;
  const hudHint = () =>
    (elements(tree).find(node => node.type === HudArtwork)?.props.texts as Record<string, string> | undefined)
      ?.infotext;
  const key = (
    key: string,
    owned: boolean | 'management' = false,
    code = '',
    edge = 'keydown',
    modifiers: KeyboardEventInit = {}
  ) => {
    const target = owned ? new OwnedField(owned === true ? 'input' : owned) : {};
    const event = Object.assign(new Event(edge, { cancelable: true }), {
      key,
      code,
      composedPath: () => [target],
      ...modifiers,
    });
    vi.spyOn(event, 'preventDefault');
    keyboard.dispatchEvent(event);
    return event;
  };
  const hudArtwork = () => elements(tree).find(node => node.type === HudArtwork)!;
  const hudStage = () => elements(tree).find(node => 'data-hud-parent-y' in node.props)!;
  render();
  return {
    props,
    audio,
    render,
    panel,
    hudHint,
    hudArtwork,
    hudStage,
    key,
    keyboard,
    document,
    transport,
    store,
    game,
    alerts: () =>
      elements(tree)
        .filter(node => node.props.role === 'alert')
        .map(node => node.props.children),
    tick: () => hooks.tick(),
  };
}

const contactProps = (h: ReturnType<typeof setup>) =>
  h.panel('contact').props.panelProps as unknown as ContactPresentationProps;
const report = (h: ReturnType<typeof setup>) =>
  (
    h.panel('communication').props.panelProps as {
      controller: { getSnapshot(): { report: unknown }; showScan(message: string): void };
    }
  ).controller;
const hudController = (h: ReturnType<typeof setup>) =>
  h.hudArtwork().props.controller as {
    activate(action: 'rollover' | 'cargo'): void;
    getSnapshot(): { menu: number };
    hint(text: string): void;
  };

describe('module sound intent integration', () => {
  it('preloads available effects once at reveal and leaves unrevealed intent playback silent', () => {
    const h = setup(true, 1, undefined, false);
    expect(h.audio.sound.preload).not.toHaveBeenCalled();
    (h.hudArtwork().props.onActivate as (action: string) => void)('cargo');
    expect(h.audio.played).not.toHaveBeenCalled();
    h.props.revealed = true;
    h.render();
    h.render();
    expect(h.audio.sound.preload).toHaveBeenCalledOnce();
    expect(h.audio.sound.preload).toHaveBeenCalledWith(expect.arrayContaining(['cloak', 'beamphaser', 'beam']));
  });

  it('sounds rollover only when closed and rollout only when the source guard closes it', () => {
    const h = setup();
    const controller = h.hudArtwork().props.controller as {
      activate(action: string): void;
      rollOut(x: number, y: number): void;
    };
    controller.activate('rollover');
    controller.activate('rollover');
    controller.rollOut(0, 10);
    controller.rollOut(200, 10);
    controller.rollOut(200, 10);
    expect(h.audio.played.mock.calls).toEqual([['comp2'], ['comp1']]);
  });

  it('sounds source panel releases and a Transport press even without a beam outcome', () => {
    const h = setup();
    const activate = h.hudArtwork().props.onActivate as (action: string) => void;
    ['cargo', 'statistics', 'power', 'fleet'].forEach(activate);
    h.props.onTransportToSurface = () => false;
    h.render();
    (h.hudArtwork().props.onActivate as typeof activate)('transport');
    expect(h.audio.played.mock.calls).toEqual([['comp1'], ['comp1'], ['comp1'], ['comp1'], ['comp2']]);
    expect(h.audio.played).not.toHaveBeenCalledWith('beam');
  });

  it('uses confirmed replacement and fleet acquisition revisions, not busy transitions', () => {
    const h = setup();
    h.props.vesselPurchaseBusy = true;
    h.render();
    h.props.vesselPurchaseBusy = false;
    h.props.vesselPurchaseError = 'rollback';
    h.render();
    expect(h.audio.played).not.toHaveBeenCalledWith('shiplaunch');
    h.props.playerVesselRevision = 1;
    h.props.vesselPurchaseError = null;
    h.render();
    h.render();
    h.props.fleetAcquisitionRevision = 1;
    h.render();
    h.render();
    expect(h.audio.played.mock.calls).toEqual([['shiplaunch'], ['shiplaunch']]);
  });
});

describe('local route presentation', () => {
  it.each([51, 52])('silently refuses map opening in system %i before replacing panels or closing HUD', systemId => {
    const h = setup(true, systemId);
    report(h).showScan('Existing report');
    h.render();
    h.render();
    hudController(h).activate('rollover');
    h.render();
    (h.hudArtwork().props.onActivate as (action: string) => void)('map');
    h.render();
    expect(hudController(h).getSnapshot().menu).toBe(1);
    expect(report(h).getSnapshot().report).toMatchObject({ message: 'Existing report' });
    expect(h.panel('navigation').props.active).toBeFalsy();
    h.props.routeError = 'offline';
    h.props.routeErrorKind = 'assets';
    h.render();
    expect(h.panel('navigation').props.active).toBeFalsy();
    expect(report(h).getSnapshot().report).toMatchObject({ message: 'Existing report' });
  });

  it('keeps the ordinary map action and view-failure retry', () => {
    const h = setup();
    hudController(h).activate('rollover');
    report(h).showScan('Existing report');
    (h.hudArtwork().props.onActivate as (action: string) => void)('map');
    h.render();
    expect(hudController(h).getSnapshot().menu).toBe(0);
    expect(report(h).getSnapshot().report).toBeNull();
    // The map's deferred attachment has its established navigation identifier.
    expect(h.panel('navigation').props.active).toBe(true);
  });

  it.each([99.9, 100])(
    'hails The Slip with navigation %s through the local callback or the type-13 nebula refusal',
    navigation => {
      const h = setup(true, 52);
      h.props.progression = {
        captain: {
          ...h.store.getState().world!.progression!,
          experience: { ...h.store.getState().world!.progression!.experience, navigation },
        },
        systemStanding: [],
      };
      h.props.onHailLocalStation = vi.fn();
      const station = h.store
        .getState()
        .world!.entities.find(entity => entity.kind === 'station' && entity.definitionId === 85)!;
      if (station.kind !== 'station') throw Error('Expected station');
      h.render();
      const hail = () =>
        contactProps(h).onHailStation?.({
          id: station.id,
          kind: 'station',
          systemId: 52,
          definitionId: 85,
          stationId: station.stationId,
          relativeX: 100000,
          relativeY: 100000,
        });
      expect(hail()).toBe(true);
      h.render();
      if (navigation < 100) {
        const refusal = { message: getTravelRestriction(33, navigation)!.message };
        expect(h.props.onHailLocalStation).not.toHaveBeenCalled();
        expect(report(h).getSnapshot().report).toMatchObject(refusal);
        hail();
        h.render();
        expect(h.props.onHailLocalStation).not.toHaveBeenCalled();
        expect(report(h).getSnapshot().report).toMatchObject(refusal);
        return;
      }
      expect(h.props.onHailLocalStation).toHaveBeenCalledExactlyOnceWith(station.id);
      expect(report(h).getSnapshot().report).toBeNull();
    }
  );

  it('reports the engine 200-navigation refusal in a type-13 window without the Transport beam', () => {
    const h = setup(true, 47);
    const save = h.store.getState().captureSaveSnapshot();
    h.store.getState().restoreSaveSnapshot({
      ...save,
      world: {
        ...save.world,
        progression: {
          ...save.world.progression!,
          experience: { ...save.world.progression!.experience, navigation: 199.9 },
        },
      },
    });
    const world = h.store.getState().world!;
    h.store.getState().travelToSelectedDestination({
      kind: 'object-release',
      objectId: 'wormhole',
      sessionRevision: h.store.getState().sessionRevision,
      originSystemId: 47,
      originPlanetEntityId: world.entities.find(entity => entity.kind === 'planet')!.id,
    });
    h.props.hud = selectGameHudView(h.store.getState())!;
    h.render();
    expect(report(h).getSnapshot().report).toMatchObject({ message: WORMHOLE_NAVIGATION_MESSAGE });
    expect(h.audio.played).not.toHaveBeenCalledWith('beam');
    expect(h.audio.played).toHaveBeenCalledExactlyOnceWith('comp3');
  });

  it('clears only its own spatial hover hint and preserves a newer HUD writer', () => {
    const h = setup();
    h.props.spatialHint = 'Click to enter this wormhole...';
    h.render();
    h.render();
    expect(h.hudHint()).toBe('Click to enter this wormhole...');
    hudController(h).hint('New notice');
    h.props.spatialHint = '';
    h.render();
    h.render();
    expect(h.hudHint()).toBe('New notice');
  });

  it.each(['hud', 'keyboard'])(
    'reports wormhole Transport via %s once with the beam cue and closed HUD, without historical replay',
    input => {
      const h = setup(true, 47);
      const save = h.store.getState().captureSaveSnapshot();
      const position = selectLocalRouteObjects(save.world, rules)![0]!.position;
      h.store.getState().restoreSaveSnapshot({
        ...save,
        world: {
          ...save.world,
          entities: save.world.entities.map(entity =>
            entity.kind === 'player-ship' ? { ...entity, location: { ...entity.location, position } } : entity
          ),
        },
      });
      h.props.onTransportToSurface = () => h.store.getState().transportToSurface();
      hudController(h).activate('rollover');
      h.render();
      if (input === 'hud') (h.hudArtwork().props.onActivate as (action: string) => void)('transport');
      if (input === 'keyboard') {
        h.key('t', false, 'KeyT');
        h.tick();
      }
      h.props.hud = selectGameHudView(h.store.getState())!;
      h.render();
      h.render();
      expect(report(h).getSnapshot().report).toMatchObject({ message: WORMHOLE_TRANSPORT_MESSAGE });
      expect(h.audio.played.mock.calls.filter(([id]) => id === 'beam')).toHaveLength(1);
      expect(hudController(h).getSnapshot().menu).toBe(0);
      h.render();
      expect(h.audio.played.mock.calls.filter(([id]) => id === 'beam')).toHaveLength(1);
      const savedHud = h.props.hud;
      hooks.cleanups.forEach(cleanup => cleanup());
      hooks.cleanups.clear();
      hooks.dependencies.clear();
      hooks.values = [];
      const restored = setup(true, 47, savedHud);
      restored.render();
      expect(report(restored).getSnapshot().report).toBeNull();
      expect(restored.audio.played).not.toHaveBeenCalledWith('beam');
    }
  );
});
