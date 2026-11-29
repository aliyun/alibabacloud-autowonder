import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// jsdom 不做布局，状态标记「单行 + 自身截断」的几何只能在磁盘 CSS 文本上校验。
const here = dirname(fileURLToPath(import.meta.url));
const css = readFileSync(resolve(here, 'DeliveryWorkbench.css'), 'utf8');

function blocksOf(selector: string): string[] {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`${escaped}\\s*\\{([^}]*)\\}`, 'g');
  return [...css.matchAll(pattern)].map((match) => match[1]);
}

describe('DeliveryWorkbench.css 左栏执行轨迹状态标记', () => {
  it('状态标记不可收缩，保持单行并在自身内省略号截断', () => {
    const blocks = blocksOf('.delivery-workbench-entry-r1 .ant-tag');
    expect(blocks).toHaveLength(1);
    const tagRule = blocks[0];
    expect(tagRule).toContain('flex:0 0 auto');
    expect(tagRule).not.toContain('flex:0 1 auto');
    expect(tagRule).toContain('white-space:nowrap');
    expect(tagRule).not.toContain('white-space:normal');
    expect(tagRule).not.toContain('overflow-wrap:anywhere');
    expect(tagRule).toContain('overflow:hidden');
    expect(tagRule).toContain('text-overflow:ellipsis');
  });

  it('标记尺寸、内边距、右对齐与最大宽度保持原值', () => {
    const tagRule = blocksOf('.delivery-workbench-entry-r1 .ant-tag')[0];
    expect(tagRule).toContain('max-width:100%');
    expect(tagRule).toContain('min-height:18px');
    expect(tagRule).toContain('margin:0 0 0 auto');
    expect(tagRule).toContain('padding:0 6px');
    expect(tagRule).toContain('font-size:11px');
    expect(tagRule).toContain('line-height:16px');
  });

  it('首列文本与第二行仍单行省略号截断，为标记让位', () => {
    const primaryRule = blocksOf('.delivery-workbench-entry-r1 > :first-child')[0];
    expect(primaryRule).toContain('min-width:0');
    expect(primaryRule).toContain('white-space:nowrap');
    expect(primaryRule).toContain('overflow:hidden');
    expect(primaryRule).toContain('text-overflow:ellipsis');

    const secondRowRule = blocksOf('.delivery-workbench-entry-r2')[0];
    expect(secondRowRule).toContain('white-space:nowrap');
    expect(secondRowRule).toContain('overflow:hidden');
    expect(secondRowRule).toContain('text-overflow:ellipsis');
  });
});