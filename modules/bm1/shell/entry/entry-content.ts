/** Reviewed source facts, validated once before any entry component is mounted.
 * Path coordinates are logical stage pixels, already composed from local source
 * matrices and twips. Asset names are local reviewed SVGs, never arbitrary URLs. */
import { z } from 'zod';
import { runtimeAssetUrl } from '../artwork/runtime-assets';
import raw from './entry-data.json';

const asset = z.string().regex(/^[A-Za-z0-9-]+\.svg$/);
const control = z
  .object({
    scriptOffset: z.number().int().positive(),
    name: z.string(),
    depth: z.number().int(),
    paths: z
      .array(z.string().regex(/^[MLQZ0-9e., +\-]+$/))
      .min(1)
      .readonly(),
    artwork: z.object({ up: asset, over: asset, down: asset, hit: asset }).nullable().readonly(),
  })
  .readonly();
const PlaneIdSchema = z.enum([
  'UI-03:authoring',
  'UI-04:authoring',
  'UI-04.keys:authoring',
  'UI-05:empty-slots',
  'UI-06:neutral-entry',
  'UI-06:neutral',
  'UI-06:earth',
  'UI-06:klingon',
  'UI-06:ferengi',
  'UI-06:romulan',
  'UI-06:cardassian',
  'UI-06:gul',
  'UI-06:dominion',
  'UI-06:borg',
  'UI-06:vulcan',
  'UI-07:neutral-entry',
  'UI-07:neutral',
  'UI-07:earth',
  'UI-07:klingon',
  'UI-07:ferengi',
  'UI-07:romulan',
  'UI-07:cardassian',
  'UI-07:gul',
  'UI-07:dominion',
  'UI-07:borg',
  'UI-07:vulcan',
]);
export const EntryContentSchema = z
  .object({
    sourceSha256: z.string().regex(/^[a-f0-9]{64}$/),
    options: z
      .object({
        base: z.literal('options-base.svg'),
        background: z.object({ file: z.literal('options-background-X.svg'), offset: z.literal(3111) }).readonly(),
        cursor: z.object({ file: z.literal('options-cursor-X.svg'), offset: z.literal(3910) }).readonly(),
        quality: z.object({ file: z.literal('options-quality-X.svg'), offset: z.literal(5305) }).readonly(),
      })
      .readonly(),
    planes: z
      .array(z.object({ id: PlaneIdSchema, asset, controls: z.array(control).readonly() }).readonly())
      .readonly(),
    starts: z
      .array(
        z
          .object({
            key: z.string(),
            label: z.string(),
            sourceOffset: z.number().int(),
          })
          .readonly()
      )
      .readonly(),
  })
  .superRefine((content, context) => {
    const fail = (message: string) => context.addIssue({ code: 'custom', message });
    if (
      new Set(content.planes.map(plane => plane.id)).size !== PlaneIdSchema.options.length ||
      content.planes.length !== PlaneIdSchema.options.length
    )
      fail('Each required entry plane must have exactly one owner');
    content.planes.forEach(plane => {
      if (new Set(plane.controls.map(control => control.scriptOffset)).size !== plane.controls.length)
        fail(`Duplicate control action in ${plane.id}`);
    });
    const main = content.planes.find(plane => plane.id === 'UI-03:authoring');
    const mainActions = { menu1: 19306, menu4: 19467, menu2: 19617, menu3: 19781 };
    if (
      main?.controls.length !== 4 ||
      !Object.entries(mainActions).every(([name, offset]) =>
        main.controls.some(control => control.name === name && control.scriptOffset === offset && control.artwork)
      )
    )
      fail('Main controls must bind their reviewed route actions and authored artwork');
    if (
      new Set(content.starts.map(start => start.key)).size !== content.starts.length ||
      new Set(content.starts.map(start => start.sourceOffset)).size !== content.starts.length
    )
      fail('Start identities must be distinct');
    [
      ['neutral', 21929],
      ['earth', 23310],
      ['klingon', 25043],
      ['ferengi', 26585],
      ['romulan', 27982],
      ['cardassian', 31255],
      ['gul', 32492],
      ['dominion', 33627],
      ['borg', 34893],
      ['vulcan', 29457],
    ].forEach(([key, offset]) => {
      if (!content.starts.some(start => start.key === key && start.sourceOffset === offset))
        fail('Missing supported source start');
      if (
        !content.planes
          .filter(plane => plane.id.startsWith('UI-06:'))
          .every(plane => plane.controls.some(control => control.scriptOffset === offset))
      )
        fail('Supported start must remain selectable in each choice plane');
    });
    if (
      !content.planes
        .filter(plane => plane.id.startsWith('UI-07:'))
        .every(plane => [36965, 37628].every(offset => plane.controls.some(control => control.scriptOffset === offset)))
    )
      fail('Every supported preview needs Engage and Return');
  })
  .readonly();
export type EntryControl = z.infer<typeof control>;

/**
 * The main menu's invisible title button (Symbol-283-155.as, release runs
 * `gotoAndPlay("game", 1)`). The generated menu plane holds only the four
 * painted controls, so this one source fact is kept here.
 *
 * Its Hit rectangle, in stage pixels, is the compiled button's fill under its
 * placement matrix (see the main menu composition notes, "Transparent title
 * control"). It lies wholly inside Play Saved's Hit area, which is above it,
 * so a pointer can never reach it; in the reference player it is the fifth
 * Tab stop, and Enter on it restarts the intro. It has no artwork (alpha 0).
 */
export const entryTitleControl: EntryControl = control.parse({
  scriptOffset: 155,
  name: 'title',
  depth: 2,
  paths: ['M 52.6671 324.5764 L 185.477 324.5764 L 185.477 367.8779 L 52.6671 367.8779 Z'],
  artwork: null,
});
export const entryContent = EntryContentSchema.parse(raw);
export const entryAsset = (file: string) => runtimeAssetUrl(`assets/entry/${asset.parse(file)}`);
export function entryPlane(id: string) {
  const plane = entryContent.planes.find(value => value.id === id);
  if (!plane) throw new Error(`Missing reviewed entry plane ${id}`);
  return plane;
}
