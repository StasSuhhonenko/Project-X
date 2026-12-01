/** Host-owned minimum display interval; cancellation releases the pending wait. */
export function createDepartureHold(durationMs: number): { readonly done: Promise<void>; cancel(): void } {
  let finish!: () => void;
  const done = new Promise<void>(resolve => {
    finish = resolve;
  });
  if (durationMs === 0) {
    finish();
    return { done, cancel: finish };
  }
  const timeout = setTimeout(finish, durationMs);
  return {
    done,
    cancel: () => {
      clearTimeout(timeout);
      finish();
    },
  };
}
