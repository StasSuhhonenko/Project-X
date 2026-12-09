import { describe, expect, it } from 'vitest';
import { ShipDefinitionSchema } from '@engine/content/schemas/game-content';
import type { VictoryFacts } from '@engine/features/governments/governments-rules';
import { governments } from '../features/governments/government-rules';
import { victory } from '../features/governments/victory-rules';
import pack from '../public/game/module.json';

const vessels = pack.content.entityDefinitions
  .filter(row => row.category === 'ship')
  .map(row => ShipDefinitionSchema.parse(row));

function facts(governmentId = 1, count = 46): VictoryFacts {
  return {
    systemId: 1,
    playerGovernmentName: null,
    systems: Array.from({ length: 51 }, (_, index) => ({
      systemId: index + 1,
      governmentId: index < count ? governmentId : null,
      opposingGovernmentId: null,
      classificationId: 6,
    })),
    standing: [],
    governments: [],
    player: {
      definitionId: 1,
      position: { x: 10, y: 20 },
      rotationDegrees: 17,
      motion: { speedPerFrame: -40, flightMode: 'warp' },
      cargoTons: 0,
    },
    planetPosition: { x: 20, y: 20 },
    cameraZoom: 1,
    vessels,
  };
}

describe('BM1 colony victory policy', () => {
  it.each([
    [1, 60, 'Dreadnaught Class Warship.'],
    [2, 61, "Fek'Lhr Class Warship."],
    [3, 62, 'Keplar Class Warship.'],
    [5, 63, 'space-dwelling lifeform.'],
    [6, 64, 'BLANK Warbird.'],
    [13, 65, 'assigned to command it.'],
    [16, 66, 'anything the galaxy has seen.'],
  ])('awards government %s its catalog hull %s', (governmentId, vesselDefinitionId, ending) => {
    const input = facts(governmentId);
    const before = structuredClone(input);
    expect(victory(facts(governmentId, 45))).toBeNull();
    const result = victory(input);
    expect(result).toMatchObject({
      kind: 'award',
      governmentId,
      refit: {
        vesselDefinitionId,
        energy: governmentId === 5 ? 500 : 100000,
        rotationDegrees: 90,
        resetCloak: true,
        refill: { resourceId: 'antimatter', units: 10 },
      },
    });
    expect(result?.notice.endsWith(ending)).toBe(true);
    expect(input).toEqual(before);
  });

  it('awards Ferengi text without any refit or capacity refusal', () => {
    const input = facts(7);
    expect(victory({ ...input, player: { ...input.player, cargoTons: 100000 }, vessels: [] })).toEqual({
      kind: 'award',
      governmentId: 7,
      refit: null,
      notice:
        'The Ferengi Alliance now controls the greater part of the galaxy. Although you were mostly responsible for this effort, the Grand Nagus takes all of the credit and greedily shows you to the door. You should never have trusted the Ferengi.',
    });
  });

  it.each([4, 8, 9, 10, 11, 12, 14, 15, 17, 44])('does not reward government %s', governmentId => {
    expect(victory(facts(governmentId, 50))).toBeNull();
  });

  it('counts slots 1 and 50 and ignores 51 and saved classification', () => {
    const input = facts(16, 45);
    const at50 = {
      ...input,
      systems: input.systems.map(row => (row.systemId === 50 ? { ...row, governmentId: 16 } : row)),
    };
    expect(victory(at50)?.kind).toBe('award');
    expect(
      victory({
        ...input,
        systems: input.systems.map(row => (row.systemId === 51 ? { ...row, governmentId: 16 } : row)),
      })
    ).toBeNull();
    expect(victory({ ...at50, systems: at50.systems.filter(row => row.systemId !== 1) })).toBeNull();
    expect(victory({ ...input, systems: [] })).toBeNull();
    expect(victory({ ...input, systems: input.systems.map(row => ({ ...row, governmentId: null })) })).toBeNull();
  });

  it('accepts exact reward capacity and refuses overflow with module-owned feedback', () => {
    const input = facts(5);
    expect(victory({ ...input, player: { ...input.player, cargoTons: 100 } })?.kind).toBe('award');
    expect(victory({ ...input, player: { ...input.player, cargoTons: 101 } })).toEqual({
      kind: 'refuse',
      notice: 'Your cargo hold is too full for the reward vessel. Unload some cargo and try again.',
    });
  });

  it.each([
    [26, -26, 1, 'warp'],
    [25, -40, 1, 'impulse'],
    [26, -25, 1, 'impulse'],
    [26, -13, 2, 'warp'],
    [26, 0, 1, 'impulse'],
  ] as const)(
    'preserves speed with hull speed %s, player speed %s, zoom %s',
    (maximumSpeedPerFrame, speedPerFrame, cameraZoom, flightMode) => {
      const input = facts();
      const result = victory({
        ...input,
        cameraZoom,
        player: { ...input.player, motion: { speedPerFrame, flightMode: 'warp' } },
        vessels: input.vessels.map(row => (row.id === 60 ? { ...row, maximumSpeedPerFrame } : row)),
      });
      expect(result?.kind === 'award' && result.refit?.motion).toEqual({ speedPerFrame, flightMode });
    }
  );

  it('faces the planet using the existing rounded heading calculation', () => {
    const input = facts();
    const result = victory({ ...input, planetPosition: { x: 10, y: 10 } });
    expect(result?.kind === 'award' && result.refit?.rotationDegrees).toBe(0);
    expect(governments.victory).toBe(victory);
  });

  it('rejects a missing reward hull rather than silently awarding text only', () => {
    expect(() => victory({ ...facts(), vessels: [] })).toThrow('reward vessel must be declared');
  });
});
