export type TransitionDotColor = 'green' | 'amber' | 'gray' | 'blue';

/** Status node dot color: consistent with the detail page and the workbench change-status modal. */
export function transitionDotColor(node: { category?: string | null; code?: string | null }): TransitionDotColor {
  const category = node.category?.toUpperCase();
  if (category === 'DONE') return 'green';
  if (category === 'CANCELED') return 'gray';
  if (/WAIT|DECISION|PAUSE|BLOCK|HOLD/i.test(node.code || '')) return 'amber';
  if (category === 'INIT') return 'gray';
  return 'blue';
}
