import type { CargoDiscardFacts } from '@engine/features/cargo/cargo-discard';

/** The original row buttons read a three-field stride in a four-field table.
 * Empty goods still have the nonnumeric label "Nothing"; missing destinations
 * and payments convert to zero in the original player. */
export function cargoDiscardEffect({ cargo, slots }: CargoDiscardFacts): boolean {
  if (slots.length === 10) return cargo.some(pod => pod.tons !== 0);
  return slots.some(slot => {
    if (slot === 0) return (cargo.find(pod => pod.slot === 0)?.tons ?? 0) !== 0;
    const index = slot * 3;
    const pod = cargo.find(pod => pod.slot === Math.floor(index / 4));
    const field = index % 4;
    if (field === 0) return (pod?.tons ?? 0) !== 0;
    if (field === 1) return true;
    if (field === 2) return Boolean(pod?.contract);
    return (pod?.contract?.payout ?? 0) !== 0;
  });
}
