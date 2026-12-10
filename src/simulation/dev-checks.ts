/** Development and test builds assert invariants and freeze state; production
 * builds skip both. Vite inlines `import.meta.env.DEV` in builds. Headless
 * callers without Vite have no `import.meta.env`, so they keep the checks.
 *
 * The flag is read once when this module loads. Under Vitest every
 * `import.meta.env` read is slow, and `devFreeze` runs thousands of times per
 * tick. A test that needs production behaviour must stub `DEV` and then
 * re-import its modules (`vi.resetModules()` followed by a dynamic import). */
const developmentChecks = import.meta.env?.DEV !== false;

export function isDevelopmentChecks(): boolean {
  return developmentChecks;
}

// Same overloads as `Object.freeze`, so callers keep their literal types.
export function devFreeze<T extends Function>(value: T): T;
export function devFreeze<
  T extends { [key: string]: U | null | undefined | object },
  U extends string | bigint | number | boolean | symbol,
>(value: T): Readonly<T>;
export function devFreeze<T>(value: T): Readonly<T>;
export function devFreeze<T>(value: T): Readonly<T> {
  return developmentChecks ? Object.freeze(value) : value;
}
