/** BM1's Play Saved screen: the six original game slots drawn over the
 * reviewed UI-05 plane. The host owns storage, validation and the save lock;
 * this component only maps the source controls to the host's slot operations.
 *
 * Source behaviour (Page 2 scripts): clicking an occupied caption selects that
 * slot and clicking an empty one does nothing; Shift+click on a slot's delete
 * control clears it at once, with no confirmation, and a plain click does
 * nothing; Return goes back to the main menu. The original Play Saved loads
 * whatever is selected, even nothing; here it stays disabled until an occupied
 * slot is selected, and a slot that fails validation reports an error instead. */
import { useState, type ReactNode } from 'react';
import { z } from 'zod';
import type { SaveSlotsControls, SaveSlotView } from '@engine/ui/save-slots-view';
import { HudFieldSchema, type HudField } from '../hud/hud-content';
import { SourceControl } from '../source-control';
import { hasUnsupportedSourceGlyph, SourceIdentityText } from './editable-source-input';
import type { EntryControl } from './entry-content';
import raw from './saved-games-data.json';

const offset = z.number().int().positive();
/** Field geometry is the recovered `save1`..`save6`, `loaded` and `infotext` text fields. */
const content = z
  .object({
    slotFields: z.array(HudFieldSchema).length(6).readonly(),
    infoField: HudFieldSchema,
    /** Selecting a slot writes its names here (`loaded = x.data.names`). */
    loadedField: HudFieldSchema,
    selectOffsets: z.array(offset).length(6).readonly(),
    deleteOffsets: z.array(offset).length(6).readonly(),
    playOffset: offset,
    returnOffset: offset,
    selectRollover: z.string().min(1),
    deleteRollover: z.string().min(1),
  })
  .strict()
  .readonly()
  .parse(raw);

/** Every control offset this screen drives, for the plane's coverage checks. */
export const savedGamesControlOffsets = [
  ...content.selectOffsets,
  ...content.deleteOffsets,
  content.playOffset,
  content.returnOffset,
];

/** Shown for a stored record that fails validation; the original had no such state. */
const UNREADABLE_CAPTION = 'Unreadable save';

/**
 * The reviewed plane already paints "Empty" in each field. An occupied slot
 * covers that ink with the field's black background before drawing its caption.
 * The inset keeps the panel rules just outside the field visible.
 */
function SlotCaption({ field, slot }: { readonly field: HudField; readonly slot: SaveSlotView | undefined }) {
  if (!slot || slot.state === 'empty') return null;
  const text = slot.caption ?? UNREADABLE_CAPTION;
  return (
    <g data-save-caption={slot.id}>
      <rect x={field.x} y={field.y + 0.75} width={field.width} height={field.height - 0.5} fill="rgb(0,0,0)" />
      <SourceIdentityText field={field} text={text} />
    </g>
  );
}

/** Rollover text appears while the pointer or keyboard focus is on a control. */
function Rollover({
  text,
  onChange,
  children,
}: {
  readonly text: string;
  readonly onChange: (text: string) => void;
  readonly children: ReactNode;
}) {
  return (
    <g
      onPointerEnter={() => onChange(text)}
      onPointerLeave={() => onChange('')}
      onFocus={() => onChange(text)}
      onBlur={() => onChange('')}
    >
      {children}
    </g>
  );
}

export function SavedGamesScreen({
  controls,
  slots,
  onPlay,
  onReturn,
}: {
  /** The UI-05 plane's source controls. */
  readonly controls: readonly EntryControl[];
  /** Absent when the host offers no save slots; every slot control is then unavailable. */
  readonly slots: SaveSlotsControls | undefined;
  readonly onPlay: () => void;
  readonly onReturn: () => void;
}) {
  const [info, setInfo] = useState('');
  const view = slots?.view;
  const slotAt = (index: number) => view?.slots?.[index];
  const control = (scriptOffset: number) => {
    const found = controls.find(candidate => candidate.scriptOffset === scriptOffset);
    if (!found) throw new Error(`Missing reviewed Play Saved control ${scriptOffset}`);
    return found;
  };
  const describe = (index: number) => {
    const slot = slotAt(index);
    if (!slot || slot.state === 'empty') return 'Empty';
    return slot.caption ?? UNREADABLE_CAPTION;
  };
  const selectedLabel = (index: number) => (slotAt(index)?.id === view?.selectedSlotId ? ', selected' : '');
  const selected = view?.slots?.find(slot => slot.id === view.selectedSlotId && slot.state !== 'empty');
  const selectedCaption = selected ? (selected.caption ?? UNREADABLE_CAPTION) : null;
  // Play needs a selection that the current listing still shows as occupied.
  const canPlay = Boolean(
    slots && !view?.busy && view?.slots?.some(slot => slot.id === view.selectedSlotId && slot.state !== 'empty')
  );

  return (
    <>
      {content.slotFields.map((field, index) => (
        <SlotCaption key={field.offset} field={field} slot={slotAt(index)} />
      ))}
      {content.selectOffsets.map((scriptOffset, index) => (
        <Rollover key={scriptOffset} text={content.selectRollover} onChange={setInfo}>
          <SourceControl
            control={control(scriptOffset)}
            label={`Select saved game ${index + 1}: ${describe(index)}${selectedLabel(index)}`}
            disabled={!slots}
            selected={slotAt(index) !== undefined && slotAt(index)?.id === view?.selectedSlotId}
            onActivate={() => {
              const slot = slotAt(index);
              if (slot) slots?.select(slot.id);
            }}
          />
        </Rollover>
      ))}
      {content.deleteOffsets.map((scriptOffset, index) => (
        <Rollover key={scriptOffset} text={content.deleteRollover} onChange={setInfo}>
          <SourceControl
            control={control(scriptOffset)}
            label={`Delete saved game ${index + 1} (hold Shift): ${describe(index)}`}
            disabled={!slots || Boolean(view?.busy)}
            onActivate={release => {
              const slot = slotAt(index);
              if (release.shiftKey && slot) slots?.remove(slot.id);
            }}
          />
        </Rollover>
      ))}
      <SourceControl
        control={control(content.playOffset)}
        label={canPlay ? 'Play saved game' : 'Play saved game (select a saved game first)'}
        disabled={!canPlay}
        onActivate={() => {
          if (canPlay) onPlay();
        }}
      />
      <SourceControl control={control(content.returnOffset)} label="Return" onActivate={onReturn} />
      {selectedCaption && <SourceIdentityText field={content.loadedField} text={selectedCaption} />}
      {info && <SourceIdentityText field={content.infoField} text={info} />}
    </>
  );
}

/** True when any caption needs browser text because the embedded font lacks a character. */
export function savedGamesUseBrowserText(slots: SaveSlotsControls | undefined): boolean {
  return (slots?.view.slots ?? []).some(slot => slot.caption !== null && hasUnsupportedSourceGlyph(slot.caption));
}
