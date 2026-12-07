import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { GameModuleSchema } from '@engine/content/schemas/game-module';
import { FleetManagementIntentSchema } from '@engine/simulation/features/fleet-management';
import { FleetManagementViewSchema } from '@engine/ui/fleet-management-view';
import { readLocalJson } from '../../../../../../tests/fixtures/local-evidence';
import pack from '../../../../public/game/module.json';
import { layoutHudText } from '../../../../shell/hud/hud-glyphs';
import { hasRecoveryEvidence, type HashedFile } from '../../../../tests/recovery-evidence';
import { constructionDestinationNames } from '../../../construction/construction-rules';
import { FLEET_PATROL_MISSION_ID, FLEET_TRADE_MISSION_ID } from '../../fleet-order-rules';
import {
  fleetManagementArtworkAssets,
  fleetManagementContent,
  FleetManagementContentSchema,
} from './fleet-management-content';
import { createFleetManagementController } from './fleet-management-controller';
import {
  createFleetManagementReadModel,
  DECOMMISSION_CONFIRMATION_HINT,
  fleetManagementHint,
  type FleetManagementRow,
} from './fleet-management-read-model';

const provenance = readLocalJson('modules/bm1/recovery/ui/fleet-management-provenance.json');

vi.mock('../../../../shell/artwork/runtime-assets', () => ({ runtimeAssetUrl: (file: string) => '/game/' + file }));

const definition = GameModuleSchema.parse(pack);
const hull = definition.content.entityDefinitions.find(entity => entity.category === 'ship')!;
const row: FleetManagementRow = {
  ownedShipId: 'owned-1',
  definitionId: hull.id,
  name: "Alpha's Wing (A-1).",
  systemId: 1,
  entityId: null,
  missionId: null,
  standing: 5,
};
const stations = ['entity-10', 'entity-20'];
const destinations = Array.from({ length: 50 }, (_, index) => ({
  systemId: index + 1,
  sendable: index !== 32 && index !== 46,
}));
const view = (...rows: FleetManagementRow[]) =>
  FleetManagementViewSchema.parse({ stationEntityIds: stations, destinations, rows });
const rowAt = (index: number, systemId: number | null): FleetManagementRow => ({
  ...row,
  ownedShipId: `owned-${index}`,
  systemId,
});

describe('Subspace Comm source receivers', () => {
  it.each([
    [5, 'In Friendly Territory (Green Alert)'],
    [0, 'In Friendly Territory (Green Alert)'],
    [null, 'In Friendly Territory (Green Alert)'],
    [-1, 'In Enemy Territory (Red Alert)'],
  ] as const)('formats exact description at standing %s', (standing, territory) => {
    const model = createFleetManagementReadModel({ ...row, standing }, 38, definition);
    expect(model).toEqual({
      loctext: 'Qonos',
      portraitDefinitionId: hull.id,
      itemdesc:
        `Name: Alpha's Wing (A-1).\nClass: ${hull.name}\nLocation: Earth\nDaily Maint. Cost: ${hull.sizeClass} bars\n` +
        `Status: ${territory}; This ship has no orders.\n\nComm channel open...`,
    });
    const description = fleetManagementContent.fields.find(field => field.field.variable === 'itemdesc')!.field;
    expect(layoutHudText(description, model.itemdesc).length).toBeGreaterThan(0);
  });

  it.each([
    [FLEET_TRADE_MISSION_ID, 'This ship is conducting trade missions.'],
    [FLEET_PATROL_MISSION_ID, 'This ship is patrolling the galaxy.'],
    ['future', 'This ship has no orders.'],
    [null, 'This ship has no orders.'],
  ] as const)('formats stored rows for mission %s', (missionId, sentence) => {
    const model = createFleetManagementReadModel(
      { ...row, systemId: null, standing: null, missionId },
      null,
      definition
    );
    expect(model.loctext).toBe('');
    expect(model.itemdesc).toContain(`\nLocation: \nDaily Maint. Cost: ${hull.sizeClass} bars\n`);
    expect(model.itemdesc).toContain(
      `\nStatus: In Friendly Territory (Green Alert); ${sentence}\n\nComm channel open...`
    );
    expect(model.portraitDefinitionId).toBe(hull.id);
  });

  it('uses raw map labels for unsupported stops and leaves missing labels and empty rows blank', () => {
    expect(createFleetManagementReadModel(row, 33, definition).loctext).toBe('Kardon');
    expect(createFleetManagementReadModel(row, 47, definition).loctext).toBe('Bajora');
    expect(createFleetManagementReadModel({ ...row, systemId: 56 }, 56, definition)).toMatchObject({ loctext: '' });
    expect(createFleetManagementReadModel(null, 1, definition)).toEqual({
      loctext: '',
      itemdesc: 'No ship to display...',
      portraitDefinitionId: null,
    });
  });

  it('uses the four exact rollout pairs and the M2 confirmation hint', () => {
    expect(fleetManagementHint('send', false)).toBe('Send ship to designated system...');
    expect(fleetManagementHint('decommission', false)).toBe('Decommission this ship...CANNOT BE UNDONE!');
    expect(fleetManagementHint('trade', false)).toBe('Order to conduct trading missions...');
    expect(fleetManagementHint('patrol', false)).toBe('Order to patrol the galaxy...');
    expect(fleetManagementHint(null, false)).toBe('');
    expect(fleetManagementHint('exit', false)).toBe('');
    expect(fleetManagementHint('decommission', true)).toBe(DECOMMISSION_CONFIRMATION_HINT);
    expect(fleetManagementHint(null, true)).toBe('Click Decommission again to confirm...CANNOT BE UNDONE!');
    expect(fleetManagementHint('patrol', true)).toBe(fleetManagementHint('patrol', false));
  });

  it('preflights prepared hull names, map labels and authored fields in the source font', () => {
    const description = fleetManagementContent.fields.find(item => item.field.variable === 'itemdesc')!.field;
    const destination = fleetManagementContent.fields.find(item => item.field.variable === 'loctext')!.field;
    definition.content.entityDefinitions
      .filter(entity => entity.category === 'ship')
      .forEach(hull => {
        const model = createFleetManagementReadModel({ ...row, name: hull.name, definitionId: hull.id }, 1, definition);
        expect(layoutHudText(description, model.itemdesc).length).toBeGreaterThan(0);
      });
    Object.values(constructionDestinationNames)
      .filter(label => label !== undefined)
      .forEach(label => {
        expect(layoutHudText(destination, label).length).toBeGreaterThan(0);
      });
    fleetManagementContent.fields
      .filter(item => item.label)
      .forEach(({ field, label }) => {
        expect(layoutHudText(field, label).length).toBeGreaterThan(0);
      });
  });
});

describe('Station-bound fleet management controller', () => {
  it('attaches to a qualifying station ID, browses roster order and clamps at the ends', () => {
    const source = view(rowAt(3, 38), rowAt(1, 1));
    const controller = createFleetManagementController();
    expect(controller.open('entity-99', source)).toBe(false);
    expect(controller.open('entity-20', source)).toBe(true);
    expect(controller.getSnapshot().attachment).toMatchObject({
      stationEntityId: 'entity-20',
      selectedOwnedShipId: 'owned-3',
      destinationSystemId: 38,
      scale: 0,
    });
    controller.release('previous', source);
    expect(controller.getSnapshot().attachment?.selectedOwnedShipId).toBe('owned-3');
    controller.release('destination-next', source);
    expect(controller.getSnapshot().attachment?.destinationSystemId).toBe(39);
    controller.release('next', source);
    controller.release('next', source);
    expect(controller.getSnapshot().attachment).toMatchObject({
      selectedOwnedShipId: 'owned-1',
      destinationSystemId: 1,
    });
    controller.advance();
    expect(controller.getSnapshot().attachment?.scale).toBe(20);
    controller.reconcile({ ...source, stationEntityIds: ['entity-10'] });
    expect(controller.getSnapshot().attachment).toBeNull();
  });

  it('shows an empty slot after authoritative decommission, and browses to each surviving neighbour', () => {
    const left = rowAt(1, 1),
      removed = rowAt(2, 38),
      right = rowAt(3, 50);
    const original = view(left, removed, right);
    const publication = view(left, right);
    const manage = vi.fn(intent => FleetManagementIntentSchema.safeParse(intent).success);
    const controller = createFleetManagementController();
    const removeMiddle = () => {
      controller.open('entity-20', original);
      controller.release('next', original);
      controller.release('decommission', original, manage);
      controller.release('decommission', original, manage);
      expect(controller.getSnapshot().attachment?.selectedOwnedShipId).toBe('owned-2');
      controller.reconcile(publication);
      expect(controller.getSnapshot().attachment).toMatchObject({
        selectedOwnedShipId: null,
        cursor: 1,
        destinationSystemId: null,
      });
    };
    removeMiddle();
    expect(manage).toHaveBeenCalledExactlyOnceWith({
      kind: 'decommission',
      stationEntityId: 'entity-20',
      ownedShipId: 'owned-2',
    });
    controller.release('next', publication);
    expect(controller.getSnapshot().attachment?.selectedOwnedShipId).toBe('owned-3');
    removeMiddle();
    controller.release('previous', publication);
    expect(controller.getSnapshot().attachment?.selectedOwnedShipId).toBe('owned-1');
  });

  it('keeps a trailing gap on Next, navigates left and handles an empty roster', () => {
    const initial = view(rowAt(1, 1), rowAt(2, 38));
    const controller = createFleetManagementController();
    const accept = vi.fn(() => true);
    controller.open('entity-10', initial);
    controller.release('next', initial);
    controller.release('decommission', initial, accept);
    controller.release('decommission', initial, accept);
    const remaining = view(rowAt(1, 1));
    controller.release('next', remaining);
    expect(controller.getSnapshot().attachment?.selectedOwnedShipId).toBeNull();
    controller.release('previous', remaining);
    expect(controller.getSnapshot().attachment?.selectedOwnedShipId).toBe('owned-1');
    const empty = view();
    controller.open('entity-10', empty);
    controller.release('previous', empty);
    controller.release('next', empty);
    controller.release('decommission', empty, accept);
    expect(controller.getSnapshot().attachment?.selectedOwnedShipId).toBeNull();
    expect(accept).toHaveBeenCalledTimes(1);
    controller.reconcile(remaining);
    expect(controller.getSnapshot().attachment?.selectedOwnedShipId).toBe('owned-1');
  });

  it('wraps both ways, exposes unsendable stops, and refuses unset, unsendable and unchanged Send', () => {
    const stored = view(rowAt(1, null));
    const controller = createFleetManagementController();
    const manage = vi.fn(() => true);
    controller.open('entity-10', stored);
    controller.release('send', stored, manage);
    controller.release('destination-previous', stored);
    expect(controller.getSnapshot().attachment?.destinationSystemId).toBe(50);
    controller.release('destination-next', stored);
    expect(controller.getSnapshot().attachment?.destinationSystemId).toBe(1);
    controller.release('destination-previous', stored);
    expect(controller.getSnapshot().attachment?.destinationSystemId).toBe(50);
    controller.open('entity-10', stored);
    controller.release('destination-next', stored);
    expect(controller.getSnapshot().attachment?.destinationSystemId).toBe(1);
    const nearby = view(rowAt(1, 32));
    controller.open('entity-10', nearby);
    controller.release('send', nearby, manage);
    controller.release('destination-next', nearby);
    expect(controller.getSnapshot().attachment?.destinationSystemId).toBe(33);
    controller.release('send', nearby, manage);
    expect(manage).not.toHaveBeenCalled();
    controller.release('destination-next', nearby);
    controller.release('send', nearby, manage);
    expect(manage).toHaveBeenCalledExactlyOnceWith({
      kind: 'send',
      destinationSystemId: 34,
      ownedShipId: 'owned-1',
      stationEntityId: 'entity-10',
    });
    expect(nearby.rows[0]?.systemId).toBe(32);
    const arrived = view(rowAt(1, 34));
    controller.reconcile(arrived);
    expect(controller.getSnapshot().attachment?.destinationSystemId).toBe(34);
  });

  it('invalidates confirmation on clamped browse, other controls, changed publication, and dismissal', () => {
    let source = view(rowAt(1, null), rowAt(2, 1));
    const controller = createFleetManagementController();
    const refuse = vi.fn(() => false);
    controller.open('entity-10', source);
    const release = (action: 'decommission' | 'previous' | 'destination-next' | 'exit') =>
      controller.release(action, source, refuse);
    release('decommission');
    controller.reconcile(view(rowAt(1, null), rowAt(2, 1)));
    expect(controller.getSnapshot().attachment?.armedOwnedShipId).toBe('owned-1');
    release('previous');
    expect(controller.getSnapshot().attachment?.armedOwnedShipId).toBeNull();
    release('decommission');
    release('destination-next');
    expect(controller.getSnapshot().attachment?.armedOwnedShipId).toBeNull();
    release('decommission');
    source = view(rowAt(1, null), { ...rowAt(2, 1), missionId: FLEET_TRADE_MISSION_ID });
    controller.reconcile(source);
    expect(controller.getSnapshot().attachment?.armedOwnedShipId).toBeNull();
    release('decommission');
    release('decommission');
    expect(refuse).toHaveBeenCalledOnce();
    expect(controller.getSnapshot().attachment).toMatchObject({
      armedOwnedShipId: null,
      selectedOwnedShipId: 'owned-1',
    });
    release('decommission');
    release('exit');
    expect(controller.getSnapshot().attachment).toBeNull();
  });

  it('dispatches declared mission intents for stored craft without anticipating host acceptance', () => {
    const source = view(rowAt(1, null));
    const controller = createFleetManagementController();
    const manage = vi.fn(intent => FleetManagementIntentSchema.safeParse(intent).success);
    controller.open('entity-20', source);
    controller.release('trade', source, manage);
    controller.release('patrol', source, manage);
    expect(manage.mock.calls.flat()).toEqual(
      [FLEET_TRADE_MISSION_ID, FLEET_PATROL_MISSION_ID].map(missionId => ({
        kind: 'set-mission',
        missionId,
        stationEntityId: 'entity-20',
        ownedShipId: 'owned-1',
      }))
    );
    expect(createFleetManagementReadModel(source.rows[0]!, null, definition).itemdesc).toContain('no orders.');
    controller.reconcile(null);
    expect(controller.getSnapshot().attachment).toBeNull();
  });
});

describe('Reviewed fleet management inputs', () => {
  it('validates typed geometry, preserves exact depth joins and rejects corrupted shape', () => {
    expect(fleetManagementContent.type).toBe(25);
    expect(fleetManagementContent.fields.map(item => item.depth)).toEqual([5, 13, 16, 17, 20, 25, 28]);
    expect(fleetManagementContent.controls.map(item => item.depth)).toEqual([14, 18, 21, 23, 26, 30, 32, 34, 36]);
    expect(fleetManagementContent.portrait.transform).toEqual({
      a: 70813 / 65536,
      b: 0,
      c: 0,
      d: 70813 / 65536,
      tx: 220.35,
      ty: 66.5,
    });
    expect(fleetManagementContent.blocker[0]).toContain('422.564974342');
    expect(FleetManagementContentSchema.safeParse({ ...fleetManagementContent, blocker: ['oops'] }).success).toBe(
      false
    );
    expect(
      FleetManagementContentSchema.safeParse({
        ...fleetManagementContent,
        controls: Array(9).fill(fleetManagementContent.controls[0]),
      }).success
    ).toBe(false);
    expect(fleetManagementArtworkAssets([row, row])).toEqual([
      '/game/assets/fleet-management/backdrop.svg',
      '/game/assets/cheat/cheat-submit.svg',
      '/game/assets/fleet-management/action-icons.svg',
      '/game/assets/fleet-management/divider.svg',
      `/game/assets/equipment/equipment-ship-${hull.id}.svg`,
    ]);
  });

  it.skipIf(!hasRecoveryEvidence)('matches maintained manifests and passes the read-only preparation check', () => {
    const hash = (file: string) =>
      createHash('sha256')
        .update(readFileSync(new URL(file, import.meta.url)))
        .digest('hex');
    expect(hash('./fleet-management-data.json')).toBe(provenance.data.sha256);
    expect(provenance.files).toHaveLength(3);
    provenance.files.forEach((record: HashedFile) =>
      expect(hash(`../../../../recovery/ui/fleet-management-assets/${record.file}`)).toBe(record.sha256)
    );
    expect(
      provenance.evidence.filter((record: { file?: string }) =>
        record.file?.includes('/equipment-assets/equipment-ship-')
      )
    ).toHaveLength(66);
    expect(
      execFileSync(
        process.execPath,
        [
          fileURLToPath(
            new URL('../../../../recovery/ui/fleet-management/prepare-fleet-management-content.cjs', import.meta.url)
          ),
          '--check',
        ],
        { encoding: 'utf8' }
      )
    ).toContain('authenticated and checked 5 fleet management inputs');
  });
});
