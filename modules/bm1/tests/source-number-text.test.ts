import { describe, expect, it } from 'vitest';
import { createMapReadModel } from '../features/travel/ui/map/map-read-model';
import { travelReport, type TravelFacts } from '../features/travel/ui/travel-read-model';
import { sourceNumberText } from '../shell/source-number-text';

describe('Flash number text', () => {
  it.each([
    [131.95 / 5, '26.39'],
    [0.1 + 0.2, '0.3'],
    [31.9, '31.9'],
    [600, '600'],
    [0, '0'],
    [-2.5, '-2.5'],
    [1 / 3, '0.333333333333333'],
  ])('writes %s as %s', (value, text) => {
    expect(sourceNumberText(value)).toBe(text);
  });

  it('keeps non-finite values as their plain text', () => {
    expect(sourceNumberText(Number.NaN)).toBe('NaN');
    expect(sourceNumberText(Number.POSITIVE_INFINITY)).toBe('Infinity');
  });
});

describe('raw travel days in source text', () => {
  const days = 131.95 / 5;

  it('the arrival report prints 15 significant digits', () => {
    const trip = {
      durationDays: days,
      fuelUnits: 2,
      arrivalDate: { major: 2903, minor: 29 },
    } as TravelFacts;
    expect(travelReport(trip)).toMatch(/^26\.39 days have passed\. /);
  });

  it('the map quote prints 15 significant digits', () => {
    const route = {
      systemId: 1,
      currentSystemName: 'Earth',
      destinationSystemId: null,
      destinations: [{ systemId: 10, quote: { status: 'estimated', durationDays: days } }],
    } as never;
    expect(createMapReadModel(route, 10, 'current').text).toBe(
      'It will take you 26.39 days to reach this destination.'
    );
  });
});
