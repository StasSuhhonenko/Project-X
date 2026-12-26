/** BM1 composition: the shared visit-world game with BM1's rules and client. */
import type { MountGame } from '@engine/app/module-app';
import { mountVisitWorldApp } from '@engine/app/visit-world-app';
import { saveSlots } from './features/save-slots/save-slots';
import { rules } from './rules';

export const mountGame: MountGame = host =>
  mountVisitWorldApp(host, { rules, saveSlots, loadClient: () => import('./client') });
