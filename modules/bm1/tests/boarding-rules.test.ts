/** Source branches use explicit draws; stream adapter is checked separately. */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ShipDefinitionSchema } from '@engine/content/schemas/game-content';
import { nextRandomInteger } from '@engine/random/seeded-random';
import type { BoardingContext } from '@engine/simulation/contracts/boarding-rules';
import { readLocalJson } from '../../../tests/fixtures/local-evidence';
import { boarding, resolveBoardingWithDraw, boardingMessages as text } from '../features/boarding/boarding-rules';
import { resolveProgression } from '../features/progression/progression-rules';
import data from '../public/game/module.json';
import { sourceStageToWorld } from '../world/source-geometry';
import { hasRecoveryEvidence } from './recovery-evidence';

const audioProvenance = readLocalJson('modules/bm1/recovery/ui/boarding-audio-provenance.json');

const hull = (id: number) => ShipDefinitionSchema.parse(data.content.entityDefinitions.find(row => row.id === id));
const context = (overrides: Partial<BoardingContext> = {}): BoardingContext => ({
  playerVessel: hull(1),
  targetVessel: hull(7),
  targetGovernmentId: 8,
  localGovernmentId: 1,
  opposingGovernmentId: 2,
  standing: 10,
  progression: { experience: { 'away-team': 100, engineering: 100 }, tallies: {}, randomState: 77 },
  ownedWeaponIds: [1, null, null, null, null, null, null, null, null],
  randomState: 1,
  alreadyOwned: false,
  ...overrides,
});
function resolve(values: readonly number[], overrides: Partial<BoardingContext> = {}) {
  const bounds: number[] = [];
  const result = resolveBoardingWithDraw(context(overrides), bound => {
    bounds.push(bound);
    const value = values[bounds.length - 1];
    if (value === undefined || value < 0 || value >= bound) throw Error(`Unexpected draw ${bound}`);
    return value;
  });
  expect(bounds).toHaveLength(values.length);
  return { result, bounds };
}

describe('Source boarding outcomes', () => {
  it.each([0, 1, 2])('pillages on outcome %i with exact amount and leading spaces', outcome => {
    const { result, bounds } = resolve([499, outcome]);
    expect(bounds).toEqual([500, 6]);
    expect(result).toEqual({
      standingDelta: 0,
      message:
        '    Your away team transports to the ship and takes what latinum they can find. They narrowly return as the ship self-destructs. You happily count the 519 bars of latinum you have stolen from this vessel.',
      outcome: { kind: 'pillage', resourceId: 'latinum', amount: 519 },
      selfDestruct: true,
    });
  });
  it.each([0, 1])('salvages a hull weapon on random(3)=%i', chance => {
    const { result, bounds } = resolve([0, 3, 0, chance]);
    expect(bounds).toEqual([500, 6, 2, 3]);
    expect(result).toMatchObject({
      outcome: { kind: 'salvage', weaponDefinitionId: 1 },
      selfDestruct: true,
      message: '    Your away team salvages a Type X Phaser from this ship just before it self-destructs.',
    });
  });
  it('selects the second hull weapon column, never the third', () => {
    expect(resolve([0, 5, 1, 0], { targetVessel: hull(1) }).result.outcome).toEqual({
      kind: 'salvage',
      weaponDefinitionId: 15,
    });
  });
  it('retains success wording when all nine slots are full', () => {
    expect(resolve([0, 3, 0, 0], { ownedWeaponIds: Array(9).fill(1) }).result.message).toBe(
      text.salvage('Type X Phaser')
    );
  });
  it('uses weapon minimum size rather than target size; equality succeeds', () => {
    expect(resolve([0, 3, 1, 0], { playerVessel: hull(7), targetVessel: hull(1) }).result.outcome).toEqual({
      kind: 'salvage',
      weaponDefinitionId: 15,
    });
    const result = resolve([0, 3, 0, 0], {
      playerVessel: hull(7),
      targetVessel: { ...hull(7), startingWeaponIds: [2, null, null] },
    }).result;
    expect(result).toMatchObject({
      outcome: { kind: 'salvage', weaponDefinitionId: null },
      selfDestruct: true,
      message:
        'Your away team tries to salvage a Particle Beam from this ship but your ship is too small. The ship explodes from the attempt.',
    });
  });
  it('short-circuits random(3) for an absent weapon, omits unused name draw and captures at equality', () => {
    const { result, bounds } = resolve([123, 5, 1], { playerVessel: hull(7) });
    expect(bounds).toEqual([500, 6, 2]);
    expect(result).toMatchObject({
      outcome: { kind: 'capture' },
      selfDestruct: false,
      message: 'Your away team manages to capture the enemy vessel and has taken it to the planet for repairs.',
    });
  });
  it('captures when an installed weapon fails the salvage chance', () => {
    expect(resolve([0, 3, 0, 2]).result.outcome).toEqual({ kind: 'capture' });
  });
  it.each(['away-team', 'engineering'])('fails when %s experience is below 100', skill => {
    const result = resolve([0, 4, 1], {
      progression: { ...context().progression!, experience: { 'away-team': 100, engineering: 100, [skill]: 99.99 } },
    }).result;
    expect(result).toMatchObject({
      outcome: { kind: 'failed-capture' },
      selfDestruct: true,
      message:
        'Your away team attempts to capture this ship, but their lack of experience causes them to trigger the self-destruct. 100+ Engineering and 100+ Away Team experience required.',
    });
  });
  it('overrides experience failure with the smaller-player message', () => {
    expect(
      resolve([0, 4, 1], { playerVessel: hull(7), targetVessel: hull(5), progression: null }).result
    ).toMatchObject({
      outcome: { kind: 'failed-capture' },
      message:
        'Your away team tries to capture this ship but its crew overpowers them and activates the self destruct. You needed a larger ship with more crew to capture a ship of this size.',
    });
  });
  it('acknowledges an already-owned capture without requesting a new identity', () => {
    expect(resolve([0, 3, 1], { alreadyOwned: true }).result).toMatchObject({
      outcome: { kind: 'capture' },
      message: text.capture,
      selfDestruct: false,
    });
  });
  it.each([
    { targetGovernmentId: 12, draws: [4, 0, 0], bounds: [5, 500, 6], delta: -4 },
    { targetGovernmentId: 1, draws: [3, 0, 0], bounds: [5, 500, 6], delta: -3 },
    { targetGovernmentId: 2, draws: [2, 0, 0], bounds: [5, 500, 6], delta: 2 },
    { targetGovernmentId: 15, draws: [0, 0], bounds: [500, 6], delta: 0 },
    { targetGovernmentId: 8, draws: [0, 0], bounds: [500, 6], delta: 0 },
  ])('applies source prestige for government $targetGovernmentId', row => {
    const actual = resolve(row.draws, { targetGovernmentId: row.targetGovernmentId });
    expect(actual.bounds).toEqual(row.bounds);
    expect(actual.result.standingDelta).toBe(row.delta);
  });
  it('consumes independent penalty and reward draws when both match', () => {
    const actual = resolve([4, 1, 0, 0], { targetGovernmentId: 12, opposingGovernmentId: 12 });
    expect(actual.bounds).toEqual([5, 5, 500, 6]);
    expect(actual.result.standingDelta).toBe(-3);
  });
  it('uses the NPC stream in exact source order and leaves the context untouched', () => {
    const input = context({ randomState: 2, targetGovernmentId: 12 });
    const penalty = nextRandomInteger(2, 5),
      money = nextRandomInteger(penalty.state, 500),
      outcome = nextRandomInteger(money.state, 6);
    expect(boarding.resolveBoarding(input)).toMatchObject({
      randomState: outcome.state,
      standingDelta: -penalty.value,
      outcome: { kind: 'pillage', amount: money.value + 20 },
    });
    expect(input.randomState).toBe(2);
  });
  it('awards Pirate once for the bounded event with no captain draws', () => {
    expect(resolveProgression({ kind: 'ship-boarded', progression: context().progression!, randomState: 77 })).toEqual({
      delta: { experience: {}, tallies: { pirate: 1 } },
      randomState: 77,
    });
  });
  it.skipIf(!hasRecoveryEvidence)('keeps all fixed message literals verbatim in the preserved source', () => {
    const source = readFileSync('analysis/bm1/scripts/Page-1-25841.as', 'utf8');
    [text.beam, text.capture, text.experience, text.size].forEach(message => expect(source).toContain(`"${message}"`));
  });
  it.skipIf(!hasRecoveryEvidence)(
    'publishes the unchanged recovered beam cue with authenticated source linkage',
    () => {
      const hash = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex');
      expect(audioProvenance.linkage).toBe('beam');
      expect(hash(audioProvenance.source)).toBe(audioProvenance.sha256);
      expect(hash('modules/bm1/recovery/ui/boarding-assets/transport-beam.mp3')).toBe(audioProvenance.sha256);
      expect(hash('modules/bm1/public/game/assets/audio/transport-beam.mp3')).toBe(audioProvenance.sha256);
    }
  );
});

describe('Boarding beam and overlap rules', () => {
  const base = {
    playerPosition: { x: 0, y: 0 },
    playerHeadingDegrees: 0,
    playerDefinitionId: 7,
    targetPosition: { x: 0, y: 0 },
    targetHeadingDegrees: 0,
    targetDefinitionId: 7,
    targetStrength: 4.99,
    targetMaximumStrength: 100,
    cameraZoom: 1,
    targetKind: 'npc-ship' as const,
  };
  it.each([1, 2, 0.5])('uses strict stage20 at zoom %f', cameraZoom => {
    const at = (x: number) =>
      boarding.assessBoarding({
        ...base,
        cameraZoom,
        targetPosition: sourceStageToWorld({ x, y: 195 }, base.playerPosition, cameraZoom),
      }).inBeamRange;
    expect(at(318)).toBe(false);
    expect(at(317.999)).toBe(true);
    expect(at(278)).toBe(false);
    expect(at(278.001)).toBe(true);
  });
  it.each([5, 6, 100])('refuses strength %f percent but retains beam notice eligibility', targetStrength => {
    expect(boarding.assessBoarding({ ...base, targetStrength })).toEqual({ inBeamRange: true, eligible: false });
  });
  it('refuses station types, absent geometry, zero maxima and distant hulls', () => {
    [
      { targetDefinitionId: 70 },
      // Hull 53 is the one catalogue ship still without combat geometry.
      { targetDefinitionId: 53 },
      { targetMaximumStrength: 0 },
      { targetPosition: { x: 1000, y: 1000 } },
    ].forEach(overrides => expect(boarding.assessBoarding({ ...base, ...overrides }).eligible).toBe(false));
  });
  it('allows overlapping large hulls outside the beam range, including rotated hulls', () => {
    expect(
      boarding.assessBoarding({
        ...base,
        playerDefinitionId: 4,
        targetDefinitionId: 4,
        targetPosition: { x: 21, y: 0 },
        targetHeadingDegrees: 90,
      })
    ).toEqual({ inBeamRange: false, eligible: true });
  });
});
