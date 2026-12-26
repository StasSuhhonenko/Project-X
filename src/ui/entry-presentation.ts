/** The bounded React entry capability supplied by the build-selected module. */
import type { ComponentType, ReactNode } from 'react';
import type { GameModuleDefinition } from '../content/schemas/game-module';
import type { PlayerIdentityNames } from '../simulation/model/player-identity';
import type { SaveSlotsControls } from './save-slots-view';
import type { SoundPlayer } from './sound-player';
import type { WorldPublicationSource } from './world-publication-source';

/**
 * Immutable content and named intents, never a writable application store.
 * onStart commits a validated start and optional single-line display identity;
 * other preview/route state remains presentation-owned. saveTools contains the host's validated browser adaptation;
 * the presentation chooses where to expose it without recreating storage rules.
 */
export interface EntryPresentationProps {
  readonly sound: SoundPlayer;
  /** Live accepted sessions only; restoration history is never replayed. */
  readonly worldPublicationSource?: WorldPublicationSource;
  /** False while this retained entry is only the cover of a preparing scene. */
  readonly revealed?: boolean;
  readonly audioTools: ReactNode;
  readonly definition: GameModuleDefinition;
  readonly onStart: (startId: string, identity?: PlayerIdentityNames) => void;
  readonly saveTools: ReactNode;
  /**
   * Save-slot listing and operations for a module screen that draws its own
   * slots. With a claiming policy, a refused new game appears here as
   * `view.startRefusal` instead of starting.
   */
  readonly saveSlots?: SaveSlotsControls;
  /**
   * Call once when the complete entry (every route the presentation can show
   * without further loading) is displayed. The host then warms gameplay code in
   * the background, so it never competes with the entry's own first requests.
   * Optional: an entry that never reports simply gets no background warmup.
   */
  readonly onPrepared?: () => void;
}

/** Build-time React capability, independent of simulation and save versions. */
export type EntryPresentation = ComponentType<EntryPresentationProps>;
