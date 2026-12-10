import { statusCategoryOf } from './constants';
import type { Workitem } from '@/shared/types/workitem';

/**
 * Pending-decision classification utilities.
 *
 * A work item's "Pending decision" status is determined by the dashboard category (statusCategory,
 * spec 3.1) uniformly delivered by the server, under exactly the same condition as the "Human action"
 * tag; status names do not participate in the decision.
 */

export function isPendingDecision(item: Workitem): boolean {
  return statusCategoryOf(item) === 'PENDING_DECISION';
}

/**
 * Determines whether a work item "requires a decision from the currently logged-in user":
 * it must be in the pending-decision state, assigned to a human user, and the assignee ref
 * must equal the current user id.
 */
export function isMyPendingDecision(
  item: Workitem,
  userId: number | null | undefined,
): boolean {
  if (userId == null) return false;
  return isPendingDecision(item) && item.assigneeType === 'HUMAN' && item.assigneeRef === userId;
}
