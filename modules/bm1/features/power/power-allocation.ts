/**
 * Source defaults of the four UI-13 Power Distribution (OPS) allocations.
 *
 * Provenance: `loadplayer()` in `analysis/bm1/scripts/Page-1-25841.as:38-41`
 * sets `opsreserves`, `opsengines`, `opsweapons` and `opsshields` to 50 for
 * a fresh ship. Saves persist the four values (`:1324`, `:1360-1363`).
 *
 * Until the power distribution controls are available, energy recharge reads
 * Reserves, shield recharge reads Shields, and the panel covers read all four
 * fixed defaults from this module.
 * Units: percent of the slider range, 0..100.
 */
import { devFreeze } from '@engine/simulation/dev-checks';

export const INITIAL_POWER_ALLOCATION_PERCENT = devFreeze({
  reserves: 50,
  engines: 50,
  weapons: 50,
  shields: 50,
});
