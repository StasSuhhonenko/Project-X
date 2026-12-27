import type { WorldActivation } from '@engine/ui/spatial-overview-view';

/** Whether a click on a ship or station clears the target instead of hailing.
 *
 * The original's ship release handler hails an already selected contact on a
 * plain click and deselects it when Shift is held. Shift changes nothing on an
 * unselected contact, which the click selects as usual, or on a planet, whose
 * click always hails. A pending construction site keeps its own scan route. */
export function isDeselectClick(activation: WorldActivation): boolean {
  if (activation.kind === 'planet' || activation.construction === 'pending') return false;
  return activation.selectedBefore && activation.shiftKey === true;
}
