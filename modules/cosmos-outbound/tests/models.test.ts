import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { validateSelfContainedGlb } from '@engine/rendering/three/glb-validation';

describe('published Cosmos Outbound models', () => {
  it.each(['ship', 'trading-station', 'rail-station', 'chord-port'])(
    '%s exists, stays under 150 KB and has no external or extended resources',
    name => {
      const bytes = readFileSync(new URL(`../public/game/assets/models/${name}.glb`, import.meta.url));
      expect(bytes.byteLength).toBeLessThan(150_000);
      const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
      expect(() => validateSelfContainedGlb(buffer)).not.toThrow();
    }
  );
});
