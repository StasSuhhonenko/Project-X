import type { VesselPurchaseContext } from '@engine/simulation/contracts/vessel-purchase';
import type { VesselReplacement } from '@engine/simulation/contracts/vessel-replacement';
import { devFreeze } from '@engine/simulation/dev-checks';
import { energyCapacity } from '../power/energy-capacity';

type ReplacementFacts = Pick<
  VesselPurchaseContext,
  'nextVessel' | 'playerPosition' | 'planetPosition' | 'cameraZoom' | 'motion'
>;

/** loadplayer retains speed, faces the planet and restores launch energy and fuel. */
export function createVesselReplacement(facts: ReplacementFacts): VesselReplacement {
  const delta = {
    x: facts.planetPosition.x - facts.playerPosition.x,
    y: facts.planetPosition.y - facts.playerPosition.y,
  };
  return devFreeze({
    vesselDefinitionId: facts.nextVessel.id,
    energy: energyCapacity(facts.nextVessel.cargoCapacity),
    // loadplayer does not clear root speed, so only the mode is recomputed for
    // the new hull; the retained motion shows when replacing while coasting.
    motion: devFreeze({
      ...facts.motion,
      flightMode:
        facts.nextVessel.maximumSpeedPerFrame > 25 && facts.motion.speedPerFrame < -25 / facts.cameraZoom
          ? 'warp'
          : 'impulse',
    }),
    rotationDegrees: (Math.round((Math.atan2(delta.y, delta.x) * 180) / Math.PI) + 450) % 360,
    resetCloak: true,
    refill: devFreeze({ resourceId: 'antimatter', units: 10 }),
  });
}
