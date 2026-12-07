/** C12 source control dispatch, UI-only state and display quirks. Tests use
 * real module controls/read models; no browser timing or saved selection. */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { createGameModule } from '@engine/content/game-module';
import { createPixiSceneDefinition } from '@engine/rendering/pixi/configuration';
import type { FleetView } from '@engine/ui/fleet-view';
import { fleetKeyboardCommands, fleetKeyboardNotices } from '../features/fleet/fleet-order-rules';
import { FleetArtwork } from '../features/fleet/ui/fleet-artwork';
import { dispatchFleetCommand, dispatchFleetControl } from '../features/fleet/ui/fleet-commands';
import { fleetReadModel, storedCraftReport } from '../features/fleet/ui/fleet-read-model';
import { createFleetSelection } from '../features/fleet/ui/fleet-selection';
import pack from '../public/game/module.json';
import spatial from '../public/game/spatial.json';
import { rules } from '../rules';
import { hudContent } from '../shell/hud/hud-content';
import { createTransportInput, fleetInputCode } from '../shell/transport-input';
import { sourceStageToWorld } from '../world/source-geometry';

const definition = createPixiSceneDefinition(createGameModule(pack, rules).definition, spatial);
function fleetView(count = 3): FleetView {
  const ships = Array.from({ length: count }, (_, index) => ({
    ownedShipId: `owned-${index + 1}`,
    definitionId: 7,
    name: `Ship ${index + 1}`,
    systemId: 1,
    entityId: `entity-${index + 3}`,
    orderId: index === 0 ? '2' : null,
    missionId: null,
  }));
  return {
    ordersAvailable: true,
    entrySlotCount: 2,
    slotCursor: 3 + count,
    ships,
    deployments: ships.map((ship, index) => ({
      ownedShipId: ship.ownedShipId,
      entityId: ship.entityId,
      orderId: ship.orderId,
      slot: index + 3,
    })),
    acquisitionOffers: [],
    releaseOffers: [],
  };
}
function setup() {
  const selection = createFleetSelection();
  selection.add('entity-4');
  const context = {
    fleet: fleetView() as FleetView | null,
    onIssueFleetOrder: vi.fn(() => true),
    onSetFleetMission: vi.fn(() => true),
    onLaunchStowedFleet: vi.fn(() => true),
    onRecallFleet: vi.fn(() => true),
    playerSize: 5,
    selectedIds: ['entity-4'],
    hint: vi.fn(),
    clearSelection: selection.clear,
    replaceSelection: selection.replace,
    showReport: vi.fn(),
    selection,
    definition,
    zoom: 2,
    overview: [399, 400, 401].map((y, index) => {
      const p = sourceStageToWorld({ x: 100, y }, { x: 0, y: 0 }, 2);
      return { id: `entity-${index + 3}`, kind: 'npc-ship' as const, relativeX: p.x, relativeY: p.y, selected: false };
    }),
  };
  return context;
}

describe('C12 shared source shortcut latch', () => {
  it.each(fleetKeyboardCommands)('maps main+numpad %s and acquires the shared frame latch', command => {
    const index = fleetKeyboardCommands.indexOf(command);
    const transport = vi.fn(() => true),
      fleet = vi.fn(() => true);
    [`Digit${index + 1}`, `Numpad${index + 1}`].forEach(physical => {
      const latch = createTransportInput(transport, fleet);
      const code = fleetInputCode(physical);
      expect(code).not.toBeNull();
      latch.key(code!, true);
      latch.advance();
      expect(fleet).toHaveBeenLastCalledWith(command);
      fleet.mockClear();
      Array.from({ length: 19 }).forEach(() => latch.advance());
      expect(fleet).not.toHaveBeenCalled();
      latch.advance();
      expect(fleet).toHaveBeenCalledTimes(1);
      latch.release();
      fleet.mockClear();
      latch.advance();
      expect(fleet).not.toHaveBeenCalled();
    });
    expect(transport).not.toHaveBeenCalled();
  });
  it('runs T before numeric keys and key1 before key2; ineligible recall lets key7 run', () => {
    const transport = vi.fn(() => false),
      fleet = vi.fn(command => command !== 'recall');
    const latch = createTransportInput(transport, fleet);
    latch.key(50);
    latch.key(49);
    latch.key(84);
    latch.advance();
    expect(transport).toHaveBeenCalledOnce();
    expect(fleet).not.toHaveBeenCalled();
    latch.release();
    latch.key(50);
    latch.key(49);
    latch.advance();
    expect(fleet).toHaveBeenLastCalledWith('escort');
    latch.release();
    fleet.mockClear();
    latch.key(54);
    latch.key(55);
    latch.advance();
    expect(fleet.mock.calls.map(call => call[0])).toEqual(['recall', 'explore']);
  });
  it('keeps paired physical keys separate and absent capability numeric keys inert', () => {
    const fleet = vi.fn(() => true),
      latch = createTransportInput(() => true, fleet);
    latch.key(49);
    latch.key(97);
    latch.key(49, false);
    latch.advance();
    expect(fleet).toHaveBeenCalledOnce();
    const absent = createTransportInput(() => true);
    absent.key(49);
    expect(() => absent.advance()).not.toThrow();
    expect(fleetInputCode('Digit0')).toBeNull();
    expect(fleetInputCode('Numpad9')).toBeNull();
  });
});

describe('C12 keyboard notices and pointer control bindings', () => {
  it.each(fleetKeyboardCommands)('keyboard %s uses live recipients and exact source feedback', command => {
    const context = setup();
    expect(dispatchFleetCommand(context, command, 'keyboard')).toBe(true);
    const operation = ['escort', 'attack', 'seek', 'gather'].includes(command)
      ? context.onIssueFleetOrder
      : command === 'launch'
        ? context.onLaunchStowedFleet
        : command === 'recall'
          ? context.onRecallFleet
          : context.onSetFleetMission;
    expect(operation).toHaveBeenCalledWith(expect.objectContaining({ notice: fleetKeyboardNotices[command] }));
    if (command !== 'launch')
      expect(operation).toHaveBeenCalledWith(
        expect.objectContaining({ recipientEntityIds: ['entity-3', 'entity-4', 'entity-5'] })
      );
    if (command === 'explore' || command === 'trade')
      expect(context.onSetFleetMission).toHaveBeenCalledWith(
        expect.objectContaining({ missionId: command === 'explore' ? '2' : '1' })
      );
    expect(context.hint).not.toHaveBeenCalled();
    expect(context.selection.getSnapshot().slots[0]).toBe('entity-4');
  });
  it.each(['escort', 'attack', 'seek', 'gather'] as const)(
    'keyboard %s distinguishes zero-iteration from hostile-only scan',
    command => {
      const context = setup();
      context.fleet = fleetView(0);
      dispatchFleetCommand({ ...context, fleet: { ...context.fleet!, slotCursor: 2 } }, command, 'keyboard');
      expect(context.onIssueFleetOrder).toHaveBeenLastCalledWith({
        commandId: `keyboard:${command}`,
        recipientEntityIds: [],
      });
      dispatchFleetCommand(context, command, 'keyboard');
      expect(context.onIssueFleetOrder).toHaveBeenLastCalledWith({
        commandId: `keyboard:${command}`,
        recipientEntityIds: [],
        notice: fleetKeyboardNotices[command],
      });
    }
  );
  it.each([
    [36902, 'fleet-seek', 'Seek and destroy enemy targets...'],
    [37424, 'fleet-gather', 'Order to gather at planetary body...'],
    [37949, 'fleet-escort', 'Order to escort under green alert...'],
    [38472, 'fleet-attack', 'Order to attack your selected target...'],
    [39006, 'fleet-recall', 'Recall all nearby auxiliary craft to shuttlebays...'],
    [41637, 'fleet-launch', 'Launch all auxilliary craft in shuttlebays...'],
    [44165, 'fleet-nearby', 'Select only ships in visual range...'],
    [44869, 'fleet-all', 'Select all ships in this system...'],
    [45427, 'fleet-clear', 'Deselect all ships...'],
    [45694, 'fleet-stored', 'View craft in shuttlebays...'],
  ])('UI-14 control %s dispatches %s with source rollover', (offset, action, hint) => {
    const context = setup();
    const control = hudContent.planes
      .find(plane => plane.id === 'UI-14')!
      .controls.find(control => control.offset === offset)!;
    expect(control).toMatchObject({ action, hint });
    expect(dispatchFleetControl(context, control.action)).toBe(true);
    if (action === 'fleet-nearby')
      expect(context.selection.getSnapshot().slots.slice(0, 3)).toEqual(['entity-3', null, null]);
    if (action === 'fleet-all')
      expect(context.selection.getSnapshot().slots.slice(0, 3)).toEqual(['entity-3', 'entity-4', 'entity-5']);
    if (action === 'fleet-clear' || action === 'fleet-recall')
      expect(context.selection.getSnapshot().slots.every(id => id === null)).toBe(true);
    if (action === 'fleet-stored')
      expect(context.showReport).toHaveBeenCalledWith('Craft stored in shuttlebay...\n\n   ');
    if (['fleet-escort', 'fleet-attack', 'fleet-seek', 'fleet-gather'].includes(action)) {
      expect(context.onIssueFleetOrder).toHaveBeenCalledWith({
        commandId: `pointer:${action.slice(6)}`,
        recipientEntityIds: ['entity-4'],
      });
      expect(context.hint).toHaveBeenLastCalledWith('Orders confirmed...');
    }
    if (action === 'fleet-launch') expect(context.hint).toHaveBeenLastCalledWith('Auxiliary craft deployed...');
    if (action === 'fleet-recall')
      expect(context.hint).toHaveBeenLastCalledWith('Auxiliary craft loaded and secured...');
  });
  it('pointer confirms empty selection, recall refuses small carriers, keyboard recall has no latch/notice, absence is inert', () => {
    const context = setup();
    dispatchFleetCommand({ ...context, selectedIds: [] }, 'escort', 'pointer');
    expect(context.hint).toHaveBeenCalledWith('Orders confirmed...');
    expect(dispatchFleetCommand({ ...context, playerSize: 4 }, 'recall', 'keyboard')).toBe(false);
    expect(context.onRecallFleet).not.toHaveBeenCalled();
    dispatchFleetCommand({ ...context, playerSize: 4 }, 'recall', 'pointer');
    expect(context.hint).toHaveBeenLastCalledWith('This ship is too small to carry auxiliary craft...');
    expect(context.selection.getSnapshot().slots[0]).toBe('entity-4');
    context.fleet = null;
    fleetKeyboardCommands.forEach(command => expect(dispatchFleetCommand(context, command, 'keyboard')).toBe(false));
    expect(dispatchFleetControl(context, 'fleet-all')).toBe(false);
  });
});

describe('C12 eleven-slot ownership and literal display', () => {
  it('D13 skips first post-station ship in keys1–4 and Nearby/All, while hail/pointer and keys6–8 can reach it', () => {
    const context = setup();
    context.fleet = {
      ...context.fleet!,
      deployments: context.fleet!.deployments.map((link, index) => ({ ...link, slot: index + 2 })),
    };
    dispatchFleetCommand(context, 'escort', 'keyboard');
    expect(context.onIssueFleetOrder).toHaveBeenLastCalledWith({
      commandId: 'keyboard:escort',
      recipientEntityIds: ['entity-4', 'entity-5'],
      notice: fleetKeyboardNotices.escort,
    });
    dispatchFleetControl(context, 'fleet-all');
    expect(context.selection.getSnapshot().slots.slice(0, 3)).toEqual(['entity-4', 'entity-5', null]);
    expect(fleetReadModel(context.fleet, null, null, definition).selecteddesc).toBe('Local Fleet: 2');
    dispatchFleetControl(context, 'fleet-nearby');
    // Only the skipped first ship is inside Nearby's strict rectangle.
    expect(context.selection.getSnapshot().slots.every(id => id === null)).toBe(true);
    context.selection.add('entity-3');
    dispatchFleetCommand({ ...context, selectedIds: ['entity-3'] }, 'escort', 'pointer');
    expect(context.onIssueFleetOrder).toHaveBeenLastCalledWith({
      commandId: 'pointer:escort',
      recipientEntityIds: ['entity-3'],
    });
    dispatchFleetCommand(context, 'explore', 'keyboard');
    expect(context.onSetFleetMission).toHaveBeenLastCalledWith(
      expect.objectContaining({ recipientEntityIds: ['entity-3', 'entity-4', 'entity-5'] })
    );
    dispatchFleetCommand(context, 'recall', 'keyboard');
    expect(context.onRecallFleet).toHaveBeenLastCalledWith(
      expect.objectContaining({ recipientEntityIds: ['entity-3', 'entity-4', 'entity-5'] })
    );
  });
  it('D13 confirms a scan containing only allocated holes, but not a fresh station-only entry', () => {
    const context = setup();
    context.fleet = { ...fleetView(0), entrySlotCount: 2, slotCursor: 4 };
    context.overview = [];
    dispatchFleetCommand(context, 'gather', 'keyboard');
    expect(context.onIssueFleetOrder).toHaveBeenLastCalledWith({
      commandId: 'keyboard:gather',
      recipientEntityIds: [],
      notice: fleetKeyboardNotices.gather,
    });
    context.fleet = { ...context.fleet, slotCursor: 2 };
    dispatchFleetCommand(context, 'gather', 'keyboard');
    expect(context.onIssueFleetOrder).toHaveBeenLastCalledWith({
      commandId: 'keyboard:gather',
      recipientEntityIds: [],
    });
  });
  it('guards duplicates/full selection, fills first hole, prunes without shifting and only selects item1/2', () => {
    const selection = createFleetSelection();
    selection.replace(Array.from({ length: 15 }, (_, i) => `entity-${i + 1}`));
    selection.add('entity-1');
    selection.add('entity-99');
    expect(selection.getSnapshot().slots).toHaveLength(11);
    selection.prune(['entity-1', 'entity-3']);
    expect(selection.getSnapshot().slots.slice(0, 4)).toEqual(['entity-1', null, 'entity-3', null]);
    selection.add('entity-5');
    expect(selection.getSnapshot().slots.slice(0, 3)).toEqual(['entity-1', 'entity-5', 'entity-3']);
    expect(selection.select(2)).toBeNull();
    expect(selection.getSnapshot().slots[2]).toBe('entity-3');
    expect(selection.select(1)).toBe('entity-5');
    expect(selection.getSnapshot().slots.filter(Boolean)).toEqual(['entity-5']);
    expect(Object.isFrozen(selection.getSnapshot().slots)).toBe(true);
    selection.clear();
    expect(selection.getSnapshot().slots.every(id => id === null)).toBe(true);
  });
  it('uses hovered actor name/order but selected target combined health, and keeps the mismatched order table', () => {
    const view = fleetView();
    const target = {
      id: 'entity-99',
      definitionId: 7,
      systemId: 1,
      kind: 'npc-ship' as const,
      displayName: 'Other',
      relativeX: 0,
      relativeY: 0,
      hull: 25,
      shields: 25,
    };
    expect(fleetReadModel(view, 'entity-3', target, definition)).toMatchObject({
      selectedname: 'Ship 1',
      selecteddesc: 'This ship has orders to explore on its own at Alert Yellow',
      healthCoverPercent: 50,
    });
    expect(fleetReadModel(view, 'entity-4', target, definition).selecteddesc).toBe('This ship has orders to undefined');
    expect(fleetReadModel(view, null, null, definition).selecteddesc).toBe('Local Fleet: 3');
  });
  it('paints only nine roster icons, two active releases, one selected portrait, and reports only stowed rows', () => {
    const view = fleetView(11),
      selection = createFleetSelection();
    selection.replace(view.deployments.map(link => link.entityId));
    const html = renderToStaticMarkup(
      <svg>
        <FleetArtwork
          fleet={view}
          slots={selection.getSnapshot().slots}
          selectedDefinitionId={7}
          onHover={selection.hover}
          onSelect={selection.select}
          onRollOut={() => {}}
        />
      </svg>
    );
    expect(html.match(/data-fleet-icon="item/g)).toHaveLength(9);
    expect(html).toContain('data-fleet-icon="selected"');
    const stored = {
      ...view,
      ships: view.ships.map((ship, i) => (i === 1 ? { ...ship, systemId: null, entityId: null } : ship)),
    };
    expect(storedCraftReport(stored, definition)).toBe('Craft stored in shuttlebay...\n\n   Ship 2(Danube Runabout); ');
  });
});
