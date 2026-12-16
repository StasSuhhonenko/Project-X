import { expect, it, vi } from 'vitest';
import { createAppStore } from '../../src/app/app-store';
import { createGameModule } from '../../src/content/game-module';
import { createWorldPublicationSource } from '../../src/ui/world-publication-source';
import demo from '../../modules/demo/public/game/module.json';
import { rules } from '../fixtures/quiet-demo-rules';

it('publishes each committed world synchronously without leaking store actions', () => {
  const store = createAppStore(createGameModule(demo, rules));
  const source = createWorldPublicationSource(store);
  const receive = vi.fn();
  const unsubscribe = source.subscribe(receive);
  store.getState().startGame('courier');
  expect(receive).toHaveBeenCalled();
  const published = source.getSnapshot();
  expect(Object.keys(published).sort()).toEqual(['sessionRevision', 'world']);
  expect(Object.isFrozen(published)).toBe(true);
  expect(published.world).toBe(store.getState().world);
  expect(Object.isFrozen(published.world)).toBe(true);
  const count = receive.mock.calls.length;
  unsubscribe();
  store.getState().startGame('courier');
  expect(receive).toHaveBeenCalledTimes(count);
  expect(source.getSnapshot().sessionRevision).toBeGreaterThan(published.sessionRevision);
});
