import { afterEach, describe, expect, it } from 'vitest';
import { i18n } from './index';
import { getSystemLabel } from './systemLabels';

describe('system label resolver', () => {
  afterEach(async () => { await i18n.changeLanguage('zh-CN'); });

  it('translates only registered system keys', async () => {
    expect(getSystemLabel('statusNode.TASK.doing', 'In Progress')).toBe('In Progress');
    await i18n.changeLanguage('en-US');
    expect(getSystemLabel('statusTemplate.REQ', 'Requirement Default Flow')).toBe('Requirement Default Flow');
    expect(getSystemLabel('statusNode.TASK.doing', 'In Progress')).toBe('In Progress');
    expect(getSystemLabel('statusNode.BUG.closed', 'Closed')).toBe('Closed');
    expect(getSystemLabel('statusTransition.forward', 'Advance')).toBe('Advance');
    expect(getSystemLabel('envPreset.qoder', 'Custom description')).toContain('Qoder API key');
  });

  it('falls back to the original value for missing and unknown keys', async () => {
    await i18n.changeLanguage('en-US');
    expect(getSystemLabel(undefined, 'User-created')).toBe('User-created');
    expect(getSystemLabel(null, 'User-created')).toBe('User-created');
    expect(getSystemLabel('', 'User-created')).toBe('User-created');
    expect(getSystemLabel('statusNode.REQ.unknown', 'User-created')).toBe('User-created');
    expect(getSystemLabel('user.custom', 'Custom')).toBe('Custom');
  });
});
