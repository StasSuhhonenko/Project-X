import { describe, expect, it } from 'vitest';
import { AudioContentSchema } from '../../src/content/schemas/audio-content';

describe('module audio content boundary', () => {
  it('accepts a sounds-only module and preserves established optional cue paths', () => {
    expect(AudioContentSchema.parse({ sounds: { chime: 'assets/audio/chime.wav' } })).toEqual({
      sounds: { chime: 'assets/audio/chime.wav' },
    });
    expect(
      AudioContentSchema.safeParse({ travel: 'assets/travel.ogg', communication: 'assets/report.mp3' }).success
    ).toBe(true);
  });
  it.each(['https://example.test/tone.wav', '../tone.wav', 'assets/../tone.wav', '/assets/tone.wav', 'assets/tone.js'])(
    'rejects nonlocal or unsupported media: %s',
    path => {
      expect(AudioContentSchema.safeParse({ sounds: { chime: path } }).success).toBe(false);
    }
  );
  it('rejects unrecognised fields and unbounded identifiers', () => {
    expect(AudioContentSchema.safeParse({ foreign: true }).success).toBe(false);
    expect(AudioContentSchema.safeParse({ sounds: { '': 'assets/tone.wav' } }).success).toBe(false);
    expect(AudioContentSchema.safeParse({ sounds: { ['a'.repeat(129)]: 'assets/tone.wav' } }).success).toBe(false);
  });
});
