/** Keyboard shortcuts of an open communication panel. The source polls these
 * keys with `Key.isDown` in the panel's own frame script, so they work only
 * while that panel is showing and never through another control. */
import { useEffect, useRef } from 'react';
import { eventHasUiInputOwner } from '@engine/platform/keyboard/ui-input-ownership';

/** Planet services bound by Symbol-3-93518.as:22–35: R repairs, A buys
 * antimatter, D buys deuranium. Q (close) is handled by the panel owner. */
export type PlanetService = 'repair' | 'antimatter' | 'deuranium';
const planetServiceKeys: Readonly<Record<string, PlanetService>> = { r: 'repair', a: 'antimatter', d: 'deuranium' };

/** Browser and application chords stay with their own handlers. A focused
 * control inside the panel (Exit takes focus when it opens) still lets the
 * panel's keys through; any other focused control keeps them. */
export function contactOwnsKey(event: KeyboardEvent): boolean {
  if (event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey) return false;
  // Duck typing, like the shared ownership check, so SVG targets and
  // host-neutral test targets are treated alike.
  const target = event.target as { readonly closest?: (selector: string) => unknown } | null;
  const ownControl =
    typeof target?.closest === 'function' && Boolean(target.closest('[data-contact-kind] [data-source-control]'));
  return ownControl || !eventHasUiInputOwner(event);
}

export function planetServiceForKey(event: KeyboardEvent): PlanetService | null {
  return planetServiceKeys[event.key.toLowerCase()] ?? null;
}

/**
 * The planet frame script runs on one of every two source frames (code frame
 * 4, then frame 5 jumps back to it). Holding A or D therefore buys again on
 * that cadence; R closes the panel, so it acts once. Here a press acts at
 * once and a held key repeats every `repeatMs` until it is released, focus
 * leaves the page or the panel closes. Browser auto-repeat events are ignored
 * so the operating system's repeat rate cannot change the purchase rate.
 */
export function usePlanetServiceKeys(
  enabled: boolean,
  repeatMs: number,
  onService: (service: PlanetService) => void
): void {
  // Read through a ref: a timer started by one render must use the newest
  // availability and refusal state, not the closure it was created with.
  const latest = useRef(onService);
  latest.current = onService;
  useEffect(() => {
    if (!enabled) return;
    const held = new Map<PlanetService, number>();
    const release = (service: PlanetService) => {
      window.clearInterval(held.get(service));
      held.delete(service);
    };
    const releaseAll = () => [...held.keys()].forEach(release);
    const down = (event: KeyboardEvent) => {
      const service = planetServiceForKey(event);
      if (!service || !contactOwnsKey(event)) return;
      event.preventDefault();
      if (event.repeat || held.has(service)) return;
      latest.current(service);
      if (service !== 'repair')
        held.set(
          service,
          window.setInterval(() => latest.current(service), repeatMs)
        );
    };
    const up = (event: KeyboardEvent) => {
      const service = planetServiceForKey(event);
      if (service) release(service);
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', releaseAll);
    return () => {
      releaseAll();
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', releaseAll);
    };
  }, [enabled, repeatMs]);
}
