/** Private input preference. Travel keeps it; replacement sessions and fresh
 * vessel initialization reset it. It never enters world state or persistence. */
export function createAutoTargetSession() {
  let enabled = false;
  let session: number | undefined;
  let vessel: number | undefined;
  return Object.freeze({
    observe: (sessionRevision: number, vesselRevision: number) => {
      // Retrying a view can recreate the host's local counter at zero. Only
      // an advancing counter in this session identifies a fresh vessel.
      if (session !== sessionRevision || (vessel !== undefined && vesselRevision > vessel)) enabled = false;
      session = sessionRevision;
      vessel = vesselRevision;
    },
    isEnabled: () => enabled,
    toggle: () => {
      enabled = !enabled;
      return enabled ? 'Auto Target On...' : 'Auto Target Off...';
    },
  });
}
export type AutoTargetSession = ReturnType<typeof createAutoTargetSession>;
