/** Local prestige is averaged by current owner, over the source's first fifty systems. */
import type { GameplayPresentationProps } from '@engine/ui/gameplay-presentation';

export function selectDiplomaticReport({
  route,
  definition,
}: Pick<GameplayPresentationProps, 'route' | 'definition'>): string {
  const census = (route?.governments ?? []).filter(row => row.systemId >= 1 && row.systemId <= 50);
  return Array.from({ length: 11 }, (_, index) => {
    const id = index + 1;
    const systems = census.filter(row => row.governmentId === id);
    // The source concatenates NaN for an empty government. Omit that text,
    // while still opening an empty report when every government is neutral.
    if (systems.length === 0) return '';
    const average = Math.floor(systems.reduce((sum, row) => sum + (row.standing ?? 0), 0) / systems.length);
    const name = definition.governments.find(row => row.id === id)?.name ?? '';
    if (average >= 75) return `${name}: Allied Treaty\n`;
    if (average < 0) return `${name}: War Declared\n`;
    return '';
  }).join('');
}
