/** Representative source cases, shared by paid-command tests and the fixture
 * writer. Equivalent rows are covered by the complete initialization census.
 * Browser cases deliberately cover construction10, new roster names, last-row
 * response and independent-government prestige without duplicating every row.
 */
export const ORDINARY_SYSTEM_IDS = Object.freeze(
  Array.from({ length: 52 }, (_, index) => index + 1).filter(id => ![10, 17, 24, 26, 32, 33, 47, 51, 52].includes(id))
);
export const ORDINARY_PAID_CASES = Object.freeze([
  { id: 'cardassian-habitat', governmentId: 3, systemId: 49, record: 155 },
  { id: 'romulan-construction', governmentId: 6, systemId: 31, record: 102 },
  { id: 'ferengi-bar', governmentId: 7, systemId: 14, record: 64 },
  { id: 'government8-trade', governmentId: 8, systemId: 11, record: 54 },
  { id: 'delpi-construction', governmentId: 9, systemId: 23, record: 84 },
  { id: 'lysia-last-construction', governmentId: 10, systemId: 15, record: 70 },
  { id: 'government11-maintenance', governmentId: 11, systemId: 18, record: 78 },
  { id: 'independent-last-bar', governmentId: 12, systemId: 19, record: 81 },
]);
export const ORDINARY_BROWSER_CASE_IDS = Object.freeze([
  'romulan-construction',
  'lysia-last-construction',
  'independent-last-bar',
]);
