import { describe, expect, it } from 'vitest';
import type { CrowningFacts } from '@engine/features/governments/governments-rules';
import { NoticeMessageSchema } from '@engine/simulation/model/entity-components';
import { createCommunicationController } from '../features/communication/ui/communication-controller';
import { crown } from '../features/governments/crowning-rules';
import { governments } from '../features/governments/government-rules';

function facts(): CrowningFacts {
  return {
    systemId: 2,
    playerGovernmentName: 'My Empire',
    systems: Array.from({ length: 51 }, (_, index) => ({
      systemId: index + 1,
      governmentId: 1,
      opposingGovernmentId: 3,
      classificationId: 4,
    })),
    standing: Array.from({ length: 51 }, (_, index) => ({ systemId: index + 1, value: index === 1 ? 101 : 100 })),
    governments: [
      { id: 3, name: 'Cardassian Union' },
      { id: 16, name: 'Declared Placeholder' },
    ],
  };
}

describe('BM1 surface crowning policy', () => {
  it('presents the complete crown notice with a long substituted government name', () => {
    const input = facts();
    const name = 'x'.repeat(4096);
    const message = crown({
      ...input,
      playerGovernmentName: name,
      systems: input.systems.map(row => ({ ...row, opposingGovernmentId: 16 })),
    })!.notice;
    expect(message.length).toBeGreaterThan(4096);
    expect(NoticeMessageSchema.parse(message)).toBe(message);
    const controller = createCommunicationController(null);
    controller.showScan(message);
    expect(controller.getSnapshot().report?.message).toContain(name);
    expect(controller.getSnapshot().report?.message).toBe(message);
    expect(() => controller.showScan('')).toThrow();
  });
  it('awards only the active planet, preserving its opponent through an omitted assignment', () => {
    const input = facts();
    const before = structuredClone(input);
    expect(crown(input)).toEqual({
      assignment: { systemId: 2, governmentId: 16, classificationId: 3 },
      standing: { systemId: 2, value: 100 },
      progression: { experience: {}, tallies: { pioneer: 20 } },
      notice:
        'As you beam down you are unexpectedly greeted by a mob of people. They exhault your triumphs for having destroyed the Cardassian Union and aided their government so. In a grand ceremony the people crown you emperor of their world. As you depart you smile as a statue of you is erected in the world capitol.',
    });
    expect(input).toEqual(before);
  });

  it.each([99, 100, 101])('requires adjusted active standing above 100: %s', value => {
    const input = facts();
    const decision = crown({
      ...input,
      standing: input.standing.map(row => (row.systemId === 2 ? { ...row, value } : row)),
    });
    expect(decision !== null).toBe(value > 100);
  });

  it.each([1, 50, 51])('bounds peer standing and surviving enemy checks at slot %s', systemId => {
    const input = facts();
    expect(
      crown({
        ...input,
        standing: input.standing.map(row => (row.systemId === systemId ? { ...row, value: 99 } : row)),
      }) !== null
    ).toBe(systemId === 51);
    expect(
      crown({
        ...input,
        systems: input.systems.map(row => (row.systemId === systemId ? { ...row, governmentId: 3 } : row)),
      }) !== null
    ).toBe(systemId === 51);
  });

  it('uses the substituted player government name', () => {
    const input = facts();
    expect(
      crown({ ...input, systems: input.systems.map(row => ({ ...row, opposingGovernmentId: 16 })) })?.notice
    ).toContain('destroyed the My Empire');
  });

  it('treats null as source zero, including Kardon blocking an unowned opponent', () => {
    const input = facts();
    const systems = input.systems.map(row => ({ ...row, opposingGovernmentId: null }));
    expect(crown({ ...input, systems })?.notice).toContain('destroyed the None');
    expect(
      crown({ ...input, systems: systems.map(row => (row.systemId === 33 ? { ...row, governmentId: null } : row)) })
    ).toBeNull();
    const unowned = systems.map(row => ({ ...row, governmentId: null, opposingGovernmentId: 3 }));
    expect(crown({ ...input, systems: unowned })?.assignment.governmentId).toBe(16);
    expect(
      crown({
        ...input,
        systems: unowned,
        standing: input.standing.map(row => (row.systemId === 33 ? { ...row, value: 99 } : row)),
      })
    ).toBeNull();
  });

  it('binds both nonspatial source defaults and checks Bajora standing for its government', () => {
    expect(governments.additionalSystems).toEqual([
      { id: 33, governmentId: null, opposingGovernmentId: null },
      { id: 47, governmentId: 4, opposingGovernmentId: 3 },
    ]);
    const input = facts();
    const systems = input.systems.map(row => ({ ...row, governmentId: 4 }));
    expect(crown({ ...input, systems })?.assignment).toBeDefined();
    expect(
      crown({
        ...input,
        systems,
        standing: input.standing.map(row => (row.systemId === 47 ? { ...row, value: 99 } : row)),
      })
    ).toBeNull();
    expect(governments.crown).toBe(crown);
  });
});
