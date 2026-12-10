/** Exact Symbol-3-3520.as release predicates, in source order (lines 2–85).
 * Outputs are absolute assignments; the host validates and publishes them once.
 * The live HUD observes that publication immediately, without a refresh timer. */
import type { TextCommandContext, TextCommandResult } from '@engine/simulation/contracts/text-command';
import { devFreeze } from '@engine/simulation/dev-checks';

const experience = devFreeze({ navigation: 1000, 'away-team': 1000, engineering: 1000, tactical: 1000 });
const result = (values: Partial<TextCommandResult>): TextCommandResult => ({
  resources: {},
  experience: {},
  standing: [],
  governments: [],
  ...values,
});
/** Source myplanet is the live system ID; never manufacture undeclared scopes. */
const standing = (context: TextCommandContext, value: number, maximum?: number) =>
  context.standingSystemIds
    .filter(id => (maximum === undefined ? id === context.systemId : id >= 1 && id <= maximum))
    .map(systemId => ({ systemId, value }));

/** Government facts include the two source slots that are not destinations. */
const governmentSlots = (context: TextCommandContext) =>
  (context.systems ?? []).filter(row => row.systemId >= 1 && row.systemId <= 50);

interface CheatRule {
  readonly text: string;
  readonly lines: string;
  readonly resolve: (context: TextCommandContext) => TextCommandResult | null;
}
/** One frozen authority for all fourteen exact literals. */
export const cheatRules: readonly Readonly<CheatRule>[] = devFreeze(
  [
    { text: 'maxlat', lines: '2–4', resolve: () => result({ resources: { latinum: 999999 } }) },
    {
      text: 'inclat',
      lines: '5–7',
      resolve: (context: TextCommandContext) => {
        const latinum = (context.resources.latinum ?? 0) + 1000;
        if (!Number.isSafeInteger(latinum) || latinum < 0) return null;
        return result({ resources: { latinum } });
      },
    },
    { text: 'maxdur', lines: '8–10', resolve: () => result({ resources: { deuranium: 999999 } }) },
    { text: 'imgood', lines: '11–13', resolve: (c: TextCommandContext) => result({ standing: standing(c, 100) }) },
    { text: 'imbad', lines: '14–16', resolve: (c: TextCommandContext) => result({ standing: standing(c, -100) }) },
    {
      text: 'youhateme',
      lines: '17–23',
      resolve: (c: TextCommandContext) => result({ standing: standing(c, -100, 51) }),
    },
    {
      text: 'ilovetocheat',
      lines: '24–32',
      resolve: (c: TextCommandContext) =>
        result({ resources: { latinum: 999999, deuranium: 999999 }, experience, standing: standing(c, 100) }),
    },
    {
      text: 'getinthebooth',
      lines: '33–40',
      resolve: (c: TextCommandContext) =>
        result({ governments: governmentSlots(c).map(({ systemId }) => ({ systemId, governmentId: 1 })) }),
    },
    {
      text: 'youloveme',
      lines: '41–47',
      resolve: (c: TextCommandContext) => result({ standing: standing(c, 100, 51) }),
    },
    {
      text: 'urmine',
      lines: '48–50',
      resolve: (c: TextCommandContext) => result({ governments: [{ systemId: c.systemId, governmentId: 16 }] }),
    },
    { text: 'allknowing', lines: '51–56', resolve: () => result({ experience }) },
    {
      text: 'byebyeklingons',
      lines: '57–67',
      resolve: (c: TextCommandContext) => {
        const systems = governmentSlots(c).filter(row => row.governmentId === 2);
        return result({
          governments: systems.map(({ systemId }) => ({ systemId, governmentId: null, classificationId: 6 })),
          standing: systems.map(({ systemId }) => ({ systemId, value: 0 })),
        });
      },
    },
    {
      text: 'everyonelovesme',
      lines: '68–74',
      resolve: (c: TextCommandContext) => result({ standing: standing(c, 110, 50) }),
    },
    {
      text: 'earthownsall',
      lines: '75–85',
      resolve: (c: TextCommandContext) => {
        const systems = governmentSlots(c);
        return result({
          governments: systems.map(({ systemId }) => ({
            systemId,
            governmentId: systemId === 17 ? null : 1,
            classificationId: systemId === 17 ? 6 : 2,
          })),
          standing: systems.map(({ systemId }) => ({ systemId, value: 110 })),
        });
      },
    },
  ].map(rule => devFreeze(rule))
);

/** Whole-field comparison deliberately preserves case, spaces and line breaks. */
export function resolveTextCommand(context: TextCommandContext): TextCommandResult | null {
  return cheatRules.find(rule => rule.text === context.text)?.resolve(context) ?? null;
}
