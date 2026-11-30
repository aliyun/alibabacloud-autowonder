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

describe('DeliveryWorkbench.css 近期动作条带几何约束', () => {
  it('feed 网格列以 minmax(0,1fr) 收敛，长 token 不撑宽轨道', () => {
    const blocks = blocksOf('.live-activity-feed');
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toContain('grid-template-columns:minmax(0,1fr)');
    expect(blocks[0]).toContain('min-width:0');
  });

  it('条带固定 28px 高并可收缩', () => {
    const blocks = blocksOf('.live-activity-feed-current');
    expect(blocks).toHaveLength(1);
    const stripRule = blocks[0];
    expect(stripRule).toContain('min-width:0');
    expect(stripRule).toContain('min-height:28px');
    expect(stripRule).toContain('line-height:20px');
  });

  it('条带文本单行省略且填满剩余宽度', () => {
    const blocks = blocksOf('.live-activity-feed-current .ant-typography');
    expect(blocks).toHaveLength(1);
    const textRule = blocks[0];
    expect(textRule).toContain('display:block');
    expect(textRule).toContain('flex:1');
    expect(textRule).toContain('min-width:0');
    expect(textRule).toContain('font-weight:600');
    expect(textRule).toContain('white-space:nowrap');
    expect(textRule).toContain('overflow:hidden');
    expect(textRule).toContain('text-overflow:ellipsis');
  });

  it('图标固定 12×12，灰点 6×6，切换时不横移', () => {
    const iconRule = blocksOf('.live-activity-feed-ic')[0];
    expect(iconRule).toContain('width:12px');
    expect(iconRule).toContain('height:12px');
    expect(iconRule).toContain('flex:none');

    const dotRule = blocksOf('.live-activity-feed-dot')[0];
    expect(dotRule).toContain('width:6px');
    expect(dotRule).toContain('height:6px');
  });

  it('终态与健康降级使用现有颜色令牌，且不引用不存在的 --aw-warn-*', () => {
    const idleRule = blocksOf('.live-activity-feed-current.is-idle')[0];
    expect(idleRule).toContain('background:var(--aw-gray-bg)');

    const warnRule = blocksOf('.live-activity-feed-current.is-warn')[0];
    expect(warnRule).toContain('background:var(--aw-warning-bg)');
    expect(warnRule).toContain('color:var(--aw-warning-deep)');
    expect(css).not.toContain('--aw-warn-bg');
    expect(css).not.toContain('--aw-warn-deep');
  });

  it('非 RUNNING 条带文本降为常规字重', () => {
    expect(blocksOf('.live-activity-feed-current.is-idle .ant-typography')[0]).toContain('font-weight:400');
    expect(blocksOf('.live-activity-feed-current.is-warn .ant-typography')[0]).toContain('font-weight:400');
  });
});

describe('DeliveryWorkbench.css 近期动作全文回溯', () => {
  it('条带与列表行可点击并带 2px 主色焦点描边', () => {
    expect(blocksOf('.live-activity-feed-current')[0]).toContain('cursor:pointer');
    const stripFocus = blocksOf('.live-activity-feed-current:focus-visible')[0];
    expect(stripFocus).toContain('outline:2px solid var(--aw-primary)');
    expect(stripFocus).toContain('outline-offset:1px');

    expect(blocksOf('.live-activity-feed-row')[0]).toContain('cursor:pointer');
    const rowFocus = blocksOf('.live-activity-feed-row:focus-visible')[0];
    expect(rowFocus).toContain('outline:2px solid var(--aw-primary)');
    expect(rowFocus).toContain('outline-offset:1px');
  });

  it('收起态列表行文本单行省略并填满剩余宽度', () => {
    const textRule = blocksOf('.live-activity-feed-text.ant-typography')[0];
    expect(textRule).toContain('display:block');
    expect(textRule).toContain('flex:1');
    expect(textRule).toContain('min-width:0');
    expect(textRule).toContain('white-space:nowrap');
    expect(textRule).toContain('overflow:hidden');
    expect(textRule).toContain('text-overflow:ellipsis');
  });

  it('展开态条带改为顶部对齐并允许四周换行', () => {
    const expandedRule = blocksOf('.live-activity-feed-current.is-expanded')[0];
    expect(expandedRule).toContain('align-items:flex-start');
    expect(expandedRule).toContain('padding:4px 8px');
  });

  it('展开态条带与行文本换行、解除省略并允许长 token 断行', () => {
    for (const selector of [
      '.live-activity-feed-current.is-expanded .ant-typography',
      '.live-activity-feed-row.is-expanded .live-activity-feed-text.ant-typography',
    ]) {
      const rule = blocksOf(selector)[0];
      expect(rule).toContain('white-space:normal');
      expect(rule).toContain('overflow:visible');
      expect(rule).toContain('text-overflow:clip');
      expect(rule).toContain('overflow-wrap:anywhere');
    }
    expect(blocksOf('.live-activity-feed-row.is-expanded')[0]).toContain('align-items:flex-start');
  });
});