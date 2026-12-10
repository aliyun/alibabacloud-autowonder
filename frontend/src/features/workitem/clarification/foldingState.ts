/**
 * Expansion state of process nodes is stored by stable node identity: the render window only
 * decides which DOM is mounted, so a node scrolled out and back again keeps the user-expanded
 * thinking/input/output sections.
 */
const MAX_FOLDS = 5000;
const folded = new Map<string, true>();

export function isFoldExpanded(key: string): boolean {
  return folded.has(key);
}

export function setFoldExpanded(key: string, expanded: boolean) {
  folded.delete(key);
  if (!expanded) return;
  folded.set(key, true);
  while (folded.size > MAX_FOLDS) folded.delete(folded.keys().next().value!);
}

export function clearFoldState() {
  folded.clear();
}
