/** Optional channel policy. Percentages describe independent sliders, not a required total. */
import type { z } from 'zod';
import type { PowerAllocationIntent, PowerAllocationState, PowerChannelDeclarationsSchema } from './power-state';

export interface PowerRules {
  readonly channels: z.infer<typeof PowerChannelDeclarationsSchema>;
  /** Read the current allocation without mutation; return every declared channel in 0..100.
   * Release percent may be outside the stored range. No required total is imposed. */
  allocate(current: PowerAllocationState, intent: PowerAllocationIntent): PowerAllocationState;
}
