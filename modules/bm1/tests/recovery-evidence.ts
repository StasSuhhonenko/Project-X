/** BM1's local-only recovery material: the extracted original game, the
 * extractor tools and the asset staging workspace. None of it is published, so
 * tests that check maintained content against the original use this flag to
 * skip in a published clone and still run in the full local workspace. */
import { hasLocalEvidence } from '../../../tests/fixtures/local-evidence';

export const hasRecoveryEvidence = hasLocalEvidence('analysis/bm1', 'modules/bm1/tools', 'modules/bm1/recovery');

/** A file recorded in a recovery provenance manifest with its SHA-256 hex digest. */
export type HashedFile = { file: string; sha256: string };
