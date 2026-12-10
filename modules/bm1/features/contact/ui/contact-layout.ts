/** Page1:25841 loadcomm() attaches at (303,110), scale0. Symbol3 paired
 * contact frames add20 percentage points per13Hz presentation frame to100.
 * Coordinates/dimensions are logical stage pixels; growth is percent. Native
 * AVM1 paired-frame execution and elapsed-time parity remain qualified. */
import { devFreeze } from '@engine/simulation/dev-checks';

export const CONTACT_LAYOUT = devFreeze({
  stageWidth: 600,
  stageHeight: 450,
  parentX: 303,
  parentY: 110,
  initialScale: 0,
  maximumScale: 100,
  growthPerFrame: 20,
});
