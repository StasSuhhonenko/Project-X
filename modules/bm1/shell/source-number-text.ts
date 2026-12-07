/**
 * Text for a raw number concatenated into a string, as the original Flash
 * Player writes it. Flash keeps 15 significant digits where JavaScript keeps up
 * to 17, so a travel of 131.95 map units / 5 per day prints `26.39` in the
 * original but `26.389999999999997` through plain template text.
 *
 * Use it only where the source concatenates an unrounded number. Exponent
 * notation is not matched: Flash and JavaScript switch to it at different
 * magnitudes, and no current caller reaches either threshold.
 */
export function sourceNumberText(value: number): string {
  if (!Number.isFinite(value)) return String(value);
  return String(Number(value.toPrecision(15)));
}
