import { useMemo, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import type { GameContent } from '../../world/content-schema';
import { useGameSelector, useGameStore } from '../game-context';
import { gameIntent } from '../game-intent';
import { stationView } from './station-view';

export function StationPanel({ content }: { readonly content: GameContent }) {
  const store = useGameStore();
  const intent = useMemo(() => gameIntent(store), [store]);
  const view = useGameSelector(
    useShallow(state => (state.displayedGame ? stationView(state.displayedGame, content) : null))
  );
  const saveStatus = useGameSelector(state => state.saveStatus);
  const saveMessage = useGameSelector(state => state.saveMessage);
  const [quantity, setQuantity] = useState('1');
  if (!view) return null;
  return (
    <section className="cosmos-station cosmos-glass" aria-labelledby="cosmos-station-title">
      <div className="cosmos-eyebrow">Trading station · docked</div>
      <h1 id="cosmos-station-title">{view.name}</h1>
      <p className="cosmos-muted">Trade {view.commodity}. Prices are credits per ton.</p>
      <dl className="cosmos-station-facts">
        <div>
          <dt>Buy price</dt>
          <dd>{view.buyPrice.toLocaleString('en-US')} cr / t</dd>
        </div>
        <div>
          <dt>Sell price</dt>
          <dd>{view.sellPrice.toLocaleString('en-US')} cr / t</dd>
        </div>
        <div>
          <dt>Credits</dt>
          <dd>{view.credits.toLocaleString('en-US')} cr</dd>
        </div>
        <div>
          <dt>Cargo</dt>
          <dd>
            {view.cargo} / {view.capacity} t
          </dd>
        </div>
      </dl>
      <label className="cosmos-quantity">
        Quantity (tons)
        <input type="number" min="1" step="1" value={quantity} onChange={event => setQuantity(event.target.value)} />
      </label>
      <div className="cosmos-actions">
        <button onClick={() => intent.buy(Number(quantity))}>Buy</button>
        <button onClick={() => intent.sell(Number(quantity))}>Sell</button>
        <button onClick={() => intent.buy('max')}>Buy max</button>
        <button onClick={() => intent.sell('all')}>Sell all</button>
      </div>
      <div className="cosmos-station-footer">
        <button onClick={intent.save} disabled={saveStatus === 'saving'}>
          {saveStatus === 'saving' ? 'Saving…' : 'Save game'}
        </button>
        <button className="cosmos-primary" onClick={intent.interact}>
          Undock
        </button>
      </div>
      <p className="cosmos-save-message" role="status">
        {saveMessage}
      </p>
    </section>
  );
}
