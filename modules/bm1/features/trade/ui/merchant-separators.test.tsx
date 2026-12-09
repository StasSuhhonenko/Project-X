/** Type19 merchant row separators: authored FLA shape82032 (compiled shape714).
 * Browser rasterization of the 0.5px strokes remains person-run acceptance. */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { CommodityMarketView } from '@engine/features/trade/cargo-trade-view';
import { commerceContent, CommerceContentSchema } from '../features/trade/ui/commerce-content';
import { MerchantPanel } from '../features/trade/ui/merchant-panel';

const market: CommodityMarketView = {
  merchantEntityId: 'merchant-1',
  merchantDefinitionId: 17,
  stationId: null,
  kind: 'npc-ship',
  systemId: 1,
  rows: [],
};

describe('C6 merchant row separators', () => {
  it('keeps the authored eight #cccccc lines with a 1px header rule', () => {
    const lines = commerceContent.separators.lines;
    expect(lines).toHaveLength(8);
    expect(lines.map(line => line.width)).toEqual([1, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5]);
    expect(lines[0]).toEqual({ x1: 165, x2: 441.5, y: 53.5, width: 1, rgba: [204, 204, 204, 255] });
    expect(lines.at(-1)!.y).toBe(138.5);
    expect(
      CommerceContentSchema.safeParse({
        ...commerceContent,
        separators: { ...commerceContent.separators, lines: lines.slice(1) },
      }).success
    ).toBe(false);
  });
  it('paints separators above the backdrop and below the merchant text', () => {
    const markup = renderToStaticMarkup(
      <MerchantPanel market={market} scale={100} onTrade={() => null} onClose={() => {}} onHint={() => {}} />
    );
    // The backdrop is the panel's first <image>; merchant glyph ink renders as
    // <path> elements after it. Separators must sit between the two.
    const backdrop = markup.indexOf('<image');
    const separators = markup.indexOf('bm1-merchant-separators');
    const lastLine = markup.lastIndexOf('<line ');
    const glyph = markup.indexOf('<path', lastLine);
    expect(backdrop).toBeGreaterThan(-1);
    expect(separators).toBeGreaterThan(backdrop);
    expect(markup.match(/<line /g)).toHaveLength(8);
    expect(markup).toContain('stroke="rgb(204 204 204)"');
    expect(glyph).toBeGreaterThan(lastLine);
    expect(markup.slice(backdrop, separators)).not.toContain('<path');
  });
});
