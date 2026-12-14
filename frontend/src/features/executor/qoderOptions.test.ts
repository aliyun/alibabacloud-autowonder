import { i18n } from '@/shared/i18n';
import { describe, expect, it } from 'vitest';
import {
  chooseQoderModel,
  qoderOptionsForModel,
  qoderProviderForClientKind,
  resolveQoderModelOptions,
} from './qoderOptions';

describe('qoder model catalog helpers', () => {
  it.each([
    ['QODER_CLI', 'qoder'],
    ['QODER_CN_CLI', 'qodercn'],
    ['CLAUDE_CODE', undefined],
    [undefined, undefined],
    // Legacy data with clientKind null is likewise not a Qoder-family client, so no provider may be resolved
    [null, undefined],
  ])('maps %s to its catalog provider', (clientKind, provider) => {
    expect(qoderProviderForClientKind(clientKind)).toBe(provider);
  });

  it('uses dynamic catalog IDs and names instead of static models', () => {
    expect(resolveQoderModelOptions([
      { id: 'qoder-model-id', name: 'Qoder dynamic model' },
      { id: 'second-model-id', name: 'Second dynamic model' },
    ])).toEqual([
      { value: 'qoder-model-id', label: 'Qoder dynamic model' },
      { value: 'second-model-id', label: 'Second dynamic model' },
    ]);
  });

  it('returns every static fallback option for an empty catalog', () => {
    for (const catalog of [[], undefined]) {
      expect(resolveQoderModelOptions(catalog).map(({ value }) => value)).toEqual([
        'auto', 'ultimate', 'performance', 'efficient', 'lite',
        'qmodel_38max', 'qfmodel', 'qmodel_latest', 'qmodel',
        'kmodel_latest', 'kmodel', 'gmodel', 'gfmodel',
        'dmodel', 'dfmodel', 'mmodel',
      ]);
    }
  });

  it('keeps a saved model when it remains in the resolved options', () => {
    const options = resolveQoderModelOptions([{ id: 'qoder-model-id', name: 'Qoder dynamic model' }]);

    expect(chooseQoderModel(options, 'qoder-model-id')).toBe('qoder-model-id');
  });

  it('chooses auto when available and otherwise the first model for stale preferences', () => {
    expect(chooseQoderModel(resolveQoderModelOptions([]), 'removed-model')).toBe('auto');
    expect(chooseQoderModel([
      { value: 'qoder-model-id', label: 'Qoder dynamic model' },
      { value: 'second-model-id', label: 'Second dynamic model' },
    ], 'removed-model')).toBe('qoder-model-id');
    expect(chooseQoderModel([], 'removed-model')).toBe('');
  });
});

it('resolves current-locale fallback options without changing defaults or catalog names', async () => {
  await i18n.changeLanguage('zh-CN');
  expect(resolveQoderModelOptions([])[0]).toEqual({ value: 'auto', label: 'Auto (default)' });
  expect(qoderOptionsForModel('ultimate').reasoningEfforts[2]).toEqual({ value: 'high', label: 'High' });
  await i18n.changeLanguage('en-US');
  expect(resolveQoderModelOptions([])[0]).toEqual({ value: 'auto', label: 'Auto (default)' });
  expect(qoderOptionsForModel('ultimate').defaultReasoningEffort).toBe('high');
  expect(qoderOptionsForModel('__proto__').defaultReasoningEffort).toBe('medium');
  expect(resolveQoderModelOptions([{ id: 'auto', name: 'User model name' }])[0].label).toBe('User model name');
  await i18n.changeLanguage('zh-CN');
});
