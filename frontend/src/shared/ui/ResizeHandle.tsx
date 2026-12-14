import { useTranslation } from 'react-i18next';
import { useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from 'react';

export type ResizeDirection = 'horizontal' | 'vertical';

export interface ResizeHandleProps {
  /** horizontal = drag the left edge for width; vertical = drag the top edge for height (bottom anchored) */
  direction: ResizeDirection;
  /** Current size (px) */
  value: number;
  /** Optional: measure the current size live on pointerdown, taking precedence over a possibly stale value */
  measureValue?: () => number;
  /** Optional: measure the upper bound live on pointerdown, taking precedence over a possibly stale max */
  measureMax?: () => number;
  min: number;
  max: number;
  onChange: (value: number) => void;
  /** Optional: double-click handle callback (e.g. restore auto mode); omitting it keeps the current behavior */
  onDoubleClick?: () => void;
  showIndicator?: boolean;
  'aria-label'?: string;
}

const clamp = (value: number, min: number, max: number) =>
  Math.min(Math.max(value, min), max);

export function ResizeHandle({ direction, value, measureValue, measureMax, min, max, onChange, onDoubleClick, showIndicator = true, ...rest }: ResizeHandleProps) {
  const { t } = useTranslation('shared');
  const [hovered, setHovered] = useState(false);
  const [dragging, setDragging] = useState(false);
  const startRef = useRef<{ pointer: number; size: number; max: number } | null>(null);

  const horizontal = direction === 'horizontal';

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    startRef.current = {
      pointer: horizontal ? event.clientX : event.clientY,
      size: measureValue ? measureValue() : value,
      // Measure the upper bound at drag start (e.g. the panel's current height × ratio) to avoid stale render-time closure values
      max: measureMax ? measureMax() : max,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
    setDragging(true);
    document.body.style.userSelect = 'none';
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const start = startRef.current;
    if (!start) return;
    const current = horizontal ? event.clientX : event.clientY;
    // Dragging the left edge leftward widens and the top edge upward heightens, so subtract the displacement from the starting size
    const next = clamp(start.size - (current - start.pointer), min, start.max);
    onChange(next);
  };

  const endDrag = () => {
    if (!startRef.current) return;
    startRef.current = null;
    setDragging(false);
    document.body.style.userSelect = '';
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const increase = horizontal ? event.key === 'ArrowLeft' : event.key === 'ArrowUp';
    const decrease = horizontal ? event.key === 'ArrowRight' : event.key === 'ArrowDown';
    if (!increase && !decrease) return;
    event.preventDefault();
    const limit = measureMax ? measureMax() : max;
    onChange(clamp(value + (increase ? 10 : -10), min, limit));
  };

  return (
    <div
      role="separator"
      tabIndex={0}
      aria-label={rest['aria-label'] ?? (horizontal ? t('resize.width') : t('resize.height'))}
      aria-orientation={horizontal ? 'vertical' : 'horizontal'}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={Math.round(value)}
      data-testid={horizontal ? 'resize-handle-horizontal' : 'resize-handle-vertical'}
      onKeyDown={handleKeyDown}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onDoubleClick={onDoubleClick}
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      style={{
        position: 'absolute',
        ...(horizontal
          ? { left: 0, top: 0, bottom: 0, width: 8, cursor: 'col-resize' }
          : { left: 0, right: 0, top: 0, height: 8, cursor: 'row-resize' }),
        touchAction: 'none',
        zIndex: 10,
      }}
    >
      {showIndicator && <div
        aria-hidden
        style={{
          position: 'absolute',
          background: 'var(--aw-accent-text)',
          opacity: dragging ? 0.9 : hovered ? 0.45 : 0,
          transition: 'opacity 0.15s ease',
          pointerEvents: 'none',
          ...(horizontal
            ? { left: 3, top: 0, bottom: 0, width: 2 }
            : { left: 0, right: 0, top: 3, height: 2 }),
        }}
      />}
    </div>
  );
}
