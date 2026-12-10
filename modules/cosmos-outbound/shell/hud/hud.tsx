import { useShallow } from 'zustand/react/shallow';
import type { GameContent } from '../../world/content-schema';
import { useGameSelector } from '../game-context';
import { hudView } from './hud-view';

export function Hud({ content }: { readonly content: GameContent }) {
  const [game, selectedId, mouseSteering, refusal] = useGameSelector(
    useShallow(state => [state.displayedGame, state.selectedId, state.mouseSteering, state.refusal] as const)
  );
  if (!game) return null;
  const view = hudView(game, selectedId, { mouseSteering, refusal }, content);
  return (
    <aside className="cosmos-hud" aria-label="Flight instruments">
      <div className="cosmos-instruments cosmos-glass">
        <div className="cosmos-eyebrow">{view.system}</div>
        <div className="cosmos-speed">{view.speed}</div>
        <div>
          {view.mode} <span className="cosmos-muted">· throttle {view.throttle}</span>
        </div>
        <div className="cosmos-muted">{view.dateTime}</div>
        <div className="cosmos-readout">
          <span>{view.credits}</span>
          <span>{view.cargo}</span>
        </div>
        <div className="cosmos-muted">
          {view.mouseSteering} · {view.cruise}
        </div>
      </div>
      <div className="cosmos-target cosmos-glass">
        <div className="cosmos-eyebrow">Selected object</div>
        <strong>{view.selectedName}</strong>
        {view.selectedDistance && <div>{view.selectedDistance}</div>}
        {view.interactionHint && <div className="cosmos-accent">{view.interactionHint}</div>}
      </div>
      <div className="cosmos-feedback" role="status" aria-live="polite">
        {view.refusal}
      </div>
      <div className="cosmos-legend cosmos-glass">
        W / S throttle · A / D turn · M mouse steering · C cruise · Click select · E interact · Esc clear
      </div>
    </aside>
  );
}
