/** Touch overlay markup and the engine's standard flight layout. */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import demo from '../../modules/demo/public/game/module.json';
import { rules } from '../../modules/demo/rules';
import { createGameModule } from '../../src/content/game-module';
import { createTouchPlayerControls } from '../../src/platform/touch/touch-player-controls';
import { createPlayerTouchLayout, selectPlayerSpeedGauge } from '../../src/ui/touch-controls/player-touch-layout';
import { TouchControls, TouchControlsSurface } from '../../src/ui/touch-controls/touch-controls';
import type { TouchLayout } from '../../src/ui/touch-controls/touch-layout';

const layout: TouchLayout = {
  dpad: { onPress: () => {}, onRelease: () => {} },
  buttons: [
    { kind: 'tap', id: 'cruise', label: 'Cruise', slot: 'action', onTap: () => {} },
    { kind: 'hold', id: 'zoom', label: 'Zoom +', slot: 'utility', onPress: () => {}, onRelease: () => {} },
  ],
};

describe('touch controls overlay', () => {
  it('draws nothing before the browser reports a touch-first device', () => {
    expect(renderToStaticMarkup(<TouchControls layout={layout} visible />)).toBe('');
  });

  it('places buttons in their slots and clamps the gauge', () => {
    const markup = renderToStaticMarkup(
      <TouchControlsSurface layout={layout} gauge={{ label: 'Throttle', value: 1.7 }} />
    );
    expect(markup).toContain('aria-label="Direction pad"');
    expect(markup).toMatch(/touch-controls__slot--action">.*aria-label="Cruise"/);
    expect(markup).toMatch(/touch-controls__slot--utility">.*aria-label="Zoom \+"/);
    // Holds report their pressed state; taps have none.
    expect(markup).toContain('aria-label="Zoom +" aria-pressed="false"');
    expect(markup).not.toContain('aria-label="Cruise" aria-pressed');
    expect(markup).toContain('aria-valuenow="100"');
    expect(markup).toContain('height:100%');
    expect(renderToStaticMarkup(<TouchControlsSurface layout={layout} gauge={null} />)).not.toContain('role="meter"');
  });
});

describe('standard player-controls layout', () => {
  it('maps the d-pad to speed and turning and shows fire buttons for armed channels only', () => {
    const touch = createTouchPlayerControls();
    const standard = createPlayerTouchLayout(touch, [true, false, true]);
    expect(standard.buttons.map(button => `${button.slot}:${button.label}`)).toEqual([
      'utility:Zoom −',
      'utility:Zoom +',
      'action:Fire 1',
      'action:Fire 3',
    ]);
    standard.dpad.onPress('up');
    standard.dpad.onPress('left');
    const fire3 = standard.buttons.find(button => button.label === 'Fire 3');
    if (fire3?.kind !== 'hold') throw new Error('Fire 3 must be a hold button');
    fire3.onPress();
    expect(touch.sample()).toMatchObject({ accelerate: true, turnLeft: true, fireTertiary: true, firePrimary: false });
    standard.dpad.onRelease('up');
    fire3.onRelease();
    expect(touch.sample()).toMatchObject({ accelerate: false, turnLeft: true, fireTertiary: false });
    expect(createPlayerTouchLayout(touch, []).buttons.every(button => button.slot === 'utility')).toBe(true);
  });

  it('reports speed as a fraction of the vessel top speed, whatever its sign', () => {
    const { definition } = createGameModule(demo, rules);
    const vessel = definition.content.entityDefinitions.find(
      entity => entity.category === 'ship' && entity.maximumSpeedPerFrame > 0
    );
    if (vessel?.category !== 'ship') throw new Error('The demo needs a moving ship');
    const half = -vessel.maximumSpeedPerFrame / 2;
    expect(selectPlayerSpeedGauge({ playerDefinitionId: vessel.id, speedPerFrame: half }, definition)).toEqual({
      label: 'Speed',
      value: 0.5,
    });
    expect(selectPlayerSpeedGauge({ playerDefinitionId: -1, speedPerFrame: 1 }, definition)).toBeNull();
  });
});
