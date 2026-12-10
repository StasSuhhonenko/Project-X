/** Demo composition: the shared visit-world game with the demo's rules and client. */
import type { MountGame } from '@engine/app/module-app';
import { mountVisitWorldApp } from '@engine/app/visit-world-app';
import { rules } from './rules';

export const mountGame: MountGame = host => mountVisitWorldApp(host, { rules, loadClient: () => import('./client') });
