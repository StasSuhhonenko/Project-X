/** Validated resource changes. Undeclared resources are invalid policy output;
 * insufficient funds refuse a debit without changing balances. */
import { ResourceBalancesSchema, type ResourceBalances } from './entity-components';

/** Credits never occupy goods cargo space. Reject undeclared resources and invalid balances. */
export function creditResource(resources: ResourceBalances, resourceId: string, amount: number): ResourceBalances {
  if (!Number.isFinite(amount) || amount < 0 || !Object.hasOwn(resources, resourceId))
    throw Error('Resource credit requires a declared resource and finite nonnegative amount.');
  return ResourceBalancesSchema.parse({ ...resources, [resourceId]: resources[resourceId]! + amount });
}

export function debitResource(
  resources: ResourceBalances,
  resourceId: string,
  amount: number
): ResourceBalances | null {
  if (!Number.isFinite(amount) || amount < 0 || resources[resourceId] === undefined)
    throw Error('Resource debit requires a declared resource and finite nonnegative amount.');
  if (resources[resourceId]! < amount) return null;
  return ResourceBalancesSchema.parse({ ...resources, [resourceId]: resources[resourceId]! - amount });
}
