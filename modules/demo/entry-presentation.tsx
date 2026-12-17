/** Independently authored demonstration entry, using reusable host controls. */
import { useEffect, useState } from 'react';
import { devFreeze } from '@engine/simulation/dev-checks';
import type { PlayerIdentityNames } from '@engine/simulation/model/player-identity';
import type { EntryPresentationProps } from '@engine/ui/entry-presentation';
import { MainMenu } from '@engine/ui/main-menu';

/** Keep the demo's existing layout and explicit start/browser-save choices. */
export function EntryPresentation({ definition, onStart, saveTools, audioTools, onPrepared }: EntryPresentationProps) {
  // Plain DOM controls are complete on first commit; report so the host warms
  // gameplay behind the menu exactly as it does for an artwork-heavy entry.
  useEffect(() => {
    onPrepared?.();
  }, [onPrepared]);
  const [identity, setIdentity] = useState<PlayerIdentityNames | null>(() => {
    const authored = definition.starts[0]?.player.identity;
    if (!authored) return null;
    return { captainName: authored.captainName, shipName: authored.shipName, governmentName: authored.governmentName };
  });
  const edit = (field: keyof PlayerIdentityNames, value: string) => {
    setIdentity(current => (current ? devFreeze({ ...current, [field]: value }) : null));
  };
  return (
    <>
      {identity && (
        <fieldset className="identity-editor" aria-label="Flight identity">
          <legend>Flight identity</legend>
          <label>
            Captain{' '}
            <input
              aria-label="Captain name"
              value={identity.captainName}
              onChange={event => edit('captainName', event.currentTarget.value)}
            />
          </label>
          <label>
            Vessel{' '}
            <input
              aria-label="Ship name"
              value={identity.shipName}
              onChange={event => edit('shipName', event.currentTarget.value)}
            />
          </label>
          <label>
            Organization{' '}
            <input
              aria-label="Government name"
              value={identity.governmentName}
              onChange={event => edit('governmentName', event.currentTarget.value)}
            />
          </label>
        </fieldset>
      )}
      <MainMenu definition={definition} onStart={startId => onStart(startId, identity ?? undefined)} />
      {saveTools}
      {audioTools}
    </>
  );
}
