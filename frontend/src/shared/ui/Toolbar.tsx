import type { ReactNode } from 'react';

/** Prototype toolbar row: filters on the left, a flexible gap, actions on the right. */
export function Toolbar({ left, right, inCard }: {
  left?: ReactNode;
  right?: ReactNode;
  /** Prototype 13 in-panel tier: the toolbar sits at the top of the table card body, with left/right whitespace aligned to panel-body. */
  inCard?: boolean;
}) {
  return (
    <div className={inCard ? 'aw-toolbar aw-toolbar-in-card' : 'aw-toolbar'}>
      {left}
      {right != null && <span className="aw-toolbar-gap" aria-hidden="true" />}
      {right}
    </div>
  );
}
