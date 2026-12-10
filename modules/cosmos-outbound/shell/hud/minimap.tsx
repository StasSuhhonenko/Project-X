import type { PointerEvent } from 'react';
import { useShallow } from 'zustand/react/shallow';
import type { GameContent } from '../../world/content-schema';
import { useGameSelector } from '../game-context';
import { minimapMarkerAt, minimapView, type MinimapMarker } from './minimap-view';

function MarkerShape({ marker }: { readonly marker: MinimapMarker }) {
  if (marker.kind === 'station') return <rect x={-3.5} y={-3.5} width={7} height={7} className="cosmos-map-station" />;
  if (marker.kind === 'port') return <path d="M0 -5 L5 0 L0 5 L-5 0 Z" className="cosmos-map-port" />;
  return <circle r={2.2} className="cosmos-map-rail-station" />;
}

/** Whole-system map. Clicking a marker selects it, like clicking it in the main view. */
export function Minimap({
  content,
  onSelect,
}: {
  readonly content: GameContent;
  readonly onSelect: (objectId: string) => void;
}) {
  const [game, selectedId] = useGameSelector(useShallow(state => [state.displayedGame, state.selectedId] as const));
  if (!game) return null;
  const view = minimapView(game, selectedId, content);
  const choose = (event: PointerEvent<SVGSVGElement>) => {
    // Markers never take focus, so flight keys keep working after a click.
    event.preventDefault();
    const toMap = event.currentTarget.getScreenCTM()?.inverse();
    if (event.button !== 0 || !view.interactive || !toMap) return;
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(toMap);
    const id = minimapMarkerAt(view, point.x, point.y);
    if (id) onSelect(id);
  };
  return (
    <nav className="cosmos-minimap cosmos-glass" aria-label="System map">
      <div className="cosmos-eyebrow">{view.systemName} system</div>
      <svg
        viewBox={`0 0 ${view.width} ${view.height}`}
        role="img"
        aria-label={`Map of the ${view.systemName} system`}
        onPointerDown={choose}
      >
        <circle cx={view.star.x} cy={view.star.y} r={view.star.radius} className="cosmos-map-star" />
        <circle cx={view.planet.x} cy={view.planet.y} r={view.planet.radius} className="cosmos-map-planet" />
        {view.rails.map(rail => (
          <line
            key={rail.id}
            x1={rail.from.x}
            y1={rail.from.y}
            x2={rail.to.x}
            y2={rail.to.y}
            className="cosmos-map-rail"
          />
        ))}
        {view.markers.map(marker => (
          <g
            key={marker.id}
            transform={`translate(${marker.x} ${marker.y})`}
            className={view.interactive ? 'cosmos-map-marker cosmos-map-pickable' : 'cosmos-map-marker'}
          >
            <title>{marker.name}</title>
            {/* Shows the reach that selects this marker when no other is nearer. */}
            <circle r={8} className="cosmos-map-hit" />
            <MarkerShape marker={marker} />
            {marker.selected && <circle r={7} className="cosmos-map-selected" />}
            {marker.labelAnchor && (
              <text y={16} textAnchor={marker.labelAnchor} className="cosmos-map-label">
                {marker.name}
              </text>
            )}
          </g>
        ))}
        <path
          d="M0 -6 L4.5 5 L0 2.5 L-4.5 5 Z"
          transform={`translate(${view.ship.x} ${view.ship.y}) rotate(${view.ship.heading})`}
          className={view.ship.offMap ? 'cosmos-map-ship cosmos-map-ship-away' : 'cosmos-map-ship'}
        >
          <title>Your ship</title>
        </path>
      </svg>
    </nav>
  );
}
