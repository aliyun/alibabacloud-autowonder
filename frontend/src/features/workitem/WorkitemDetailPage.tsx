import { AwStrokeIcon } from '@/shared/ui/AwStrokeIcon';
import { workitemDeleteReason } from './runtimeLabels';
import './workitemDetail.css';
import './transitionModal.css';
import { transitionDotColor } from './transition';
import { useTranslation } from 'react-i18next';
import { RecoveryControls } from './components/RecoveryControls';
import { DispatchRequests } from './components/DispatchRequests';
import { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import { Empty, Input, Modal, Spin, Result, Button } from 'antd';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { useTemplateDetail } from '@/features/statemachine/hooks';
import {
  useWorkitem, useTimelineHistory, useParticipants,
  useDeliveryProgress, useClarification, useArtifacts, useRequirementDocuments, useTransitionWorkitem, useSyncExternalWorkitem,
  useUpdateWorkitemContent, useDeleteWorkitem, useToggleWatch, useUpdateWorkitemTags, useWorkitemTagOptions,
  useExecutionControl,
} from './hooks';
import { WorkitemHeader } from './components/WorkitemHeader';
import { WorkitemMeta } from './components/WorkitemMeta';
import { ScheduledStartControl } from './components/ScheduledStartControl';
import { HumanInterventionAlert } from './components/HumanInterventionBadge';
import { WorkitemActionBar } from './components/WorkitemActionBar';
import { StartDeliveryModal } from './components/StartDeliveryModal';
import { ClarifyReminderModal } from './components/ClarifyReminderModal';
import { AssignHumanModal } from './components/AssignHumanModal';
import { OtherWorkspacePrompt } from './components/OtherWorkspacePrompt';
import { readWorkitemOwningWorkspace } from './otherWorkspace';
import { WorkitemContent } from './components/WorkitemContent';
import { WorkitemTagsEditor } from './components/WorkitemTagsEditor';
import { RequirementDocumentsCard } from './components/RequirementDocumentsCard';
import { ClarificationResult } from './components/ClarificationResult';
import { usePrdSummary } from '@/features/prd/hooks';
import { PrdContextPreview } from '@/features/prd/components/PrdContextPreview';
import { UnifiedTimeline } from './components/UnifiedTimeline';
import { InteractionStopControl } from './components/InteractionStopControl';
import type { InteractionStopAction } from './components/InteractionStopControl';
import { CommentInput } from './components/CommentInput';
import { ScrollToEdgeButton } from './components/ScrollToEdgeButton';
import { RightPanel } from './components/RightPanel';
import { ResizeHandle } from '@/shared/ui/ResizeHandle';
import { AI_CLARIFICATION_ENABLED } from './featureFlags';
import { isSameClarifyView, readClarifyView, writeClarifyView } from './clarifyView';
import type { ClarifyContext, ClarifyView } from './clarifyView';
import { isClarifyReminderSuppressed, suppressClarifyReminder } from './clarifyReminderPreference';
import { useAccessCommand } from '@/shared/auth/useAccessCommand';
import { allows } from '@/shared/auth/access';
import { useAuthStore } from '@/shared/auth/store';
import { CLARIFICATION_THEME } from './clarification/theme';
import { TRANSITION_REASON_MAX_LENGTH } from './transitionLimits';
import type { Artifact, CommentInteraction, Participant } from '@/shared/types/workitem';

const CLARIFY_MIN_WIDTH = 320;

// Module-level empty arrays: no new references are created while query data is not ready, so the timeline memo is not invalidated by empty-array defaults.
const EMPTY_PARTICIPANTS: Participant[] = [];
const EMPTY_ARTIFACTS: Artifact[] = [];

export function WorkitemDetailPage() {
  const { t } = useTranslation('workitem');
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const accessCommand = useAccessCommand();
  const accessLevel = useAuthStore((state) => state.accessLevel);
  const readOnlyDomains = useAuthStore((state) => state.readOnlyDomains);
  // Consistent with the backend: read-write access is enough to edit; the entry is withdrawn once the role marks "work item" read-only.
  const tagsEditable = accessLevel !== null && allows(accessLevel, 'READ_WRITE')
    && (accessLevel === 'ADMIN' || !readOnlyDomains.includes('WORKITEM'));
  const canControlInteraction = accessLevel !== null && allows(accessLevel, 'READ_WRITE')
    && (accessLevel === 'ADMIN' || !readOnlyDomains.includes('WORKITEM'));
  const executionControl = useExecutionControl(id || '');
  const [interactionPending, setInteractionPending] = useState<Record<number, InteractionStopAction>>({});
  const [deliveryOpen, setDeliveryOpen] = useState(false);
  const [clarifyReminderOpen, setClarifyReminderOpen] = useState(false);
  // localStorage is not reactive: read it once into state on mount; checking the box takes effect immediately within this session, no page refresh needed
  const [clarifyReminderSuppressed, setClarifyReminderSuppressed] = useState(isClarifyReminderSuppressed);
  const [assignHumanOpen, setAssignHumanOpen] = useState(false);
  const [transitionOpen, setTransitionOpen] = useState(false);
  const [transitionTarget, setTransitionTarget] = useState<number | null>(null);
  const [transitionReason, setTransitionReason] = useState('');
  const [transitionExpected, setTransitionExpected] = useState<{ fromNodeId?: number | string; expectedVersion?: number }>({});
  const transitionSubmitting = useRef(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [tagsOpen, setTagsOpen] = useState(false);
  const leftScrollRef = useRef<HTMLDivElement>(null);
  const commentRef = useRef<HTMLDivElement>(null);
  const [searchParams, setSearchParams] = useSearchParams();
  // Router navigation may commit lazily. Fullscreen/conversation reports in the same frame must accumulate onto the not-yet-committed URL,
  // otherwise a later report would overwrite the earlier change with stale searchParams.
  const clarifySearchRef = useRef({ committed: searchParams, pending: searchParams });
  if (clarifySearchRef.current.committed !== searchParams) {
    clarifySearchRef.current = { committed: searchParams, pending: searchParams };
  }
  // Clarification view state lives in the URL: after a refresh, stay on the same work item's same clarification conversation and restore fullscreen state (work item 53035)
  const clarifyView = readClarifyView(searchParams);
  const panelMode = clarifyView.mode;
  const [clarifyWidth, setClarifyWidth] = useState<number | null>(null);
  const rightPanelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    setClarifyWidth(null);
    setTransitionOpen(false);
    setTransitionTarget(null);
    setTransitionReason('');
  }, [id]);

  // Relies on react-router memoizing searchParams by location.search: delivery progress polls,
  // but polling does not change search, so callback identities stay stable and the clarification panel's context-reporting effect is not needlessly retriggered.
  const updateClarifyView = useCallback((patch: Partial<ClarifyView>) => {
    const current = clarifySearchRef.current.pending;
    const next = writeClarifyView(current, patch);
    if (isSameClarifyView(readClarifyView(next), readClarifyView(current))) return;
    clarifySearchRef.current.pending = next;
    // replace: restoring on refresh is enough; entering/leaving clarification should not push an entry into browser history every time
    setSearchParams(next, { replace: true });
  }, [setSearchParams]);
  const handleClarifyContextChange = useCallback(
    (context: Partial<ClarifyContext>) => updateClarifyView(context),
    [updateClarifyView],
  );

  const { data: workitem, isLoading, isError, error } = useWorkitem(id || '');
  // Not found in the current project does not mean the work item does not exist: the server only returns 13023 after confirming the user has permission on the owning project (ticket 55699)
  const owningWorkspace = readWorkitemOwningWorkspace(error);
  const templateId = workitem?.templateId != null ? Number(workitem.templateId) : null;
  const validTemplateId = templateId != null && Number.isFinite(templateId) ? templateId : null;
  const currentStatusNodeId = workitem?.statusNodeId != null ? Number(workitem.statusNodeId) : null;
  const { data: templateDetail, isLoading: templateLoading } = useTemplateDetail(validTemplateId);
  const updateContentMutation = useUpdateWorkitemContent();
  const transitionMutation = useTransitionWorkitem();
  const externalSyncMutation = useSyncExternalWorkitem();
  const deleteMutation = useDeleteWorkitem();
  const watchMutation = useToggleWatch();
  const tagsMutation = useUpdateWorkitemTags(id || '');
  const { data: tagOptions } = useWorkitemTagOptions();
  const { data: timeline, hasNextPage: timelineHasMore, isLoading: timelineLoading, isFetching: timelineFetching, loadedPageCount, fetchNextPage, refetch: refetchTimeline } = useTimelineHistory(id || '');
  const { data: participantsData, isLoading: participantsLoading } = useParticipants(id || '');
  const participants = participantsData ?? EMPTY_PARTICIPANTS;
  const { data: progress, isLoading: progressLoading, isError: progressError, refetch: retryProgress } = useDeliveryProgress(id || '', workitem?.statusCategory);
  const { data: clarification } = useClarification(id || '');
  const { data: prdSummary } = usePrdSummary(id || '');
  const { data: artifactsData, isLoading: artifactsLoading } = useArtifacts(id || '');
  const artifacts = artifactsData ?? EMPTY_ARTIFACTS;
  const { data: requirementDocumentsData, isLoading: requirementDocumentsLoading } = useRequirementDocuments(id || '');
  const requirementDocuments = requirementDocumentsData ?? EMPTY_ARTIFACTS;
  const timelineArtifacts = useMemo(
    () => [...artifacts, ...requirementDocuments],
    [artifacts, requirementDocuments],
  );

  // Each interaction carries only its own dispatchId: confirm dialogs, loading, and failures are all isolated per dispatch.
  const runInteractionAction = useCallback(async (dispatchId: number, action: InteractionStopAction) => {
    await accessCommand('READ_WRITE', t('delivery.endExecution'), async () => {
      setInteractionPending((current) => ({ ...current, [dispatchId]: action }));
      try {
        await executionControl.mutateAsync({ dispatchId, action });
      } finally {
        setInteractionPending((current) => {
          const next = { ...current };
          delete next[dispatchId];
          return next;
        });
      }
    });
  }, [accessCommand, executionControl, t]);

  const renderInteractionActions = useCallback((interaction: CommentInteraction) => {
    const dispatchId = interaction.dispatchId;
    if (!canControlInteraction || !dispatchId) return null;
    return (
      <InteractionStopControl
        interaction={interaction}
        pending={interactionPending[dispatchId] ?? null}
        onAction={(action) => runInteractionAction(dispatchId, action)}
        onRefresh={() => { void refetchTimeline(); }}
      />
    );
  }, [canControlInteraction, interactionPending, refetchTimeline, runInteractionAction]);

  if (!id) return <div style={{ height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', textAlign: 'center' }}><Result status="404" title={t('detail.invalidId')} extra={<Button onClick={() => navigate(-1)}>{t('detail.back')}</Button>} /></div>;
  if (isLoading) return <Spin size="large" style={{ display: 'block', margin: '100px auto' }} />;
  if (isError) return (
    <div style={{ height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', textAlign: 'center' }}>
      {owningWorkspace ? (
        <OtherWorkspacePrompt owning={owningWorkspace} />
      ) : (
        <Result status="error" title={t('detail.loadFailed')} subTitle={error?.message || t('detail.retryLater')}
          extra={<Button onClick={() => navigate(-1)}>{t('detail.back')}</Button>} />
      )}
    </div>
  );
  if (!workitem) return null;

  const handleClarifyConfirm = () => {
    queryClient.invalidateQueries({ queryKey: ['workitem', id, 'clarification'] });
  };
  const hasSdlc = workitem.sdlcId != null;
  // Clarification materials are the data source of the left panel's "Clarification materials (AI generated)" card: any content counts as clarification completed
  const clarificationDone = Boolean(clarification?.contentMd?.trim());
  // Requirement documents are already in place, so requirement information is not missing; no need to guide the user to clarification (work item 54819)
  const hasRequirementDocuments = requirementDocuments.length > 0;
  // Only guide when "first delivery start + clarification not completed + no requirement documents + user has not said stop reminding" (work items 53315 / 54819);
  // the button already showing "Reassign" means it is not the first time
  const shouldRemindClarify = AI_CLARIFICATION_ENABLED
    && !hasSdlc && !clarificationDone && !hasRequirementDocuments && !clarifyReminderSuppressed;
  const handleStartDeliveryClick = () => accessCommand(
    'READ_WRITE',
    hasSdlc ? t('detail.reassignCommand') : t('detail.startDeliveryCommand'),
    // The guide modal only inserts itself before the original flow: skipping opens the start-delivery modal as usual
    () => (shouldRemindClarify ? setClarifyReminderOpen(true) : setDeliveryOpen(true)),
  );
  // Only skip and go-to-clarify count as the user making a decision; the close icon does not, so persisting the preference is confined to this single entry (work item 54819)
  const rememberClarifyReminderChoice = (rememberChoice: boolean) => {
    if (!rememberChoice) return;
    suppressClarifyReminder();
    setClarifyReminderSuppressed(true);
  };
  const handleGoClarify = (rememberChoice: boolean) => {
    rememberClarifyReminderChoice(rememberChoice);
    setClarifyReminderOpen(false);
    accessCommand('READ_WRITE', t('detail.clarifyCommand'), () => updateClarifyView({ mode: 'clarify' }));
  };
  const handleSkipClarifyReminder = (rememberChoice: boolean) => {
    rememberClarifyReminderChoice(rememberChoice);
    setClarifyReminderOpen(false);
    setDeliveryOpen(true);
  };
  // The width cap guarantees the left panel's work item body area keeps at least 480px of usable width
  const clarifyMaxWidth = Math.max(
    CLARIFY_MIN_WIDTH,
    Math.min(720, window.innerWidth * 0.65, window.innerWidth - 480),
  );
  // Transition candidates (spec 3.3): all nodes in the current template except the current node; recommended edges only determine ordering and the recommendation mark, they do not block.
  const recommendedNodeIds = new Set((templateDetail?.transitions ?? [])
    .filter((transition) => Number(transition.fromNodeId) === currentStatusNodeId)
    .map((transition) => Number(transition.toNodeId)));
  const transitionCandidates = (templateDetail?.nodes ?? [])
    .filter((node) => Number(node.id) !== currentStatusNodeId)
    .sort((a, b) => Number(recommendedNodeIds.has(Number(b.id))) - Number(recommendedNodeIds.has(Number(a.id))));
  const openTransition = () => accessCommand('READ_WRITE', t('actions.transition'), () => {
    setTransitionTarget(null);
    setTransitionReason('');
    setTransitionExpected({ fromNodeId: workitem.statusNodeId ?? undefined, expectedVersion: workitem.version });
    setTransitionOpen(true);
  });
  const handleTransition = () => {
    if (transitionTarget == null || transitionSubmitting.current) return;
    accessCommand('READ_WRITE', t('actions.transition'), () => {
      transitionSubmitting.current = true;
      transitionMutation.mutate(
        {
          id,
          toNodeId: transitionTarget,
          expected: {
            ...transitionExpected,
            reason: transitionReason.trim() ? transitionReason : undefined,
          },
        },
        {
          onSuccess: () => setTransitionOpen(false),
          onSettled: () => { transitionSubmitting.current = false; },
        },
      );
    });
  };
  const handleSaveContent = async (values: { title: string; contentMd: string }) => {
    await accessCommand(
      'READ_WRITE',
      t('detail.editCommand'),
      () => updateContentMutation.mutateAsync({ id, ...values }),
    );
  };
  const handleDelete = () => {
    accessCommand('READ_WRITE', t('actions.delete'), () => {
      deleteMutation.mutate(
        { id },
        { onSuccess: () => navigate('/workitems') },
      );
    });
  };

  return (
    <div className="aw-detail-page" style={{ height: '100%' }}>
      {/* Left Panel: prototype 05c's main column is side-by-side white cards on the canvas (header / requirements & design / comments & timeline) */}
      <section className="aw-detail-main aw-wi-main">
        <div
          data-testid="workitem-scroll-region"
          style={{ position: 'relative', flex: 1, minHeight: 0, overflow: 'visible', display: 'flex' }}
        >
          <div ref={leftScrollRef} data-testid="workitem-left-scroll" className="aw-detail-canvas" style={{ flex: 1, minWidth: 0, minHeight: 0, overflowY: 'auto' }}>
          <section className="aw-detail-head-card" data-testid="workitem-head-card">
          <WorkitemHeader
            title={workitem.title}
            workitemId={workitem.id}
            origin={workitem.origin}
            scheduledStartAt={workitem.scheduledStartAt}
            scheduledStartTriggeredAt={workitem.scheduledStartTriggeredAt}
            gmtCreate={workitem.gmtCreate}
          />
          <WorkitemMeta
            workitemId={workitem.id}
            assigneeName={workitem.assigneeName ?? null}
            assigneeDisplayName={workitem.assigneeDisplayName ?? null}
            assigneeNameFallback={workitem.assigneeNameFallback}
            assigneeType={workitem.assigneeType}
            creatorDisplayName={workitem.creatorDisplayName ?? null}
            sdlcName={workitem.sdlcName ?? null}
            tags={workitem.tags}
            tagsEditable={tagsEditable}
            onEditTags={() => accessCommand(
              'READ_WRITE',
              t('tags.editCommand'),
              () => setTagsOpen(true),
              'WORKITEM',
            )}
          />
          <ScheduledStartControl
            workitemId={workitem.id}
            assigneeType={workitem.assigneeType}
            scheduledStartAt={workitem.scheduledStartAt}
          />
          <RecoveryControls workitemId={id} renderActions={(deliveryControl) => <WorkitemActionBar
            deliveryControl={deliveryControl}
            workType={workitem.workType}
            statusName={workitem.statusName ?? null}
            statusLabelKey={workitem.statusLabelKey ?? null}
            statusCategory={workitem.statusCategory}
            priority={workitem.priority}
            hasSdlc={hasSdlc}
            watched={!!workitem.watched}
            onToggleWatch={() => watchMutation.mutate({ id, watched: !!workitem.watched })}
            watchLoading={watchMutation.isPending}
            onStartDelivery={handleStartDeliveryClick}
            onAssignHuman={() => accessCommand(
              'READ_WRITE',
              t('detail.assignHumanCommand'),
              () => setAssignHumanOpen(true),
            )}
            onTransition={openTransition}
            onAddComment={() => commentRef.current?.querySelector('textarea')?.focus()}
            onSyncExternal={() => accessCommand(
              'READ_WRITE',
              t('detail.syncCommand'),
              () => externalSyncMutation.mutate({ id }),
            )}
            onDelete={() => accessCommand('READ_WRITE', t('actions.delete'), () => setDeleteOpen(true))}
            syncExternalLoading={externalSyncMutation.isPending}
            deleteLoading={deleteMutation.isPending}
            deleteDisabled={workitem.deletable === false}
            deleteDisabledReason={workitemDeleteReason(workitem)}
          />} />
          </section>
          <HumanInterventionAlert item={workitem} />
          <DispatchRequests workitemId={id} artifacts={artifacts} />
          <WorkitemContent
            title={workitem.title}
            contentMd={workitem.contentMd}
            workitemId={id}
            saving={updateContentMutation.isPending}
            readOnly={Boolean(workitem.externalCollaboration)}
            onSave={handleSaveContent}
          >
            <RequirementDocumentsCard
              workitemId={id}
              documents={requirementDocuments}
              loading={requirementDocumentsLoading}
              hasGeneratedContext={Boolean(clarification?.contentMd || prdSummary?.latestVersionNo)}
            >
              {AI_CLARIFICATION_ENABLED ? <ClarificationResult clarification={clarification} /> : null}
              {Boolean(prdSummary?.latestVersionNo) && <PrdContextPreview workitemId={id} />}
            </RequirementDocumentsCard>
          </WorkitemContent>
            <UnifiedTimeline
              key={id}
              items={timeline}
              participants={participants}
              artifacts={timelineArtifacts}
              loading={timelineLoading}
              hasMore={timelineHasMore}
              loadingMore={timelineFetching}
              onLoadMore={() => { if (!timelineFetching) void fetchNextPage({ cancelRefetch: false }); }}
              scrollContainerRef={leftScrollRef}
              loadedPageCount={loadedPageCount}
              renderInteractionActions={renderInteractionActions}
              composer={(
                <div ref={commentRef} data-testid="workitem-sticky-comment">
                  <CommentInput
                    key={id}
                    workitemId={id}
                    documents={requirementDocuments}
                    participants={participants}
                  />
                </div>
              )}
            />
          </div>
          <ScrollToEdgeButton containerRef={leftScrollRef} />
        </div>
      </section>

      {/* Right Panel: prototype 05's right column 380 track, transparent background mounted directly on the canvas; restore the panel background when clarification mode takes over */}
      <div
        ref={rightPanelRef}
        data-testid="workitem-right-panel"
        className="aw-detail-aside"
        style={{
          width: clarifyWidth != null ? `${clarifyWidth}px` : '380px',
          flexShrink: 0,
          overflowY: 'auto',
          position: 'relative',
          display: panelMode === 'clarify' ? 'flex' : 'block',
          flexDirection: panelMode === 'clarify' ? 'column' : undefined,
          background: panelMode === 'clarify' ? CLARIFICATION_THEME.surface : undefined,
          borderLeft: panelMode === 'clarify' ? `1px solid ${CLARIFICATION_THEME.hairline}` : undefined,
        }}
      >
        {panelMode === 'clarify' ? (
          <ResizeHandle
            direction="horizontal"
            value={clarifyWidth ?? 0}
            measureValue={() => rightPanelRef.current?.getBoundingClientRect().width ?? 0}
            min={CLARIFY_MIN_WIDTH}
            max={clarifyMaxWidth}
            onChange={setClarifyWidth}
            aria-label={t('detail.resizeClarification')}
          />
        ) : null}
        <RightPanel
          key={id}
          workitemId={id}
          timeline={timeline}
          participants={participants}
          participantsLoading={participantsLoading}
          externalCollaboration={workitem.externalCollaboration}
          steps={progress?.steps || []}
          progress={progress}
          stepsLoading={progressLoading}
          progressError={progressError}
          onRetryProgress={() => { void retryProgress(); }}
          terminalStatus={workitem.statusCategory ?? workitem.statusName}
          artifacts={artifacts}
          clarificationArtifacts={timelineArtifacts}
          artifactsLoading={artifactsLoading}
          onClarifyConfirm={handleClarifyConfirm}
          initialMode={panelMode}
          initialFullscreen={clarifyView.fullscreen}
          clarifyContext={clarifyView}
          onModeChange={(next) => {
            if (next === 'progress') setClarifyWidth(null);
            updateClarifyView({ mode: next });
          }}
          onFullscreenChange={(fullscreen) => updateClarifyView({ fullscreen })}
          onClarifyContextChange={handleClarifyContextChange}
        />
      </div>

      <ClarifyReminderModal
        open={clarifyReminderOpen}
        onConfirm={handleGoClarify}
        onSkip={handleSkipClarifyReminder}
        onClose={() => setClarifyReminderOpen(false)}
      />
      <StartDeliveryModal
        open={deliveryOpen}
        workitemId={id}
        hasSdlc={hasSdlc}
        onClose={() => setDeliveryOpen(false)}
      />
      <AssignHumanModal
        open={assignHumanOpen}
        workitemId={id}
        onClose={() => setAssignHumanOpen(false)}
      />
      <Modal
        className="aw-transition-modal"
        width={420}
        closeIcon={<AwStrokeIcon name="x" size={14} />}
        closable={{ 'aria-label': t('projection.close') }}
        title={<span className="aw-transition-title"><AwStrokeIcon name="branch" size={14} />{t('detail.transitionTitle')}</span>}
        open={transitionOpen}
        okText={t('transition.confirm')}
        cancelText={t('detail.cancel')}
        confirmLoading={transitionMutation.isPending}
        okButtonProps={{ size: 'small', disabled: transitionTarget == null || templateLoading || transitionMutation.isPending }}
        cancelButtonProps={{ size: 'small', disabled: transitionMutation.isPending }}
        maskClosable={!transitionMutation.isPending}
        keyboard={!transitionMutation.isPending}
        onOk={handleTransition}
        onCancel={() => { if (!transitionSubmitting.current) setTransitionOpen(false); }}
      >
        {!validTemplateId ? (
          <Empty description={t('detail.noTemplate')} />
        ) : templateLoading ? (
          <Spin style={{ display: 'block', margin: '32px auto' }} />
        ) : transitionCandidates.length === 0 ? (
          <Empty description={t('detail.noTransitions')} />
        ) : (
          <>
            <div className="aw-state-opts" role="radiogroup" aria-label={t('transition.choose')} aria-disabled={transitionMutation.isPending}
              onKeyDown={(event) => {
                const step = event.key === 'ArrowDown' || event.key === 'ArrowRight' ? 1 : event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? -1 : 0;
                if (!step || transitionMutation.isPending) return;
                event.preventDefault();
                const current = transitionCandidates.findIndex((node) => Number(node.id) === transitionTarget);
                const next = (current + step + transitionCandidates.length) % transitionCandidates.length;
                setTransitionTarget(Number(transitionCandidates[next].id));
                event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]')[next]?.focus();
              }}>
              {transitionCandidates.map((node, index) => {
                const checked = transitionTarget === Number(node.id);
                const focusable = transitionTarget == null ? index === 0 : checked;
                return (
                  <button key={node.id} type="button" role="radio" aria-checked={checked} aria-label={node.name}
                    className={`aw-state-opt ${checked ? 'is-on' : ''}`} tabIndex={focusable ? 0 : -1}
                    disabled={transitionMutation.isPending} onClick={() => setTransitionTarget(Number(node.id))}>
                    <span className={`aw-state-dot is-${transitionDotColor(node)}`} aria-hidden="true" />
                    <span className="aw-state-opt-name">{node.name}</span>
                    <span className="aw-state-desc">
                      {recommendedNodeIds.has(Number(node.id)) ? t('detail.recommended') : t('detail.notRecommended')}
                    </span>
                  </button>
                );
              })}
            </div>
            <div className="aw-transition-reason">
              <Input.TextArea
                id="workitem-transition-reason"
                variant="borderless"
                aria-label={t('transition.reason')}
                placeholder={t('transition.reasonPlaceholder')}
                value={transitionReason}
                disabled={transitionMutation.isPending}
                onChange={(event) => setTransitionReason(event.target.value)}
                maxLength={TRANSITION_REASON_MAX_LENGTH}
                showCount
                rows={3}
              />
            </div>
          </>
        )}
      </Modal>
      <Modal
        closeIcon={<AwStrokeIcon name="x" />}
        closable={{ 'aria-label': t('projection.close') }}
        title={t('actions.delete')}
        open={deleteOpen}
        okText={t('detail.delete')}
        okButtonProps={{ danger: true, loading: deleteMutation.isPending }}
        cancelText={t('detail.cancel')}
        onOk={handleDelete}
        onCancel={() => setDeleteOpen(false)}
      >
        {t('detail.deleteDescription')}
      </Modal>
      <Modal
        closeIcon={<AwStrokeIcon name="x" />}
        closable={{ 'aria-label': t('projection.close') }}
        title={t('tags.edit')}
        open={tagsOpen}
        footer={null}
        destroyOnHidden
        onCancel={() => setTagsOpen(false)}
      >
        <WorkitemTagsEditor
          initialTags={workitem.tags ?? []}
          options={tagOptions ?? []}
          saving={tagsMutation.isPending}
          onSave={async (tags) => {
            await tagsMutation.mutateAsync({ tags });
            setTagsOpen(false);
          }}
          onCancel={() => setTagsOpen(false)}
          autoFocus
        />
      </Modal>
    </div>
  );
}
