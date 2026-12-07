/** Independent exhaustive oracle: enumerate possible entry sets, then deaths.
 * This does not duplicate the runtime dynamic-programming alignment algorithm. */
import { expect, it } from 'vitest';
import { isValidStationSpawnSlots } from '../../src/simulation/model/lifecycle-state';

it('accepts every possible five-station entry/death history and rejects impossible holes/order/identity', () => {
  const ordered = ['a', 'b', 'c', 'd', 'e'];
  const masks = Array.from({ length: 32 }, (_, mask) => mask);
  let accepted = 0;
  masks.forEach(entryMask => {
    masks
      .filter(liveMask => (liveMask & entryMask) === liveMask)
      .forEach(liveMask => {
        const live = ordered
          .filter((_, index) => liveMask & (1 << index))
          .map(stationId => ({ stationId, id: `entity-${stationId}` }));
        const slots = [
          null,
          ...ordered.flatMap((id, index) =>
            entryMask & (1 << index) ? [liveMask & (1 << index) ? `entity-${id}` : null] : []
          ),
        ];
        expect(isValidStationSpawnSlots(slots, ordered, live)).toBe(true);
        expect(isValidStationSpawnSlots([...slots, 'entity-foreign'], ordered, live)).toBe(false);
        expect(
          isValidStationSpawnSlots(slots, ordered, [...live, { stationId: 'foreign', id: 'entity-foreign' }])
        ).toBe(false);
        if (live.length > 0) {
          const first = live[0]!.id;
          expect(
            isValidStationSpawnSlots(
              slots.map(slot => (slot === first ? null : slot)),
              ordered,
              live
            )
          ).toBe(false);
        }
        accepted += 1;
      });
  });
  expect(accepted).toBe(243);
  const live = [
    { stationId: 'a', id: 'entity-a' },
    { stationId: 'e', id: 'entity-e' },
  ];
  expect(isValidStationSpawnSlots([null, null, 'entity-a', 'entity-e'], ordered, live)).toBe(false);
  expect(isValidStationSpawnSlots([null, 'entity-a', 'entity-e', null], ordered, live)).toBe(false);
  expect(isValidStationSpawnSlots([null, 'entity-e', 'entity-a'], ordered, live)).toBe(false);
  expect(isValidStationSpawnSlots([null, 'entity-a', 'entity-a', 'entity-e'], ordered, live)).toBe(false);
});
