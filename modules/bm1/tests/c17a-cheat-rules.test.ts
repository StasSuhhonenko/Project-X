/** Source writes and exact-match policy, independent of the host transaction. */
import { describe, expect, it } from 'vitest';
import { cheatRules, resolveTextCommand } from '../features/cheats/cheat-rules';

const context = {
  resources: { latinum: 123, deuranium: 9 },
  systemId: 17,
  standingSystemIds: Array.from({ length: 51 }, (_, index) => index + 1),
};
const skills = { navigation: 1000, 'away-team': 1000, engineering: 1000, tactical: 1000 };
const run = (text: string) => resolveTextCommand({ ...context, text });
const writes = (resources = {}, experience = {}, standing: { systemId: number; value: number }[] = []) => ({
  resources,
  experience,
  standing,
});

describe('C17a source literals and assignments', () => {
  it('retains fourteen immutable predicates in Symbol3:3520 source order and deferred owners', () => {
    expect(cheatRules.map(rule => rule.text)).toEqual([
      'maxlat',
      'inclat',
      'maxdur',
      'imgood',
      'imbad',
      'youhateme',
      'ilovetocheat',
      'getinthebooth',
      'youloveme',
      'urmine',
      'allknowing',
      'byebyeklingons',
      'everyonelovesme',
      'earthownsall',
    ]);
    expect(Object.isFrozen(cheatRules)).toBe(true);
    expect(cheatRules.every(Object.isFrozen)).toBe(true);
    expect(cheatRules.filter(rule => rule.owner).map(rule => rule.owner)).toEqual(Array(4).fill('C14/C15'));
  });
  it.each([
    ['maxlat', writes({ latinum: 999999 })],
    ['inclat', writes({ latinum: 1123 })],
    ['maxdur', writes({ deuranium: 999999 })],
    ['imgood', writes({}, {}, [{ systemId: 17, value: 100 }])],
    ['imbad', writes({}, {}, [{ systemId: 17, value: -100 }])],
    ['allknowing', writes({}, skills)],
    ['ilovetocheat', writes({ latinum: 999999, deuranium: 999999 }, skills, [{ systemId: 17, value: 100 }])],
  ])('emits exactly the %s writes', (text, expected) => expect(run(text as string)).toEqual(expected));
  it.each([
    ['youhateme', 51, -100],
    ['youloveme', 51, 100],
    ['everyonelovesme', 50, 110],
  ] as const)('%s keeps source scope limit %s and value %s', (text, limit, value) => {
    expect(run(text)).toEqual(
      writes(
        {},
        {},
        Array.from({ length: limit }, (_, index) => ({ systemId: index + 1, value }))
      )
    );
    expect(resolveTextCommand({ ...context, text, standingSystemIds: [0, 1, 17, 50, 51, 52] })?.standing).toEqual(
      [1, 17, 50, ...(limit === 51 ? [51] : [])].map(systemId => ({ systemId, value }))
    );
  });
  it('does not create a current scope absent from the context', () => {
    expect(resolveTextCommand({ ...context, text: 'imgood', standingSystemIds: [1] })).toEqual(writes());
  });
  it('adds to live latinum and refuses unsafe overflow', () => {
    expect(
      resolveTextCommand({ ...context, text: 'inclat', resources: { latinum: Number.MAX_SAFE_INTEGER - 1000 } })
    ).toEqual(writes({ latinum: Number.MAX_SAFE_INTEGER }));
    expect(
      resolveTextCommand({ ...context, text: 'inclat', resources: { latinum: Number.MAX_SAFE_INTEGER - 999 } })
    ).toBeNull();
  });
  it.each([
    'Maxlat',
    'MAXLAT',
    ' maxlat',
    'maxlat ',
    'maxlat\n',
    '',
    'unknown',
    'urmine',
    'getinthebooth',
    'byebyeklingons',
    'earthownsall',
  ])('rejects whole text %j', text => expect(run(text)).toBeNull());
});
