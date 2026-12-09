/** Build-selected terminal presentation; no active spatial services cross this seam. */
import type { ComponentType, ReactNode } from 'react';
import type { GameModuleDefinition } from '../content/schemas/game-module';
import type { PlayerSpatialView } from './player-spatial-view';

/** Frozen final player facts; animation clocks never advance the terminal world. */
export interface TerminalView {
  readonly status: 'player-destroyed';
  readonly startId: string;
  readonly playerDefinitionId: number;
  readonly systemId: number;
  readonly playerSpatial: PlayerSpatialView | null;
  readonly headingDegrees: number;
  /** Monotonic epoch in milliseconds, reset on session replacement. */
  readonly startedAtMs: number;
}

/** Intents bind the exact terminal session; no world/store handles are exposed. */
export interface TerminalPresentationProps {
  readonly definition: GameModuleDefinition;
  readonly terminal: TerminalView;
  /** Frozen source-world image slot; null after restore or unavailable capture. */
  readonly backdrop: ReactNode;
  readonly onReturnToMenu: () => void;
  /** Explicit browser recovery reconstructs the original selected start. */
  readonly onRestart: () => void;
  readonly saveTools: ReactNode;
}
export type TerminalPresentation = ComponentType<TerminalPresentationProps>;
