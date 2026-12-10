import { useEffect, useRef, useState } from 'react';
import { Alert, Button, message } from 'antd';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useAuthStore } from '@/shared/auth/store';
import { AwStrokeIcon } from '@/shared/ui/AwStrokeIcon';
import { ApiError } from '@/shared/types/common';
import { putMySetting } from '@/features/profile/userSettingApi';
import {
  GUIDE_DISABLED_SETTING_KEY,
  GUIDE_PREFERENCE_UNAVAILABLE_CODE,
  advanceWorkspaceGuide,
  getWorkspaceGuide,
  skipWorkspaceGuide,
  workspaceGuideQueryKey,
  type UpdateWorkspaceGuideBody,
  type WorkspaceGuide,
} from './api';
import {
  closeChiefPanel,
  openChiefPanel,
  prepareGuideSend,
  publishGuideRuntime,
  registerGuideActions,
  subscribeGuideEvents,
  useChiefPanelOpen,
  type GuideActionHandlers,
  type GuideNoticeKind,
} from './bridge';
import { GuideStepper } from './GuideStepper';
import './workspaceGuide.css';

function visibleGuide(guide: WorkspaceGuide | undefined): guide is WorkspaceGuide {
  // Phase 4 is only the backend wrap-up point: legacy data stuck at IN_PROGRESS/4 is converged to COMPLETED by the auto-complete effect,
  // and no guide UI renders in the meantime.
  return !!guide && guide.eligible && !guide.globallyDisabled
    && guide.status !== 'SKIPPED' && guide.status !== 'COMPLETED'
    && normalizeStage(guide.stage ?? 1) !== 4;
}

/** Legacy data may stop at phase 2 (entry clicked); the three-phase flow treats it as the recovery entry of the initialization phase. */
function normalizeStage(stage: number): number {
  return stage === 2 ? 3 : Math.min(Math.max(stage, 1), 4);
}

/**
 * Onboarding guide for a new workspace creator's first visit: connect an executor (choose client and OS, generate and copy, wait for online)
 * → initialize Chief (auto fullscreen and prefill, user clicks send). Acceptance of the send completes it, wrapped up with a one-time toast.
 * PENDING starts with a centered card; after entering IN_PROGRESS no separate overlay opens — the explainer strip and actions live inside the Chief panel.
 */
export function WorkspaceGuideHost() {
  const { t } = useTranslation('workspaceGuide');
  const workspaceId = useAuthStore(state => state.currentWorkspace?.id);
  const userId = useAuthStore(state => state.user?.id);
  const queryClient = useQueryClient();
  const guideQuery = useQuery({
    queryKey: workspaceGuideQueryKey(workspaceId, userId),
    queryFn: getWorkspaceGuide,
    enabled: workspaceId != null && userId != null,
    retry: false,
    staleTime: 0,
    refetchOnWindowFocus: false,
  });
  const guide = guideQuery.data;
  const visible = visibleGuide(guide);
  const chiefPanelOpen = useChiefPanelOpen();
  const stage = normalizeStage(guide?.stage ?? 1);
  const substep = stage === 1 ? Math.min(guide?.substep ?? 0, 1) : 0;
  const pending = guide?.status === 'PENDING';
  const [notice, setNotice] = useState<GuideNoticeKind | null>(null);
  const [setupError, setSetupError] = useState<{ substep: number; message: string } | null>(null);
  const [blockedPrefill, setBlockedPrefill] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [disableSaving, setDisableSaving] = useState(false);
  const cardRef = useRef<HTMLElement>(null);
  const guideRef = useRef<WorkspaceGuide | undefined>(guide);
  guideRef.current = guide;
  const tRef = useRef(t);
  tRef.current = t;
  const autoOpenedRef = useRef<number | null>(null);
  const stage3OpenedRef = useRef<number | null>(null);
  // Legacy data may stop at IN_PROGRESS/4; dedupe per workspace and auto-complete only once.
  const legacyFinishRef = useRef<number | null>(null);
  // setup-ready and the phase-3 recovery effect may fire together; the in-flight guard guarantees a single prefill.
  const stage3EnteringRef = useRef(false);
  const pendingSendRef = useRef<{ conversationId: number; clientMessageId: string } | null>(null);
  const failedAdvanceRef = useRef<UpdateWorkspaceGuideBody | null>(null);
  const workspaceRef = useRef(workspaceId);
  workspaceRef.current = workspaceId;
  const userRef = useRef(userId);
  userRef.current = userId;

  useEffect(() => {
    autoOpenedRef.current = null;
    stage3OpenedRef.current = null;
    legacyFinishRef.current = null;
    stage3EnteringRef.current = false;
    pendingSendRef.current = null;
    failedAdvanceRef.current = null;
    setNotice(null);
    setSetupError(null);
    setBlockedPrefill(false);
    setDialogOpen(false);
    setDialogError(null);
  }, [workspaceId, userId]);

  useEffect(() => {
    publishGuideRuntime({
      active: visible,
      workspaceId: workspaceId ?? null,
      stage,
      substep,
      capabilityReady: guide?.capabilityReady ?? false,
      pending,
      notice,
      setupError: setupError?.substep === substep ? setupError.message : null,
      prefillBlocked: blockedPrefill,
    });
  }, [visible, workspaceId, stage, substep, guide?.capabilityReady, pending, notice, setupError, blockedPrefill]);

  useEffect(() => () => { publishGuideRuntime(null); }, []);

  // Lock background scrolling while the mask is up; restore it on leave or skip.
  useEffect(() => {
    if (!visible) {
      return;
    }
    document.body.classList.add('aw-guide-lock');
    return () => document.body.classList.remove('aw-guide-lock');
  }, [visible]);

  // In the PENDING phase there is only the centered card; the Chief panel must stay closed and is opened by the flow after entering IN_PROGRESS.
  useEffect(() => {
    if (visible && pending) {
      closeChiefPanel();
    }
  }, [visible, pending]);

  useEffect(() => {
    if (!visible) {
      return;
    }
    if (pending) {
      cardRef.current?.focus();
      return;
    }
    const timer = window.setTimeout(() => {
      document.querySelector<HTMLElement>('[data-guide-strip]')?.focus();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [visible, pending, stage, substep]);

  useEffect(() => {
    if (!dialogOpen) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') {
        return;
      }
      event.preventDefault();
      setDialogOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [dialogOpen]);

  function activeIdentity(): boolean {
    const state = useAuthStore.getState();
    return state.currentWorkspace?.id === workspaceRef.current && state.user?.id === userRef.current;
  }

  function applyGuide(data: WorkspaceGuide): boolean {
    if (!activeIdentity()) {
      return false;
    }
    guideRef.current = data;
    queryClient.setQueryData(workspaceGuideQueryKey(workspaceRef.current, userRef.current), data);
    return true;
  }

  // Substep completion and online-readiness advance one after another within the same frame; write serially and always take the latest version,
  // so two PUTs do not share the same stale version and bump each other into 40002.
  const persistQueueRef = useRef<Promise<void>>(Promise.resolve());
  function persist(body: UpdateWorkspaceGuideBody): Promise<WorkspaceGuide | null> {
    const run = async (): Promise<WorkspaceGuide | null> => {
      const version = guideRef.current?.version ?? body.version;
      try {
        const data = await advanceWorkspaceGuide({ ...body, version });
        return applyGuide(data) ? data : null;
      } catch (error) {
        if (!activeIdentity()) {
          return null;
        }
        if (error instanceof ApiError && error.code === '40002') {
          setNotice('conflict');
          void guideQuery.refetch();
        } else {
          failedAdvanceRef.current = body;
          setNotice('advance');
        }
        return null;
      }
    };
    const next = persistQueueRef.current.then(run, run);
    persistQueueRef.current = next.then(() => undefined, () => undefined);
    return next;
  }
  const persistRef = useRef(persist);
  persistRef.current = persist;

  // Acceptance of the send completes the guide: phase 4 is only the minimal point where the backend allows writing COMPLETED; the frontend renders no wrap-up UI,
  // and a one-time toast informs after success. Returns whether the write succeeded, for the retry path to decide.
  async function completeGuideAfterSend(
    conversationId?: number | null,
    clientMessageId?: string | null,
  ): Promise<boolean> {
    const current = guideRef.current;
    if (!current) {
      return false;
    }
    const saved = await persistRef.current({
      status: 'COMPLETED',
      stage: 4,
      substep: 0,
      version: current.version ?? 0,
      conversationId,
      clientMessageId,
    });
    if (saved) {
      const completedToast = tRef.current('completedToast');
      message.success(completedToast);
    }
    return saved !== null;
  }

  async function enterStage3(current: WorkspaceGuide): Promise<void> {
    if (stage3EnteringRef.current) {
      return;
    }
    stage3EnteringRef.current = true;
    // Persist the marker before writing the DB: phase-3 data returning immediately triggers the recovery effect, so dedupe for the same workspace must happen before it,
    // otherwise the normal entry would prefill twice and be judged as "draft already exists".
    stage3OpenedRef.current = workspaceRef.current ?? null;
    try {
      setBlockedPrefill(false);
      const prepared = current.conversationId !== null && current.clientMessageId !== null
        ? { conversationId: current.conversationId, clientMessageId: current.clientMessageId }
        : await prepareGuideSend(current.conversationId ?? null);
      // The backend only allows phase-by-phase advancement (at most +1). The single panel merged away the old phase 2,
      // so backfill phase 2 here before writing phase 3, otherwise 1→3 is judged "invalid guide progress" (40003).
      let latest = current;
      if ((latest.stage ?? 1) < 2) {
        const bridged = await persist({
          status: 'IN_PROGRESS',
          stage: 2,
          substep: 0,
          version: latest.version ?? 0,
        });
        if (!bridged) {
          return;
        }
        latest = bridged;
      }
      const changed = (latest.stage ?? 1) !== 3
        || latest.conversationId !== prepared.conversationId
        || latest.clientMessageId !== prepared.clientMessageId;
      if (changed) {
        const saved = await persist({
          status: 'IN_PROGRESS',
          stage: 3,
          substep: 0,
          version: latest.version ?? 0,
          conversationId: prepared.conversationId,
          clientMessageId: prepared.clientMessageId,
        });
        if (!saved) {
          return;
        }
      }
      openChiefPanel({
        source: 'guide',
        conversationId: prepared.conversationId,
        clientMessageId: prepared.clientMessageId,
        prefill: tRef.current('prompt.initial'),
        onPrefillResult: accepted => setBlockedPrefill(!accepted),
      });
    } catch {
      if (activeIdentity()) {
        setNotice('reserve');
      }
    } finally {
      stage3EnteringRef.current = false;
    }
  }
  const enterStage3Ref = useRef(enterStage3);
  enterStage3Ref.current = enterStage3;

  useEffect(() => {
    return subscribeGuideEvents(event => {
      const current = guideRef.current;
      if (!current || !visibleGuide(current)) {
        return;
      }
      const currentStage = normalizeStage(current.stage ?? 1);
      const currentSubstep = currentStage === 1 ? Math.min(current.substep ?? 0, 1) : 0;
      if (event.type === 'setup-error') {
        setSetupError(event.message ? { substep: event.substep, message: event.message } : null);
        return;
      }
      if (event.type === 'substep-completed') {
        if (currentStage !== 1 || currentSubstep !== 0) {
          return;
        }
        void persistRef.current({ status: 'IN_PROGRESS', stage: 1, substep: 1, version: current.version ?? 0 });
        return;
      }
      if (event.type === 'setup-ready') {
        if (currentStage !== 1) {
          return;
        }
        void enterStage3Ref.current(current);
        return;
      }
      if (event.type === 'send-succeeded') {
        if (currentStage !== 3) {
          return;
        }
        // While the capability is not ready we cannot claim relay readiness: stay in the initialization phase, keeping the warning and retry entry.
        if (!current.capabilityReady) {
          return;
        }
        pendingSendRef.current = { conversationId: event.conversationId, clientMessageId: event.clientMessageId };
        void completeGuideAfterSend(event.conversationId, event.clientMessageId)
          .then(completed => { if (completed) pendingSendRef.current = null; });
        return;
      }
      setNotice('send');
    });
  }, []);

  // Restore phase 1 on refresh or when switching back to the same workspace: reopen the same Chief instance to continue configuration.
  useEffect(() => {
    if (!visible || !guide || guide.status !== 'IN_PROGRESS' || normalizeStage(guide.stage ?? 1) !== 1) {
      return;
    }
    if (autoOpenedRef.current === workspaceId) {
      return;
    }
    autoOpenedRef.current = workspaceId ?? null;
    openChiefPanel({ source: 'guide', conversationId: guide.conversationId });
  }, [visible, guide, workspaceId]);

  // Restore the initialization phase on refresh: reuse the saved conversation and dedup key; no new conversation or duplicate send.
  useEffect(() => {
    if (!visible || !guide || guide.status !== 'IN_PROGRESS' || normalizeStage(guide.stage ?? 1) !== 3) {
      return;
    }
    if (stage3OpenedRef.current === workspaceId) {
      return;
    }
    stage3OpenedRef.current = workspaceId ?? null;
    void enterStage3Ref.current(guide);
  }, [visible, guide, workspaceId]);

  // Legacy data may stop at IN_PROGRESS/4 (the old "wrap-up phase"). That phase no longer renders,
  // so complete it to COMPLETED directly here, otherwise these workspaces would be stuck forever in an invisible guide.
  useEffect(() => {
    if (!guide || guide.status !== 'IN_PROGRESS' || normalizeStage(guide.stage ?? 1) !== 4) {
      return;
    }
    if (legacyFinishRef.current === workspaceId) {
      return;
    }
    legacyFinishRef.current = workspaceId ?? null;
    void completeGuideAfterSend(guide.conversationId, guide.clientMessageId)
      .then(completed => { if (!completed) legacyFinishRef.current = null; });
  }, [guide, workspaceId]);

  async function startGuide(): Promise<void> {
    const current = guideRef.current;
    if (!current) {
      return;
    }
    const saved = await persist({ status: 'IN_PROGRESS', stage: 1, substep: 0, version: current.version ?? 0 });
    if (saved) {
      openChiefPanel({ source: 'guide', conversationId: saved.conversationId });
    }
  }

  async function retrySaveSendProgress(): Promise<void> {
    const pending = pendingSendRef.current;
    if (!pending) {
      return;
    }
    const completed = await completeGuideAfterSend(pending.conversationId, pending.clientMessageId);
    if (completed) {
      pendingSendRef.current = null;
      setNotice(null);
    }
  }

  async function skipNow(): Promise<void> {
    const current = guideRef.current;
    if (!current || current.version === null) {
      return;
    }
    try {
      const data = await skipWorkspaceGuide(current.version);
      applyGuide(data);
      setNotice(null);
    } catch {
      if (activeIdentity()) {
        setNotice('skip');
      }
    }
  }

  async function confirmDisable(): Promise<void> {
    setDisableSaving(true);
    setDialogError(null);
    try {
      await putMySetting(GUIDE_DISABLED_SETTING_KEY, 'true');
      const current = guideRef.current;
      if (current && activeIdentity()) {
        queryClient.setQueryData(workspaceGuideQueryKey(workspaceRef.current, userRef.current), { ...current, globallyDisabled: true });
      }
      setDialogOpen(false);
    } catch {
      setDialogError(tRef.current('disableFailed'));
    } finally {
      setDisableSaving(false);
    }
  }

  function retryNotice(): void {
    const current = guideRef.current;
    const kind = notice;
    if (!current || !kind) {
      return;
    }
    setNotice(null);
    if (kind === 'skip') {
      void skipNow();
    } else if (kind === 'send' || kind === 'reserve') {
      void enterStage3Ref.current(current);
    } else if (kind === 'conflict') {
      void guideQuery.refetch();
    } else if (pendingSendRef.current) {
      void retrySaveSendProgress();
    } else if (failedAdvanceRef.current) {
      const body = failedAdvanceRef.current;
      failedAdvanceRef.current = null;
      // When the phase-3 entry save fails, the retry must re-run the entry flow; otherwise it only backfills the DB and the panel never opens.
      if (body.stage === 3) {
        void enterStage3Ref.current(current);
        return;
      }
      void persist(body).then(saved => { if (!saved) failedAdvanceRef.current = body; });
    }
  }

  // The explainer strip renders inside the Chief panel; button actions are handed back here through the bridge.
  const actionHandlers = useRef<GuideActionHandlers>({});
  actionHandlers.current = {
    skip: () => { void skipNow(); },
    retry: retryNotice,
    retryPrefill: () => {
      const current = guideRef.current;
      if (current) {
        void enterStage3Ref.current(current);
      }
    },
    disable: () => { setDialogError(null); setDialogOpen(true); },
  };
  useEffect(() => {
    registerGuideActions(() => actionHandlers.current);
    return () => registerGuideActions(null);
  }, []);

  if (guideQuery.isError) {
    // Only account-preference read failures are described as preference problems; guide-table, auth, network etc. failures use neutral copy to avoid misleading troubleshooting.
    const preferenceUnavailable = guideQuery.error instanceof ApiError
      && guideQuery.error.code === GUIDE_PREFERENCE_UNAVAILABLE_CODE;
    return <div className="aw-guide-notice" role="status">
      <AwStrokeIcon name="alert-c" />
      <span>{t(preferenceUnavailable ? 'prefReadFailed' : 'loadFailed')}</span>
      <Button size="small" onClick={() => { void guideQuery.refetch(); }}>{t('retry')}</Button>
    </div>;
  }
  if (!visible || !guide) {
    return null;
  }

  const awaitingStart = guide.status === 'PENDING';
  // When the panel is not open (PENDING start failure, initialization conversation preparation failure), errors must still be visible; fall back to the standalone notice.
  const fallbackNotice = notice && (awaitingStart || !chiefPanelOpen)
    ? t(notice === 'conflict' ? 'conflict' : `${notice}Failed`)
    : null;

  return <>
    <div className="aw-guide-mask" aria-hidden="true" />
    {awaitingStart && <section ref={cardRef} tabIndex={-1} className="aw-guide-card" data-stage="1" data-phase="1"
      role="dialog" aria-label={t('stageAccess.title')}>
      <div className="guide-eyebrow">{t('eyebrow', { phase: 1 })}</div>
      <GuideStepper phase={1} />
      <h2><span className="aw-guide-title-icon"><AwStrokeIcon name="term" /></span>{t('stageAccess.title')}</h2>
      <p>{t('stageAccess.description')}</p>
      <div className="aw-guide-tip">
        <AwStrokeIcon name="info" />
        <span>{t('tipAccess')}</span>
      </div>
      <div className="aw-guide-actions">
        <Button type="primary" block onClick={() => { void startGuide(); }}>{t('start')}</Button>
      </div>
      <div className="aw-guide-foot">
        <Button type="text" className="aw-guide-skip" onClick={() => { void skipNow(); }}>{t('skip')}</Button>
        <span className="spacer" />
        <button type="button" className="aw-guide-never" onClick={() => { setDialogError(null); setDialogOpen(true); }}>{t('never')}</button>
      </div>
    </section>}
    {fallbackNotice && <div className="aw-guide-notice" role="status">
      <AwStrokeIcon name="alert-c" />
      <span>{fallbackNotice}</span>
      <Button size="small" onClick={retryNotice}>{t('retry')}</Button>
    </div>}
    {dialogOpen && <div className="aw-guide-dialog-mask">
      <section className="aw-guide-dialog" role="dialog" aria-modal="true" aria-label={t('dialog.title')}>
        <h2>{t('dialog.title')}</h2>
        <p>{t('dialog.body')}</p>
        {dialogError && <Alert type="error" message={dialogError} />}
        <div className="aw-guide-dialog-actions">
          <Button disabled={disableSaving} onClick={() => { setDialogOpen(false); }}>
            {t('dialog.cancel')}
          </Button>
          <Button danger type="primary" loading={disableSaving} onClick={() => { void confirmDisable(); }}>
            {t('dialog.confirm')}
          </Button>
        </div>
      </section>
    </div>}
  </>;
}
