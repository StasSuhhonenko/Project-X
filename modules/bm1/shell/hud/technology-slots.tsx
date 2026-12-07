/** Source statistics selectors retain technology positions, including dropped holes.
 *
 * Each source icon `item1..9` is a button (`Symbol-6-12939.as` and its eight
 * siblings): every occupied slot shows `<name>...` on rollover, and only flags
 * add `click to drop it.` and act on release. So every occupied slot gets a hit
 * area, and release does nothing unless the slot carries a drop intent. */
import type { EquipmentIntent } from '@engine/simulation/features/equipment';
import type { EquipmentView } from '@engine/ui/equipment-view';
import { equipmentHitPath } from '../../features/equipment/ui/equipment-content';
import { EquipmentIcon } from '../../features/equipment/ui/equipment-icon';
import { SourceControl } from '../source-control';
import type { hudContent } from './hud-content';

type ItemSlots = NonNullable<(typeof hudContent.planes)[number]['itemSlots']>;

/** Source depth of the item1..9 selectors. The panel's rollover button sits at
 * depth 1, below them, so it must not swallow their pointer events. */
export const TECHNOLOGY_SLOT_DEPTH = 3;

export function TechnologySlots({
  slots,
  technologyWeaponIds,
  dropIntents = [],
  names = [],
  onHint,
  onCommand,
}: {
  readonly slots: ItemSlots;
  readonly technologyWeaponIds: EquipmentView['technologyWeaponIds'];
  readonly dropIntents?: readonly (EquipmentIntent | null)[];
  readonly names?: readonly string[];
  readonly onHint?: ((text: string) => void) | undefined;
  readonly onCommand?: ((intent: EquipmentIntent) => void) | undefined;
}) {
  return (
    <g data-technology-slots>
      {slots.map(slot => {
        const id = technologyWeaponIds[slot.index];
        if (id === undefined || id === null) return null;
        const intent = dropIntents[slot.index];
        const hint = `${names[slot.index] ?? ''}...${intent ? 'click to drop it.' : ''}`;
        return (
          <g
            key={slot.index}
            transform={`matrix(${slot.matrix.join(' ')})`}
            data-technology-slot={slot.index + 1}
            onPointerEnter={() => onHint?.(hint)}
            onPointerLeave={() => onHint?.('')}
          >
            <EquipmentIcon weaponId={id} />
            <SourceControl
              control={{
                scriptOffset: slot.offset + 88,
                name: `item${slot.index + 1}`,
                depth: TECHNOLOGY_SLOT_DEPTH,
                artwork: null,
                paths: [equipmentHitPath(id)],
              }}
              label={intent ? `Drop technology ${slot.index + 1}` : `Technology ${slot.index + 1}`}
              onActivate={() => {
                if (intent && onCommand) onCommand(intent);
              }}
            />
          </g>
        );
      })}
    </g>
  );
}
