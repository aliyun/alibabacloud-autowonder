import { readViewPreference, writeViewPreference } from '@/shared/lib/viewPreference';

// "Group by category" is a display preference remembered per user + project (workspace), off by default on first use;
// it uses the same localStorage approach as existing UI preferences such as work-item clarification noise reduction.
const KEY_PREFIX = 'autowonder.skills.groupByCategory';
const OPTIONS = ['off', 'on'] as const;

function scopedKey(workspaceId: number | null | undefined, userId: number | null | undefined): string {
  return `${KEY_PREFIX}.${workspaceId ?? 'none'}.${userId ?? 'none'}`;
}

export function isCategoryGroupingEnabled(
  workspaceId: number | null | undefined,
  userId: number | null | undefined,
): boolean {
  return readViewPreference(scopedKey(workspaceId, userId), OPTIONS, 'off') === 'on';
}

export function setCategoryGroupingEnabled(
  workspaceId: number | null | undefined,
  userId: number | null | undefined,
  enabled: boolean,
): void {
  writeViewPreference(scopedKey(workspaceId, userId), enabled ? 'on' : 'off');
}
