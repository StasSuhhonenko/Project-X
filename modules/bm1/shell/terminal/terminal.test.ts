/** Death never revives a player; source action loops and browser recovery stay
 * distinct. Test timing/removal, validated inputs and authentic staged ink.
 * Per-hull bitmap/registration facts live in `../player-hull-art.test.ts`. */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { createGameModule } from '@engine/content/game-module';
import type { TerminalPresentationProps } from '@engine/ui/terminal-presentation';
import { readLocalJson } from '../../../../tests/fixtures/local-evidence';
import moduleData from '../../public/game/module.json';
import { rules } from '../../rules';
import { hasRecoveryEvidence, type HashedFile } from '../../tests/recovery-evidence';
import {
  DEATH_DURATION_MS,
  terminalContent,
  TerminalContentSchema,
  terminalPose,
  terminalSourceAction,
} from './terminal-content';
import raw from './terminal-data.json';
import { TerminalPresentation } from './terminal-presentation';

const provenance = readLocalJson('modules/bm1/recovery/ui/terminal-provenance.json');

const gameModule = createGameModule(moduleData, rules);

describe('source terminal presentation', () => {
  it.skipIf(!hasRecoveryEvidence)('publishes six hull-neutral death poses under the Symbol2 player parent', () => {
    expect(terminalContent.death.map(pose => pose.frame)).toEqual([21, 22, 23, 24, 25, 26]);
    terminalContent.death.forEach(pose => {
      expect(pose.parent).toEqual([1, 0, 0, 1, 300, 225]);
      const svg = readFileSync(new URL('../../recovery/ui/terminal-assets/' + pose.file, import.meta.url), 'utf8');
      // Explosion ink only; the selected hull is painted from player-hull-art.
      expect(svg).not.toContain('Media-349');
      expect((svg.match(/<image\b/g) ?? []).length).toBe(1);
    });
  });
  it('removes the full actor at27 then holds source Page5 keyframes through stop26', () => {
    [21, 22, 23, 24, 25, 26].forEach((frame, index) =>
      expect(terminalPose(((index + 0.01) * 1000) / 13)).toEqual({ kind: 'death', frame, pose: frame })
    );
    expect(terminalPose(DEATH_DURATION_MS)).toEqual({ kind: 'page', frame: 1, pose: 1 });
    expect(terminalPose(((6 + 12.01) * 1000) / 13)).toEqual({ kind: 'page', frame: 13, pose: 13 });
    expect(terminalPose(((6 + 24.01) * 1000) / 13)).toEqual({ kind: 'page', frame: 25, pose: 25 });
    expect(terminalPose(1e8)).toEqual({ kind: 'page', frame: 26, pose: 26 });
    expect(terminalPose(-1)).toEqual(terminalPose(0));
    expect(terminalPose(NaN)).toEqual(terminalPose(0));
  });
  it('preserves release28 held loop without automatically reaching preloader41', () => {
    expect(terminalSourceAction(26)).toBe('hold');
    [27, 28, 39, 40].forEach(frame => expect(terminalSourceAction(frame)).toBe('return26'));
    expect(terminalSourceAction(41)).toBe('entry');
    expect(terminalSourceAction(42)).toBe('hold');
  });
  it('rejects selector, control and pose drift and freezes maintained content', () => {
    expect(() =>
      TerminalContentSchema.parse({ ...raw, page: raw.page.map((p, i) => (i ? p : { ...p, frame: 27 })) })
    ).toThrow();
    expect(() =>
      TerminalContentSchema.parse({ ...raw, death: raw.death.map((p, i) => (i ? p : { ...p, frame: 27 })) })
    ).toThrow();
    expect(() => TerminalContentSchema.parse({ ...raw, death: raw.death.slice(1) })).toThrow();
    expect(() =>
      TerminalContentSchema.parse({ ...raw, control: { ...raw.control, bounds: { ...raw.control.bounds, left: 0 } } })
    ).toThrow();
    expect(Object.isFrozen(terminalContent.death[0]!.parent)).toBe(true);
    expect(Object.isFrozen(terminalContent.control.bounds)).toBe(true);
  });
  it.skipIf(!hasRecoveryEvidence)('authenticates passive source ink and separate control overlay', () => {
    provenance.files.forEach((record: HashedFile) => {
      const bytes = readFileSync(new URL(`../../recovery/ui/terminal-assets/${record.file}`, import.meta.url));
      expect(createHash('sha256').update(bytes).digest('hex')).toBe(record.sha256);
      expect(bytes.toString()).not.toMatch(/<text\b|<script\b|<foreignObject\b|href="(?!data:)/);
    });
    const ink = readFileSync(
      new URL('../../recovery/ui/terminal-assets/terminal-page-26.svg', import.meta.url),
      'utf8'
    );
    expect(ink).toContain('data-source-field="Symbol 226:120"');
    expect(ink).not.toContain('Page 5:1606');
    expect(ink).not.toContain('Symbol 227');
    expect(
      readFileSync(new URL('../../recovery/ui/terminal-assets/terminal-control.svg', import.meta.url), 'utf8')
    ).toContain('Page 5:1606');
  });
  // Starts plus purchased hulls 1 (Steamrunner) and 34 (Defiant), which
  // previously threw "Death ship selector artwork is unavailable".
  it.each([1, 6, 7, 16, 18, 25, 29, 30, 31, 34, 39, 44])(
    'keeps vessel%s explicit browser recovery usable before artwork readiness without activating host intents',
    playerDefinitionId => {
      let calls = 0;
      const props: TerminalPresentationProps = {
        definition: gameModule.definition,
        terminal: {
          status: 'player-destroyed',
          headingDegrees: 90,
          startId: 'earth-officer',
          playerDefinitionId,
          systemId: 1,
          startedAtMs: 0,
          playerSpatial: {
            x: 298.6,
            y: 195.5,
            headingDegrees: 90,
            zoom: 2,
            width: 10,
            height: 20,
            boundsWidth: 20,
            boundsHeight: 10,
          },
        },
        backdrop: null,
        onReturnToMenu: () => {
          calls++;
        },
        onRestart: () => {
          calls++;
        },
        saveTools: createElement('button', null, 'Load saved game'),
      };
      const html = renderToStaticMarkup(createElement(TerminalPresentation, props));
      expect(html).toContain('Browser recovery');
      expect(html).toContain('Return to menu');
      expect(html).toContain('Restart current start');
      expect(html).toContain('Load saved game');
      expect(html).not.toContain('data-source-control="1694"');
      expect(calls).toBe(0);
    }
  );
});
