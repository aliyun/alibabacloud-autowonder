import { i18n } from '@/shared/i18n';
import type { ComponentType } from 'react';
import { FeishuBindingPanel } from './feishu/FeishuBindingPanel';
import { DingTalkBindingPanel } from './dingtalk/DingTalkBindingPanel';

export interface ChannelPanelProps {
  /** Platform group-chat bot is enabled with complete credentials, so shared bindings can be created. */
  platformReady?: boolean;
}

export interface ChannelDescriptor {
  key: string;
  label: string;
  enabled: boolean;
  Panel: ComponentType<ChannelPanelProps> | null;
}

// Multi-channel extension seam: adding a channel = one entry here + the matching Panel. Navigation and the page shell stay unchanged.
export const CHANNEL_REGISTRY: ChannelDescriptor[] = [
  {
    key: 'DINGTALK',
    get label() { return i18n.t('integration:dingtalk'); },
    enabled: true,
    Panel: DingTalkBindingPanel,
  },
  {
    key: 'FEISHU',
    get label() { return i18n.t('integration:feishu'); },
    enabled: true,
    Panel: FeishuBindingPanel,
  },
  {
    key: 'SLACK',
    get label() { return i18n.t('integration:slackPending'); },
    enabled: false,
    Panel: null,
  },
];
