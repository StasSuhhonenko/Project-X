/** Regression for purchased hulls on the two player-clip screens: buying the
 * Defiant (34) or Steamrunner (1) previously threw "Departure/Death ship
 * selector artwork is unavailable" because those screens covered start hulls
 * only. Departure is rendered at its first (ship-kind) sample here; death's
 * guard is covered with the terminal suite. */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { TravelPresentation } from '../features/travel/ui/travel-presentation';
import { playerHull } from '../shell/artwork/player-hull-art';

vi.mock('react-dom', async original => ({
  ...(await original<typeof import('react-dom')>()),
  createPortal: (element: unknown) => element,
}));

const departure = (playerDefinitionId: number) =>
  renderToStaticMarkup(
    <TravelPresentation
      travel={{
        operationId: 1,
        departureStartedAtMs: performance.now() + 1000,
        originSystemId: 1,
        destinationSystemId: 2,
        playerDefinitionId,
        originSpatial: {
          x: 300,
          y: 225,
          headingDegrees: 0,
          zoom: 1,
          width: 10,
          height: 20,
          boundsWidth: 20,
          boundsHeight: 10,
        },
        durationDays: 1,
        advanceDays: 1,
        fuelResourceId: 'antimatter',
        fuelUnits: 1,
        arrivalDate: { major: 2900, minor: 1 },
      }}
      routePhase="loading"
      onDismissTravel={() => {}}
      available
      overlay={{} as HTMLElement}
    />
  );

describe('purchased hull departure', () => {
  it.each([1, 34, 6])('paints hull%s in the ship-kind departure sample', definitionId => {
    const markup = departure(definitionId);
    expect(markup).toContain('data-travel-pose="ship"');
    expect(markup).toContain(`data-player-hull="${definitionId}"`);
    const hull = playerHull(definitionId)!;
    expect(markup).toContain(`width="${hull.width}" height="${hull.height}"`);
  });
  it('still fails closed for a hull without flight registration', () => {
    expect(() => departure(48)).toThrow('Departure ship selector artwork is unavailable.');
  });
});
