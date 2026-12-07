import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { GameModuleSchema } from '@engine/content/schemas/game-module';
import { FleetManagementViewSchema } from '@engine/ui/fleet-management-view';
import pack from '../../../../public/game/module.json';
import { usePresentationClock } from '../../../../shell/use-presentation-clock';
import { createFleetManagementController } from './fleet-management-controller';
import { FleetManagementPresentation } from './fleet-management-presentation';

vi.mock('react-dom', () => ({ createPortal: (element: unknown) => element }));
vi.mock('react', async importOriginal => ({
  ...(await importOriginal<typeof import('react')>()),
  useSyncExternalStore: (_subscribe: unknown, snapshot: () => unknown) => snapshot(),
}));
vi.mock('../../../../shell/artwork/runtime-assets', () => ({ runtimeAssetUrl: (file: string) => '/game/' + file }));
vi.mock('../../../../shell/use-presentation-clock', () => ({ usePresentationClock: vi.fn(() => 0) }));

const definition = GameModuleSchema.parse(pack);
const hull = definition.content.entityDefinitions.find(entity => entity.category === 'ship')!;
function render(empty = false, authoredFrames = 5) {
  const controller = createFleetManagementController();
  const view = FleetManagementViewSchema.parse({
    stationEntityIds: ['entity-10'],
    destinations: [{ systemId: 1, sendable: true }],
    rows: empty
      ? []
      : [
          {
            ownedShipId: 'owned-1',
            definitionId: hull.id,
            name: 'Test Ship',
            systemId: 1,
            entityId: null,
            missionId: null,
            standing: null,
          },
        ],
  });
  controller.open('entity-10', view);
  Array.from({ length: authoredFrames }, controller.advance);
  const markup = renderToStaticMarkup(
    <FleetManagementPresentation
      controller={controller}
      definition={definition}
      view={view}
      overlay={{} as HTMLElement}
      available
      framesPerSecond={13}
      onHint={vi.fn()}
    />
  );
  return { markup, controller };
}

describe('Settled fleet management artwork', () => {
  it('paints the selected portrait, blocker, seven fields and nine source Hit controls', () => {
    const { markup } = render();
    expect(markup).toContain('data-fleet-management-type="25"');
    expect(markup).toContain('data-fleet-management-scale="100"');
    expect(markup).toContain('bm1-contact-blocker');
    expect(markup).toContain('data-hud-field="loctext" data-hud-text="Earth"');
    expect(markup).toContain('Name: Test Ship');
    expect(markup).toContain(`/game/assets/equipment/equipment-ship-${hull.id}.svg`);
    expect(markup.match(/data-hud-field=/g)).toHaveLength(7);
    expect(markup.match(/data-source-control=/g)).toHaveLength(9);
    expect(markup.match(/cheat-submit\.svg/g)).toHaveLength(2);
    const depths = [
      'backdrop.svg',
      'loctext',
      `equipment-ship-${hull.id}.svg`,
      'itemdesc',
      'action-icons.svg',
      'divider.svg',
    ];
    expect(depths.map(value => markup.indexOf(value))).toEqual(
      depths.map(value => markup.indexOf(value)).sort((a, b) => a - b)
    );
  });

  it('leaves the preview and location empty when there is no ship', () => {
    const { markup } = render(true);
    expect(markup).toContain('data-hud-field="loctext" data-hud-text=""');
    expect(markup).toContain('data-hud-field="itemdesc" data-hud-text="No ship to display..."');
    expect(markup).not.toContain('equipment-ship-');
    expect(markup.match(/data-source-control=/g)).toHaveLength(9);
  });
});

it('draws between growth frames while publishing the committed scale and attachment revision', () => {
  vi.mocked(usePresentationClock).mockReturnValueOnce(0.5);
  const { markup, controller } = render(false, 1);
  const { attachment, revision } = controller.getSnapshot();
  expect(markup).toContain('scale(0.3)');
  expect(markup).toContain('data-fleet-management-scale="20"');
  expect(attachment?.scale).toBe(20);
  expect(usePresentationClock).toHaveBeenLastCalledWith(true, 13, controller.advance, revision, true);

  const settled = render();
  expect(settled.markup).toContain('scale(1)');
  expect(usePresentationClock).toHaveBeenLastCalledWith(
    false,
    13,
    settled.controller.advance,
    settled.controller.getSnapshot().revision,
    false
  );
});
