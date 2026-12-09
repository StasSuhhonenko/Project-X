/** Page1:25841 loadcomm starts at 0%. Symbol3 frame27:116549 adds 20
 * percentage points per source frame until the console reaches 100%. */
import { devFreeze } from '@engine/simulation/dev-checks';

export const CHEAT_GROWTH = devFreeze({
  initialScale: 0,
  growthPerFrame: 20,
  maximumScale: 100,
});
