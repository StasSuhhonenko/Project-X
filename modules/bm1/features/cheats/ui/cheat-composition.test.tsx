/** Composition callbacks with actual BM1 controllers and world projections.
 * This harness runs hook effects and keyboard listeners, without claiming DOM
 * rasterization or browser scheduling parity. Deferred panels are inspected at
 * their real boundary; existing contact tests own their internal teardown. */
import { isValidElement, type ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAppStore } from '@engine/app/app-store';
import { createVesselPurchaseLifecycle } from '@engine/app/vessel-purchase-lifecycle';
import { createGameModule } from '@engine/content/game-module';
import { createSaveSnapshot } from '@engine/persistence/save-snapshot';
import { createPixiSceneDefinition } from '@engine/rendering/pixi/configuration';
import { parseWorldState, selectPlayerEntity } from '@engine/simulation/model/world-state';
import { selectFleetView } from '@engine/ui/fleet-view';
import { selectGameHudView } from '@engine/ui/game-hud-selector';
import { selectRepairView } from '@engine/ui/repair-selector';
import pack from '../../../public/game/module.json';
import spatial from '../../../public/game/spatial.json';
import { rules } from '../../../rules';
import { GameplayPresentation } from '../../../shell/gameplay-presentation';
import { HudArtwork } from '../../../shell/hud/hud-artwork';
import { HudFrameClock } from '../../../shell/hud/hud-frame-clock';
import type { GameplayPresentationProps } from '../../../shell/presentation-contract';
import type { ContactPresentationProps } from '../../contact/ui/contact-presentation';
import type { FleetManagementPresentationProps } from '../../fleet/ui/management/fleet-management-presentation';
import type { CheatController } from './cheat-controller';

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
vi.mock('../../../shell/use-presentation-clock', () => ({
  usePresentationClock: (_enabled: boolean, _fps: number, advance: () => void, _key: unknown, animating = false) => {
    hooks.tick = advance;
    hooks.animating = animating;
    return animating ? hooks.fraction : 0;
  },
}));
vi.mock('../../../shell/artwork/use-gameplay-artwork', () => ({
  useHudArtwork: () => ({ ready: 'ready', retry: () => {} }),
  useLocalPreparation: () => ({ ready: 'ready', retry: () => {} }),
  combinedReadiness: () => 'ready',
  tacticalModelAssets: () => [],
}));
vi.mock('../../../shell/artwork/use-artwork', () => ({ useArtwork: () => ({ ready: 'ready' }) }));
vi.mock('../../../shell/viewport/use-fullscreen', () => ({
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
function setup(capability = true) {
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
  const game = createGameModule(pack, rules),
    store = createAppStore(game);
  store.getState().startGame('earth-officer');
  const transport = vi.fn(() => true);
  const props = {
    definition: createPixiSceneDefinition(game.definition, spatial),
    hud: selectGameHudView(store.getState())!,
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
    revealed: true,
    onPresentationReadyChange: vi.fn(),
    onTransportToSurface: transport,
    onClearTarget: vi.fn(),
    fleet: selectFleetView(store.getState(), game),
    onIssueFleetOrder: vi.fn(() => true),
    ...(capability ? { onSubmitTextCommand: vi.fn(() => true) } : {}),
  } as unknown as GameplayPresentationProps;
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

describe('HUD display-rate slide', () => {
  it('draws between the last two authored positions and samples display frames only while they differ', () => {
    const h = setup();
    const recorded = () => {
      h.render();
      return { drawn: h.hudArtwork().props.drawnParentY, animating: hooks.animating };
    };
    const authoredY = () => h.hudStage().props['data-hud-parent-y'];
    expect(recorded()).toEqual({ drawn: 416.6, animating: false });
    // The first authored frame snaps 416.6 to the closed 415: a short slide.
    h.tick();
    hooks.fraction = 0.5;
    expect(recorded().drawn).toBeCloseTo(415.8);
    expect(hooks.animating).toBe(true);
    // An authored frame without movement ends the slide at the committed value.
    h.tick();
    expect(recorded()).toEqual({ drawn: 415, animating: false });

    const controller = h.hudArtwork().props.controller as { activate: (action: 'rollover') => boolean };
    controller.activate('rollover');
    h.tick();
    hooks.fraction = 0.25;
    expect(recorded()).toEqual({ drawn: 410, animating: true });
    // Rollout hit-testing and the stage attribute keep the authored position.
    expect(authoredY()).toBe(395);
    hooks.fraction = 1;
    expect(recorded().drawn).toBe(395);
    // The next authored frame restarts from where the last interval ended.
    h.tick();
    hooks.fraction = 0;
    expect(recorded()).toEqual({ drawn: 395, animating: true });
  });
});

describe('Transport report acknowledgement', () => {
  it('keeps a failed provisional report closed, surfaces failures and reports a successful retry once', async () => {
    const h = setup();
    const play = vi.fn(async () => {});
    vi.stubGlobal(
      'Audio',
      class {
        play = play;
        pause = vi.fn();
      }
    );
    h.store.getState().submitTextCommand({ text: 'earthownsall' });
    const initial = h.store.getState().world!;
    const player = selectPlayerEntity(initial);
    const planet = initial.entities.find(entity => entity.kind === 'planet')!;
    const source = parseWorldState({
      ...initial,
      production: { ...initial.production!, population: [{ systemId: 1, populationBillions: 0 }] },
      lifecycle: {
        ...initial.lifecycle,
        systemStrength: initial.lifecycle.systemStrength.map(row => (row.systemId === 1 ? { ...row, value: 0 } : row)),
      },
      progression: { ...initial.progression!, experience: { ...initial.progression!.experience, 'away-team': 100 } },
      entities: initial.entities.map(entity =>
        entity.id !== player.id
          ? entity
          : {
              ...player,
              location: { ...player.location, position: planet.location.position },
              motion: { speedPerFrame: 0, flightMode: 'impulse' },
              equipment: { ...player.equipment!, technologyWeaponIds: [] },
            }
      ),
    });
    h.store.getState().restoreSaveSnapshot(createSaveSnapshot(source, 'earth-officer', h.game));
    const restoredSource = h.store.getState().world;
    const load = vi.fn(async () => {});
    const lifecycle = createVesselPurchaseLifecycle(h.store, h.game, vi.fn(), load);
    const present = () => {
      Object.assign(h.props, {
        hud: selectGameHudView(h.store.getState())!,
        vesselPurchaseBusy: lifecycle.getSnapshot().busy,
        vesselPurchaseError: lifecycle.getSnapshot().error,
      });
      h.render();
      h.render();
    };
    const report = () =>
      (
        h.panel('communication').props.panelProps as {
          controller: { getSnapshot: () => { report: { message: string } | null } };
        }
      ).controller.getSnapshot().report;
    present();
    load.mockRejectedValueOnce(Error('offline'));
    lifecycle.transport();
    await vi.waitFor(() => expect(lifecycle.getSnapshot().error).toContain('offline'));
    present();
    expect(h.alerts()).toContain(lifecycle.getSnapshot().error);
    expect(report()).toBeNull();
    lifecycle.transport();
    await vi.waitFor(() => expect(lifecycle.pausesWorld()).toBe(true));
    present();
    expect(report()).toBeNull();
    expect(play).not.toHaveBeenCalled();
    // Let another presentation pass run before the renderer rejects the refit.
    await Promise.resolve();
    present();
    lifecycle.onViewError(Error('device lost'), 60);
    present();
    expect(h.store.getState().world).toBe(restoredSource);
    expect(h.alerts()).toContain(lifecycle.getSnapshot().error);
    expect(report()).toBeNull();
    expect(play).not.toHaveBeenCalled();
    lifecycle.transport();
    await vi.waitFor(() => expect(lifecycle.pausesWorld()).toBe(true));
    present();
    expect(report()).toBeNull();
    lifecycle.onViewReady(60);
    present();
    expect(report()?.message).toContain('Fleet Commander');
    expect(play).toHaveBeenCalledOnce();
    present();
    expect(play).toHaveBeenCalledOnce();
    lifecycle.dispose();
  });
});

describe('C12 mounted fleet shortcut handlers', () => {
  it.each([
    ['Digit1', '!', { shiftKey: true }],
    ['Numpad1', 'End', { shiftKey: true, altKey: true }],
  ] as const)('releases held %s when modifiers change the reported key', (code, releasedKey, modifiers) => {
    const h = setup();
    expect(h.key('1', false, code).defaultPrevented).toBe(true);
    h.tick();
    expect(h.props.onIssueFleetOrder).toHaveBeenCalledOnce();
    h.key('Shift', false, 'ShiftLeft');
    h.key(releasedKey, false, code, 'keyup', modifiers);
    Array.from({ length: 21 }, h.tick);
    expect(h.props.onIssueFleetOrder).toHaveBeenCalledOnce();
  });

  it('ignores non-digit codes and keeps row and pad latches separate until focus loss', () => {
    const h = setup();
    expect(h.key('1', false, 'KeyA').defaultPrevented).toBe(false);
    h.tick();
    expect(h.props.onIssueFleetOrder).not.toHaveBeenCalled();
    h.key('1', false, 'Digit1');
    h.key('1', false, 'Numpad1');
    h.key('!', false, 'Digit1', 'keyup', { shiftKey: true });
    h.tick();
    expect(h.props.onIssueFleetOrder).toHaveBeenCalledOnce();
    h.document.dispatchEvent(new Event('focusin'));
    Array.from({ length: 21 }, h.tick);
    expect(h.props.onIssueFleetOrder).toHaveBeenCalledOnce();
    h.key('1', false, 'Digit1');
    h.keyboard.dispatchEvent(new Event('blur'));
    h.tick();
    expect(h.props.onIssueFleetOrder).toHaveBeenCalledOnce();
  });
});

describe('C17a single communication attachment', () => {
  it('omits the console without the capability', () => {
    const h = setup(false);
    expect(h.panel('cheat')).toBeUndefined();
    expect(h.key('F8').preventDefault).not.toHaveBeenCalled();
    h.tick();
    h.render();
    expect(h.panel('cheat')).toBeUndefined();
  });
  it('discards an open console on travel rather than retaining it for return', () => {
    const h = setup();
    h.key('F8');
    h.tick();
    h.render();
    const cheat = (h.panel('cheat').props.panelProps as { controller: CheatController }).controller;
    expect(cheat.getSnapshot().open).toBe(true);
    Object.assign(h.props, { travel: { operationId: 1, destinationSystemId: 1 } });
    h.render();
    expect(cheat.getSnapshot().open).toBe(false);
    Object.assign(h.props, { travel: null });
    h.render();
    expect(h.panel('cheat').props.active).toBe(false);
  });
  it('F8 replaces the open contact through its existing replacement flag, and hail/report replace cheat', () => {
    const h = setup();
    (h.panel('contact').props.panelProps as { onOpenChange: (open: boolean) => void }).onOpenChange(true);
    h.render();
    expect(h.key('F8').preventDefault).toHaveBeenCalledOnce();
    h.tick();
    h.render();
    const cheat = (h.panel('cheat').props.panelProps as { controller: CheatController }).controller;
    expect(cheat.getSnapshot().open).toBe(true);
    expect(h.panel('contact').props.active).toBe(false);
    expect((h.panel('contact').props.panelProps as Props).replacedByCommunication).toBe(true);
    h.key('h');
    h.render();
    expect(cheat.getSnapshot().open).toBe(false);
    expect(h.panel('contact').props.active).toBe(true);
    cheat.open();
    h.render();
    Object.assign(h.props, { communication: { sequence: 1, code: 'fleet-response', message: 'Report' } });
    h.render();
    h.render();
    h.render();
    expect(cheat.getSnapshot().open).toBe(false);
    expect(h.panel('communication').props.active).toBe(true);
  });
  it('owned typing never reaches shortcut or Q dispatch, and absent capability leaves F8 inert', () => {
    const h = setup();
    ['t', 'h', 'c', '1', '8', 'q'].forEach(key => expect(h.key(key, true).preventDefault).not.toHaveBeenCalled());
    h.tick();
    h.render();
    expect(h.transport).not.toHaveBeenCalled();
    expect(h.panel('contact').props.active).toBe(false);
    const controller = (h.panel('cheat').props.panelProps as { controller: CheatController }).controller;
    expect(controller.getSnapshot().open).toBe(false);
    Object.assign(h.props, { onSubmitTextCommand: undefined });
    h.render();
    expect(h.key('F8').preventDefault).not.toHaveBeenCalled();
    h.tick();
    expect(controller.getSnapshot().open).toBe(false);
  });
});

describe('C13c single communication attachment', () => {
  const station = {
    kind: 'station',
    id: 'entity-10',
    stationId: 'earth-10',
    definitionId: 89,
    systemId: 1,
    relativeX: 0,
    relativeY: 0,
  } as const;
  const fleetManagement = { stationEntityIds: [station.id, 'entity-22'], rows: [], destinations: [] };

  it('keeps the hailed station attached across selection changes, consumes Q, and cues only on accepted openings', () => {
    const h = setup();
    const play = vi.fn(async () => {});
    vi.stubGlobal(
      'Audio',
      class {
        play = play;
        pause = vi.fn();
      }
    );
    Object.assign(h.props, { fleetManagement, selectedContact: station });
    h.render();
    const contact = () => h.panel('contact').props.panelProps as ContactPresentationProps;
    const management = () => h.panel('fleet-management').props.panelProps as FleetManagementPresentationProps;
    expect(contact().onHailStation?.({ ...station, id: 'entity-11' })).toBe(false);
    expect(play).not.toHaveBeenCalled();
    expect(contact().onHailStation?.(station)).toBe(true);
    h.render();
    expect(h.panel('fleet-management').props.active).toBe(true);
    expect(contact().available).toBe(true);
    expect(contact().replacedByCommunication).toBe(true);
    expect(play).toHaveBeenCalledOnce();
    const hint = 'Send ship to designated system...';
    management().onHint(hint);
    h.render();
    expect(h.hudHint()).toBe(hint);
    expect(h.key('q', true).defaultPrevented).toBe(false);
    expect(h.key('Q').defaultPrevented).toBe(true);
    expect(h.key('q', 'management').defaultPrevented).toBe(true);
    h.tick();
    h.tick();
    h.render();
    expect(h.hudHint()).toBe(hint);
    expect(management().controller.getSnapshot().attachment?.stationEntityId).toBe(station.id);
    expect(h.key('h', 'management').defaultPrevented).toBe(true);
    h.render();
    expect(contact().hailRequest).toBe(1);
    Object.assign(h.props, { selectedContact: null });
    h.render();
    expect(management().controller.getSnapshot().attachment?.stationEntityId).toBe(station.id);
    Object.assign(h.props, { selectedContact: { ...station, id: 'entity-22' } });
    h.render();
    expect(management().controller.getSnapshot().attachment?.stationEntityId).toBe(station.id);
    expect(play).toHaveBeenCalledOnce();
    expect(contact().onHailStation?.({ ...station, id: 'entity-22' })).toBe(true);
    h.render();
    expect(play).toHaveBeenCalledTimes(2);
    management().controller.release('exit', fleetManagement);
    h.render();
    expect(h.panel('fleet-management').props.active).toBe(false);
    expect(h.props.selectedContact?.id).toBe('entity-22');
    expect(h.key('q', true).defaultPrevented).toBe(false);
    expect(h.props.onClearTarget).not.toHaveBeenCalled();
  });

  it('replaces type 25 on successful ordinary contact, station loss, pending-site scan and authoritative report', () => {
    const h = setup();
    Object.assign(h.props, { fleetManagement, selectedContact: station });
    h.render();
    const contact = () => h.panel('contact').props.panelProps as ContactPresentationProps;
    const attach = () => {
      expect(contact().onHailStation?.(station)).toBe(true);
      h.render();
      expect(h.panel('fleet-management').props.active).toBe(true);
    };
    attach();
    contact().onOpenHailedContact?.();
    h.render();
    expect(h.panel('fleet-management').props.active).toBe(false);
    attach();
    Object.assign(h.props, { fleetManagement: { ...fleetManagement, stationEntityIds: ['entity-22'] } });
    h.render();
    h.render();
    expect(h.panel('fleet-management').props.active).toBe(false);
    Object.assign(h.props, { fleetManagement });
    h.render();
    attach();
    Object.assign(h.props, {
      construction: {
        revision: 1,
        sessionRevision: 1,
        plans: [],
        sites: [{ entityId: 'entity-11', structureDefinitionId: 89, remainingDays: 1.5 }],
      },
      worldActivation: {
        kind: 'station',
        id: 'entity-11',
        sequence: 1,
        selectedBefore: false,
        construction: 'pending',
      },
    });
    h.render();
    h.render();
    expect(h.panel('fleet-management').props.active).toBe(false);
    expect(h.panel('communication').props.active).toBe(true);
    const report = h.panel('communication').props.panelProps as {
      controller: { getSnapshot: () => { report: { message: string } }; close: () => void };
    };
    expect(report.controller.getSnapshot().report.message).toContain('construction will be complete in 1.5 days.');
    report.controller.close();
    h.render();
    attach();
    Object.assign(h.props, { communication: { sequence: 1, code: 'fleet-response', message: 'Report' } });
    h.render();
    h.render();
    expect(h.panel('fleet-management').props.active).toBe(false);
    expect(h.panel('communication').props.active).toBe(true);
  });
});
