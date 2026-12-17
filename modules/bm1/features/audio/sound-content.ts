/** Validate reviewed module audio once, before any presentation consumes it. */
import { z } from 'zod';
import { devFreeze } from '@engine/simulation/dev-checks';
import moduleData from '../../public/game/module.json';
import raw from './sound-data.json';
import type { SoundId } from './sound-id';

export type { SoundId } from './sound-id';

const id = z
  .string()
  .regex(/^[a-z][a-z0-9-]*$/)
  .transform(value => value as SoundId);
const common = { id, kind: z.enum(['effect', 'music']) };
const sound = z.discriminatedUnion('status', [
  z
    .object({
      ...common,
      status: z.literal('available'),
      asset: z.string().regex(/^assets\/audio\/[a-z0-9-]+\.(?:wav|mp3)$/),
    })
    .strict()
    .readonly(),
  z
    .object({ ...common, status: z.enum(['unused', 'missing', 'silent']), asset: z.null(), reason: z.string().min(1) })
    .strict()
    .readonly(),
]);

export const SoundContentSchema = z
  .object({
    sounds: z.array(sound).min(1).readonly(),
    weaponSounds: z
      .record(
        z.string().regex(/^[1-9]\d*$/),
        z
          .object({
            sound: id,
            gate: z.enum(['stage', 'none', 'tractor']),
          })
          .strict()
          .readonly()
      )
      .readonly(),
  })
  .strict()
  .superRefine((content, context) => {
    const ids = new Set(content.sounds.map(row => row.id));
    const assets = content.sounds.flatMap(row => (row.asset ? [row.asset] : []));
    if (ids.size !== content.sounds.length || new Set(assets).size !== assets.length)
      context.addIssue({ code: 'custom', message: 'Sound identities and playable assets must be unique.' });
    Object.entries(content.weaponSounds).forEach(([weapon, { sound: soundId }]) => {
      if (!moduleData.content.weaponDefinitions.some(row => row.id === Number(weapon)))
        context.addIssue({ code: 'custom', message: `Unknown weapon ${weapon}.` });
      if (!content.sounds.some(row => row.id === soundId && row.status === 'available' && row.kind === 'effect'))
        context.addIssue({ code: 'custom', message: `Weapon ${weapon} needs an available effect.` });
    });
  })
  .readonly();

export const soundContent = devFreeze(SoundContentSchema.parse(raw));
/** Module composition and staging derive the playable dictionary from these rows. */
export const soundAssets: Readonly<Partial<Record<SoundId, string>>> = Object.freeze(
  Object.fromEntries(soundContent.sounds.flatMap(row => (row.asset ? [[row.id, row.asset]] : [])))
);
