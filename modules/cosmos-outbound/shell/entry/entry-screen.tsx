import { useEffect, useMemo } from 'react';
import { useGameSelector, useGameStore } from '../game-context';
import { gameIntent } from '../game-intent';

export function EntryScreen({ title }: { readonly title: string }) {
  const store = useGameStore();
  const intent = useMemo(() => gameIntent(store), [store]);
  const slotStatus = useGameSelector(state => state.slotStatus);
  const message = useGameSelector(state => state.entryMessage);
  const continuing = useGameSelector(state => state.continuing);
  useEffect(() => {
    void store.getState().inspectSave();
  }, [store]);
  return (
    <main className="cosmos-entry">
      <section className="cosmos-entry-card cosmos-glass">
        <div className="cosmos-eyebrow">A small ship. An open sky.</div>
        <h1>{title}</h1>
        <p className="cosmos-muted">Trade between the stars. Ride the rails. Find your way outbound.</p>
        <div className="cosmos-entry-actions">
          <button className="cosmos-primary" onClick={intent.newGame}>
            New game
          </button>
          <button onClick={intent.continueGame} disabled={slotStatus !== 'ready' || continuing}>
            {continuing ? 'Loading…' : 'Continue'}
          </button>
        </div>
        <p className="cosmos-entry-message" role="status">
          {slotStatus === 'checking' ? 'Checking saved game…' : message}
        </p>
      </section>
    </main>
  );
}
