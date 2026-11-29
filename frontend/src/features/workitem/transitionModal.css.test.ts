import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// vitest 会桩掉 CSS 导入且 jsdom 不做布局，备注框与计数的几何只能在磁盘文本上校验。
const here = dirname(fileURLToPath(import.meta.url));
const css = readFileSync(resolve(here, 'transitionModal.css'), 'utf8');
const reasonBlock = css.match(/\.aw-transition-reason\s*\{([^}]*)\}/)?.[1] ?? '';
const focusBlock = css.match(/\.aw-transition-reason:focus-within\s*\{([^}]*)\}/)?.[1] ?? '';
const detailSource = readFileSync(resolve(here, 'WorkitemDetailPage.tsx'), 'utf8');
const followingSource = readFileSync(resolve(here, '../workbench/useFollowingStatusTransition.tsx'), 'utf8');

describe('transitionModal.css 流转备注框计数落位', () => {
  it('下内边距容纳 antd showCount 的 21px 计数行，不再压住外框底边', () => {
    expect(reasonBlock).toContain('padding: 10px 12px 27px');
    expect(reasonBlock).not.toMatch(/padding:\s*10px 12px;/);
  });

  it('外框边框、圆角与背景保持不变', () => {
    expect(reasonBlock).toContain('border: 1px solid var(--aw-border)');
    expect(reasonBlock).toContain('border-radius: 6px');
    expect(reasonBlock).toContain('background: var(--aw-panel)');
  });

  it('聚焦环仍落在承载边框的外框上', () => {
    expect(focusBlock).toContain('border-color: var(--aw-primary)');
    expect(focusBlock).toContain('box-shadow: 0 0 0 2px rgba(0, 100, 200, 0.12)');
  });

  it('内部 textarea 保持无边框，计数与输入区同宽右对齐', () => {
    expect(css).toContain('html .aw-transition-reason .ant-input { padding: 0; font-size: 13px; resize: none; background: transparent; }');
    expect(css).toContain('html .aw-transition-reason .ant-input:focus { box-shadow: none; background: transparent; }');
  });

  it('详情与工作台两处弹窗共用该外框并保留各自行数', () => {
    expect(detailSource).toContain('className="aw-transition-reason"');
    expect(detailSource).toContain('rows={3}');
    expect(followingSource).toContain('className="aw-transition-reason"');
    expect(followingSource).toContain('rows={2}');
    expect(detailSource).toContain('maxLength={TRANSITION_REASON_MAX_LENGTH}');
    expect(followingSource).toContain('maxLength={TRANSITION_REASON_MAX_LENGTH}');
    expect(detailSource).toContain('showCount');
    expect(followingSource).toContain('showCount');
  });
});