import { describe, expect, it } from 'vitest';
import type { TravelPresentationView } from '@engine/features/travel/travel-presentation-view';
import type { SpatialOverview } from '@engine/ui/spatial-overview-view';
import { minimapMarker } from '../../../shell/viewport/minimap-model';
import { createCommunicationController } from '../../communication/ui/communication-controller';
import { travelReport } from '../../travel/ui/travel-read-model';
import { incompleteStationReport } from './construction-controller';

describe('construction arrival and pending-site presentation', () => {
  it('keeps completion messages in host order after the ordinary arrival report', () => {
    const travel: TravelPresentationView = {
      operationId: 1,
      originSystemId: 1,
      destinationSystemId: 2,
      departureStartedAtMs: 0,
      playerDefinitionId: 1,
      originSpatial: null,
      durationDays: 1.5,
      advanceDays: 1,
      fuelResourceId: 'antimatter',
      fuelUnits: 3,
      arrivalDate: { major: 1, minor: 2 },
      arrivalNotices: [
        { code: 'construction-complete', message: 'First station complete.' },
        { code: 'population-increased', message: 'Population changed.' },
      ],
    };
    expect(travelReport(travel)).toBe(
      '1.5 days have passed. The current stardate is now 1.2.\n\nYour ship has consumed 3 tons of antimatter\nFirst station complete.\nPopulation changed.'
    );
  });
  it('uses the ordinary station minimap frame and the type13 communication shell for an incomplete scan', () => {
    const entity = (
      [
        { id: 'entity-1', kind: 'station', construction: 'pending', relativeX: 0, relativeY: 0, selected: false },
      ] satisfies SpatialOverview
    )[0]!;
    expect(minimapMarker(entity, 300, 225)?.frame).toBe(9);
    const communication = createCommunicationController(null);
    communication.showScan(incompleteStationReport('Habitat', 100.25));
    expect(communication.getSnapshot().report?.message).toBe(
      '...Scan complete...\n\nThis incomplete station is a Habitat...construction will be complete in 100.25 days.'
    );
  });
});
