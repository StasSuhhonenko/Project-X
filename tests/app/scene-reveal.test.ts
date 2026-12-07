/** The host reveal gate: both facts are required, failure and reveal are terminal. */
import { describe, expect, it, vi } from 'vitest';
import { createSceneRevealGate } from '../../src/app/scene-reveal';

describe('scene reveal gate', () => {
  it.each([
    ['presentation first', ['presentation', 'frame']],
    ['frame first', ['frame', 'presentation']],
  ] as const)('reveals only after presentation readiness and a first frame (%s)', (_name, order) => {
    const gate = createSceneRevealGate();
    const listener = vi.fn();
    gate.subscribe(listener);
    order.forEach(fact => {
      expect(gate.getSnapshot().phase).toBe('preparing');
      if (fact === 'presentation') gate.reportPresentation('ready');
      if (fact === 'frame') gate.reportFirstFrame();
    });
    expect(gate.getSnapshot().phase).toBe('revealed');
    expect(listener).toHaveBeenCalledOnce();
  });

  it('never hides a revealed scene on later reports', () => {
    const gate = createSceneRevealGate();
    gate.reportFirstFrame();
    gate.reportPresentation('ready');
    gate.reportPresentation('pending');
    gate.reportPresentation('failed');
    gate.reportFailure(new Error('late'));
    expect(gate.getSnapshot()).toEqual({ phase: 'revealed', error: null });
  });

  it('does not reveal while the presentation is pending again', () => {
    const gate = createSceneRevealGate();
    gate.reportPresentation('ready');
    gate.reportPresentation('pending');
    gate.reportFirstFrame();
    expect(gate.getSnapshot().phase).toBe('preparing');
  });

  it('fails terminally on presentation failure or a reported error', () => {
    const presentation = createSceneRevealGate();
    presentation.reportPresentation('failed');
    presentation.reportPresentation('ready');
    presentation.reportFirstFrame();
    expect(presentation.getSnapshot().phase).toBe('failed');
    const attach = createSceneRevealGate();
    attach.reportFailure(new Error('WebGL unavailable'));
    expect(attach.getSnapshot()).toEqual({ phase: 'failed', error: 'WebGL unavailable' });
  });
});
