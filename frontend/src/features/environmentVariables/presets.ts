export interface QoderPatPreset {
  key: 'qoder' | 'qodercn' | 'deepseek' | 'copilot';
  name: 'QODER_PERSONAL_ACCESS_TOKEN' | 'QODERCN_PERSONAL_ACCESS_TOKEN' | 'DEEPSEEK_API_KEY' | 'COPILOT_GITHUB_TOKEN';
  tokenUrl: string;
  labelKey: 'presetQoderPat' | 'presetQoderCnPat' | 'presetDeepSeekKey' | 'presetCopilotToken';
  hintKey: 'presetQoderPatHint' | 'presetQoderCnPatHint' | 'presetDeepSeekKeyHint' | 'presetCopilotTokenHint';
  descriptionKey: 'patDescription' | 'patDescriptionCn' | 'deepseekKeyDescription' | 'copilotTokenDescription';
}

export const QODER_PAT_PRESETS: readonly QoderPatPreset[] = [
  {
    key: 'qoder',
    name: 'QODER_PERSONAL_ACCESS_TOKEN',
    tokenUrl: 'https://qoder.com/account/integrations',
    labelKey: 'presetQoderPat',
    hintKey: 'presetQoderPatHint',
    descriptionKey: 'patDescription',
  },
  {
    key: 'qodercn',
    name: 'QODERCN_PERSONAL_ACCESS_TOKEN',
    tokenUrl: 'https://qoder.cn/account/integrations',
    labelKey: 'presetQoderCnPat',
    hintKey: 'presetQoderCnPatHint',
    descriptionKey: 'patDescriptionCn',
  },
  {
    key: 'deepseek',
    name: 'DEEPSEEK_API_KEY',
    tokenUrl: 'https://platform.deepseek.com/api_keys',
    labelKey: 'presetDeepSeekKey',
    hintKey: 'presetDeepSeekKeyHint',
    descriptionKey: 'deepseekKeyDescription',
  },
  {
    key: 'copilot',
    name: 'COPILOT_GITHUB_TOKEN',
    tokenUrl: 'https://github.com/settings/personal-access-tokens',
    labelKey: 'presetCopilotToken',
    hintKey: 'presetCopilotTokenHint',
    descriptionKey: 'copilotTokenDescription',
  },
];