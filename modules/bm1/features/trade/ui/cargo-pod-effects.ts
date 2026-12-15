export function createCargoPodEffects() {
  const listeners = new Set<(spawn: boolean) => void>();
  return {
    spawn: () => listeners.forEach(listener => listener(true)),
    clear: () => listeners.forEach(listener => listener(false)),
    subscribe(listener: (spawn: boolean) => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    dispose: () => listeners.clear(),
  };
}
export type CargoPodEffects = ReturnType<typeof createCargoPodEffects>;
