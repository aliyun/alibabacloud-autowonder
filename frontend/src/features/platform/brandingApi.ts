import { apiClient } from '@/shared/api/client';

export interface PlatformBranding {
  platformName: string;
  logoUrl: string;
  themeKey: string;
  primaryColor: string;
  domain: string | null;
  mcpBaseUrl: string;
  recommendedRuntimeVersion: string;
  deploymentVersion: string;
  communityEdition: boolean;
  canManage: boolean;
}

export interface UpdatePlatformBrandingParams {
  platformName: string;
  themeKey: string;
  primaryColor: string;
  domain?: string | null;
}

export const IM_PROVIDERS = {
  DINGTALK: 'DINGTALK',
  FEISHU: 'FEISHU',
  WECOM: 'WECOM',
} as const;

export type ImProvider = typeof IM_PROVIDERS[keyof typeof IM_PROVIDERS];

export interface PlatformImChannel {
  provider: 'DINGTALK' | 'FEISHU' | 'WECOM' | string;
  selected?: boolean;
  enabled: boolean;
  appKey: string;
  robotCode: string;
  baseUrl?: string | null;
  secretConfigured: boolean;
  ready: boolean;
  /** Persistent-connection state, only meaningful for WeCom. */
  connectionStatus?: string | null;
}

export interface UpdateDingTalkImChannelParams {
  enabled: boolean;
  appKey: string;
  appSecret: string;
  robotCode?: string;
  baseUrl?: string;
}

export interface ImSelection {
  provider: 'DINGTALK' | 'FEISHU' | string;
  generation: number;
  activatedAt: string | null;
}

export type FeishuSubscriptionMode = 'HTTP' | 'LONG_CONNECTION';

export interface GroupChatConfig {
  provider: 'DINGTALK' | 'FEISHU' | string;
  configured: boolean;
  ready: boolean;
  desiredEnabled: boolean;
  selected: boolean;
  appKey: string | null;
  robotCode: string | null;
  baseUrl: string | null;
  subscriptionMode: FeishuSubscriptionMode | string;
  connectionStatus: GroupChatConnectionStatus | string;
  secretConfigured: boolean;
  verificationTokenConfigured: boolean;
  encryptKeyConfigured: boolean;
  version: number | null;
  routeVersion: number;
  selectionGeneration: number;
  status: 'ACTIVE' | 'DRAINING' | 'PAUSED' | 'DISABLED' | 'ERROR' | string;
  drainingCount: number;
  failedCount: number;
  unknownCount: number;
}

/** Persistent-connection state, independent of the platform access status. */
export type GroupChatConnectionStatus =
  | 'CONNECTING'
  | 'CONNECTED'
  | 'FAILED'
  | 'NOT_CONNECTED'
  | 'NOT_APPLICABLE'
  | 'UNKNOWN'
  | string;

/** Workspace-visible summary of the selected shared group-chat bot; never contains secrets. */
export interface GroupChatPublicConfig {
  provider: 'DINGTALK' | 'FEISHU' | string;
  configured: boolean;
  ready: boolean;
  desiredEnabled: boolean;
  appKey: string | null;
  robotCode: string | null;
  selectionGeneration: number;
  status: 'ACTIVE' | 'DRAINING' | 'PAUSED' | 'DISABLED' | 'ERROR' | string;
  drainingCount: number;
  failedCount: number;
  unknownCount: number;
}

export interface UpdateGroupChatConfigParams {
  appKey?: string;
  appId?: string;
  appSecret?: string;
  robotCode?: string;
  verificationToken?: string;
  encryptKey?: string;
  baseUrl?: string;
  subscriptionMode?: FeishuSubscriptionMode;
  clearEncryptKey?: boolean;
  enabled: boolean;
  version?: number | null;
}

export const DEFAULT_BRANDING: PlatformBranding = {
  platformName: 'AutoWonder',
  logoUrl: '/logo.svg',
  themeKey: 'aliyun-orange',
  primaryColor: '#f97316',
  domain: null,
  mcpBaseUrl: '',
  recommendedRuntimeVersion: '0.3.48',
  deploymentVersion: 'x.x.x',
  communityEdition: false,
  canManage: false,
};

export const BRANDING_QUERY_KEY = ['platform-branding', 'public'] as const;
export const BRANDING_ADMIN_QUERY_KEY = ['platform-branding', 'admin'] as const;
export const PLATFORM_IM_CHANNELS_QUERY_KEY = ['platform-im-channels'] as const;
export const IM_SELECTION_QUERY_KEY = ['platform-im-selection'] as const;
export const GROUP_CHAT_PUBLIC_QUERY_KEY = ['im-group-config-public'] as const;
export const groupChatQueryKey = (provider: string) => ['platform-im-group-chat', provider] as const;

export const THEME_PRESETS = [
  { key: 'alicloud-blue', primaryColor: '#0064C8' },
  { key: 'aliyun-orange', primaryColor: '#f97316' },
  { key: 'ocean-blue', primaryColor: '#2563eb' },
  { key: 'jade-green', primaryColor: '#059669' },
  { key: 'indigo', primaryColor: '#4f46e5' },
  { key: 'rose', primaryColor: '#e11d48' },
  { key: 'cyan', primaryColor: '#0891b2' },
  { key: 'amber', primaryColor: '#d97706' },
  { key: 'violet', primaryColor: '#7c3aed' },
  { key: 'graphite', primaryColor: '#374151' },
  { key: 'teal', primaryColor: '#0f766e' },
  { key: 'terracotta', primaryColor: '#ae5741' },
  { key: 'burgundy', primaryColor: '#a45469' },
  { key: 'plum', primaryColor: '#876389' },
  { key: 'slate-blue', primaryColor: '#5a728c' },
  { key: 'pine-green', primaryColor: '#478167' },
  { key: 'olive', primaryColor: '#727a41' },
  { key: 'cocoa', primaryColor: '#876952' },
  { key: 'midnight-blue', primaryColor: '#47709b' },
  { key: 'antique-gold', primaryColor: '#927020' },
] as const;

export async function getPublicBranding(): Promise<PlatformBranding> {
  const resp = await apiClient.get<PlatformBranding>('/api/platform/branding/public');
  return resp.data;
}

export async function getAdminBranding(): Promise<PlatformBranding> {
  const resp = await apiClient.get<PlatformBranding>('/api/platform/branding');
  return resp.data;
}

export async function updateBranding(params: UpdatePlatformBrandingParams): Promise<PlatformBranding> {
  const resp = await apiClient.put<PlatformBranding>('/api/platform/branding', params);
  return resp.data;
}

export async function getPlatformImChannels(): Promise<PlatformImChannel[]> {
  const resp = await apiClient.get<PlatformImChannel[]>('/api/platform/im-channels');
  return resp.data;
}

export async function updateDingTalkImChannel(params: UpdateDingTalkImChannelParams): Promise<PlatformImChannel> {
  const resp = await apiClient.put<PlatformImChannel>('/api/platform/im-channels/dingtalk', params);
  return resp.data;
}

export async function updateFeishuImChannel(params: UpdateDingTalkImChannelParams): Promise<PlatformImChannel> {
  const resp = await apiClient.put<PlatformImChannel>('/api/platform/im-channels/feishu', params);
  return resp.data;
}

export async function updateWecomImChannel(params: UpdateDingTalkImChannelParams): Promise<PlatformImChannel> {
  const resp = await apiClient.put<PlatformImChannel>('/api/platform/im-channels/wecom', params);
  return resp.data;
}

export async function getWecomImChannel(): Promise<PlatformImChannel> {
  const resp = await apiClient.get<PlatformImChannel>('/api/platform/im-channels/wecom');
  return resp.data;
}

export function selectedImProvider(channels: PlatformImChannel[]): string {
  return channels.find((channel) => channel.selected)?.provider
    ?? channels.find((channel) => channel.enabled)?.provider ?? 'DINGTALK';
}

export async function getImSelection(): Promise<ImSelection> {
  const resp = await apiClient.get<ImSelection>('/api/platform/im-channels/selection');
  return resp.data;
}

export async function selectImProvider(provider: string, expectedGeneration: number): Promise<ImSelection> {
  const resp = await apiClient.put<ImSelection>('/api/platform/im-channels/selection', {
    provider,
    expectedGeneration,
  });
  return resp.data;
}

export async function getGroupChatConfig(provider: string): Promise<GroupChatConfig> {
  const resp = await apiClient.get<GroupChatConfig>(`/api/platform/im-channels/${provider}/group-chat`);
  return resp.data;
}

export async function getPublicGroupChatConfig(): Promise<GroupChatPublicConfig> {
  const resp = await apiClient.get<GroupChatPublicConfig>('/api/integrations/channels/group-config');
  return resp.data;
}

export async function updateGroupChatConfig(
  provider: string,
  params: UpdateGroupChatConfigParams,
): Promise<GroupChatConfig> {
  const resp = await apiClient.put<GroupChatConfig>(
    `/api/platform/im-channels/${provider}/group-chat`,
    params,
  );
  return resp.data;
}

export async function uploadBrandingLogo(file: File): Promise<{ logoUrl: string }> {
  const form = new FormData();
  form.append('file', file);
  const resp = await apiClient.post<{ logoUrl: string }>('/api/platform/branding/logo', form, {
    headers: { 'Content-Type': 'multipart/form-data' },
  });
  return resp.data;
}
