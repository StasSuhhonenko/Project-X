/**
 * The engine's standard touch layout for modules that fly through the shared
 * `PlayerControls`: the d-pad holds accelerate, decelerate and turning, the
 * action cluster holds the fire channels, and the utility row holds zoom.
 */
import type { GameModuleDefinition } from '../../content/schemas/game-module';
import type { DpadDirection } from '../../platform/touch/dpad-directions';
import type { TouchPlayerControls } from '../../platform/touch/touch-player-controls';
import type { PlayerControlFlag } from '../../simulation/commands/player-controls';
import type { GameHudView } from '../game-hud-view';
import type { TouchButton, TouchGauge, TouchLayout } from './touch-layout';

const DPAD_FLAGS: Readonly<Record<DpadDirection, PlayerControlFlag>> = {
  up: 'accelerate',
  down: 'decelerate',
  left: 'turnLeft',
  right: 'turnRight',
};

/** Fire channels in keyboard order: Space, Z, X. */
const FIRE_FLAGS: readonly PlayerControlFlag[] = ['firePrimary', 'fireSecondary', 'fireTertiary'];

const holdButton = (
  controls: TouchPlayerControls,
  flag: PlayerControlFlag,
  label: string,
  slot: TouchButton['slot']
): TouchButton => ({
  kind: 'hold',
  id: flag,
  label,
  slot,
  onPress: () => controls.press(flag),
  onRelease: () => controls.release(flag),
});

/**
 * Build the layout. `armedChannels[i]` says whether fire channel `i` has a
 * weapon; buttons for empty channels are left out.
 */
export function createPlayerTouchLayout(controls: TouchPlayerControls, armedChannels: readonly boolean[]): TouchLayout {
  const fireButtons = FIRE_FLAGS.flatMap((flag, channel) =>
    armedChannels[channel] === true ? [holdButton(controls, flag, `Fire ${channel + 1}`, 'action')] : []
  );
  return {
    dpad: {
      onPress: direction => controls.press(DPAD_FLAGS[direction]),
      onRelease: direction => controls.release(DPAD_FLAGS[direction]),
    },
    buttons: [
      holdButton(controls, 'zoomOut', 'Zoom −', 'utility'),
      holdButton(controls, 'zoomIn', 'Zoom +', 'utility'),
      ...fireButtons,
    ],
  };
}

/**
 * The gauge beside the d-pad: current speed as a fraction of the vessel's top
 * speed. The sign of `speedPerFrame` follows each module's movement convention,
 * so only its size counts. Null when the vessel definition is missing or cannot
 * move.
 */
export function selectPlayerSpeedGauge(
  hud: Pick<GameHudView, 'playerDefinitionId' | 'speedPerFrame'>,
  definition: GameModuleDefinition
): TouchGauge | null {
  const vessel = definition.content.entityDefinitions.find(
    candidate => candidate.id === hud.playerDefinitionId && candidate.category === 'ship'
  );
  if (!vessel || vessel.category !== 'ship' || vessel.maximumSpeedPerFrame <= 0) return null;
  return { label: 'Speed', value: Math.abs(hud.speedPerFrame) / vessel.maximumSpeedPerFrame };
}
