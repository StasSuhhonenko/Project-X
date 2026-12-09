/** C13c BM1 policy coverage through the registered capability, without command execution. */
import { describe, expect, it } from 'vitest';
import {
  FleetManagementAccessContextSchema,
  FleetManagementDeclarationsSchema,
} from '@engine/simulation/contracts/fleet-rules';
import { NPC_DEPARTURE_TICKS } from '../features/combat/npc-combat-rules';
import { rules } from '../rules';

describe('C13c BM1 fleet management rules', () => {
  const management = rules.fleet?.management;
  if (!management) throw new Error('BM1 fleet management rules are missing.');

  it('declares every destination in source order and uses the existing warp-out timing', () => {
    const declarations = FleetManagementDeclarationsSchema.parse(management.declarations);
    expect(declarations.destinationSystemIds).toEqual(Array.from({ length: 50 }, (_, index) => index + 1));
    expect(declarations.departureTicks).toBe(NPC_DEPARTURE_TICKS);
  });

  it.each([
    [89, false, true],
    [89, true, false],
    [88, false, false],
    [88, true, false],
    [90, false, false],
    [90, true, false],
    [85, false, false],
    [85, true, false],
  ] as const)('checks station %i with targetsPlayer=%s', (stationDefinitionId, targetsPlayer, expected) => {
    const context = FleetManagementAccessContextSchema.parse({ stationDefinitionId, targetsPlayer });
    expect(management.opensManagement(context)).toBe(expected);
  });

  it('exports the source IDs from the existing roster mission declarations', () => {
    expect(rules.fleet?.orders?.declaredMissions).toEqual(['1', '2']);
  });
});
