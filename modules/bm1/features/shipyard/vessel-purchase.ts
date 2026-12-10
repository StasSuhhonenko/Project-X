/** Source Symbol3:93518/85811 and Page1:25841 loadplayer(). Self
 * trade-ins from planets or station offers. Fleet purchases use their own rules. */
import type { VesselPurchaseApproval, VesselPurchaseContext } from '@engine/simulation/contracts/vessel-purchase';
import { devFreeze } from '@engine/simulation/dev-checks';
import { worldToSourceStage } from '../../world/source-geometry';
import { createVesselReplacement } from './vessel-replacement';

/** Source planet/station inquiry uses current-system local prestige. */
export function hasVesselPurchaseStanding(sizeClass: number, standing: number | null): boolean {
  return standing !== null && standing >= sizeClass * 15;
}

export function evaluateVesselPurchase(context: VesselPurchaseContext): VesselPurchaseApproval | null {
  const { currentVessel, nextVessel, system, standing } = context;
  if (nextVessel.id > 69 || !hasVesselPurchaseStanding(nextVessel.sizeClass, standing)) return null;
  // Source type21 has this planet-bounds exit; type23 (113894) only checks Q.
  const planet = worldToSourceStage(context.planetPosition, context.playerPosition, context.cameraZoom);
  if (context.sourceKind !== 'station' && (planet.x < -50 || planet.x > 700 || planet.y < -50 || planet.y > 450))
    return null;
  const empire = system.governmentId === 16;
  const resourceId = empire ? 'deuranium' : 'latinum';
  // The ordinary adjustment occurs on both sides and cancels. Downgrades do
  // not refund. The empire source guard uses OLD price/4, independently of debit.
  const cost = Math.max(0, (nextVessel.basePrice - currentVessel.basePrice) / (empire ? 4 : 1));
  const { vesselDefinitionId: _vesselDefinitionId, ...replacement } = createVesselReplacement(context);
  return devFreeze({
    ...replacement,
    resourceId,
    cost,
    minimumBalance: empire ? currentVessel.basePrice / 4 : cost,
    notice: devFreeze({ code: 'vessel-purchased', message: 'You have just made a purchase...' }),
  });
}
