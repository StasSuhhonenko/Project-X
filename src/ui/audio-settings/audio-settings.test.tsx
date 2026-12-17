import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { createAudioSettings } from '../../platform/browser/audio-settings';
import { AudioSettingsControl } from './audio-settings';

it('provides labelled percentage and mute controls in independently placed views of the same preferences', () => {
  const settings = createAudioSettings(null);
  const render = () =>
    renderToStaticMarkup(
      <>
        <aside>
          <AudioSettingsControl settings={settings} />
        </aside>
        <section>
          <AudioSettingsControl settings={settings} />
        </section>
      </>
    );
  const initial = render();
  expect(initial.match(/Volume 100 %/g)).toHaveLength(2);
  expect(initial.match(/aria-label="Audio settings"/g)).toHaveLength(2);
  const ids = [...initial.matchAll(/id="([^"]+)"/g)].map(match => match[1]);
  expect(new Set(ids).size).toBe(4);
  ids.forEach(id => expect(initial).toContain(`for="${id}"`));
  settings.setMuted(true);
  settings.setVolume(0.42);
  const changed = render();
  expect(changed.match(/Volume 42 %/g)).toHaveLength(2);
  expect(changed.match(/checked=""/g)).toHaveLength(2);
  expect(changed.match(/value="42"/g)).toHaveLength(2);
});
