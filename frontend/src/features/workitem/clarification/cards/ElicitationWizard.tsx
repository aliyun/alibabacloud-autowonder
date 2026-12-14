import { useTranslation } from 'react-i18next';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Button, Modal } from 'antd';
import { AwStrokeIcon } from '@/shared/ui/AwStrokeIcon';
import { elicitationMessage, parseElicitationSchema } from './schemaForm';
import { ElicitationField } from './ElicitationField';
import type { ElicitationReply } from './ElicitationCard';
import {
  OTHER_SENTINEL,
  computeElicitationContent,
  isFieldAnswered,
  unansweredFields,
  validateElicitation,
  type AnswerValues,
  type OtherText,
} from './elicitationAnswer';
// Chief of Staff and dispatch request confirmation also reuse the wizard, so it must not depend on the clarification panel loading the styles first.
import '../clarification.css';

const AUTO_ADVANCE_MS = 300;
/** Quiet period for the primary button after stepping into the last question: stops rapid clicks/Enter on "Next question" from landing on the just-changed "Submit". */
const SUBMIT_ARM_MS = 400;
/** Height transition duration for collapse/expand, on the same scale as the appear/disappear animation, keeping the card motion style consistent. */
const FOLD_MS = 180;

const reducedMotionPreferred = () =>
  typeof window.matchMedia === 'function'
  && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

interface ElicitationWizardProps {
  requestId: string;
  message?: string;
  schema: unknown;
  submitting?: boolean;
  /** Kept for the input contract: fullscreen side padding is now handled by the panel's .is-fullscreen style. */
  fullscreen?: boolean;
  /** Explicitly enabled by the clarification panel: the title row provides a collapse/expand entry.
   *  Off by default; the Chief of Staff and dispatch request confirmation reuse sites have no collapse entry. */
  collapsible?: boolean;
  /** Marked by the parent after answering/skipping, before unmount: the card fades out and becomes non-interactive, then the parent removes it. */
  dismissing?: boolean;
  onReply: (reply: ElicitationReply) => void;
}

export function ElicitationWizard({
  requestId, message, schema, submitting = false,
  collapsible = false, dismissing = false, onReply,
}: ElicitationWizardProps) {
  const { t } = useTranslation('workitem');
  const form = useMemo(() => parseElicitationSchema(schema), [schema, t]);
  const heading = elicitationMessage(message, schema) || form.title || t('clarification.confirmation');
  const fields = form.fields;
  const total = fields.length;

  const [stepIndex, setStepIndex] = useState(0);
  const [values, setValues] = useState<AnswerValues>({});
  const [otherText, setOtherText] = useState<OtherText>({});
  const [fieldErrors, setFieldErrors] = useState<Record<string, true>>({});
  const [collapsed, setCollapsed] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [submitArmed, setSubmitArmed] = useState(true);
  const autoAdvanceTimer = useRef<number | null>(null);
  const settledStepRef = useRef(0);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const foldFromHeightRef = useRef<number | null>(null);

  useEffect(
    () => () => { if (autoAdvanceTimer.current) window.clearTimeout(autoAdvanceTimer.current); },
    [],
  );

  useEffect(() => {
    const previous = settledStepRef.current;
    settledStepRef.current = stepIndex;
    // The primary button reuses the same DOM node in place between "Next question → Submit", so focus and rapid clicks carry across steps.
    // Only briefly disable it and move focus away on the frame that steps into the last question; other steps stay as they are.
    if (total === 0 || stepIndex !== total - 1 || previous === stepIndex) return;
    setSubmitArmed(false);
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    const timer = window.setTimeout(() => setSubmitArmed(true), SUBMIT_ARM_MS);
    return () => window.clearTimeout(timer);
  }, [stepIndex, total]);

  const toggleCollapsed = () => {
    if (!collapsible) return;
    const root = rootRef.current;
    // Per the requirement, collapse/expand only does conditional rendering (collapsed blocks do not stay in the DOM); height changes are instead handled by a one-shot
    // pixel transition: record the old height before switching, then transition from the old height to the new height after switching.
    foldFromHeightRef.current = root ? root.offsetHeight : null;
    setCollapsed((cur) => !cur);
  };

  useLayoutEffect(() => {
    const from = foldFromHeightRef.current;
    foldFromHeightRef.current = null;
    const root = rootRef.current;
    // Skip outright under jsdom's lack of layout (offsetHeight is always 0) and the "reduce motion" preference, guaranteeing an instant switch.
    if (from == null || !root || reducedMotionPreferred()) return;
    const to = root.offsetHeight;
    if (!from || !to || from === to) return;
    root.style.transition = 'none';
    root.style.height = `${from}px`;
    void root.offsetHeight;
    root.style.transition = `height ${FOLD_MS}ms ease-out`;
    root.style.height = `${to}px`;
    const settle = () => {
      root.style.transition = '';
      root.style.height = '';
    };
    root.addEventListener('transitionend', settle, { once: true });
    const timer = window.setTimeout(settle, FOLD_MS + 80);
    return () => {
      window.clearTimeout(timer);
      root.removeEventListener('transitionend', settle);
      settle();
    };
  }, [collapsed]);

  const clearAutoAdvance = () => {
    if (autoAdvanceTimer.current) {
      window.clearTimeout(autoAdvanceTimer.current);
      autoAdvanceTimer.current = null;
    }
  };

  const clearError = (name: string) => setFieldErrors((prev) => {
    if (!(name in prev)) return prev;
    const next = { ...prev };
    delete next[name];
    return next;
  });

  const handleValueChange = (name: string, control: string, value: unknown) => {
    setValues((prev) => ({ ...prev, [name]: value }));
    // Picking a real single-choice option is mutually exclusive with "Other ideas"; clear the supplementary text.
    if (control === 'select' && value !== OTHER_SENTINEL) {
      setOtherText((prev) => ({ ...prev, [name]: '' }));
    }
    clearError(name);
  };

  const handleOtherTextChange = (name: string, text: string) => {
    setOtherText((prev) => ({ ...prev, [name]: text }));
    clearError(name);
  };

  const handlePickOption = (fromStep: number) => {
    clearAutoAdvance();
    autoAdvanceTimer.current = window.setTimeout(() => {
      autoAdvanceTimer.current = null;
      setStepIndex((cur) => (cur === fromStep && cur < total - 1 ? cur + 1 : cur));
    }, AUTO_ADVANCE_MS);
  };

  const send = () => {
    setConfirming(false);
    setFieldErrors({});
    onReply({ action: 'accept', content: computeElicitationContent(fields, values, otherText) });
  };

  const submit = () => {
    const { errors, firstInvalidIndex } = validateElicitation(fields, values, otherText);
    if (firstInvalidIndex >= 0) {
      setFieldErrors(Object.fromEntries(Object.keys(errors).map(name => [name, true as const])));
      setStepIndex(firstInvalidIndex);
      return;
    }
    // Required items are all answered but optional questions remain unanswered: first let the user confirm they really want to submit with the current answers; do not silently discard them.
    if (unansweredFields(fields, values, otherText).length > 0) {
      setConfirming(true);
      return;
    }
    send();
  };

  const goNext = () => {
    const field = fields[stepIndex];
    if (!field) return;
    const { errors } = validateElicitation([field], values, otherText);
    if (Object.keys(errors).length > 0) {
      setFieldErrors(Object.fromEntries(Object.keys(errors).map(name => [name, true as const])));
      return;
    }
    if (stepIndex === total - 1) submit();
    else setStepIndex((cur) => cur + 1);
  };

  const gotoStep = (index: number) => {
    if (index < 0 || index >= total) return;
    clearAutoAdvance();
    setStepIndex(index);
  };

  const field = fields[stepIndex];
  if (!field) return null;
  const isLast = stepIndex === total - 1;
  const isCollapsed = collapsible && collapsed;
  const toggleLabel = isCollapsed ? t('clarification.expandCard') : t('clarification.collapseCard');
  const rootClass = `aw-cl-wizard${isCollapsed ? ' collapsed' : ''}${collapsible && dismissing ? ' is-dismissing' : ''}`;

  return (
    <div
      ref={rootRef}
      data-testid={`elicitation-wizard-${requestId}`}
      aria-label={heading}
      className={rootClass}
    >
      <div className="aw-cl-wz-head" data-testid={isCollapsed ? `elicitation-collapsed-${requestId}` : undefined}>
        <span className="ic"><AwStrokeIcon name="help" size={14} /></span>
        <strong>{heading}</strong>
        <span className="cnt" data-testid={`elicitation-count-${requestId}`}>
          {t('clarification.questionCount', { current: stepIndex + 1, total })}
        </span>
        <div className="acts">
          {isCollapsed ? null : (
            <Button
              type="text"
              size="small"
              className="aw-cl-ghost"
              disabled={submitting}
              data-testid={`elicitation-skip-${requestId}`}
              onClick={() => onReply({ action: 'decline' })}
            >
              {t('clarification.skip')}
            </Button>
          )}
          {/* The collapsed state stays clickable (including submit/skip in flight) and does not block the original flow, so no disabled is added. */}
          {collapsible ? (
            <Button
              type="text"
              size="small"
              className="aw-cl-icon-btn aw-cl-wz-toggle"
              aria-expanded={!isCollapsed}
              aria-label={toggleLabel}
              title={toggleLabel}
              data-testid={`elicitation-toggle-${requestId}`}
              onClick={toggleCollapsed}
              icon={<span className="chev"><AwStrokeIcon name="chev-d" size={14} /></span>}
            />
          ) : null}
        </div>
      </div>

      {isCollapsed ? null : (
        <>
          {total > 1 ? (
            <div className="aw-cl-wz-dots">
              {fields.map((f, i) => {
                const current = i === stepIndex;
                const answered = isFieldAnswered(f, values, otherText);
                const dotLabel = t('clarification.questionTitle', { number: i + 1, label: f.label });
                return (
                  <button
                    key={f.name}
                    type="button"
                    className={current ? 'cur' : (answered ? 'done' : undefined)}
                    data-testid={`elicitation-step-${requestId}-${i}`}
                    title={dotLabel}
                    aria-label={dotLabel}
                    aria-current={current ? 'step' : undefined}
                    onClick={() => gotoStep(i)}
                  />
                );
              })}
            </div>
          ) : null}

          <div className="aw-cl-wz-body">
            <div className="aw-cl-q-label">
              {field.label}
              {field.required ? <span className="req">*</span> : null}
            </div>
            {field.description ? (
              <div className="aw-cl-q-desc" style={{ whiteSpace: 'pre-wrap' }}>{field.description}</div>
            ) : null}
            <ElicitationField
              field={field}
              value={values[field.name]}
              otherText={otherText[field.name] ?? ''}
              error={fieldErrors[field.name] ? validateElicitation([field], values, otherText).errors[field.name] : undefined}
              disabled={submitting}
              onValueChange={(value) => handleValueChange(field.name, field.control, value)}
              onOtherTextChange={(text) => handleOtherTextChange(field.name, text)}
              onPickOption={field.control === 'select' ? () => handlePickOption(stepIndex) : undefined}
            />
          </div>

          <div className="aw-cl-wz-foot">
            <Button
              size="small"
              disabled={submitting || stepIndex === 0}
              data-testid={`elicitation-prev-${requestId}`}
              onClick={() => gotoStep(stepIndex - 1)}
            >
              {t('clarification.previousQuestion')}
            </Button>
            {isLast ? (
              <Button
                type="primary"
                size="small"
                className="aw-cl-wz-primary"
                disabled={submitting || !submitArmed}
                data-testid={`elicitation-submit-${requestId}`}
                onClick={submit}
              >
                {t('clarification.submit')}
              </Button>
            ) : (
              <Button
                type="primary"
                size="small"
                className="aw-cl-wz-primary"
                disabled={submitting}
                data-testid={`elicitation-next-${requestId}`}
                onClick={goNext}
              >
                {t('clarification.nextQuestion')}
              </Button>
            )}
          </div>
        </>
      )}

      <Modal
        open={confirming}
        title={t('clarification.unansweredTitle')}
        onCancel={() => setConfirming(false)}
        centered
        footer={[
          <Button
            key="cancel"
            size="small"
            data-testid={`elicitation-confirm-cancel-${requestId}`}
            onClick={() => setConfirming(false)}
          >
            {t('clarification.cancel')}
          </Button>,
          <Button
            key="submit"
            type="primary"
            size="small"
            data-testid={`elicitation-confirm-submit-${requestId}`}
            onClick={send}
          >
            {t('clarification.submit')}
          </Button>,
        ]}
      >
        <div data-testid={`elicitation-unanswered-${requestId}`}>
          <div style={{ marginBottom: 8 }}>{t('clarification.unansweredBody')}</div>
          <ul style={{ margin: 0, paddingLeft: 20 }}>
            {unansweredFields(fields, values, otherText).map((item) => (
              <li key={item.name}>{item.label}</li>
            ))}
          </ul>
        </div>
      </Modal>
    </div>
  );
}
