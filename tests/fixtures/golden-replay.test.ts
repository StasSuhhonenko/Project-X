import { expect, it } from 'vitest';
import { canonicalJson } from './golden-replay';

it('preserves array order and explicit nulls while ignoring object key order, freezing and undefined fields', () => {
  const frozen = Object.freeze({ z: null, a: Object.freeze([{ c: 1, b: 2, unused: undefined }, 3]) });
  expect(canonicalJson(frozen)).toBe(canonicalJson({ a: [{ b: 2, c: 1 }, 3], z: null }));
  expect(canonicalJson(frozen)).not.toBe(canonicalJson({ a: [{ b: 2, c: 1 }, 3] }));
  expect(canonicalJson(frozen)).not.toBe(canonicalJson({ a: [3, { b: 2, c: 1 }], z: null }));
  expect(canonicalJson(frozen)).not.toBe(canonicalJson({ a: [{ b: 2, c: 2 }, 3], z: null }));
});
