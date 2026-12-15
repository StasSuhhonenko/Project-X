/** Purchase effects from Page 1 passtrain. Prices and ownership settle in the equipment owner. */
import type { EquipmentPurchaseFacts, EquipmentPurchaseResult } from '@engine/simulation/contracts/equipment-rules';

const prestigeGovernments: Readonly<Record<number, number>> = { 31: 1, 34: 2, 35: 12 };
const training: Readonly<Record<number, readonly [string, number]>> = {
  32: ['negotiation', 50],
  40: ['away-team', 10],
  41: ['engineering', 10],
  42: ['navigation', 10],
  43: ['tactical', 20],
};
export function resolveEquipmentPurchase(facts: EquipmentPurchaseFacts): EquipmentPurchaseResult | null {
  const id = facts.weaponDefinitionId;
  if (!(id >= 31 && id <= 37) && !(id >= 40 && id <= 43)) return null;
  const government = prestigeGovernments[id];
  const gain = training[id];
  return {
    kind: id >= 40 ? 'service' : 'technology',
    standing:
      government === undefined
        ? []
        : facts.systems
            .filter(
              row =>
                row.systemId >= 1 &&
                row.systemId <= 55 &&
                row.governmentId === government &&
                facts.standingSystemIds.includes(row.systemId)
            )
            .map(row => ({ systemId: row.systemId, value: 100 })),
    progression: { experience: gain ? { [gain[0]]: gain[1] } : {}, tallies: {} },
  };
}

/** Passes share saved technology ownership; no second mutable flag can diverge. */
export const hasAsteroidPass = (held: readonly (number | null)[]): boolean => held.includes(33);
export const hasPlanetPass = (held: readonly (number | null)[]): boolean => held.includes(37);
