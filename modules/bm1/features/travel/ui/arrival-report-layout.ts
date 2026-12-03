/** TextField scroll units are whole wrapped lines, starting at zero here. */
import { hudTextLineHeight, layoutHudText } from '../../../shell/hud/hud-glyphs';
import { travelContent } from './travel-content';

export function arrivalReportLayout(text: string) {
  const { field, font } = travelContent;
  const glyphs = layoutHudText(field, text, font);
  const visibleLines = Math.max(1, Math.floor((field.height + field.lineSpacing) / hudTextLineHeight(field, font)));
  const lineCount = (glyphs.at(-1)?.row ?? 0) + 1;
  return {
    maxLine: Math.max(0, lineCount - visibleLines),
    pageLines: Math.max(1, visibleLines - 1),
  };
}

/** Source setSize resets the scale; arrow skins remain 16 logical pixels tall. */
export function arrivalScrollbarLayout(maxLine: number, pageLines: number, firstLine: number) {
  const height = 272.09930419921875;
  const trackSize = height - 32;
  const thumbHeight = Math.max(6, (pageLines / (maxLine + pageLines)) * trackSize);
  const travel = trackSize - thumbHeight;
  return { height, thumbHeight, travel, thumbY: 16 + (maxLine ? firstLine / maxLine : 0) * travel };
}
