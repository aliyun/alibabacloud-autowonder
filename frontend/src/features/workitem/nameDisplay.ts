/**
 * Display-name utilities for work item people.
 *
 * Display names sent by the backend often carry an identity-number suffix ("Cai He(10000)", "AW Full-stack Developer(40013)");
 * lists/dashboard/detail all strip the suffix here, keeping only the name itself.
 * Bracket content that is not purely numeric (has business meaning) is unaffected.
 */

const ID_SUFFIX_PATTERN = /[（(]\s*\d+\s*[)）]\s*$/;

/** Strip a trailing purely numeric id bracket suffix; fall back to the original value if stripping leaves nothing, so the name itself is never erased. */
export function stripAssigneeIdSuffix(name: string): string {
  const stripped = name.replace(ID_SUFFIX_PATTERN, '').trim();
  return stripped || name;
}

/** Prefer the display name, falling back to the login name; both get id-suffix cleanup. Returns null when both are empty. */
export function displayNameWithoutId(
  displayName?: string | null,
  fallbackName?: string | null,
): string | null {
  const raw = displayName || fallbackName;
  if (!raw) return null;
  return stripAssigneeIdSuffix(raw);
}
