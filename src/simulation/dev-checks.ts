export function isDevelopmentChecks(): boolean {
  return import.meta.env?.DEV !== false;
}

export function devFreeze<T extends Function>(value: T): T;
export function devFreeze<T>(value: T): Readonly<T>;
export function devFreeze<T>(value: T): Readonly<T> {
  return isDevelopmentChecks() ? Object.freeze(value) : value;
}
