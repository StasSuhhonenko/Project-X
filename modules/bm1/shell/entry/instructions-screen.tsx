/** The Instructions route: one original tutorial page at a time.
 *
 * The page artwork itself is the entry's background plane (see entry-scenes),
 * so this component adds only what sits on top of it: the page's verbatim
 * prose for screen readers, and the page's own Next, Previous and Main Menu
 * controls at their source positions. It renders inside the entry's stage SVG. */
import { useLayoutEffect, useRef } from 'react';
import { SourceControl } from '../source-control';
import type { EntryControl } from './entry-content';
import { instructionPage, instructionPages, type InstructionAction } from './instructions-content';

/** True when keyboard focus is inside `group`. Hosts without DOM focus report false. */
function holdsFocus(group: SVGGElement | null): boolean {
  const active = group?.ownerDocument?.activeElement;
  return Boolean(group && active && typeof group.contains === 'function' && group.contains(active));
}

const labels: Readonly<Record<InstructionAction, string>> = {
  next: 'Next page',
  previous: 'Previous page',
  menu: 'Main Menu',
};

/** Source controls are rectangles in stage pixels; draw each as a closed hit path. */
function hitPaths(bounds: readonly { left: number; top: number; right: number; bottom: number }[]) {
  return bounds.map(
    b => `M ${b.left} ${b.top} L ${b.right} ${b.top} L ${b.right} ${b.bottom} L ${b.left} ${b.bottom} Z`
  );
}

export function InstructionsScreen({
  page,
  onTurn,
  onMainMenu,
}: {
  readonly page: number;
  readonly onTurn: (action: 'next' | 'previous') => void;
  readonly onMainMenu: () => void;
}) {
  const { controls, text } = instructionPage(page);
  // Next disappears on the last page and Previous on the first. When the
  // control that turned the page is gone, its focus would fall to the document;
  // move it to the remaining page control so keyboard paging can continue.
  const navigation = useRef<SVGGElement>(null);
  const turning = useRef<'next' | 'previous' | null>(null);
  useLayoutEffect(() => {
    const turned = turning.current;
    turning.current = null;
    const group = navigation.current;
    if (!turned || !group || holdsFocus(group)) return;
    const remaining = turned === 'next' ? labels.previous : labels.next;
    group.querySelector<SVGGElement>(`[aria-label="${remaining}"]`)?.focus();
  }, [page]);
  const turn = (action: 'next' | 'previous') => {
    // Only a turn made from a focused page control should move focus later.
    turning.current = holdsFocus(navigation.current) ? action : null;
    onTurn(action);
  };
  return (
    <>
      {/* Transparent text: the artwork draws these words as glyph shapes, which
          assistive technology cannot read. */}
      <g
        className="bm1-instructions-text"
        role="group"
        aria-label={`Instructions page ${page} of ${instructionPages.length}`}
      >
        {text.map(field => (
          <text key={field.sourceOffset}>
            {field.text
              .split('\n')
              .map(line => line.trim())
              .filter(line => line.length > 0)
              .map((line, index) => (
                <tspan key={index}>{line} </tspan>
              ))}
          </text>
        ))}
      </g>
      <g ref={navigation}>
        {controls.map(source => {
          const control: EntryControl = {
            scriptOffset: source.scriptOffset,
            name: '',
            depth: 0,
            artwork: null,
            paths: hitPaths(source.bounds),
          };
          const { action } = source;
          return (
            // Keyed by action, not source offset: Next on page 1 and Next on
            // pages 2-11 are different source buttons, but keeping one element
            // keeps keyboard focus on it while paging.
            <SourceControl
              key={action}
              control={control}
              label={labels[action]}
              onActivate={() => (action === 'menu' ? onMainMenu() : turn(action))}
            />
          );
        })}
      </g>
    </>
  );
}
