import { describe, expect, it } from 'vitest';
import { startPlaceholderScene } from '../shell/placeholder-scene';

describe('placeholder scene start', () => {
  it('reports a renderer that cannot start instead of throwing', () => {
    // Node has neither a DOM nor WebGL, so the renderer fails to construct here,
    // as it does in a browser without WebGL.
    const container = { clientWidth: 640, clientHeight: 480 } as HTMLElement;
    const start = startPlaceholderScene(container);
    expect(start.kind).toBe('failed');
    expect(start.kind === 'failed' && start.message.length > 0).toBe(true);
  });
});
