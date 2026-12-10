import { useTranslation } from 'react-i18next';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Button, Collapse, Space, Tooltip } from 'antd';
import { FullscreenExitOutlined } from '@ant-design/icons';
import { AwStrokeIcon } from '@/shared/ui/AwStrokeIcon';
import { PrdWorkitemEntry } from '@/features/prd/components/PrdWorkitemEntry';
import { WorkitemClarificationPanel } from '../clarification/WorkitemClarificationPanel';
import { CLARIFICATION_THEME } from '../clarification/theme';
import { SquadMembers } from './SquadMembers';
import { WatcherList } from './WatcherList';
import { DeliveryProgress, WorkflowPlanSummary } from './DeliveryProgress';
import { ExecutionControlTimeline } from './ExecutionControlTimeline';
import { RecoveryControls } from './RecoveryControls';
import { DebugLogList } from './DebugLogList';
import { ExternalCollaborationCard } from './ExternalCollaborationCard';
import { ResizeHandle } from '@/shared/ui/ResizeHandle';
import type {
  Participant,
  TimelineItem,
  DeliveryProgress as DeliveryProgressModel,
  DeliveryStep,
  Artifact,
  ExternalCollaboration,
} from '@/shared/types/workitem';
import { useExecutionControl } from '../hooks';
import { AI_CLARIFICATION_ENABLED } from '../featureFlags';
import { useAccessCommand } from '@/shared/auth/useAccessCommand';
import type { ClarifyContext, ClarifyPanelMode } from '../clarifyView';

const CLARIFY_MIN_HEIGHT = 280;

interface RightPanelProps {
  workitemId: string;
  timeline?: TimelineItem[];
  participants: Participant[];
  participantsLoading?: boolean;
  externalCollaboration?: ExternalCollaboration | null;
  steps: DeliveryStep[];
  progress?: DeliveryProgressModel | null;
  stepsLoading?: boolean;
  progressError?: boolean;
  onRetryProgress?: () => void;
  terminalStatus?: string | null;
  artifacts: Artifact[];
  clarificationArtifacts?: Artifact[];
  artifactsLoading?: boolean;
  onClarifyConfirm?: (result: string) => void;
  onModeChange?: (mode: ClarifyPanelMode) => void;
  /** Refresh restore: initial panel mode recorded in the URL (work item 53035). */
  initialMode?: ClarifyPanelMode;
  /** Refresh restore: initial fullscreen state recorded in the URL; only meaningful in clarification mode. */
  initialFullscreen?: boolean;
  /** Refresh restore: agent and conversation recorded in the URL, passed through to the clarification panel unchanged. */
  clarifyContext?: ClarifyContext;
  /** Reported when the fullscreen state changes so the page can write it back to the URL. */
  onFullscreenChange?: (fullscreen: boolean) => void;
  /** Reported when the clarification panel's agent/conversation changes so the page can write it back to the URL.
   *  The argument only guarantees fields that have "settled": fields whose restore has not settled yet are omitted,
   *  otherwise the page would erase its own restore source in the URL (CR53035-001). */
  onClarifyContextChange?: (context: Partial<ClarifyContext>) => void;
}

export function RightPanel({
  workitemId,
  timeline = [],
  participants,
  participantsLoading,
  externalCollaboration,
  steps,
  progress,
  stepsLoading,
  progressError,
  onRetryProgress,
  terminalStatus,
  artifacts,
  clarificationArtifacts,
  artifactsLoading,
  onModeChange,
  initialMode,
  initialFullscreen,
  clarifyContext,
  onFullscreenChange,
  onClarifyContextChange,
}: RightPanelProps) {
  const { t } = useTranslation('workitem');
  const [mode, setMode] = useState<ClarifyPanelMode>(initialMode ?? 'progress');
  const [clarifyHeight, setClarifyHeight] = useState<number | null>(null);
  const [clarifyFullscreen, setClarifyFullscreen] = useState(initialFullscreen ?? false);
  const clarifyBoxRef = useRef<HTMLDivElement>(null);
  /** Records that "the user actively exited fullscreen". Do not assume this duplicates the panel's internal reporting guard:
   *  onAgentConfirmed can fire multiple times within a single mount (URL restore settling or reselecting the agent both take
   *  the panel's derived identity through null and back, resetting the internal guard).
   *  Without this intent record, the next callback would yank the user back into fullscreen after they press Esc (violating requirement D4).
   *  Valid only within this clarification session: returning to progress and entering clarification again resets it, restoring auto-fullscreen. */
  const userExitedFullscreenRef = useRef(false);
  const executionControl = useExecutionControl(workitemId);
  const accessCommand = useAccessCommand();

  const applyMode = useCallback((next: ClarifyPanelMode) => {
    setMode(next);
    if (next === 'progress') {
      setClarifyHeight(null);
      setClarifyFullscreen(false);
      userExitedFullscreenRef.current = false;
    }
  }, []);

  const switchMode = (next: 'progress' | 'clarify') => {
    applyMode(next);
    onModeChange?.(next);
  };

  /** The URL is the single source of truth for the clarification view; page-level entries (the clarification guide before "Start delivery", work item 53315) also change the URL.
   *  initialMode used to be read only once on mount, so such entries could not switch the panel; here the internal state syncs with prop changes.
   *  The ref guard is required: sync only when the prop actually changes. Otherwise, when internal switchMode has already set mode to clarify
   *  but the caller does not handle onModeChange (URL unchanged), comparing against mode would immediately drag the user back to the progress state. */
  const lastInitialModeRef = useRef<ClarifyPanelMode | undefined>(initialMode);
  useEffect(() => {
    if (lastInitialModeRef.current === initialMode) return;
    lastInitialModeRef.current = initialMode;
    applyMode(initialMode ?? 'progress');
  }, [initialMode, applyMode]);

  // The single entry point for actively exiting fullscreen, keeping the Esc and button paths consistent
  const exitFullscreen = useCallback(() => {
    userExitedFullscreenRef.current = true;
    setClarifyFullscreen(false);
    onFullscreenChange?.(false);
  }, [onFullscreenChange]);

  const enterFullscreen = () => {
    userExitedFullscreenRef.current = false;
    setClarifyFullscreen(true);
    onFullscreenChange?.(true);
  };

  useEffect(() => {
    if (!clarifyFullscreen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') exitFullscreen();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [clarifyFullscreen, exitFullscreen]);

  const clarifyMaxHeight =
    clarifyBoxRef.current?.parentElement?.getBoundingClientRect().height || window.innerHeight;
  const currentHeight = clarifyHeight ?? clarifyBoxRef.current?.getBoundingClientRect().height ?? 0;

  if (AI_CLARIFICATION_ENABLED && mode === 'clarify') {
    return (
      <div
        ref={clarifyBoxRef}
        data-testid="clarify-resize-box"
        style={clarifyFullscreen ? {
          position: 'fixed',
          inset: 0,
          zIndex: 1000,
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          backgroundColor: CLARIFICATION_THEME.surface,
        } : {
          position: 'relative',
          width: '100%',
          height: clarifyHeight ?? '100%',
          maxHeight: '100%',
          marginTop: 'auto',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          backgroundColor: CLARIFICATION_THEME.surface,
        }}
      >
        {!clarifyFullscreen && (
          <ResizeHandle
            direction="vertical"
            value={currentHeight}
            measureValue={() => clarifyBoxRef.current?.getBoundingClientRect().height ?? 0}
            min={CLARIFY_MIN_HEIGHT}
            max={clarifyMaxHeight}
            onChange={(height) => setClarifyHeight(height)}
          />
        )}
        {/* Header merge: neither fullscreen nor docked renders a separate outer header row anymore. "Back" and
            "Fullscreen/Exit fullscreen" are merged as slots into the clarification panel's own header. */}
        <div style={{ flex: 1, minHeight: 0, overflow: 'hidden' }}>
          <WorkitemClarificationPanel
            workitemId={workitemId}
            artifacts={clarificationArtifacts ?? artifacts}
            fullscreen={clarifyFullscreen}
            headerPrefix={(
              <Button
                type="text"
                className="aw-cl-icon-btn aw-cl-back"
                icon={<AwStrokeIcon name="chev-l" />}
                aria-label={t('detail.back')}
                title={t('detail.back')}
                onClick={() => switchMode('progress')}
              />
            )}
            headerSuffix={clarifyFullscreen ? (
              <Tooltip title={t('detail.exitFullscreenHint')}>
                <Button
                  type="text"
                  className="aw-cl-icon-btn"
                  icon={<FullscreenExitOutlined />}
                  aria-label={t('detail.exitFullscreen')}
                  onClick={exitFullscreen}
                />
              </Tooltip>
            ) : (
              <Tooltip title={t('detail.fullscreen')}>
                <Button
                  type="text"
                  className="aw-cl-icon-btn"
                  icon={<AwStrokeIcon name="fullscreen" />}
                  aria-label={t('detail.fullscreen')}
                  onClick={enterFullscreen}
                />
              </Tooltip>
            )}
            initialAgentId={clarifyContext?.agentId ?? null}
            initialConversationId={clarifyContext?.conversationId ?? null}
            onContextChange={onClarifyContextChange}
            onAgentConfirmed={() => {
              // The user already exited fullscreen actively; no auto-fullscreen for the rest of this session
              if (userExitedFullscreenRef.current) return;
              setClarifyFullscreen(true);
              // Auto-fullscreen must also land in the URL, otherwise this state is lost after a refresh (work item 53035)
              onFullscreenChange?.(true);
            }}
          />
        </div>
      </div>
    );
  }

  return (
    <div style={{ padding: 0, overflow: 'auto', height: '100%' }}>
      <Space direction="vertical" style={{ width: '100%' }} size={12}>
        <PrdWorkitemEntry onClarify={AI_CLARIFICATION_ENABLED
          ? () => accessCommand('READ_WRITE', t('detail.clarifyCommand'), () => switchMode('clarify'))
          : undefined} />

        <Collapse
          className="aw-rail-collapse"
          size="small"
          defaultActiveKey={[]}
          expandIconPosition="end"
          expandIcon={({ isActive }) => (
            <span
              aria-hidden="true"
              className="aw-rail-chev"
              style={{ transform: `rotate(${isActive ? 0 : -90}deg)` }}
            >
              <AwStrokeIcon name="chev-d" />
            </span>
          )}
          items={[{
            key: 'task-info',
            label: t('detail.taskInfo'),
            children: (
              <div className="aw-task-info">
                <ExternalCollaborationCard collaboration={externalCollaboration} />
                <SquadMembers participants={participants} loading={participantsLoading} />
                <WatcherList workitemId={workitemId} />
                {progress?.workflowPlan && <WorkflowPlanSummary plan={progress.workflowPlan} />}
              </div>
            ),
          }]}
        />
        {progressError && <Alert type="warning" showIcon
          message={t(progress ? 'delivery.refreshFailed' : 'delivery.loadFailed')}
          action={<Button size="small" onClick={onRetryProgress}>{t('delivery.retryLoad')}</Button>} />}
        {executionControl.isError && <Alert type="error" showIcon closable
          message={executionControl.error?.message || t('messages.executionFailed')}
          onClose={() => executionControl.reset()} />}
        <DeliveryProgress
          renderControlTimeline={(dispatchId, compact) => <ExecutionControlTimeline key={`controls-${dispatchId}`} dispatchId={dispatchId} items={timeline} compact={compact} />}
          showWorkflowPlan={false}
          renderRecovery={(dispatchId) => <RecoveryControls key={`recovery-${dispatchId}`} workitemId={workitemId} variant="execution" dispatchId={dispatchId} />}
          steps={steps}
          progress={progress}
          terminalStatus={terminalStatus}
          artifacts={artifacts}
          artifactsLoading={artifactsLoading}
          loading={stepsLoading}
          onExecutionAction={(attempt, action) => accessCommand(
            'READ_WRITE',
            action === 'restartLatest' ? t('delivery.restartLatest') : action === 'pause' ? t('detail.pauseCommand') : action === 'resume' ? t('detail.resumeCommand') : t('detail.endExecutionCommand'),
            () => executionControl.mutate({ dispatchId: attempt.dispatchId, action }),
          )}
          pendingExecutionAction={executionControl.isPending ? executionControl.variables ?? null : null}
          workitemId={workitemId}
        />
        <DebugLogList workitemId={workitemId} />
      </Space>
    </div>
  );
}
