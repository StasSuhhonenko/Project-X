import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import pack from '../../public/game/module.json';
import { hasRecoveryEvidence } from '../../tests/recovery-evidence';
import { soundAssets, soundContent, SoundContentSchema } from './sound-content';
import raw from './sound-data.json';

it('publishes exactly the reachable assets and derives the engine dictionary', () => {
  expect(Object.keys(soundAssets)).toHaveLength(29);
  expect(pack.audio.sounds).toEqual(soundAssets);
  expect(soundContent.weaponSounds['10']).toEqual({ sound: 'rompulse', gate: 'stage' });
  expect(soundContent.sounds.find(row => row.id === 'fedpulse')).toMatchObject({ status: 'unused', asset: null });
  expect(soundContent.sounds.find(row => row.id === 'alert')).toMatchObject({ status: 'unused', asset: null });
  expect(soundContent.sounds.find(row => row.id === 'torp2')).toMatchObject({ status: 'unused', asset: null });
  expect(soundContent.sounds.find(row => row.id === 'music2')).toMatchObject({ status: 'missing', asset: null });
  ['comm1', 'clip-comp1'].forEach(id =>
    expect(soundContent.sounds.find(row => row.id === id)).toMatchObject({ status: 'silent', asset: null })
  );
});

it.each([
  { ...raw, sounds: [...raw.sounds, raw.sounds[0]] },
  { ...raw, sounds: raw.sounds.map((row, i) => (i ? row : { ...row, asset: 'https://remote/sound.wav' })) },
  { ...raw, sounds: raw.sounds.map((row, i) => (i ? row : { ...row, asset: 'assets/audio/../sound.wav' })) },
  { ...raw, weaponSounds: { ...raw.weaponSounds, '99999': { sound: 'comp1', gate: 'stage' } } },
  { ...raw, weaponSounds: { ...raw.weaponSounds, '1': { sound: 'musicintro', gate: 'stage' } } },
  { ...raw, weaponSounds: { ...raw.weaponSounds, '1': { sound: 'fedpulse', gate: 'stage' } } },
  { ...raw, weaponSounds: { ...raw.weaponSounds, '1': { sound: 'comp1', gate: 'world' } } },
])('rejects invalid catalogue content %#', input => {
  expect(SoundContentSchema.safeParse(input).success).toBe(false);
});

it.skipIf(!hasRecoveryEvidence)('reproduces preparation and preserves every exported audio byte', () => {
  execFileSync(process.execPath, ['modules/bm1/recovery/ui/prepare-sound-content.cjs', '--check']);
  const provenance = JSON.parse(readFileSync('modules/bm1/recovery/ui/sound-provenance.json', 'utf8'));
  expect(provenance.bytes).toEqual({ published: 2004127, music: 759594 });
  provenance.files.forEach((row: { id: keyof typeof soundAssets; source: string; sha256: string; bytes: number }) => {
    const bytes = readFileSync(`modules/bm1/public/game/${soundAssets[row.id]}`);
    expect(bytes.equals(readFileSync(row.source))).toBe(true);
    expect(bytes.length).toBe(row.bytes);
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(row.sha256);
  });
});
