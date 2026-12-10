import { useTranslation } from 'react-i18next';
import { Fragment, type ReactNode } from 'react';
import { Tag } from 'antd';
import { AwStrokeIcon } from '@/shared/ui/AwStrokeIcon';
import type { AcpElicitationAction } from '../types';
import { elicitationMessage, parseElicitationSchema, type ElicitationField } from './schemaForm';
import { unansweredFields } from './elicitationAnswer';
// The Chief of Staff question history also reuses this card, so it must not rely on the clarification panel loading the styles first.
import '../clarification.css';

export interface ElicitationReply {
  action: 'accept' | 'decline';
  content?: Record<string, unknown>;
}

interface ElicitationCardProps {
  requestId: string;
  message?: string;
  schema: unknown;
  resolved?: boolean;
  expired?: boolean;
  action?: AcpElicitationAction;
  answers?: Record<string, unknown>;
  /** Extra content at the bottom of the card (raw answers, delivery hints, continue answering), passed in by the question history. */
  children?: ReactNode;
}

const RESOLVED_LABEL = {
  accept: 'clarification.answered',
  decline: 'clarification.skipped',
  cancel: 'clarification.canceled',
} as const satisfies Record<AcpElicitationAction, string>;

/**
 * Inline history display for answered questions. In-progress questions are handled by the ElicitationWizard docked card;
 * here the question text and the final returned values are echoed together so historical Q&A stays readable in execution details.
 */
export function ElicitationCard({
  requestId, message, schema, resolved = false, action, answers, expired = false, children,
}: ElicitationCardProps) {
  const { t } = useTranslation('workitem');
  const form = parseElicitationSchema(schema);
  // Submitting with only part of the questions answered was a past incident: answered cards must flag the number of missed questions.
  const unanswered = resolved && action === 'accept'
    ? unansweredFields(form.fields, answers ?? {}, {}).length
    : 0;

  return (
    <div data-testid={`elicitation-card-${requestId}`} className="aw-cl-qa" style={{ marginBottom: 8 }}>
      <div className="aw-cl-qa-head" style={resolved || children ? undefined : { marginBottom: 0 }}>
        <span className="ic"><AwStrokeIcon name="help" size={13} /></span>
        <strong>{elicitationMessage(message, schema) || form.title || t('clarification.confirmation')}</strong>
        {unanswered > 0 ? (
          <Tag data-testid={`elicitation-card-unanswered-${requestId}`} color="orange">
            {t('clarification.unansweredTag', { count: unanswered })}
          </Tag>
        ) : null}
        {resolved ? (
          <Tag color={action === 'accept' ? 'green' : 'default'}>
            {expired ? t('clarification.history.expired') : (action && RESOLVED_LABEL[action] && t(RESOLVED_LABEL[action])) || t('clarification.resolved')}
          </Tag>
        ) : null}
      </div>

      {resolved ? <ResolvedAnswers fields={form.fields} answers={answers} /> : null}
      {children}
    </div>
  );
}

function ResolvedAnswers({
  fields, answers,
}: {
  fields: ElicitationField[];
  answers?: Record<string, unknown>;
}) {
  const { t } = useTranslation('workitem');
  const entries = Object.entries(answers ?? {});
  if (entries.length === 0) return null;

  return (
    <dl>
      {entries.map(([key, value]) => {
        const field = fields.find((f) => f.name === key);
        // The question body lives in description (qodercli puts the question on the first line); label is only a short topic.
        // The live wizard renders both; if an answered card echoed only the label, execution details would show just the answer
        // with no way to tell what was originally asked, so the question text is echoed here as well.
        const question = field?.description;
        return (
          <Fragment key={key}>
            <dt>
              {field?.label ?? key}
              {question ? <span style={{ display: 'block', whiteSpace: 'pre-wrap' }}>{question}</span> : null}
            </dt>
            <dd style={{ whiteSpace: 'pre-wrap' }}>
              <span style={{ color: 'var(--aw-text-3)' }}>{t('clarification.answerPrefix')}</span>
              <span data-testid={`elicitation-answer-${key}`}>
                {typeof value === 'string' ? value : JSON.stringify(value)}
              </span>
            </dd>
          </Fragment>
        );
      })}
    </dl>
  );
}
