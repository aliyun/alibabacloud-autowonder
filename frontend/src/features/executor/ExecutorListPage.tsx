import { ModelUpgradePolicyEditor } from './ModelUpgradePolicyEditor';
import { i18n } from '@/shared/i18n';
import { formatDateTime } from '@/shared/i18n/format';
import { useLocalizedValidation } from '@/shared/i18n/useLocalizedValidation';
import { useTranslation } from 'react-i18next';
import { PageHead } from '@/shared/ui/PageHead';
import { NoticeTip } from '@/shared/ui/NoticeTip';
import { Toolbar } from '@/shared/ui/Toolbar';
import { RobotHeadIcon } from '@/shared/ui/RobotHeadIcon';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Tag, Button, Space, Modal, Form, Input, InputNumber, Select, message, Popconfirm, Alert, Typography, Dropdown, Tooltip, Segmented, Collapse, Drawer, Descriptions, type MenuProps } from 'antd';
import { Table } from '@/shared/theme/ThemedTable';
import { AwStrokeIcon } from '@/shared/ui/AwStrokeIcon';
import { CheckCircleFilled, CloseCircleFilled, InfoCircleFilled, EyeInvisibleOutlined, CodeSandboxOutlined, BugOutlined } from '@ant-design/icons';
import { useQuery, useMutation, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import {
  listExecutors, createExecutor, deleteExecutor, getExecutorToken, getExecutorModelCatalog, restartExecutor,
  getExecutorLaunchConfig, updateExecutorLaunchConfig, buildExecutorLaunchCommand, previewExecutorLaunchCommand,
  saveExecutorLaunchCommand, applyExecutorLaunchCommand, type ExecutorRestartMode,
  updateExecutor, updateAllExecutors, getRuntimeAutoUpdate,
} from './api';
import { listAgents, getAgent } from '@/features/agent/api';
import type { Agent } from '@/features/agent/api';
import { PlatformAgentStatusNotice } from '@/features/agent/PlatformAgentStatusNotice';
import { SquadSelect, SquadViewSwitch, useSquadOptions } from '@/features/squad/SquadFilterBar';
import { SquadTags } from '@/features/squad/SquadTags';
import { groupBySquad, type SquadGroup } from '@/features/squad/squadGrouping';
import { Link, useSearchParams } from 'react-router-dom';
import { formatAgentSquadLabel } from './agentSquadLabel';
import { buildExecutorAgentGroups, summarizeExecutorStatus, type ExecutorAgentGroup } from './executorAgentGroups';
import type { ExecutorVO, IssuedExecutorVO, ExecutorLaunchConfig, ExecutorUpdateVO, ExecutorUpdateAllResultVO, ExecutorUpdateSkipVO } from './api';
import type { DebugShell, StartupOs } from './api';
import { ApiError } from '@/shared/types/common';
import type { ColumnsType } from 'antd/es/table';
import {
  chooseQoderModel,
  qoderOptionsForModel,
  qoderProviderForClientKind,
  resolveQoderModelOptions,
  resolveQoderLaunchOptions,
} from './qoderOptions';
import { useAccessCommand } from '@/shared/auth/useAccessCommand';
import { useAuthStore } from '@/shared/auth/store';
import { copyTextToClipboard } from '@/shared/lib/clipboard';
import { readViewPreference, writeViewPreference } from '@/shared/lib/viewPreference';
import { detectStartupOs } from './startupOs';
import { parseExecutorAgentParam } from './executorAgentParam';
import './ExecutorListPage.css';

const CLIENT_KINDS: { value: string; label: string; color: string; icon: ReactNode }[] = [
  { value: 'QODER_CN_CLI', label: 'Qoder CLI CN', color: 'var(--aw-accent-text)', icon: <AwStrokeIcon name="code" size={18} /> },
  { value: 'QODER_CLI', label: 'Qoder CLI', color: 'var(--aw-accent-text)', icon: <AwStrokeIcon name="code" size={18} /> },
  { value: 'CLAUDE_CODE', label: 'Claude Code', color: '#d4380d', icon: <RobotHeadIcon aria-hidden="true" /> },
  { value: 'CODEX_CLI', label: 'Codex CLI', color: '#13a8a8', icon: <CodeSandboxOutlined aria-hidden="true" /> },
  { value: 'CURSOR_CLI', label: 'Cursor CLI', color: 'var(--aw-text)', icon: <CodeSandboxOutlined aria-hidden="true" /> },
];

const clientKindMap = Object.fromEntries(CLIENT_KINDS.map((k) => [k.value, k]));

export function isQoderClientKind(kind?: string | null): boolean {
  return kind === 'QODER_CLI' || kind === 'QODER_CN_CLI';
}

// Executors created in version 0.8 and earlier may have a NULL/blank client_kind (legacy data); these executors need their type filled in first
export function isClientKindMissing(kind?: string | null): boolean {
  return !kind || !kind.trim();
}

// Creating executors only offers Qoder-family clients; other types still display normally in the list
export const CREATABLE_CLIENT_KINDS = CLIENT_KINDS.filter((k) => isQoderClientKind(k.value));

const EXECUTORS_VIEW_STORAGE_KEY = 'autowonder.executors.view';
const EXECUTORS_VIEW_OPTIONS = ['agent', 'squad'] as const;

const statusBadge: Record<string, { status: 'success' | 'processing' | 'default'; key: keyof typeof import('@/shared/i18n/locales/zh-CN/executor.json') }> = {
  ONLINE: { status: 'success', key: 'online' },
  BUSY: { status: 'processing', key: 'busy' },
  OFFLINE: { status: 'default', key: 'offline' },
};

// Upgrade task statuses, one-to-one with ExecutorUpdateVO.status; colors reuse antd's preset status colors.
const updateStatusLabels: Record<string, { key: keyof typeof import('@/shared/i18n/locales/zh-CN/executor.json'); color: string }> = {
  PENDING: { key: 'updatePending', color: 'default' },
  DRAINING: { key: 'updateDraining', color: 'processing' },
  UPDATING: { key: 'updateRunning', color: 'processing' },
  SUCCESS: { key: 'updateSucceeded', color: 'success' },
  FAILED: { key: 'updateFailed', color: 'error' },
};

const IN_PROGRESS_UPDATE_STATUSES = ['PENDING', 'DRAINING', 'UPDATING'];

export function isUpdateInProgress(update?: ExecutorUpdateVO | null): boolean {
  return Boolean(update && IN_PROGRESS_UPDATE_STATUSES.includes(update.status));
}

export function updateStatusLabel(status?: string | null): string {
  return status && Object.prototype.hasOwnProperty.call(updateStatusLabels, status) ? i18n.t(`executor:${updateStatusLabels[status].key}`) : status || '';
}

export function updateStatusColor(status?: string | null): string {
  return status && Object.prototype.hasOwnProperty.call(updateStatusLabels, status) ? updateStatusLabels[status].color : 'default';
}

/**
 * The disable reason for one-click update; null means it can be upgraded. Just graying out the button without saying why leaves the operator
 * unable to tell what to do, so every rejection path gives an actionable sentence. The three branches and their order all mirror the server's
 * ExecutorUpdateService.updateOne validation; the frontend does not invent a separate set of rules.
 */
export function upgradeBlockReason(executor: ExecutorVO): string | null {
  // upgradeAvailable being false has two causes: the version is not below the target, or the version cannot be compared (never reported, or
  // a non-stable version like 0.2.155-beta.1 or dev). Only the former means "no upgrade needed" — the server's updateOne also rejects only when
  // comparison succeeds and >= 0, so here we trust the server-computed versionComparable instead of guessing from whether version exists.
  if (!executor.upgradeAvailable && executor.versionComparable) {
    return i18n.t('executor:upToDate', { version: executor.targetVersion ?? executor.version });
  }
  // When offline, protocolFeatures (TTL 90s) has long expired, so upgradeSupported only means "unknown", not "unsupported".
  // The server also validates capability only when online: offline tasks are persisted first and dispatched when the client reconnects.
  if (executor.status === 'ONLINE' && !executor.upgradeSupported) {
    return i18n.t('executor:remoteUpgradeUnsupported');
  }
  if (isUpdateInProgress(executor.update)) return i18n.t('executor:updateInProgress');
  return null;
}

/**
 * A one-sentence summary of the bulk upgrade result. Reporting only "N succeeded" would make the operator miss the skipped machines, so the skipped count
 * must appear in the summary; the specific reasons are expanded one by one in the result modal.
 */
export function describeUpdateAllResult(result: ExecutorUpdateAllResultVO): string {
  const parts = [i18n.t('executor:bulkTarget', { version: result.targetVersion }), i18n.t('executor:scheduled', { count: result.scheduled })];
  if (result.alreadyUpToDate > 0) parts.push(i18n.t('executor:upToDateCount', { count: result.alreadyUpToDate }));
  if (result.skipped.length > 0) parts.push(i18n.t('executor:skippedCount', { count: result.skipped.length }));
  return parts.join(i18n.t('executor:resultSeparator'));
}

function restartMessage(restart: NonNullable<ExecutorVO['restart']>): string {
  if (restart.messageOrigin !== 'SYSTEM') return restart.message;
  switch (restart.status) {
    case 'REQUESTED': return i18n.t('executor:restartSystemRequested');
    case 'FAILED': return i18n.t('executor:restartSystemSendFailed');
    case 'TIMED_OUT': return restart.restartMode ? i18n.t('executor:restartPolicyTimedOut') : i18n.t('executor:restartSystemTimedOut');
    case 'COMPLETED': return i18n.t('executor:restartSystemCompleted');
    default: return restart.message;
  }
}

function updateSkipReason(skip: ExecutorUpdateSkipVO): string {
  switch (skip.reasonCode) {
    case 'ACTIVE_TASK': return i18n.t('executor:skipActiveTask');
    case 'UNSUPPORTED_CLIENT': return i18n.t('executor:skipUnsupportedClient');
    default: return skip.reason;
  }
}

// Having only system options in the arrow dropdown could be mistaken for a normal command; a group title makes clear these are debug-mode commands
const debugShellItems = (): MenuProps['items'] => [
  {
    type: 'group',
    label: i18n.t('executor:copyDebug'),
    children: [
      { key: 'bash', label: i18n.t('executor:debugBash') },
      { key: 'powershell', label: i18n.t('executor:debugPowershell') },
    ],
  },
];

const SHELL_LABEL: Record<DebugShell, string> = {
  bash: 'bash',
  powershell: 'PowerShell',
};

// Startup config and command generation are entirely the server's responsibility; the page only translates the server's error codes into readable text
const LAUNCH_ERROR_MESSAGES: Record<string, keyof typeof import('@/shared/i18n/locales/zh-CN/executor.json')> = {
  '17001': 'executorMissing',
  '17005': 'configChanged',
  '17006': 'modelUnavailable',
  '17007': 'configIncomplete',
  '17008': 'temporaryOverrideUnsupported',
  '17011': 'clientKindMissingError',
};

// System-level failures like network interruptions are wrapped by the interceptor into this code; the message is English technical text with no readable information for the operator
const SYSTEM_ERROR_CODE = '10000';

export function launchErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof ApiError) {
    const mapped = Object.prototype.hasOwnProperty.call(LAUNCH_ERROR_MESSAGES, error.code) ? LAUNCH_ERROR_MESSAGES[error.code] : undefined;
    if (mapped) return i18n.t(`executor:${mapped}`);
    if (error.code === SYSTEM_ERROR_CODE) return fallback;
    return error.message || fallback;
  }
  return fallback;
}

// An executor that has never been configured has all four fields null; the page then shows "Not configured" and disables command generation, never falling back to defaults
export function isLaunchConfigured(config: ExecutorLaunchConfig | null): boolean {
  if (!config) return false;
  return Boolean(config.model || config.reasoningEffort || config.contextWindow || config.memoryMode);
}

function CopyCommandActions({ onCopy, disabled, split }: { onCopy: (shell?: DebugShell) => void; disabled?: boolean; split?: boolean }) {
  const { t } = useTranslation('executor');
  const debugEntry = (
    <Tooltip title={t('debugWarning')}>
      <span style={{ display: 'inline-flex' }}>
      <Dropdown
        disabled={disabled}
        trigger={['click']}
        menu={{ items: debugShellItems(), onClick: ({ key }) => onCopy(key as DebugShell) }}
      >
        {split
          ? <Button disabled={disabled} aria-label={t('copyMoreWays')} icon={<AwStrokeIcon name="chev-d" />} />
          : <Button disabled={disabled} icon={<BugOutlined aria-hidden="true" />}>{t('copyDebug')} <AwStrokeIcon name="chev-d" /></Button>}
      </Dropdown>
      </span>
    </Tooltip>
  );
  // The startup command footer uses a split button: the main button copies the normal command in one click, debug commands are tucked into the arrow, and the footer keeps a single primary action.
  if (split) {
    return (
      <span className="executor-copy-split">
        <Button disabled={disabled} icon={<AwStrokeIcon name="copy" />} onClick={() => onCopy()}>{t('copyStartup')}</Button>
        {debugEntry}
      </span>
    );
  }
  return (
    <Space>
      <Button type="primary" disabled={disabled} onClick={() => onCopy()}>{t('copyStartup')}</Button>
      {debugEntry}
    </Space>
  );
}

function OsSegmented({ value, onChange }: { value: StartupOs; onChange: (os: StartupOs) => void }) {
  const { t } = useTranslation('executor');
  return (
    <Segmented
      aria-label={t('startup')}
      size="small"
      value={value}
      onChange={(os) => onChange(os as StartupOs)}
      options={[
        { value: 'posix', label: t('posix') },
        { value: 'windows', label: t('windows') },
      ]}
      style={{ display: 'flex', width: 'fit-content', margin: '8px 0' }}
      className="executor-os-segmented"
    />
  );
}

function CommandPreview({ text }: { text: string }) {
  const { t } = useTranslation('executor');
  return (
    <div role="region" aria-label={t('commandPreview')} className="executor-cmd-box">
      {text}
    </div>
  );
}

function ClientKindSelect({ value, onChange }: { value?: string; onChange?: (v: string) => void }) {
  const { t } = useTranslation('executor');
  return (
    <div role="group" aria-label={t('clientChoice')} style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
      {CREATABLE_CLIENT_KINDS.map(({ value: v, label, color, icon }) => {
        const selected = value === v;
        return (
          <button
            type="button"
            aria-pressed={selected}
            key={v}
            onClick={() => onChange?.(v)}
            style={{
              color: 'inherit', font: 'inherit', fontSize: 12, textAlign: 'left',
              flex: '1 1 150px',
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              padding: '10px 12px',
              border: `1px solid ${selected ? 'var(--aw-primary)' : 'var(--aw-border)'}`,
              borderRadius: 6,
              cursor: 'pointer',
              background: selected ? 'var(--aw-primary-weak)' : 'var(--aw-panel)',
              position: 'relative',
            }}
          >
            <span style={{ fontSize: 18, color, display: 'inline-flex' }}>{icon}</span>
            <span>{label}</span>
            {selected && (
              <CheckCircleFilled aria-hidden="true"
                style={{ position: 'absolute', top: 6, right: 8, color: 'var(--aw-accent-text)', fontSize: 14 }}
              />
            )}
          </button>
        );
      })}
    </div>
  );
}

function ExecutorGroupHeader({ group }: { group: ExecutorAgentGroup }) {
  const { t } = useTranslation('executor');
  const { online, busy, offline } = group.statusSummary;
  return (
    <div className="aw-executor-group-head">
      <span className="aw-executor-group-name">{group.label}</span>
      <span className="aw-executor-group-count">{t('executorCount', { count: group.executors.length })}</span>
      <span className="aw-executor-group-badges">
        {online > 0 && <span className="executor-status-badge executor-status-badge--green">{t('onlineCount', { count: online })}</span>}
        {busy > 0 && <span className="executor-status-badge executor-status-badge--amber">{t('busyCount', { count: busy })}</span>}
        {offline > 0 && <span className="executor-status-badge">{t('offlineCount', { count: offline })}</span>}
      </span>
    </div>
  );
}

function ExecutorSquadGroupHeader({ group }: { group: SquadGroup<ExecutorVO> }) {
  const { t } = useTranslation('executor');
  const summary = summarizeExecutorStatus(group.items);
  return (
    <div className="aw-executor-group-head">
      <span className="aw-executor-group-name">
        {group.squadId == null ? (
          group.label
        ) : (
          <Link
            to={`/squads?squadId=${group.squadId}`}
            aria-label={t('viewSquadNamed', { name: group.label })}
            onClick={(event) => event.stopPropagation()}
            onKeyDown={(event) => event.stopPropagation()}
          >
            {group.label}
          </Link>
        )}
      </span>
      <span className="aw-executor-group-count">{t('executorCount', { count: group.items.length })}</span>
      <span className="aw-executor-group-badges">
        {summary.online > 0 && <span className="executor-status-badge executor-status-badge--green">{t('onlineCount', { count: summary.online })}</span>}
        {summary.busy > 0 && <span className="executor-status-badge executor-status-badge--amber">{t('busyCount', { count: summary.busy })}</span>}
        {summary.offline > 0 && <span className="executor-status-badge">{t('offlineCount', { count: summary.offline })}</span>}
      </span>
    </div>
  );
}

interface CreateExecutorFormValues {
  agentId: number;
  name: string;
  clientKind: string;
  memoryMode: string;
  maxConcurrentDispatches: number;
  model?: string;
  reasoningEffort?: string;
  contextWindow?: string;
}

interface StartupFormValues {
  // Only shown for legacy executors missing a type: the selected client type is saved together with the startup config
  clientKind?: string;
  memoryMode: string;
  maxConcurrentDispatches: number;
  model?: string;
  reasoningEffort?: string;
  contextWindow?: string;
}

export function ExecutorListPage() {
  const { t } = useTranslation('executor');
  const { t: squadT } = useTranslation('squad');
  const queryClient = useQueryClient();
  const runAccessCommand = useAccessCommand();
  // The startup command and token both belong to the credentials surface: the page requests with admin permission to avoid read-write members triggering an inevitable 403.
  const isAdmin = useAuthStore(state => state.accessLevel) === 'ADMIN';
  const [searchParams, setSearchParams] = useSearchParams();
  // Direct navigation to "Executor" on the details page: parse the URL before sending the request; an invalid parameter never sends an invalid-ID request.
  const agentParam = parseExecutorAgentParam(searchParams);
  const entryAgentId = agentParam.entryView ? agentParam.agentId : undefined;
  const [selectedAgentId, setSelectedAgentId] = useState<number | undefined>(agentParam.agentId);
  // Groups are all expanded by default; once the user manually collapses them they no longer auto-expand, and newly appearing groups stay collapsed too.
  const [expandedAgentKeys, setExpandedAgentKeys] = useState<string[]>([]);
  const hasDefaultExpandedAgents = useRef(false);
  const [squadFilter, setSquadFilter] = useState<number[]>([]);
  // view=agent only affects this direct-navigation view; it does not override the user's saved grouping preference.
  const [squadGrouped, setSquadGrouped] = useState(
    () => (agentParam.entryView && agentParam.agentId != null
      ? false
      : readViewPreference(EXECUTORS_VIEW_STORAGE_KEY, EXECUTORS_VIEW_OPTIONS, 'squad') === 'squad'),
  );
  const [expandedSquadKeys, setExpandedSquadKeys] = useState<string[]>([]);
  const hasDefaultExpandedSquads = useRef(false);
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [tokenResult, setTokenResult] = useState<IssuedExecutorVO | null>(null);
  const [form] = Form.useForm();
  const [startupForm] = Form.useForm();
  const startupFormValues = Form.useWatch([], startupForm) as Partial<StartupFormValues> | undefined;
  const [startupTarget, setStartupTarget] = useState<ExecutorVO | null>(null);
  useLocalizedValidation(form, createModalOpen);
  useLocalizedValidation(startupForm, Boolean(startupTarget));
  const [revealedTokens, setRevealedTokens] = useState<Record<number, string>>({});
  const [loadingTokenId, setLoadingTokenId] = useState<number | null>(null);
  const [deleteConfirmId, setDeleteConfirmId] = useState<number | null>(null);
  const [startupOs, setStartupOs] = useState<StartupOs>(detectStartupOs());
  // The startup config read back from the server, also carrying the optimistic-lock version that must be sent back on the next save; null when the read fails
  const [startupConfig, setStartupConfig] = useState<ExecutorLaunchConfig | null>(null);
  const [startupConfigFailure, setStartupConfigError] = useState<unknown>(null);
  const startupConfigError = startupConfigFailure === null ? null : launchErrorMessage(startupConfigFailure, t('configReadFailed'));
  const [startupSaving, setStartupSaving] = useState(false);
  const [commandDraft, setCommandDraft] = useState<string | null>(null);
  const [commandSaving, setCommandSaving] = useState(false);
  const [restartPolicyOpen, setRestartPolicyOpen] = useState(false);
  const [commandRequest, setCommandRequest] = useState<ExecutorVO['restart']>(null);
  // The model in the Qoder config returned by the server has been cleared (no longer offered); prompt the user to select again
  const [startupModelInvalid, setStartupModelInvalid] = useState(false);
  // The confirm-modal toggle for one-click update-all, and the result that shows skip reasons one by one after dispatch completes.
  const [updateAllOpen, setUpdateAllOpen] = useState(false);
  const [updateAllResult, setUpdateAllResult] = useState<ExecutorUpdateAllResultVO | null>(null);
  const clientKind = Form.useWatch('clientKind', form);
  const qoderModel = Form.useWatch('model', form) ?? 'auto';
  const startupQoderModel = Form.useWatch('model', startupForm) ?? 'auto';
  // For legacy executors missing a type, the model parameters are driven by the type selected in the form; normal executors still use the type from the list record
  const startupKindMissing = isClientKindMissing(startupTarget?.clientKind);
  const startupFormClientKind = Form.useWatch('clientKind', startupForm);
  const startupQoderProvider = qoderProviderForClientKind(
    startupKindMissing ? startupFormClientKind : startupTarget?.clientKind,
  );
  const createQoderProvider = createModalOpen ? qoderProviderForClientKind(clientKind) : undefined;

  const qoderCatalogQuery = useQuery({
    queryKey: ['executor-model-catalog', 'qoder'],
    queryFn: () => getExecutorModelCatalog('qoder'),
    enabled: createQoderProvider === 'qoder' || startupQoderProvider === 'qoder',
    retry: false,
  });
  const qoderCnCatalogQuery = useQuery({
    queryKey: ['executor-model-catalog', 'qodercn'],
    queryFn: () => getExecutorModelCatalog('qodercn'),
    enabled: createQoderProvider === 'qodercn' || startupQoderProvider === 'qodercn',
    retry: false,
  });
  const qoderCatalogModels = qoderCatalogQuery.isError ? undefined : qoderCatalogQuery.data?.models;
  const qoderCnCatalogModels = qoderCnCatalogQuery.isError ? undefined : qoderCnCatalogQuery.data?.models;
  const createQoderModelOptions = useMemo(() => resolveQoderModelOptions(
    createQoderProvider === 'qoder'
      ? qoderCatalogModels
      : createQoderProvider === 'qodercn'
        ? qoderCnCatalogModels
        : undefined,
  ), [createQoderProvider, qoderCatalogModels, qoderCnCatalogModels, t]);
  const startupQoderModelOptions = useMemo(() => resolveQoderModelOptions(
    startupQoderProvider === 'qoder'
      ? qoderCatalogModels
      : startupQoderProvider === 'qodercn'
        ? qoderCnCatalogModels
        : undefined,
  ), [startupQoderProvider, qoderCatalogModels, qoderCnCatalogModels, t]);

  // The create modal's model dropdown depends on the server catalog; when the catalog changes, fill in the defaults to keep the four submitted startup parameters complete.
  useEffect(() => {
    if (!createQoderProvider) return;
    const model = chooseQoderModel(createQoderModelOptions, form.getFieldValue('model'));
    if (!model || model === form.getFieldValue('model')) return;
    form.setFieldsValue(resolveQoderLaunchOptions(model, form.getFieldsValue()));
  }, [createQoderModelOptions, createQoderProvider, form]);

  // After a legacy executor missing a type selects a client type, fill in the four model defaults according to the selected provider,
  // keeping the startup parameters submitted by the recovery save complete; normal executors do not take this path (their values come from the server read-back).
  useEffect(() => {
    if (!startupTarget || !startupKindMissing) return;
    if (!startupQoderProvider) return;
    const model = chooseQoderModel(startupQoderModelOptions, startupForm.getFieldValue('model'));
    if (!model || model === startupForm.getFieldValue('model')) return;
    startupForm.setFieldsValue(resolveQoderLaunchOptions(model, startupForm.getFieldsValue()));
  }, [startupKindMissing, startupQoderModelOptions, startupQoderProvider, startupForm, startupTarget]);

  const agentsQuery = useQuery({
    queryKey: ['agents', 1, 100],
    queryFn: () => listAgents({ page: 1, size: 100 }),
  });
  const agents = agentsQuery.data ?? [];
  // The direct-navigation target may not be among the first 100 agents: look it up once by ID to ensure the filter box and group title show the correct name.
  const directAgentQuery = useQuery({
    queryKey: ['agent', agentParam.agentId, 'executor-direct'],
    queryFn: () => getAgent(agentParam.agentId as number),
    enabled: agentParam.agentId != null
      && !agentsQuery.isLoading
      && !agents.some((agent) => agent.id === agentParam.agentId),
    retry: false,
  });
  const directAgent = directAgentQuery.data;
  // Back/forward or refresh restores the target from the URL; when manually switching the filter, the URL and state update together, so this never overwrites back and forth.
  useEffect(() => {
    setSelectedAgentId((current) => (current === agentParam.agentId ? current : agentParam.agentId));
  }, [agentParam.agentId]);
  const expandedEntryRef = useRef<number | null>(null);
  useEffect(() => {
    if (entryAgentId == null || expandedEntryRef.current === entryAgentId) return;
    expandedEntryRef.current = entryAgentId;
    // Auto-expand only on first entry into the direct-navigation view; subsequent polling or manual collapse never re-trigger the effect.
    setExpandedAgentKeys([`agent-${entryAgentId}`]);
    setSquadFilter([]);
    setSquadGrouped(false);
  }, [entryAgentId]);

  const { options: squadOptions, nameById: squadNameById, isLoading: squadsLoading } = useSquadOptions();
  // The owner label takes squadNames directly from the Agent list: same source as the members in the squad details, but no longer sends a separate details request per squad.
  const agentSquadNamesById = useMemo(() => {
    const namesByAgentId = new Map<number, string[]>();
    for (const agent of agents) {
      const squadNames = agent.squadNames;
      if (squadNames?.length) {
        namesByAgentId.set(agent.id, squadNames);
      }
    }
    return namesByAgentId;
  }, [agents]);
  const agentOptionLabel = (agent: Agent) => formatAgentSquadLabel(agent.name, agentSquadNamesById.get(agent.id));

  const [detailId, setDetailId] = useState<number | null>(null);
  const restartMut = useMutation({
    mutationFn: ({ id, update }: { id: number; update: boolean }) => restartExecutor(id, update),
    onSuccess: (result) => { if (result?.status === 'FAILED') message.error(restartMessage(result)); else message.success(i18n.t('executor:restartRequested')); queryClient.invalidateQueries({ queryKey: ['executors'] }); },
    onError: (error) => message.error(launchErrorMessage(error, i18n.t('executor:restartRequestFailed'))),
  });
  // The automatic upgrade switch is readable by all logged-in users. The switch itself is a deployment config in the server's application.yml (enabled by default);
  // the panel only shows the current status, with no write entry.
  const autoUpdateQuery = useQuery({
    queryKey: ['platform-runtime-auto-update'],
    queryFn: getRuntimeAutoUpdate,
  });
  const updateMut = useMutation({
    mutationFn: (id: number) => updateExecutor(id),
    onSuccess: (result) => {
      message.success(i18n.t('executor:updateIssued', { version: result.targetVersion }));
      queryClient.invalidateQueries({ queryKey: ['executors'] });
    },
    onError: (error) => message.error(launchErrorMessage(error, i18n.t('executor:updateRequestFailed'))),
  });
  const updateAllMut = useMutation({
    mutationFn: () => updateAllExecutors(squadFilter),
    onSuccess: (result) => {
      setUpdateAllOpen(false);
      setUpdateAllResult(result);
      queryClient.invalidateQueries({ queryKey: ['executors'] });
    },
    onError: (error) => message.error(launchErrorMessage(error, i18n.t('executor:bulkRequestFailed'))),
  });
  const {
    data: executors = [],
    isLoading,
    isError: isExecutorsError,
    refetch: refetchExecutors,
    isPlaceholderData,
  } = useQuery({
    queryKey: ['executors', selectedAgentId, squadFilter],
    queryFn: () => listExecutors(selectedAgentId, squadFilter),
    // Keep the previous list when switching filters, to avoid flashing back to an empty table before waiting for new data on every filter change.
    placeholderData: keepPreviousData,
    refetchInterval: detailId !== null || (startupTarget !== null && commandRequest) ? 3000 : 10000,
  });

  // When an agent is specified, the previous target's cache must not be shown as the current target; treat it as an empty list while loading.
  const staleForTarget = isPlaceholderData && selectedAgentId !== undefined;

  const visibleExecutors = useMemo(() => {
    if (staleForTarget) {
      return [];
    }
    if (squadFilter.length === 0) {
      return executors;
    }
    // GET /api/executors already filtered these server-side; the per-agent endpoint did not.
    return executors.filter((executor) => (executor.squadIds ?? [])
      .some((squadId) => squadFilter.includes(squadId)));
  }, [executors, squadFilter, staleForTarget]);

  // The confirm modal must make clear how many machines this will affect. Here we reuse upgradeBlockReason rather than only checking upgradeAvailable:
  // the server's updateAll skips three categories — "already at target version", "a task is already in progress", "online but unsupported" — and also accepts executors
  // whose version cannot be parsed; only the same set of rules keeps the modal's count consistent with the per-row buttons' grayed-out state.
  const upgradableExecutors = useMemo(
    () => visibleExecutors.filter((executor) => upgradeBlockReason(executor) === null),
    [visibleExecutors],
  );

  const agentNameById = useMemo(() => {
    const names = new Map(agents.map((agent) => [agent.id, agent.name]));
    if (directAgent) names.set(directAgent.id, directAgent.name);
    return names;
  }, [agents, directAgent]);

  // The direct-navigation target may not be among the first 100 agents; add it to the filter dropdown so the filter can show the current target.
  const agentOptions = useMemo(() => {
    const options = agents.map((agent) => ({ value: agent.id, label: agent.name }));
    if (agentParam.agentId != null && !agents.some((agent) => agent.id === agentParam.agentId)) {
      options.push({ value: agentParam.agentId, label: directAgent?.name ?? t('agentIdFallback', { id: agentParam.agentId }) });
    }
    return options;
  }, [agents, directAgent, agentParam.agentId, t]);

  const executorGroups = useMemo(() => buildExecutorAgentGroups(
    visibleExecutors,
    (agentId, agentName) => {
      const name = agentName ?? agentNameById.get(agentId);
      if (!name) return null;
      return formatAgentSquadLabel(name, agentSquadNamesById.get(agentId));
    },
  ), [agentNameById, agentSquadNamesById, visibleExecutors, t]);

  const squadGroups = useMemo(
    () => groupBySquad(visibleExecutors, (executor) => executor.squadIds, squadNameById),
    [visibleExecutors, squadNameById, squadT],
  );

  useEffect(() => {
    if (!hasDefaultExpandedAgents.current && executorGroups.length > 0) {
      // The direct-navigation link expands the target group before the groups are ready; the first screen may still be "Unknown Agent", so the default expansion must union rather than overwrite.
      setExpandedAgentKeys((current) => Array.from(new Set([...current, ...executorGroups.map((group) => group.key)])));
      hasDefaultExpandedAgents.current = true;
    }
  }, [executorGroups]);

  useEffect(() => {
    if (!hasDefaultExpandedSquads.current && squadGroups.length > 0) {
      setExpandedSquadKeys(squadGroups.map((group) => group.key));
      hasDefaultExpandedSquads.current = true;
    }
  }, [squadGroups]);

  const handleAgentCollapseChange = (keys: string | string[]) => {
    // In non-accordion mode antd always passes an array; use flat to normalize both signatures and avoid leaving an unreachable branch.
    setExpandedAgentKeys([keys].flat());
  };

  const handleSquadCollapseChange = (keys: string | string[]) => {
    setExpandedSquadKeys([keys].flat());
  };

  /** Sync the URL when manually switching/clearing the agent filter, so an old direct-navigation parameter does not take effect again on refresh or back. */
  const handleAgentFilterChange = (value?: number) => {
    setSelectedAgentId(value);
    const next = new URLSearchParams(searchParams);
    if (value != null) {
      next.set('agentId', String(value));
    } else {
      next.delete('agentId');
    }
    next.delete('view');
    setSearchParams(next);
  };

  const clearAgentParam = () => {
    const next = new URLSearchParams(searchParams);
    next.delete('agentId');
    next.delete('view');
    setSelectedAgentId(undefined);
    setSearchParams(next);
  };

  const executorEmptyText = selectedAgentId != null ? t('noExecutorsForAgent') : t('noExecutors');

  const startupConfigured = isLaunchConfigured(startupConfig);
  const startupDraftValues = startupFormValues && startupConfig && !startupKindMissing ? {
    memoryMode: startupFormValues.memoryMode,
    maxConcurrentDispatches: startupFormValues.maxConcurrentDispatches,
    ...(startupQoderProvider ? {
      model: startupFormValues.model,
      reasoningEffort: startupFormValues.reasoningEffort,
      contextWindow: startupFormValues.contextWindow,
    } : {}),
  } : null;
  const startupSavedValues = { ...startupConfig, maxConcurrentDispatches: startupConfig?.maxConcurrentDispatches ?? 5 };
  const startupPreviewConfig = startupDraftValues && Object.entries(startupDraftValues)
    .some(([key, value]) => value !== startupSavedValues[key as keyof typeof startupSavedValues])
    ? { ...startupDraftValues, version: startupConfig!.version } : null;
  const startupPreviewValid = !startupPreviewConfig || Boolean(startupPreviewConfig.memoryMode
    && Number.isInteger(startupPreviewConfig.maxConcurrentDispatches)
    && startupPreviewConfig.maxConcurrentDispatches! >= 1 && startupPreviewConfig.maxConcurrentDispatches! <= 10
    && (!startupQoderProvider || (startupPreviewConfig.model && startupPreviewConfig.reasoningEffort && startupPreviewConfig.contextWindow)));
  const requestStartupCommand = (os: StartupOs) => startupPreviewConfig
    ? previewExecutorLaunchCommand(startupTarget!.id, { os, config: startupPreviewConfig })
    : buildExecutorLaunchCommand(startupTarget!.id, { os });

  // The draft only participates in the server preview; copy and online application still save first, then generate the official command.
  const startupCommandQuery = useQuery({
    queryKey: ['executor-launch-command', startupTarget?.id, startupOs, startupConfig?.version, startupPreviewConfig],
    queryFn: () => requestStartupCommand(startupOs),
    // The command and token both belong to the credentials surface, requested by admins only; the draft preview reuses master's validity gate.
    enabled: isAdmin && Boolean(startupTarget) && startupConfigured && !startupConfigError && startupPreviewValid,
    retry: false,
  });
  const issuedCommandQuery = useQuery({
    queryKey: ['executor-launch-command', tokenResult?.id, startupOs],
    queryFn: () => buildExecutorLaunchCommand(tokenResult!.id, { os: startupOs }),
    enabled: isAdmin && Boolean(tokenResult?.token),
    retry: false,
  });

  const createMut = useMutation({
    // The startup config is persisted together with the executor; the response echoes the values saved in the database
    mutationFn: ({ agentId, name, clientKind: kind, memoryMode, maxConcurrentDispatches, model, reasoningEffort, contextWindow }:
      CreateExecutorFormValues) =>
      createExecutor(agentId, { name, clientKind: kind, memoryMode, maxConcurrentDispatches, model, reasoningEffort, contextWindow }),
    onSuccess: (data) => {
      setTokenResult(data);
      setCreateModalOpen(false);
      form.resetFields();
      queryClient.invalidateQueries({ queryKey: ['executors'] });
    },
  });

  const deleteMut = useMutation({
    mutationFn: deleteExecutor,
    onSuccess: () => {
      message.success(i18n.t('executor:deleted'));
      queryClient.invalidateQueries({ queryKey: ['executors'] });
    },
  });

  const handleCreate = async () => {
    runAccessCommand('READ_WRITE', t('create'), async () => {
      let values: CreateExecutorFormValues;
      try {
        values = await form.validateFields();
      } catch {
        return;
      }
      createMut.mutate(values);
    }, 'EXECUTOR');
  };

  const startupQoderOptions = qoderOptionsForModel(startupQoderModel);
  const qoderModelOptions = qoderOptionsForModel(qoderModel);

  let startupPreview = '';
  if (startupTarget) {
    if (startupConfigError) {
      startupPreview = startupConfigError;
    } else if (!startupConfig) {
      startupPreview = t('configLoading');
    } else if (!startupConfigured) {
      startupPreview = t('unconfiguredPreview');
    } else if (!isAdmin) {
      startupPreview = t('commandAdminOnly');
    } else if (!startupPreviewValid) {
      startupPreview = t('previewIncomplete');
    } else if (startupCommandQuery.isError) {
      startupPreview = launchErrorMessage(startupCommandQuery.error, i18n.t('executor:commandFailed'));
    } else {
      startupPreview = startupCommandQuery.data?.command ?? t('commandLoading');
    }
  }

  const issuedPreview = issuedCommandQuery.isError
    ? launchErrorMessage(issuedCommandQuery.error, i18n.t('executor:commandFailed'))
    : issuedCommandQuery.data?.command ?? t('commandLoading');

  const handleCopyToken = () => {
    runAccessCommand('ADMIN', t('accessCopyToken'), async () => {
      if (tokenResult?.token) {
        const copied = await copyTextToClipboard(tokenResult.token);
        if (copied) {
          message.success(i18n.t('executor:tokenClipboard'));
        } else {
          message.warning(i18n.t('executor:copyFailed'));
        }
      }
    });
  };

  const handleRevealToken = (id: number) => {
    runAccessCommand('ADMIN', t('accessViewToken'), async () => {
      if (revealedTokens[id]) {
        setRevealedTokens((prev) => { const next = { ...prev }; delete next[id]; return next; });
        return;
      }
      setLoadingTokenId(id);
      try {
        const token = await getExecutorToken(id);
        setRevealedTokens((prev) => ({ ...prev, [id]: token }));
      } catch {
        message.error(i18n.t('executor:tokenUnavailableRecreate'));
      } finally {
        setLoadingTokenId(null);
      }
    });
  };

  const handleCopyRowToken = (id: number) => {
    runAccessCommand('ADMIN', t('accessCopyToken'), async () => {
      let token = revealedTokens[id];
      if (!token) {
        try {
          token = await getExecutorToken(id);
          setRevealedTokens((prev) => ({ ...prev, [id]: token }));
        } catch {
          message.error(i18n.t('executor:tokenUnavailable'));
          return;
        }
      }
      const copied = await copyTextToClipboard(token);
      if (copied) {
        message.success(i18n.t('executor:tokenCopied'));
      } else {
        message.warning(i18n.t('executor:copyFailed'));
      }
    });
  };

  // Both generation and copy carry only output-format options; every launch value is read from the database by the server and assembled into the command
  const copyLaunchCommand = async (executorId: number, shell?: DebugShell): Promise<boolean> => {
    let command: string;
    try {
      const vo = await buildExecutorLaunchCommand(
        executorId,
        shell ? { debug: true, shell } : { os: startupOs },
      );
      command = vo.command;
    } catch (error) {
      message.error(launchErrorMessage(error, i18n.t('executor:commandFailed')));
      return false;
    }
    const copied = await copyTextToClipboard(command);
    if (!copied) {
      message.warning(i18n.t('executor:copyFailed'));
      return false;
    }
    if (shell) {
      message.warning(i18n.t('executor:debugCopied', { shell: SHELL_LABEL[shell] }), 6);
    } else {
      message.success(i18n.t('executor:commandCopied'));
    }
    return true;
  };

  const loadStartupConfig = async (record: ExecutorVO, fillForm: boolean) => {
    let config: ExecutorLaunchConfig;
    try {
      config = await getExecutorLaunchConfig(record.id);
    } catch (error) {
      // Without the database config a command cannot be generated; truthfully report the reason and block copying (no falling back to defaults)
      setStartupConfig(null);
      setStartupConfigError(error);
      return null;
    }
    setStartupConfigError(null);
    setStartupConfig(config);
    if (!fillForm) return config;
    if (!isLaunchConfigured(config)) return config;
    if (isQoderClientKind(record.clientKind)) {
      startupForm.setFieldsValue({
        memoryMode: config.memoryMode ?? 'platform',
        maxConcurrentDispatches: config.maxConcurrentDispatches ?? 5,
        model: config.model ?? undefined,
        reasoningEffort: config.reasoningEffort ?? undefined,
        contextWindow: config.contextWindow ?? undefined,
      });
      setStartupModelInvalid(!config.model);
    } else {
      startupForm.setFieldsValue({ memoryMode: config.memoryMode ?? 'platform', maxConcurrentDispatches: config.maxConcurrentDispatches ?? 5 });
    }
    return config;
  };

  const openStartupModal = (record: ExecutorVO) => {
    runAccessCommand('READ_WRITE', t('accessStartup'), async () => {
      startupForm.resetFields();
      setRestartPolicyOpen(false);
      setStartupTarget(record);
      setCommandDraft(null);
      setCommandRequest(null);
      setStartupConfig(null);
      setStartupConfigError(null);
      setStartupModelInvalid(false);
      // The platform-recommended version may change while the modal is closed: reopening must re-fetch the command from the server, not reuse a stale result within 30s
      await queryClient.invalidateQueries({ queryKey: ['executor-launch-command', record.id] });
      await loadStartupConfig(record, true);
    }, 'EXECUTOR'); // The config form entry is governed by read-write level + the EXECUTOR read-only domain; command preview/copy/apply still require admin.
  };

  const persistStartupConfig = async (record: ExecutorVO): Promise<ExecutorLaunchConfig | null> => {
    let values: StartupFormValues;
    try {
      values = await startupForm.validateFields();
    } catch {
      // The form itself is incomplete (e.g. the model was cleared because it is unavailable); at this point it can neither be saved nor generate a command
      return null;
    }
    let config = startupConfig;
    if (!config) {
      // The read failed when the modal was opened: before saving, the config and version must be re-read; never guess the version
      config = await loadStartupConfig(record, false);
    }
    if (!config) {
      message.error(i18n.t('executor:configReadSaveFailed'));
      return null;
    }
    const version = config.version;
    const kindMissing = isClientKindMissing(record.clientKind);
    // For executors missing a type, the type selected in the form decides whether the model parameters are submitted; normal executors keep the type from the record
    const effectiveKind = kindMissing ? values.clientKind : record.clientKind;
    const isQoder = isQoderClientKind(effectiveKind);
    setStartupSaving(true);
    try {
      const saved = await updateExecutorLaunchConfig(record.id, {
        ...(kindMissing ? { clientKind: values.clientKind } : {}),
        memoryMode: values.memoryMode,
        maxConcurrentDispatches: values.maxConcurrentDispatches,
        ...(isQoder ? {
          model: values.model,
          reasoningEffort: values.reasoningEffort,
          contextWindow: values.contextWindow,
        } : {}),
        version,
      });
      setStartupConfig(saved);
      setStartupModelInvalid(false);
      if (kindMissing && values.clientKind) {
        // Type filled in successfully: update the record inside the modal and refresh the list, removing the "Missing client type" marker
        setStartupTarget({ ...record, clientKind: values.clientKind });
        queryClient.invalidateQueries({ queryKey: ['executors'] });
      }
      // After a successful save the preview must be re-fetched from the server, ensuring what is shown is exactly the config in the database
      await queryClient.invalidateQueries({ queryKey: ['executor-launch-command', record.id] });
      return saved;
    } catch (error) {
      if (error instanceof ApiError && error.code === '17005') {
        message.error(i18n.t('executor:configChanged'));
        // Sync the latest config and version so the user can retry directly; the values just selected in the form stay untouched
        await loadStartupConfig(record, false);
      } else if (error instanceof ApiError && error.code === '17006') {
        // The selected model has been retired: clear it and prompt to select again, without automatically falling back to a default
        setStartupModelInvalid(true);
        startupForm.setFieldsValue({ model: undefined });
        message.error(i18n.t('executor:modelUnavailable'));
      } else {
        message.error(launchErrorMessage(error, i18n.t('executor:configSaveFailed')));
      }
      return null;
    } finally {
      setStartupSaving(false);
    }
  };

  const editLaunchCommand = () => {
    runAccessCommand('ADMIN', t('accessEditCommand'), async () => {
      if (!startupTarget) return;
      setCommandSaving(true);
      try {
        const command = await requestStartupCommand('posix');
        setCommandDraft(command.command);
      } catch (error) {
        message.error(launchErrorMessage(error, i18n.t('executor:commandFailed')));
      } finally {
        setCommandSaving(false);
      }
    });
  };

  const saveEditedCommand = () => {
    runAccessCommand('ADMIN', t('accessEditCommand'), async () => {
      if (!startupTarget || commandDraft === null || !startupConfig) return;
      setCommandSaving(true);
      try {
        const saved = await saveExecutorLaunchCommand(startupTarget.id, commandDraft, startupConfig.version);
        setStartupConfig(saved);
        setStartupConfigError(null);
        setStartupModelInvalid(false);
        setCommandRequest(null);
        startupForm.setFieldsValue({
          memoryMode: saved.memoryMode, maxConcurrentDispatches: saved.maxConcurrentDispatches ?? 5,
          model: saved.model ?? undefined, reasoningEffort: saved.reasoningEffort ?? undefined,
          contextWindow: saved.contextWindow ?? undefined,
        });
        await queryClient.invalidateQueries({ queryKey: ['executor-launch-command', startupTarget.id] });
        setCommandDraft(null);
        message.success(i18n.t('executor:commandSaved'));
      } catch (error) {
        message.error(launchErrorMessage(error, i18n.t('executor:commandSaveFailed')));
        if (error instanceof ApiError && error.code === '17005') await loadStartupConfig(startupTarget, false);
      } finally {
        setCommandSaving(false);
      }
    });
  };

  const applyStartupCommand = (restartMode: ExecutorRestartMode) => {
    // Online application restarts the executor with the saved config (the launch payload contains no token), governed by read-write level + the EXECUTOR read-only domain.
    runAccessCommand('READ_WRITE', t('accessApplyCommand'), async () => {
      if (!startupTarget || commandApplyBlockReason || commandSaving || startupSaving) return;
      setRestartPolicyOpen(false);
      const saved = await persistStartupConfig(startupTarget);
      if (!saved) return;
      setCommandSaving(true);
      try {
        const result = await applyExecutorLaunchCommand(startupTarget.id, saved.version, restartMode);
        setCommandRequest(result);
        queryClient.invalidateQueries({ queryKey: ['executors'] });
        if (result?.status === 'FAILED') message.error(i18n.t('executor:commandSavedApplyFailed'));
        else message.success(i18n.t('executor:commandApplyRequested'));
      } catch (error) {
        message.error(i18n.t('executor:commandSavedApplyFailedWithReason', {
          reason: launchErrorMessage(error, i18n.t('executor:restartRequestFailed')),
        }));
      } finally {
        setCommandSaving(false);
      }
    }, 'EXECUTOR');
  };

  const saveFromStartupModal = () => {
    runAccessCommand('READ_WRITE', t('accessSaveConfig'), async () => {
      if (!startupTarget) return;
      if (await persistStartupConfig(startupTarget)) {
        message.success(i18n.t('executor:configSaved'));
      }
    }, 'EXECUTOR');
  };

  const copyFromStartupModal = (shell?: DebugShell) => {
    runAccessCommand('ADMIN', shell ? t('accessCopyDebug') : t('accessCopyStartup'), async () => {
      if (!startupTarget) return;
      // First write the current selection back to the server, then let the server generate the command from the database config; the page and MCP share the same config
      if (!(await persistStartupConfig(startupTarget))) return;
      // Keep the modal open after copying: users often copy another command right after or continue adjusting parameters
      await copyLaunchCommand(startupTarget.id, shell);
    });
  };

  const copyFromTokenModal = (shell?: DebugShell) => {
    runAccessCommand('ADMIN', shell ? t('accessCopyDebug') : t('accessCopyStartup'), async () => {
      if (!tokenResult) return;
      await copyLaunchCommand(tokenResult.id, shell);
    });
  };

  const detail = executors.find((executor) => executor.id === detailId);
  const restartPending = Boolean(detail?.restart && ['REQUESTED', 'WAITING_IDLE', 'UPDATING', 'RESTARTING'].includes(detail.restart.status));
  const startupExecutor = executors.find((executor) => executor.id === startupTarget?.id) ?? startupTarget;
  const commandRestart = commandRequest && startupExecutor?.restart?.requestId === commandRequest.requestId
    ? startupExecutor.restart : commandRequest ?? startupExecutor?.restart;
  const commandApplyBlockReason = startupOs === 'windows' ? t('onlineCommandWindowsUnsupported')
    : startupExecutor?.status !== 'ONLINE' ? t('onlineCommandOffline')
    : !startupExecutor.launchCommandSupported ? t('onlineCommandUnsupported')
    : !startupExecutor.restartPolicySupported ? t('onlineRestartPolicyUnsupported')
      : [commandRestart, startupExecutor.restart].some((request) => request && ['REQUESTED', 'WAITING_IDLE', 'UPDATING', 'RESTARTING'].includes(request.status))
        ? t('onlineCommandPending') : null;
  const formatTime = (value?: string | null) => value ? formatDateTime(value) : t('notReported');
  const restartLabels: Record<string, string> = { REQUESTED: t('restartWaiting'), WAITING_IDLE: t('restartWaitingIdle'), UPDATING: t('restartUpdating'), RESTARTING: t('restartRunning'), COMPLETED: t('restartSucceeded'), FAILED: t('restartFailed'), TIMED_OUT: t('restartTimedOut') };
  const columns: ColumnsType<ExecutorVO> = [
    { title: t('executor'), dataIndex: 'name', align: 'left', width: 170, render: (name, record) => (
      <div><Button type="link" className="executor-name-link" onClick={() => setDetailId(record.id)}>{name}</Button>
        <div className="executor-sub">ID {record.id}</div></div>
    ) },
    { title: t('owner'), width: 150, render: (_, record) => (
      <div className="executor-owner-cell"><div className="executor-owner-name">{record.agentName ?? '-'}</div><SquadTags squadIds={record.squadIds} squadNames={record.squadNames} /></div>
    ) },
    { title: t('machine'), width: 150, render: (_, record) => (
      // The hostname is a client self-reported value, null for older clients; when both are absent, fall back to a single "Not reported".
      record.lastConnectHostname || record.lastConnectIp
        ? <div><div>{record.lastConnectHostname ?? t('notReported')}</div>
          <span className="executor-cell-sub">{record.lastConnectIp ?? t('notReported')}</span></div>
        : t('notReported')
    ) },
    { title: t('clientVersion'), width: 170, render: (_, record) => (
      // Legacy data's clientKind may be null: explicitly mark "Missing client type", never leave it blank so the operator misjudges the client type.
      <div><div>{record.clientKind
        ? (Object.prototype.hasOwnProperty.call(clientKindMap, record.clientKind) ? clientKindMap[record.clientKind].label : record.clientKind)
        : <Tag color="warning" className="executor-tag-sm">{t('missingClientKind')}</Tag>}</div>
        <span className="executor-cell-sub"><span>{record.version ?? t('versionNotReported')}</span><span className="executor-cell-sep">{record.modelName ?? record.model ?? t('modelNotReported')}</span></span>
        {record.upgradeAvailable && <div className="executor-cell-tag"><Tag color="orange" className="executor-tag-sm">{t('newVersion')}</Tag></div>}</div>
    ) },
    { title: t('status'), dataIndex: 'status', width: 120, render: (status: string, record) => (
      <div><span className="executor-state-line">
          <span aria-hidden="true" className={`executor-state-dot executor-state-dot--${Object.prototype.hasOwnProperty.call(statusBadge, status) ? statusBadge[status].status : 'default'}`} />
          {Object.prototype.hasOwnProperty.call(statusBadge, status) ? t(statusBadge[status].key) : status}
        </span>
        {record.restart && <span className="executor-cell-sub">{Object.prototype.hasOwnProperty.call(restartLabels, record.restart.status) ? restartLabels[record.restart.status] : record.restart.status}</span>}
        {record.update && <div className="executor-cell-tag">
          <Tooltip title={record.update.lastError ?? undefined}>
            <Tag color={updateStatusColor(record.update.status)} className="executor-tag-sm">{updateStatusLabel(record.update.status)}</Tag>
          </Tooltip>
        </div>}</div>
    ) },
    { title: t('lastStarted'), dataIndex: 'lastStartedAt', width: 130, render: (value: string | null) => <span className="executor-dim">{formatTime(value)}</span> },
    {
      title: t('actions'), width: 230, fixed: 'right',
      render: (_: unknown, record: ExecutorVO) => {
        // Just graying out the button when an upgrade is rejected leaves the operator unsure what to do, so the reason goes in a Tooltip.
        const blockReason = upgradeBlockReason(record);
        return (
          <Space size={2} className="executor-ops">
            <Button type="link" size="small" onClick={() => setDetailId(record.id)}>{t('details')}</Button>
            <Button type="link" size="small"
              onClick={() => openStartupModal(record)}>{t('startup')}</Button>
            {/* A disabled button does not fire mouse events; wrapping it in a span lets the Tooltip surface the rejection reason. */}
            <Tooltip title={blockReason ?? undefined}>
              <span>
                <Button type="link" size="small" disabled={blockReason !== null}
                  loading={updateMut.isPending && updateMut.variables === record.id}
                  onClick={() => runAccessCommand('READ_WRITE', t('accessUpdate'), () => updateMut.mutate(record.id), 'EXECUTOR')}>{t('update')}</Button>
              </span>
            </Tooltip>
            <Popconfirm
              title={t('confirmDelete')}
              open={deleteConfirmId === record.id}
              onOpenChange={(open) => {
                if (!open) {
                  setDeleteConfirmId(null);
                  return;
                }
                runAccessCommand('READ_WRITE', t('accessDelete'), () => setDeleteConfirmId(record.id), 'EXECUTOR');
              }}
              onConfirm={() => {
                setDeleteConfirmId(null);
                runAccessCommand('READ_WRITE', t('accessDelete'), () => deleteMut.mutate(record.id), 'EXECUTOR');
              }}
            >
              <Button type="link" size="small" danger>{t('delete')}</Button>
            </Popconfirm>
          </Space>
        );
      },
    },
  ];

  return (
    <div>
      <Drawer rootClassName="executor-drawer" closable={{ 'aria-label': t('close') }} title={detail ? t('namedDetail', { name: detail.name }) : t('detailTitle')} open={detailId !== null}
        width={520} onClose={() => { if (detailId !== null) setRevealedTokens((prev) => { const next = { ...prev }; delete next[detailId]; return next; }); setDetailId(null); }}>
        {detail && <Space className="executor-detail" direction="vertical" size={24} style={{ width: '100%' }}>
          <Descriptions column={1} size="small" colon={false} title={t('runtimeInfo')}>
            <Descriptions.Item label={t('executorId')}><span className="executor-mono">{detail.id}</span></Descriptions.Item>
            <Descriptions.Item label={t('agent')}>{detail.agentName ?? '-'}</Descriptions.Item>
            <Descriptions.Item label={t('currentVersion')}>{detail.version ?? t('notReported')}</Descriptions.Item>
            <Descriptions.Item label={t('currentModel')}>{detail.modelName ?? detail.model ?? t('notReported')}</Descriptions.Item>
            <Descriptions.Item label={t('lastStartedTime')}>{formatTime(detail.lastStartedAt)}</Descriptions.Item>
            <Descriptions.Item label={t('lastHeartbeat')}>{formatTime(detail.lastHeartbeat)}</Descriptions.Item>
            <Descriptions.Item label={t('connectIp')}><span className="executor-mono">{detail.lastConnectIp ?? '-'}</span></Descriptions.Item>
            <Descriptions.Item label={t('hostname')}>{detail.lastConnectHostname ?? t('notReported')}</Descriptions.Item>
            <Descriptions.Item label={t('createdAt')}>{formatTime(detail.gmtCreate)}</Descriptions.Item>
          </Descriptions>
          <ModelUpgradePolicyEditor key={detail.id} executor={detail} />
          <div>
            <Typography.Title level={5}>{t('clientMaintenance')}</Typography.Title>
            <Typography.Paragraph type="secondary">{t('maintenanceHelp')}</Typography.Paragraph>
            <Space wrap>
              <Button disabled={detail.status !== 'ONLINE' || !detail.restartSupported || restartPending} loading={restartMut.isPending}
                onClick={() => runAccessCommand('READ_WRITE', t('accessRestart'), () => restartMut.mutate({ id: detail.id, update: false }), 'EXECUTOR')}>{t('restartClient')}</Button>
              <Button type="primary" disabled={detail.status !== 'ONLINE' || !detail.updateRestartSupported || restartPending} loading={restartMut.isPending}
                onClick={() => runAccessCommand('READ_WRITE', t('accessUpdateRestart'), () => restartMut.mutate({ id: detail.id, update: true }), 'EXECUTOR')}>{t('updateRestart')}</Button>
            </Space>
            {!detail.restartSupported && <Typography.Paragraph type="secondary" style={{ marginTop: 12 }}>{t('restartUnsupported')}</Typography.Paragraph>}
            {detail.restart && <Alert style={{ marginTop: 16 }} showIcon
              icon={detail.restart.status === 'COMPLETED' ? <CheckCircleFilled aria-hidden="true" /> : ['FAILED', 'TIMED_OUT'].includes(detail.restart.status) ? <CloseCircleFilled aria-hidden="true" /> : <InfoCircleFilled aria-hidden="true" />}
              type={detail.restart.status === 'COMPLETED' ? 'success' : ['FAILED', 'TIMED_OUT'].includes(detail.restart.status) ? 'error' : 'info'}
              message={Object.prototype.hasOwnProperty.call(restartLabels, detail.restart.status) ? restartLabels[detail.restart.status] : detail.restart.status} description={restartMessage(detail.restart)} />}
          </div>
          <div>
            <Typography.Title level={5}>{t('credentials')}</Typography.Title>
            <div className="executor-cred-block">
              <span className="executor-cred-code" title={revealedTokens[detail.id]}>{revealedTokens[detail.id] ?? '••••••••••••'}</span>
              <div className="executor-cred-actions">
                <Button size="small" loading={loadingTokenId === detail.id} icon={revealedTokens[detail.id] ? <EyeInvisibleOutlined aria-hidden="true" /> : <AwStrokeIcon name="eye" />}
                  onClick={() => handleRevealToken(detail.id)}>{revealedTokens[detail.id] ? t('hide') : t('show')}</Button>
                <Button size="small" icon={<AwStrokeIcon name="copy" />} onClick={() => handleCopyRowToken(detail.id)}>{t('copyToken')}</Button>
              </div>
            </div>
          </div>
        </Space>}
      </Drawer>
      <PageHead title={t('title')} description={t('description')} />
      <Toolbar
        left={<div className="executor-toolbar-filters" role="group" aria-label={t('filters')}>
          <SquadViewSwitch
            grouped={squadGrouped}
            onGroupedChange={(next) => {
              setSquadGrouped(next);
              writeViewPreference(EXECUTORS_VIEW_STORAGE_KEY, next ? 'squad' : 'agent');
            }}
            listLabel={squadT('groupByAgent')}
            groupLabel={squadT('groupBySquad')}
          />
          <SquadSelect
            options={squadOptions}
            value={squadFilter}
            onChange={setSquadFilter}
            loading={squadsLoading}
            style={{ width: 160 }}
            single
          />
          <Select placeholder={t('selectAgent')} style={{ width: 180 }} value={selectedAgentId}
            onChange={handleAgentFilterChange} allowClear showSearch optionFilterProp="label"
            options={agentOptions}
          />
        </div>}
        right={<div className="executor-toolbar-actions">
            {/* The Tooltip positions via the child's ref; Space is a component, not a DOM node, so wrapping it in a span is safest. */}
            <Tooltip title={t('autoUpdateHelp')}>
              <span className="executor-auto-update">
                <span>{t('autoUpdate')}</span>
                {/* Fall back to the server's default "Enabled": if the config has not returned yet or this read failed, showing "Disabled" would make
                    the operator think someone turned off automatic upgrades while the server is still dispatching them. */}
                {autoUpdateQuery.data?.executorAutoUpdateEnabled ?? true
                  ? <Tag className="executor-tag-sm" color="success">{t('enabled')}</Tag>
                  : <Tag className="executor-tag-sm">{t('disabled')}</Tag>}
              </span>
            </Tooltip>
            <Tooltip title={upgradableExecutors.length === 0 ? t('noneUpgradable') : undefined}>
              <span>
                <Button icon={<AwStrokeIcon name="upload" />} disabled={upgradableExecutors.length === 0}
                  loading={updateAllMut.isPending}
                  onClick={() => runAccessCommand('READ_WRITE', t('accessBulkUpdate'), () => setUpdateAllOpen(true), 'EXECUTOR')}>{t('bulkUpdate')}</Button>
              </span>
            </Tooltip>
            <Button type="primary" icon={<AwStrokeIcon name="plus" />} onClick={() => {
              runAccessCommand('READ_WRITE', t('create'), () => {
                form.resetFields();
                const defaults = qoderOptionsForModel('auto');
                form.setFieldsValue({
                  agentId: selectedAgentId,
                  clientKind: 'QODER_CLI',
                  memoryMode: 'platform',
                  model: 'auto',
                  reasoningEffort: defaults.defaultReasoningEffort,
                  contextWindow: defaults.defaultContextWindow,
                });
                setCreateModalOpen(true);
              }, 'EXECUTOR');
            }}>
              {t('create')}
            </Button>
        </div>}
      />
      <div className="executor-list-body">
        <PlatformAgentStatusNotice />
        {agentParam.invalid && (
          <Alert
            type="warning"
            showIcon
            style={{ marginBottom: 16 }}
            message={t('agentParamInvalid')}
            action={<Button size="small" onClick={clearAgentParam}>{t('agentParamClear')}</Button>}
          />
        )}
        {directAgentQuery.isError && (
          <Alert
            type="error"
            showIcon
            style={{ marginBottom: 16 }}
            message={t('directAgentUnavailable')}
          />
        )}
        {isExecutorsError && (
          <Alert
            type="error"
            showIcon
            style={{ marginBottom: 16 }}
            message={t('listLoadFailed')}
            action={<Button size="small" onClick={() => { void refetchExecutors(); }}>{t('retry')}</Button>}
          />
        )}
        {squadGrouped ? (
          squadGroups.length > 0 ? (
            <Collapse
              activeKey={expandedSquadKeys}
              onChange={handleSquadCollapseChange}
              className="aw-executor-groups"
              bordered={false}
              expandIconPosition="start"
              destroyOnHidden
              items={squadGroups.map((group) => ({
                key: group.key,
                label: <ExecutorSquadGroupHeader group={group} />,
                children: (
                  <Table
                    rowKey="id"
                    columns={columns}
                    dataSource={group.items}
                    pagination={false}
                    scroll={{ x: 1120 }}
                  />
                ),
              }))}
            />
          ) : (
            <Table
              rowKey="id"
              columns={columns}
              dataSource={visibleExecutors}
              loading={isLoading || staleForTarget}
              pagination={false}
              scroll={{ x: 1120 }}
              locale={{ emptyText: executorEmptyText }}
            />
          )
        ) : executorGroups.length > 0 ? (
          <Collapse
            activeKey={expandedAgentKeys}
            onChange={handleAgentCollapseChange}
            className="aw-executor-groups"
            bordered={false}
            expandIconPosition="start"
            destroyOnHidden
            items={executorGroups.map((group) => ({
              key: group.key,
              label: <ExecutorGroupHeader group={group} />,
              children: (
                <Table
                  rowKey="id"
                  columns={columns}
                  dataSource={group.executors}
                  pagination={false}
                  scroll={{ x: 1120 }}
                />
              ),
            }))}
          />
        ) : (
          <Table
            rowKey="id"
            columns={columns}
            dataSource={visibleExecutors}
            loading={isLoading || staleForTarget}
            pagination={false}
            scroll={{ x: 1120 }}
            locale={{ emptyText: executorEmptyText }}
          />
        )}
      </div>

      {/* Create Modal */}
      <Modal className="executor-modal" closable={{ 'aria-label': t('close') }} title={t('create')} open={createModalOpen} width={640}
        onOk={handleCreate} onCancel={() => setCreateModalOpen(false)}
        confirmLoading={createMut.isPending}>
        <Form form={form} layout="vertical" className="executor-form" initialValues={{
          clientKind: 'QODER_CLI', memoryMode: 'platform', maxConcurrentDispatches: 5, model: 'auto',
          reasoningEffort: qoderOptionsForModel('auto').defaultReasoningEffort,
          contextWindow: qoderOptionsForModel('auto').defaultContextWindow,
        }}>
          <div className="executor-form-row">
            <Form.Item label={t('owningAgent')} name="agentId" rules={[{ required: true, message: t('selectOwningAgent') }]}>
              <Select placeholder={t('selectAgent')} showSearch optionFilterProp="label"
                options={agents.map(a => ({ value: a.id, label: agentOptionLabel(a) }))}
              />
            </Form.Item>
            <Form.Item label={t('name')} name="name" rules={[{ required: true, message: t('enterName') }]}>
              <Input placeholder={t('nameExample')} />
            </Form.Item>
          </div>
          <Form.Item label={t('clientKind')} name="clientKind" rules={[{ required: true, message: t('selectType') }]}>
            <ClientKindSelect />
          </Form.Item>
          <div className="executor-form-row">
            {/* ponytail: typing/keyboard retained; restore pointer controls when rc-input-number supports localized handler labels. */}
            <Form.Item label={t('maxConcurrent')} name="maxConcurrentDispatches"
              rules={[{ required: true, type: 'integer', min: 1, max: 10, message: t('concurrentValidation') }]}
              extra={t('concurrentHelp')}>
              <InputNumber controls={false} min={1} max={10} precision={0} style={{ width: '100%' }} />
            </Form.Item>
            <Form.Item label={t('memoryMode')} name="memoryMode" rules={[{ required: true, message: t('selectMemory') }]}>
              <Select options={[
                { value: 'platform', label: t('platformMemory') },
                { value: 'provider-local', label: t('localMemory') },
                { value: 'none', label: t('noMemory') },
              ]} />
            </Form.Item>
          </div>
          {isQoderClientKind(clientKind) && (
            <div className="executor-form-row">
              <Form.Item label={t('qoderModel')} name="model" rules={[{ required: true, message: t('selectModel') }]}>
                <Select options={createQoderModelOptions} onChange={(model) => {
                  form.setFieldsValue(resolveQoderLaunchOptions(model, form.getFieldsValue()));
                }} />
              </Form.Item>
              <Form.Item label={t('reasoning')} name="reasoningEffort" rules={[{ required: true, message: t('required') }]}>
                <Select options={qoderModelOptions.reasoningEfforts} />
              </Form.Item>
              <Form.Item label={t('context')} name="contextWindow" rules={[{ required: true, message: t('required') }]}>
                <Select options={qoderModelOptions.contextWindows} />
              </Form.Item>
            </div>
          )}
        </Form>
      </Modal>

      <Modal className="executor-modal" closable={{ 'aria-label': t('close') }} title={t('namedStartup', { name: startupTarget?.name ?? '' })} open={!!startupTarget} width={720}
        onCancel={() => { setRestartPolicyOpen(false); setStartupTarget(null); }}
        footer={(
          commandDraft !== null ? (
            <div className="executor-modal-foot">
              <div className="executor-modal-foot-group">
                <Button disabled={commandSaving} onClick={() => setCommandDraft(null)}>{t('backToParameters')}</Button>
              </div>
              <div className="executor-modal-foot-group">
                <Button onClick={() => setStartupTarget(null)}>{t('cancel')}</Button>
                <Button type="primary" loading={commandSaving} disabled={!commandDraft.trim()} onClick={saveEditedCommand}>{t('saveCommand')}</Button>
              </div>
            </div>
          ) : (
            <div className="executor-modal-foot">
              <div className="executor-modal-foot-group">
                <Button onClick={() => setStartupTarget(null)}>{t('cancel')}</Button>
                <Button type="primary" loading={startupSaving}
                  onClick={saveFromStartupModal}>{t('saveConfig')}</Button>
              </div>
              <div className="executor-modal-foot-group">
                <CopyCommandActions split disabled={Boolean(startupConfigError) || !startupConfigured}
                  onCopy={(shell) => copyFromStartupModal(shell)} />
                <Tooltip title={commandApplyBlockReason}>
                  <span><Button type="primary" loading={startupSaving || commandSaving}
                    disabled={Boolean(startupConfigError) || !startupConfigured || Boolean(commandApplyBlockReason)}
                    onClick={() => setRestartPolicyOpen(true)}>{t('applyCommand')}</Button></span>
                </Tooltip>
              </div>
            </div>
          )
        )}>
        {startupConfigError && (
          <Alert type="error" showIcon style={{ marginBottom: 16 }} message={startupConfigError} />
        )}
        {startupKindMissing && (
          <Alert type="warning" showIcon style={{ marginBottom: 16 }}
            message={t('missingKindHelp')} />
        )}
        {!startupConfigError && startupConfig && !startupConfigured && (
          <Alert type="warning" showIcon style={{ marginBottom: 16 }}
            message={t('notConfiguredHelp')} />
        )}
        {startupModelInvalid && (
          <Alert type="warning" showIcon style={{ marginBottom: 16 }}
            message={t('modelUnavailable')} />
        )}
        <div hidden={commandDraft !== null}>
        <Form form={startupForm} layout="vertical" className="executor-form" initialValues={{ maxConcurrentDispatches: 5 }}>
          {startupKindMissing && (
            <Form.Item label={t('clientKind')} name="clientKind"
              rules={[{ required: true, message: t('selectClient') }]}
              extra={t('missingKindExtra')}>
              <Select options={CREATABLE_CLIENT_KINDS.map(({ value, label }) => ({ value, label }))} />
            </Form.Item>
          )}
          <div className="executor-form-row">
            <Form.Item label={t('maxConcurrent')} name="maxConcurrentDispatches"
              rules={[{ required: true, type: 'integer', min: 1, max: 10, message: t('concurrentValidation') }]}
              extra={t('concurrentHelp')}>
              <InputNumber controls={false} min={1} max={10} precision={0} style={{ width: '100%' }} />
            </Form.Item>
            <Form.Item label={t('memoryMode')} name="memoryMode" rules={[{ required: true, message: t('required') }]}>
              <Select options={[
                { value: 'platform', label: t('platformMemory') },
                { value: 'provider-local', label: t('localMemory') },
                { value: 'none', label: t('noMemory') },
              ]} />
            </Form.Item>
          </div>
          {Boolean(startupQoderProvider) && (
            <div className="executor-form-row">
              <Form.Item label={t('qoderModel')} name="model" rules={[{ required: true, message: t('required') }]}>
                <Select options={startupQoderModelOptions} onChange={(model) => {
                  startupForm.setFieldsValue(resolveQoderLaunchOptions(model, startupForm.getFieldsValue()));
                }} />
              </Form.Item>
              <Form.Item label={t('reasoning')} name="reasoningEffort" rules={[{ required: true, message: t('required') }]}>
                <Select options={startupQoderOptions.reasoningEfforts} />
              </Form.Item>
              <Form.Item label={t('context')} name="contextWindow" rules={[{ required: true, message: t('required') }]}>
                <Select options={startupQoderOptions.contextWindows} />
              </Form.Item>
            </div>
          )}
        </Form>
        </div>
        {commandDraft !== null ? <>
          <Alert type="info" showIcon icon={<InfoCircleFilled aria-hidden="true" />} message={t('editableCommandHelp')} style={{ marginBottom: 12 }} />
          <Form.Item label={t('fullStartupCommand')}>
            <Input.TextArea aria-label={t('fullStartupCommand')} value={commandDraft} onChange={(event) => setCommandDraft(event.target.value)}
              disabled={commandSaving} autoSize={{ minRows: 6, maxRows: 14 }} spellCheck={false} style={{ fontFamily: 'monospace' }} />
          </Form.Item>
        </> : <>
        <div className="executor-preview-head">
          <Typography.Text strong>{t('commandPreview')}</Typography.Text>
          {startupPreviewConfig && <Tag className="executor-tag-sm">{t('unsavedPreview')}</Tag>}
        </div>
        <div className="executor-os-row">
          <OsSegmented value={startupOs} onChange={setStartupOs} />
          <Button className="executor-preview-edit" size="small" type="text" icon={<AwStrokeIcon name="edit" />}
            loading={commandSaving} disabled={Boolean(startupConfigError) || !startupConfigured || !startupPreviewValid}
            onClick={editLaunchCommand}>{t('editFullCommand')}</Button>
        </div>
        <CommandPreview text={startupPreview} />
        <NoticeTip className="executor-command-tip"
          kind={commandApplyBlockReason ? 'warning' : 'info'}
          title={commandApplyBlockReason ?? t('onlineCommandHelp')}
          detail={commandApplyBlockReason ? t('onlineCommandHelp') : undefined} />
        {commandRestart && <div>
          <Typography.Text strong>{t('lastCommandApplication')}</Typography.Text>
          <Alert showIcon style={{ marginTop: 8 }}
            icon={commandRestart.status === 'COMPLETED' ? <CheckCircleFilled aria-hidden="true" /> : ['FAILED', 'TIMED_OUT'].includes(commandRestart.status) ? <CloseCircleFilled aria-hidden="true" /> : <InfoCircleFilled aria-hidden="true" />}
            type={commandRestart.status === 'COMPLETED' ? 'success' : ['FAILED', 'TIMED_OUT'].includes(commandRestart.status) ? 'error' : 'info'}
            message={Object.prototype.hasOwnProperty.call(restartLabels, commandRestart.status) ? restartLabels[commandRestart.status] : commandRestart.status}
            description={restartMessage(commandRestart)} />
        </div>}
        </>}
      </Modal>

      <Modal className="executor-modal" title={t('restartPolicyTitle')} open={restartPolicyOpen && Boolean(startupTarget)}
        closable={{ 'aria-label': t('close') }} onCancel={() => setRestartPolicyOpen(false)}
        footer={<Space wrap>
          <Button onClick={() => setRestartPolicyOpen(false)}>{t('cancel')}</Button>
          <Button danger disabled={Boolean(commandApplyBlockReason) || commandSaving || startupSaving}
            onClick={() => applyStartupCommand('FORCE')}>{t('restartForce')}</Button>
          <Button type="primary" disabled={Boolean(commandApplyBlockReason) || commandSaving || startupSaving}
            onClick={() => applyStartupCommand('WHEN_IDLE')}>{t('restartWhenIdle')}</Button>
        </Space>}>
        <Typography.Paragraph>{t('restartWhenIdleHelp')}</Typography.Paragraph>
        <Alert type="warning" showIcon message={t('restartForceHelp')} />
      </Modal>

      {/* Token Display Modal */}
      <Modal className="executor-modal" closable={{ 'aria-label': t('close') }} title={t('created')} open={!!tokenResult} width={640}
        onOk={() => setTokenResult(null)} onCancel={() => setTokenResult(null)}
        cancelButtonProps={{ style: { display: 'none' } }}>
        {tokenResult?.token ? (
          <Alert type="warning" showIcon style={{ marginBottom: 16 }} message={t('saveTokenWarning')} />
        ) : (
          <Alert type="success" showIcon style={{ marginBottom: 16 }} message={t('createdWithoutToken')} />
        )}
        <Typography.Text strong>{t('namePrefix')} </Typography.Text>
        <Typography.Text>{tokenResult?.name}</Typography.Text>
        {tokenResult?.token && (
          <div style={{ marginTop: 12 }}>
            <Typography.Text strong>{t('tokenPrefix')}</Typography.Text>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 4 }}>
              <Input.Password aria-label={t('tokenPrefix')} value={tokenResult.token} readOnly style={{ flex: 1 }}
                iconRender={(visible) => <Button type="text" htmlType="button" aria-label={visible ? t('hide') : t('show')}
                  icon={visible ? <AwStrokeIcon name="eye" /> : <EyeInvisibleOutlined aria-hidden="true" />}
                  style={{ padding: 0, width: 16, height: 16 }} />} />
              <Button icon={<AwStrokeIcon name="copy" />} onClick={handleCopyToken}>{t('copy')}</Button>
            </div>
          </div>
        )}
        {tokenResult?.token && (
          <div style={{ marginTop: 16 }}>
            <Typography.Text strong>{t('startupPrefix')}</Typography.Text>
            <OsSegmented value={startupOs} onChange={setStartupOs} />
            <CommandPreview text={issuedPreview} />
            <div style={{ marginTop: 12 }}>
              <CopyCommandActions onCopy={(shell) => copyFromTokenModal(shell)} />
            </div>
          </div>
        )}
      </Modal>

      {/* Bulk upgrade confirmation: make the impact scope and target version clear first; do not let one click quietly restart the whole fleet. */}
      <Modal className="executor-modal" closable={{ 'aria-label': t('close') }} title={t('bulkUpdate')} open={updateAllOpen} okText={t('issueUpdate')}
        onOk={() => updateAllMut.mutate()} onCancel={() => setUpdateAllOpen(false)}
        confirmLoading={updateAllMut.isPending}>
        <Alert type="warning" showIcon style={{ marginBottom: 16 }}
          message={t('bulkWarning', { version: autoUpdateQuery.data?.targetVersion ?? '-', count: upgradableExecutors.length })}
          description={t('bulkUpdateHelp')} />
        {autoUpdateQuery.data?.executorAutoUpdateEnabled === false && (
          <Typography.Paragraph type="secondary">
            {t('autoUpdateOffHelp')}
          </Typography.Paragraph>
        )}
      </Modal>

      {/* Result modal: skipped machines must each give a reason, otherwise the operator seeing only "N dispatched" would assume everything succeeded. */}
      <Modal className="executor-modal" closable={{ 'aria-label': t('close') }} title={t('bulkIssued')} open={Boolean(updateAllResult)} width={640}
        onOk={() => setUpdateAllResult(null)} onCancel={() => setUpdateAllResult(null)}
        cancelButtonProps={{ style: { display: 'none' } }}>
        {updateAllResult && (
          <>
            <Alert type={updateAllResult.skipped.length > 0 ? 'info' : 'success'} showIcon style={{ marginBottom: 16 }}
              message={describeUpdateAllResult(updateAllResult)} />
            {updateAllResult.skipped.length > 0 && (
              <div>
                <Typography.Text strong>{t('skippedExecutors')}</Typography.Text>
                <ul style={{ marginTop: 8, paddingLeft: 20 }}>
                  {updateAllResult.skipped.map((skip) => (
                    <li key={skip.executorId}>
                      <Typography.Text>{skip.executorName}</Typography.Text>
                      <Typography.Text type="secondary"> · {updateSkipReason(skip)}</Typography.Text>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )}
      </Modal>
    </div>
  );
}
