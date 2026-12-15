import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { hasLocalEvidence, readLocalJson } from '../../../tests/fixtures/local-evidence';
import art from '../features/equipment/ui/equipment-data.json';
import pack from '../public/game/module.json';

const available = hasLocalEvidence(
  ...art.icons
    .filter(i => [31, 32, 33, 34, 35, 36, 37, 40, 41, 42, 43].includes(i.id))
    .map(i => 'modules/bm1/recovery/ui/equipment-assets/' + i.file),
  'analysis/bm1/built-in-literals.json',
  'modules/bm1/features/population/lifecycle-data.json',
  'modules/bm1/recovery/ui/equipment-provenance.json'
);
describe.skipIf(!available)('purchase source sellers and artwork', () => {
  it('retains every source seller and all six positional offers', () => {
    const literals = readLocalJson('analysis/bm1/built-in-literals.json');
    const fields = literals.find((r: { name: string }) => r.name === 'stationdata').raw.split(',');
    const lifecycle = readLocalJson('modules/bm1/features/population/lifecycle-data.json');
    const ids = [31, 32, 33, 34, 35, 36, 37, 40, 41, 42, 43];
    const expected = Array.from({ length: Math.floor(fields.length / 14) }, (_, index) => {
      const record = index + 1;
      return fields.slice(index * 14 + 7, index * 14 + 13).flatMap((value: string, slot: number) => {
        const id = Number(value) - 105;
        return ids.includes(id) ? [record + '/' + slot + '/' + id] : [];
      });
    }).flat();
    const actual = pack.systems.flatMap(system =>
      system.stations.flatMap(station => {
        const link = pack.lifecycle.stationRecords.find(
          row => row.homeSystemId === system.id && row.stationPlacementId === station.id
        )!;
        const record = lifecycle.stations.find((row: { id: string }) => row.id === link.id).sourceRecordNumber;
        return station.equipmentOffers.flatMap((id, slot) =>
          id !== null && ids.includes(id) ? [record + '/' + slot + '/' + id] : []
        );
      })
    );
    expect(actual.sort()).toEqual(expected.sort());
    expect(actual).toHaveLength(18);
    expect([...new Set(actual.map(tuple => Number(tuple.split('/')[0])))].sort((a, b) => a - b)).toEqual([
      36, 46, 55, 57, 65, 68, 71, 80, 85, 88, 97, 140, 154,
    ]);
  });
  it.each([31, 32, 33, 34, 35, 36, 37, 40, 41, 42, 43])('authenticates original selector %i', id => {
    const icon = art.icons.find(i => i.id === id)!;
    const provenance = readLocalJson('modules/bm1/recovery/ui/equipment-provenance.json');
    const bytes = readFileSync('modules/bm1/recovery/ui/equipment-assets/' + icon.file);
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(
      provenance.files.find((r: { file: string }) => r.file === icon.file).sha256
    );
  });
});
