/** Scan facts come from actor owners, never from the tactical health display. */
import type { GameplayPresentationProps } from '@engine/ui/gameplay-presentation';
import { governmentLabel } from '../../world/government-names';
import { constructionDestinationNames } from '../construction/construction-rules';

const combatRatings = ['none', 'Harmless', 'Good', 'Decent', 'Fair', 'Average', 'Above Average', 'Deadly'] as const;

export function selectScanReport({
  target,
  definition: content,
  commodityMarket,
  spatialOverview,
}: Pick<GameplayPresentationProps, 'target' | 'definition' | 'commodityMarket' | 'spatialOverview'>): string {
  const definition = content.content.entityDefinitions.find(row => row.id === target?.definitionId);
  const system = content.systems.find(row => row.id === target?.systemId);
  const governmentId = spatialOverview?.find(row => row.id === target?.id)?.governmentId;
  const government = target ? (governmentLabel(content.governments, governmentId ?? null) ?? '') : '';
  const weapons = [0, 1, 2].map(
    slot => content.content.weaponDefinitions.find(row => row.id === definition?.startingWeaponIds[slot])?.name ?? ''
  );
  const supply =
    target?.kind === 'npc-ship' && commodityMarket?.merchantEntityId === target.id
      ? commodityMarket.rows.find(row => row.key === 'ship-supply')
      : null;
  const rating = definition
    ? (combatRatings[Math.min(7, Math.floor((definition.maximumHull + definition.maximumShields) / 62))] ?? '')
    : '';
  const lines = [
    '...Scan complete...',
    `Primary weapon: ${weapons[0]}`,
    `Secondary weapon: ${weapons[1]}`,
    `Special: ${weapons[2]}`,
    `Cargo Aboard: ${supply?.stockTons ?? ''} tons of ${supply?.label ?? ''}`,
    `Government: ${government}`,
    `Combat Rating: ${rating}`,
  ];
  const text = lines.join('\n') + '\n';
  if (target?.kind !== 'station' || target.definitionId !== 85 || !system) return text;
  const station = system.stations.find(row => row.id === target.stationId);
  return (
    text +
    `Destination: ${station?.destinationSystemId ? (constructionDestinationNames[station.destinationSystemId] ?? '') : ''}`
  );
}
