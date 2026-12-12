/**
 * On-screen touch controls for touch-first devices: a d-pad in the bottom-left
 * corner, an optional gauge beside it, and module-supplied buttons on the right.
 *
 * The overlay draws nothing on mouse-driven devices or while `visible` is false;
 * hiding or unmounting it releases every held control. Touches outside the
 * controls pass through to the game beneath, so tapping the scene still selects.
 */
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { resolveDpadDirections, type DpadDirection } from '../../platform/touch/dpad-directions';
import { createTouchInput, type TouchHold, type TouchInput } from '../../platform/touch/touch-input';
import type { TouchButton, TouchGauge, TouchLayout, TouchSlot } from './touch-layout';
import { useCoarsePointer } from './use-coarse-pointer';
import './touch-controls.css';

export interface TouchControlsProps {
  readonly layout: TouchLayout;
  /** False hides the overlay, for example in menus, panels or autopilot. */
  readonly visible: boolean;
  readonly gauge?: TouchGauge | null;
}

export function TouchControls({ layout, visible, gauge = null }: TouchControlsProps) {
  const coarsePointer = useCoarsePointer();
  if (!coarsePointer || !visible) return null;
  // A portal to the body keeps the controls fixed to the screen even when the
  // game stage is scaled or transformed, which would otherwise move and resize
  // fixed-position children with it.
  return createPortal(<TouchControlsSurface layout={layout} gauge={gauge} />, document.body);
}

const DIRECTIONS: readonly DpadDirection[] = ['up', 'down', 'left', 'right'];
const EMPTY_KEYS: ReadonlySet<string> = new Set();
const dpadKey = (direction: DpadDirection): string => `dpad:${direction}`;
const buttonKey = (id: string): string => `button:${id}`;

/** Every key a hold may use under this layout; holds outside it are released. */
function holdKeys(layout: TouchLayout): ReadonlySet<string> {
  const buttons = layout.buttons.filter(button => button.kind === 'hold').map(button => buttonKey(button.id));
  return new Set([...DIRECTIONS.map(dpadKey), ...buttons]);
}

/** Only touches and the primary mouse button operate controls. */
const isPrimaryPointer = (event: ReactPointerEvent<HTMLElement>): boolean => event.button === 0;

/**
 * The drawn controls without the portal. Exported for markup tests, which run
 * without a browser document.
 */
export function TouchControlsSurface({
  layout,
  gauge,
}: {
  readonly layout: TouchLayout;
  readonly gauge: TouchGauge | null;
}) {
  // Event handlers read the latest layout; holds keep the release they started with.
  const layoutRef = useRef(layout);
  layoutRef.current = layout;
  const inputRef = useRef<TouchInput | null>(null);
  // Fingers that went down on the d-pad; only they steer when they move. The
  // touch input decides whether such a finger still holds anything.
  const dpadPointersRef = useRef(new Set<number>());
  const [heldKeys, setHeldKeys] = useState<ReadonlySet<string>>(EMPTY_KEYS);
  useEffect(() => {
    const input = createTouchInput({ onHeldChange: setHeldKeys });
    inputRef.current = input;
    return () => {
      inputRef.current = null;
      input.dispose();
    };
  }, []);
  const retainedKeys = [...holdKeys(layout)].join('\n');
  useEffect(() => {
    inputRef.current?.retainKeys(new Set(retainedKeys.split('\n')));
  }, [retainedKeys]);

  const dpadHolds = (event: ReactPointerEvent<HTMLElement>): readonly TouchHold[] => {
    const bounds = event.currentTarget.getBoundingClientRect();
    const directions = resolveDpadDirections(
      event.clientX - (bounds.left + bounds.width / 2),
      event.clientY - (bounds.top + bounds.height / 2),
      bounds.width / 2
    );
    const dpad = layoutRef.current.dpad;
    return directions.map(direction => ({
      key: dpadKey(direction),
      press: () => dpad.onPress(direction),
      release: () => dpad.onRelease(direction),
    }));
  };
  const startPointer = (event: ReactPointerEvent<HTMLElement>): boolean => {
    if (!isPrimaryPointer(event)) return false;
    // No text selection, focus change or emulated mouse events from a press.
    event.preventDefault();
    // A pointer ID can be reused (the mouse always has the same one), and a
    // lift may never arrive after focus loss. Each press starts afresh; the
    // d-pad marks its own fingers after this.
    dpadPointersRef.current.delete(event.pointerId);
    // Capture keeps the finger's later moves and lift on this control even when
    // it slides off, so the hold always ends here. Browsers already capture touch
    // pointers implicitly, so a refused capture (the pointer is no longer
    // active) must not stop the press.
    try {
      event.currentTarget.setPointerCapture?.(event.pointerId);
    } catch {
      // Keep the implicit capture.
    }
    return true;
  };
  const endPointer = (event: ReactPointerEvent<HTMLElement>): void => {
    dpadPointersRef.current.delete(event.pointerId);
    inputRef.current?.releasePointer(event.pointerId);
  };
  const pointerEndHandlers = {
    onPointerUp: endPointer,
    onPointerCancel: endPointer,
    onLostPointerCapture: endPointer,
  };

  const buttonHandlers = (button: TouchButton) => ({
    ...(button.kind === 'hold' ? pointerEndHandlers : {}),
    onPointerDown: (event: ReactPointerEvent<HTMLElement>) => {
      if (!startPointer(event)) return;
      const current = layoutRef.current.buttons.find(candidate => candidate.id === button.id);
      if (!current) return;
      if (current.kind === 'tap') {
        current.onTap();
        return;
      }
      inputRef.current?.hold(event.pointerId, [
        { key: buttonKey(current.id), press: current.onPress, release: current.onRelease },
      ]);
    },
  });
  const renderSlot = (slot: TouchSlot) => (
    <div className={`touch-controls__slot touch-controls__slot--${slot}`}>
      {layout.buttons
        .filter(button => button.slot === slot)
        .map(button => {
          const pressed = heldKeys.has(buttonKey(button.id));
          return (
            <div
              key={button.id}
              role="button"
              aria-label={button.label}
              aria-pressed={button.kind === 'hold' ? pressed : undefined}
              className={`touch-controls__button${pressed ? ' is-pressed' : ''}`}
              {...buttonHandlers(button)}
            >
              {button.label}
            </div>
          );
        })}
    </div>
  );
  const gaugeFill = gauge ? Math.min(1, Math.max(0, Number.isFinite(gauge.value) ? gauge.value : 0)) : 0;

  return (
    <div className="touch-controls" onContextMenu={event => event.preventDefault()}>
      <p className="touch-controls__rotate-hint">Turn your device sideways for the best view.</p>
      <div className="touch-controls__left">
        <div
          className="touch-controls__dpad"
          role="group"
          aria-label="Direction pad"
          {...pointerEndHandlers}
          onPointerDown={event => {
            if (!startPointer(event)) return;
            dpadPointersRef.current.add(event.pointerId);
            inputRef.current?.hold(event.pointerId, dpadHolds(event));
          }}
          onPointerMove={event => {
            if (!dpadPointersRef.current.has(event.pointerId)) return;
            inputRef.current?.move(event.pointerId, dpadHolds(event));
          }}
        >
          {DIRECTIONS.map(direction => (
            <span
              key={direction}
              aria-hidden="true"
              className={`touch-controls__arrow touch-controls__arrow--${direction}${heldKeys.has(dpadKey(direction)) ? ' is-pressed' : ''}`}
            />
          ))}
        </div>
        {gauge && (
          <div
            className="touch-controls__gauge"
            role="meter"
            aria-label={gauge.label}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(gaugeFill * 100)}
          >
            <div className="touch-controls__gauge-fill" style={{ height: `${gaugeFill * 100}%` }} />
            <span className="touch-controls__gauge-label">{gauge.label}</span>
          </div>
        )}
      </div>
      {renderSlot('utility')}
      {renderSlot('action')}
    </div>
  );
}
