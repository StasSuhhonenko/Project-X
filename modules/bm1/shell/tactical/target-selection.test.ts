import { describe, expect, it } from 'vitest';
import type { WorldActivation } from '@engine/ui/spatial-overview-view';
import { cycleTarget, type CycleCandidate } from './target-cycle';
import { isDeselectClick } from './target-pointer';

const contact = (id: string, kind: CycleCandidate['kind'], selected = false): CycleCandidate => ({
  id,
  kind,
  selected,
});

/** A selection operation that records attempts and refuses listed identities. */
function selection(refused: readonly string[] = []) {
  const attempts: (string | null)[] = [];
  return {
    attempts,
    select: (id: string | null) => {
      attempts.push(id);
      return id === null || !refused.includes(id);
    },
  };
}

describe('Control target cycling', () => {
  const system = [
    contact('planet', 'planet'),
    contact('station-a', 'station'),
    contact('station-b', 'station'),
    contact('ship-c', 'npc-ship'),
  ];

  it('selects the first station or ship when nothing is selected, never the planet', () => {
    const operation = selection();
    expect(cycleTarget(system, operation.select)).toBe('selected');
    expect(operation.attempts).toEqual(['station-a']);
  });

  it('steps to the next contact in arrival order', () => {
    const overview = system.map(entity => ({ ...entity, selected: entity.id === 'station-b' }));
    const operation = selection();
    expect(cycleTarget(overview, operation.select)).toBe('selected');
    expect(operation.attempts).toEqual(['ship-c']);
  });

  it('clears the target past the last contact, then starts again from the first', () => {
    const operation = selection();
    const last = system.map(entity => ({ ...entity, selected: entity.id === 'ship-c' }));
    expect(cycleTarget(last, operation.select)).toBe('cleared');
    expect(cycleTarget(system, operation.select)).toBe('selected');
    expect(operation.attempts).toEqual([null, 'station-a']);
  });

  it('skips contacts the selection rules refuse, such as cloaked ships', () => {
    const operation = selection(['station-b']);
    const first = system.map(entity => ({ ...entity, selected: entity.id === 'station-a' }));
    expect(cycleTarget(first, operation.select)).toBe('selected');
    expect(operation.attempts).toEqual(['station-b', 'ship-c']);
  });

  it('clears when every later contact is refused', () => {
    const operation = selection(['ship-c']);
    const second = system.map(entity => ({ ...entity, selected: entity.id === 'station-b' }));
    expect(cycleTarget(second, operation.select)).toBe('cleared');
    expect(operation.attempts).toEqual(['ship-c', null]);
  });

  it('changes nothing when there is no acceptable contact and nothing is selected', () => {
    const empty = selection();
    expect(cycleTarget([contact('planet', 'planet')], empty.select)).toBe('unchanged');
    expect(empty.attempts).toEqual([]);
    const refused = selection(['station-a', 'station-b', 'ship-c']);
    expect(cycleTarget(system, refused.select)).toBe('unchanged');
    expect(refused.attempts).toEqual(['station-a', 'station-b', 'ship-c']);
  });

  it('reports unchanged when the operation refuses to clear', () => {
    const last = system.map(entity => ({ ...entity, selected: entity.id === 'ship-c' }));
    expect(cycleTarget(last, () => false)).toBe('unchanged');
  });
});

describe('Shift-click on a contact', () => {
  const click = (overrides: Partial<WorldActivation>): WorldActivation => ({
    sequence: 1,
    id: 'ship',
    kind: 'npc-ship',
    selectedBefore: true,
    shiftKey: true,
    ...overrides,
  });

  it('deselects an already selected ship or station', () => {
    expect(isDeselectClick(click({}))).toBe(true);
    expect(isDeselectClick(click({ kind: 'station' }))).toBe(true);
  });

  it('keeps the plain click hail, the first-click selection and the planet hail', () => {
    expect(isDeselectClick(click({ shiftKey: false }))).toBe(false);
    expect(isDeselectClick(click({ shiftKey: undefined }))).toBe(false);
    expect(isDeselectClick(click({ selectedBefore: false }))).toBe(false);
    expect(isDeselectClick(click({ kind: 'planet' }))).toBe(false);
    expect(isDeselectClick(click({ kind: 'station', construction: 'pending' }))).toBe(false);
  });
});
