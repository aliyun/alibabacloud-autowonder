import { Pagination } from 'antd';
import { usePageSizePreference } from '@/shared/lib/usePageSizePreference';

interface OffsetPaginationProps {
  /** localStorage memory key (page size) */
  storageKey: string;
  offset: number;
  /** Number of rows actually returned for the current page, used to decide whether a next page exists */
  loadedCount: number;
  onOffsetChange: (offset: number) => void;
  /** Callback when the page size changes (the caller must switch the query size to the new value and return to the first page) */
  onPageSizeChange?: (size: number) => void;
  pageSizeOptions?: readonly number[];
  defaultPageSize?: number;
}

/**
 * Shared pagination bar for offset-style endpoints (no total), visually consistent with antd table pagination across the site:
 * page number + page-size selector, with the page size remembered locally.
 * The endpoint returns no total, so "X items in total" cannot be shown; a full page assumes a next page exists,
 * page numbers grow as you page forward, paging too far shows an empty page, and going back restores it.
 */
export function OffsetPagination({
  storageKey, offset, loadedCount, onOffsetChange, onPageSizeChange,
  pageSizeOptions = [10, 20, 50], defaultPageSize = 10,
}: OffsetPaginationProps) {
  const [pageSize, setPageSize] = usePageSizePreference(storageKey, pageSizeOptions, defaultPageSize);
  const total = offset + loadedCount + (loadedCount >= pageSize ? pageSize : 0);
  return (
    <Pagination
      className="ant-table-pagination ant-table-pagination-right aw-offset-pagination"
      current={Math.floor(offset / pageSize) + 1}
      pageSize={pageSize}
      total={total}
      showSizeChanger
      onChange={(page, nextSize) => {
        if (nextSize !== pageSize) {
          setPageSize(nextSize);
          onPageSizeChange?.(nextSize);
          onOffsetChange(0);
        } else {
          onOffsetChange((page - 1) * pageSize);
        }
      }}
    />
  );
}
