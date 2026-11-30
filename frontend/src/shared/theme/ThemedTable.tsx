import { Table as AntTable, type TableProps } from 'antd';

/** 表头与正文默认居中，长内容列可通过 align 左对齐。 */
export function Table<T extends object>(props: TableProps<T>) {
  return <AntTable<T> {...props} />;
}
