/** Holding Control steps the target through the system's stations and ships,
 * as the original's "toggle through the ships in the system" key does.
 *
 * The original keeps every station and ship of the visit in one slot list in
 * the order they appeared: stations when the system is built, then ships as
 * they arrive. The world keeps its entities in that same arrival order, so the
 * overview order stands in for the slot order.
 *
 * Original behaviour this keeps:
 * - With nothing selected, the first contact in the list is selected.
 * - With a contact selected, the next contact in the list is selected. Past the
 *   last one the original selects an empty slot, which leaves no target; the
 *   next press starts again from the first contact.
 * - A selection that is not in the list leaves the target unchanged.
 *
 * Planets are never targets. Every candidate goes through the world's one
 * selection operation, which refuses cloaked ships, ships under warp, pending
 * construction sites and ships aiming at a cloaked ship. The original would
 * select those slots too; the port skips to the next contact the selection
 * rules accept, because a refused target cannot be shown or hailed. */

export interface CycleCandidate {
  readonly id: string;
  readonly kind: 'planet' | 'station' | 'npc-ship';
  readonly selected: boolean;
}

/** Whether the press selected a contact, cleared the target past the end of
 * the list, or changed nothing. */
export type TargetCycleResult = 'selected' | 'cleared' | 'unchanged';

/** `select` is the authoritative selection operation; it returns false when it
 * refuses an identity and must accept `null` to clear the target. */
export function cycleTarget(
  overview: readonly CycleCandidate[],
  select: (id: string | null) => boolean
): TargetCycleResult {
  const contacts = overview.filter(entity => entity.kind !== 'planet');
  const current = overview.find(entity => entity.selected);
  const start = current ? contacts.indexOf(current) + 1 : 0;
  if (current && start === 0) return 'unchanged';
  if (contacts.slice(start).some(contact => select(contact.id))) return 'selected';
  if (!current) return 'unchanged';
  return select(null) ? 'cleared' : 'unchanged';
}
