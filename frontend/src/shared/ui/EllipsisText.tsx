import { Tooltip } from 'antd';
import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
  /** Content shown on hover when overflowing; defaults to the children themselves */
  tooltip?: ReactNode;
  /** Number of lines before ellipsis; defaults to a single line */
  lines?: number;
  placement?: 'top' | 'topLeft' | 'topRight' | 'bottom' | 'bottomLeft' | 'bottomRight';
  style?: CSSProperties;
}

/** Single/multi-line ellipsized text; shows the hover tooltip only when the content is actually truncated. */
export function EllipsisText({ children, tooltip, lines = 1, placement = 'top', style }: Props) {
  const ref = useRef<HTMLSpanElement>(null);
  const [overflow, setOverflow] = useState(false);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      // When rc-table rebuilds/hides rows the RO fires with 0×0, which would wrongly clear an already determined overflow state; ignore it here.
      if (el.clientWidth === 0 && el.clientHeight === 0) return;
      const next = lines === 1 ? el.scrollWidth > el.clientWidth : el.scrollHeight > el.clientHeight;
      setOverflow(prev => (prev === next ? prev : next));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [lines]);

  const span = (
    <span
      ref={ref}
      tabIndex={overflow ? 0 : undefined}
      style={{
        display: 'block',
        minWidth: 0,
        ...(lines === 1
          ? { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }
          : { overflow: 'hidden', display: '-webkit-box', WebkitBoxOrient: 'vertical', WebkitLineClamp: lines }),
        ...style,
      }}
    >
      {children}
    </span>
  );

  return overflow ? (
    <Tooltip title={tooltip ?? children} placement={placement} trigger={['hover', 'focus']}>
      {span}
    </Tooltip>
  ) : span;
}
