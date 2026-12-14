import { Table as AntTable, type TableProps } from 'antd';

/** Prototype .aw-table: headers and cells are left-aligned by default; columns that need centering declare align explicitly on the page. */
export function Table<T extends object>(props: TableProps<T>) {
  return <AntTable<T> {...props} />;
}
